import assert from 'node:assert/strict';
import test from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { signSlip } from '../src/slip.js';
import {
  buildQueueBackup, ENCRYPTED_QUEUE_BACKUP_KIND, encryptQueueBackup,
  parseAnyQueueBackup, parseQueueBackup, serializeEncryptedQueueBackup,
  serializeQueueBackup, serializeQueueBackupWithChecksum, sha256Hex
} from '../src/queue-backup.js';
import { encryptWithPassphrase } from '../src/keystore.js';
import { passHeadroom } from '../src/records.js';

const device = Keypair.random();
function slip(nonce, overrides = {}) {
  return {
    ...signSlip(device, {
      passId: 8, routeId: 1, gateId: 101, zone: 1,
      amountStroops: '5000000', nonce, expiry: 1893456000, ...overrides
    }),
    acceptedAt: '2026-12-25T03:00:00.000Z'
  };
}

test('queue backup round trips slips and seen nullifiers', () => {
  const text = serializeQueueBackup([slip(1), slip(2)], ['8:1', '8:2'], '2026-12-25T04:00:00.000Z');
  const parsed = parseQueueBackup(text);
  assert.equal(parsed.slips.length, 2);
  assert.equal(parsed.skipped.length, 0);
  assert.deepEqual(parsed.seenNullifiers, ['8:1', '8:2']);
  assert.equal(parsed.slips[0].acceptedAt, '2026-12-25T03:00:00.000Z');
  assert.equal(parsed.exportedAt, '2026-12-25T04:00:00.000Z');
});

test('import skips duplicates already queued, seen, or repeated in file', () => {
  const backup = buildQueueBackup([slip(1), slip(2), slip(2), slip(3)], []);
  const parsed = parseQueueBackup(JSON.stringify(backup), {
    queue: [slip(1)],
    seenNullifiers: ['8:3']
  });
  assert.deepEqual(parsed.slips.map((s) => s.nonce), [2]);
  assert.equal(parsed.skipped.length, 3);
});

test('import rejects malformed slips and foreign files', () => {
  const backup = buildQueueBackup([slip(1)], []);
  backup.slips.push({ passId: 'x' });
  const parsed = parseQueueBackup(JSON.stringify(backup));
  assert.equal(parsed.slips.length, 1);
  assert.equal(parsed.skipped.length, 1);
  assert.throws(() => parseQueueBackup('not json'), /not a FareLine queue backup/);
  assert.throws(() => parseQueueBackup('{"kind":"other","slips":[]}'), /not a FareLine queue backup/);
});

test('pass headroom uses synced figures and queued slips, never invents', () => {
  const pass = { id: 8,
    lockedStroops: '50000000', settledStroops: '5000000', refundedStroops: '0',
    totalCapStroops: '50000000', capPerSlipStroops: '20000000'
  };
  const headroom = passHeadroom(pass, [slip(1), slip(2), { ...slip(3), passId: 9 }]);
  assert.equal(headroom.queuedStroops, '10000000');
  assert.equal(headroom.remainingLockedStroops, '35000000');
  assert.equal(headroom.remainingCapStroops, '35000000');
  assert.equal(passHeadroom({ totalCapStroops: '1' }, []), null);
  assert.equal(passHeadroom(null, []), null);
});


const PASSPHRASE = 'correct horse battery staple';
// One sealed fixture shared by the read-only cases; each import still runs
// the real PBKDF2 + AES-GCM open.
const sealedText = await serializeEncryptedQueueBackup(
  [slip(1), slip(2)], ['8:1', '8:2'], PASSPHRASE, '2026-12-25T04:00:00.000Z');

test('encrypted backup round trips, hides slips, and verifies both checksums', async () => {
  const envelope = JSON.parse(sealedText);
  assert.equal(envelope.kind, ENCRYPTED_QUEUE_BACKUP_KIND);
  assert.equal(envelope.slipCount, 2);
  assert.equal(envelope.iterations, 600000);
  assert.match(envelope.checksum, /^sha256:[0-9a-f]{64}$/);
  assert.ok(!sealedText.includes(slip(1).signature), 'ciphertext must not contain a slip signature');
  assert.ok(!sealedText.includes('"slips"'), 'envelope must not carry readable slips');
  const parsed = await parseAnyQueueBackup(sealedText, { passphrase: PASSPHRASE });
  assert.equal(parsed.encrypted, true);
  assert.equal(parsed.checksumVerified, true);
  assert.deepEqual(parsed.slips.map((s) => s.nonce), [1, 2]);
  assert.deepEqual(parsed.seenNullifiers, ['8:1', '8:2']);
  assert.equal(parsed.exportedAt, '2026-12-25T04:00:00.000Z');
});

