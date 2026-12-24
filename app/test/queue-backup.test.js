import assert from 'node:assert/strict';
import test from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { signSlip } from '../src/slip.js';
import { buildQueueBackup, parseQueueBackup, serializeQueueBackup } from '../src/queue-backup.js';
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