test('encrypted export refuses a short PIN, all digits, and a missing passphrase', async () => {
  await assert.rejects(
    () => serializeEncryptedQueueBackup([slip(1)], [], '2468'), /at least 12 characters/);
  await assert.rejects(
    () => serializeEncryptedQueueBackup([slip(1)], [], '123456789012'), /only digits/);
  await assert.rejects(
    () => serializeEncryptedQueueBackup([slip(1)], [], ''), /at least 12 characters/);
  await assert.rejects(
    () => serializeEncryptedQueueBackup([slip(1)], [], undefined), /at least 12 characters/);
});

test('wrong or missing passphrase imports nothing from an encrypted backup', async () => {
  await assert.rejects(
    () => parseAnyQueueBackup(sealedText, { passphrase: 'wrong horse battery staple' }),
    /Wrong backup passphrase/);
  await assert.rejects(
    () => parseAnyQueueBackup(sealedText), /That backup is encrypted/);
  await assert.rejects(
    () => parseAnyQueueBackup(sealedText, { passphrase: '' }), /That backup is encrypted/);
});

test('corrupt encrypted backup is caught by checksum, then by AES-GCM if the checksum is forged', async () => {
  const envelope = JSON.parse(sealedText);
  const flipped = Buffer.from(envelope.ciphertext, 'base64');
  flipped[0] ^= 0xff;
  const corrupt = { ...envelope, ciphertext: flipped.toString('base64') };
  await assert.rejects(
    () => parseAnyQueueBackup(JSON.stringify(corrupt), { passphrase: PASSPHRASE }),
    /checksum does not match/);
  // An attacker who recomputes the outer checksum still cannot open or
  // alter the sealed payload without the passphrase.
  const forged = { ...corrupt, checksum: `sha256:${await sha256Hex(flipped)}` };
  await assert.rejects(
    () => parseAnyQueueBackup(JSON.stringify(forged), { passphrase: PASSPHRASE }),
    /Wrong backup passphrase, or the backup file is damaged/);
  const truncated = sealedText.slice(0, Math.floor(sealedText.length / 2));
  await assert.rejects(
    () => parseAnyQueueBackup(truncated, { passphrase: PASSPHRASE }),
    /not a FareLine queue backup/);
});

test('missing fields and a lying slip count are rejected before any merge', async () => {
  const envelope = JSON.parse(sealedText);
  for (const field of ['salt', 'iv', 'ciphertext', 'checksum']) {
    const incomplete = { ...envelope };
    delete incomplete[field];
    await assert.rejects(
      () => parseAnyQueueBackup(JSON.stringify(incomplete), { passphrase: PASSPHRASE }),
      new RegExp(`missing its ${field}`), field);
  }
  await assert.rejects(() => parseAnyQueueBackup(''), /backup file is empty/);
  await assert.rejects(() => parseAnyQueueBackup('   \n'), /backup file is empty/);
  await assert.rejects(() => parseAnyQueueBackup(undefined), /backup file is empty/);
  const lying = { ...envelope, slipCount: 99 };
  await assert.rejects(
    () => parseAnyQueueBackup(JSON.stringify(lying), { passphrase: PASSPHRASE }),
    /does not hold the slip count it claims/);
  const redated = { ...envelope, exportedAt: '2020-01-01T00:00:00.000Z' };
  await assert.rejects(
    () => parseAnyQueueBackup(JSON.stringify(redated), { passphrase: PASSPHRASE }),
    /does not match the export time it claims/);
});

test('inner checksum catches a resealed payload whose backup was changed', async () => {
  const backup = buildQueueBackup([slip(7)], ['8:7'], '2026-12-25T04:00:00.000Z');
  const sealed = await encryptWithPassphrase(
    { backup, checksum: `sha256:${'0'.repeat(64)}` }, PASSPHRASE);
  const envelope = {
    kind: ENCRYPTED_QUEUE_BACKUP_KIND, exportedAt: backup.exportedAt, slipCount: 1,
    ...sealed,
    checksum: `sha256:${await sha256Hex(Buffer.from(sealed.ciphertext, 'base64'))}`
  };
  await assert.rejects(
    () => parseAnyQueueBackup(JSON.stringify(envelope), { passphrase: PASSPHRASE }),
    /inside the encryption/);
});

test('encrypted import skips duplicates already queued, seen, or repeated in file', async () => {
  const parsed = await parseAnyQueueBackup(sealedText, {
    passphrase: PASSPHRASE, queue: [slip(1)], seenNullifiers: ['8:2']
  });
  assert.equal(parsed.slips.length, 0);
  assert.equal(parsed.skipped.length, 2);
  const withRepeat = await serializeEncryptedQueueBackup(
    [slip(3), slip(3), slip(4)], [], PASSPHRASE);
  const deduped = await parseAnyQueueBackup(withRepeat, { passphrase: PASSPHRASE });
  assert.deepEqual(deduped.slips.map((s) => s.nonce), [3, 4]);
  assert.equal(deduped.skipped.length, 1);
  assert.match(deduped.skipped[0].reason, /appears twice/);
});

test('restart recovery: persisted queue survives a wipe, and re-import adds no doubles', async () => {
  // Gate phone A accepts slips, persists state the way main.js does, then
  // restarts: only the stored JSON survives into the new session.
  const stored = JSON.stringify({ queue: [slip(1), slip(2)], seenNullifiers: ['8:1', '8:2'] });
  const afterRestart = JSON.parse(stored);
  const backupText = await serializeEncryptedQueueBackup(
    afterRestart.queue, afterRestart.seenNullifiers, PASSPHRASE);
  // Replacement phone B starts empty, imports, persists, and restarts too.
  let gateB = { queue: [], seenNullifiers: [] };
  const first = await parseAnyQueueBackup(backupText, {
    passphrase: PASSPHRASE, queue: gateB.queue, seenNullifiers: gateB.seenNullifiers
  });
  gateB.queue.push(...first.slips);
  gateB.seenNullifiers.push(...first.seenNullifiers);
  gateB = JSON.parse(JSON.stringify(gateB));
  assert.deepEqual(gateB.queue.map((s) => s.nonce), [1, 2]);
  // Importing the same file again after the restart must add nothing.
  const second = await parseAnyQueueBackup(backupText, {
    passphrase: PASSPHRASE, queue: gateB.queue, seenNullifiers: gateB.seenNullifiers
  });
  assert.equal(second.slips.length, 0);
  assert.equal(second.skipped.length, 2);
  assert.equal(gateB.queue.length, 2);
});

test('plain backups: new ones verify their checksum, old ones without still import', async () => {
  const withChecksum = await serializeQueueBackupWithChecksum(
    [slip(1)], ['8:1'], '2026-12-25T04:00:00.000Z');
  const parsed = await parseAnyQueueBackup(withChecksum);
  assert.equal(parsed.encrypted, false);
  assert.equal(parsed.checksumVerified, true);
  assert.equal(parsed.slips.length, 1);
  // The sync legacy parser ignores the additive checksum field.
  assert.equal(parseQueueBackup(withChecksum).slips.length, 1);
  const tampered = JSON.parse(withChecksum);
  tampered.slips[0].amountStroops = '9000000';
  await assert.rejects(
    () => parseAnyQueueBackup(JSON.stringify(tampered)), /checksum does not match/);
  // A backup written before checksums existed: exact old shape, no field.
  const legacy = JSON.stringify({
    kind: 'fareline-gate-queue-backup',
    exportedAt: '2026-12-20T04:00:00.000Z',
    slips: [slip(5)],
    seenNullifiers: ['8:5']
  });
  const legacyParsed = await parseAnyQueueBackup(legacy);
  assert.equal(legacyParsed.encrypted, false);
  assert.equal(legacyParsed.checksumVerified, false);
  assert.deepEqual(legacyParsed.slips.map((s) => s.nonce), [5]);
  // Anti-duplicate rules are identical on the legacy path.
  const legacyAgain = await parseAnyQueueBackup(legacy, { queue: legacyParsed.slips });
  assert.equal(legacyAgain.slips.length, 0);
  assert.equal(legacyAgain.skipped.length, 1);
});

test('encryptQueueBackup envelope matches the serialized form', async () => {
  const envelope = await encryptQueueBackup([slip(9)], [], PASSPHRASE, '2026-12-25T04:00:00.000Z');
  const parsed = await parseAnyQueueBackup(JSON.stringify(envelope), { passphrase: PASSPHRASE });
  assert.deepEqual(parsed.slips.map((s) => s.nonce), [9]);
});
