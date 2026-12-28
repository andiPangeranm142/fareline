// Gate queue backup: the accepted-but-unsettled slips are the operator's
// money in transit. They live in local storage, so a dead or lost gate
// phone would strand them. Export writes them to a JSON file the operator
// can keep or move to another device; import validates every slip's shape
// and refuses duplicates instead of trusting the file.
//
// Two file shapes import through parseAnyQueueBackup:
// - Plain (QUEUE_BACKUP_KIND): readable by anyone holding the file. New
//   plain exports carry a SHA-256 checksum that import verifies; older
//   plain backups without one still import, reported as unverified, so a
//   backup made before checksums existed is never stranded.
// - Encrypted (ENCRYPTED_QUEUE_BACKUP_KIND): the plain backup sealed with
//   a passphrase (PBKDF2 + AES-GCM, see keystore.js; a short PIN is
//   refused because the file leaves the device). It carries two checksums:
//   an outer SHA-256 of the ciphertext bytes, so a truncated or corrupted
//   file is named as corrupt before any passphrase is tried, and an inner
//   SHA-256 of the backup itself inside the encryption, verified after
//   decryption. AES-GCM already authenticates the ciphertext; the inner
//   checksum also binds the decrypted backup to what was exported.
// Either way a failed checksum, a wrong passphrase, or a missing field
// imports nothing: recovery fails loudly instead of half-merging a queue.
import { nullifierKey, validateSlipShape } from './slip.js';
import { decryptWithPassphrase, encryptWithPassphrase } from './keystore.js';

export const QUEUE_BACKUP_KIND = 'fareline-gate-queue-backup';
export const ENCRYPTED_QUEUE_BACKUP_KIND = 'fareline-gate-queue-backup-encrypted';

const NOT_A_BACKUP =
  'That file is not a FareLine queue backup. Choose the JSON file exported from the Gate stop.';
const CHECKSUM_PATTERN = /^sha256:[0-9a-f]{64}$/;

export function buildQueueBackup(queue, seenNullifiers = [], exportedAt = new Date().toISOString()) {
  const slips = (queue ?? []).map((slip) => {
    const clean = validateSlipShape(slip);
    const acceptedAt = typeof slip.acceptedAt === 'string' && !Number.isNaN(Date.parse(slip.acceptedAt))
      ? slip.acceptedAt
      : null;
    return acceptedAt ? { ...clean, acceptedAt } : clean;
  });
  return {
    kind: QUEUE_BACKUP_KIND,
    exportedAt,
    slips,
    seenNullifiers: [...new Set(seenNullifiers ?? [])]
  };
}

export function serializeQueueBackup(queue, seenNullifiers = [], exportedAt) {
  return JSON.stringify(buildQueueBackup(queue, seenNullifiers, exportedAt), null, 2) + '\n';
}

/**
 * Parse and validate a backup file against what this gate already holds.
 * Returns the slips that are safe to add plus a per-slip skip report.
 * A slip is skipped, never silently merged, when it is malformed, already
 * queued here, already accepted here before (seen nullifier), or repeated
 * inside the file itself. Signature and cap checks still happen at
 * settlement in the vault, and the gate re-verifies on import when the
 * pass registry is synced (see main.js).
 */
export function parseQueueBackup(text, { queue = [], seenNullifiers = [] } = {}) {
  let parsed;
  try {
    parsed = JSON.parse(String(text));
  } catch {
    throw new Error('That file is not a FareLine queue backup. Choose the JSON file exported from the Gate stop.');
  }
  if (!parsed || typeof parsed !== 'object' || parsed.kind !== QUEUE_BACKUP_KIND || !Array.isArray(parsed.slips)) {
    throw new Error('That file is not a FareLine queue backup. Choose the JSON file exported from the Gate stop.');
  }
  if (parsed.slips.length > 1000) {
    throw new Error('That backup holds more than 1000 slips. Split it before importing.');
  }
  const alreadyQueued = new Set((queue ?? []).map(nullifierKey));
  const seen = new Set(seenNullifiers ?? []);
  const inFile = new Set();
  const slips = [];
  const skipped = [];
  parsed.slips.forEach((raw, index) => {
    let slip;
    try {
      slip = validateSlipShape(raw);
    } catch (error) {
      skipped.push({ index, reason: error.message });
      return;
    }
    const key = nullifierKey(slip);
    if (inFile.has(key)) {
      skipped.push({ index, reason: `Pass ${slip.passId} nonce ${slip.nonce} appears twice in the file.` });
      return;
    }
    inFile.add(key);
    if (alreadyQueued.has(key)) {
      skipped.push({ index, reason: `Pass ${slip.passId} nonce ${slip.nonce} is already in this gate queue.` });
      return;
    }
    if (seen.has(key)) {
      skipped.push({ index, reason: `Pass ${slip.passId} nonce ${slip.nonce} was already accepted at this gate before.` });
      return;
    }
    const acceptedAt = typeof raw.acceptedAt === 'string' && !Number.isNaN(Date.parse(raw.acceptedAt))
      ? raw.acceptedAt
      : null;
    slips.push(acceptedAt ? { ...slip, acceptedAt } : slip);
  });
  const importedSeen = Array.isArray(parsed.seenNullifiers)
    ? parsed.seenNullifiers.filter((k) => typeof k === 'string' && /^\d+:\d+$/.test(k))
    : [];
  return { slips, skipped, seenNullifiers: importedSeen, exportedAt: parsed.exportedAt ?? null };
}

// Stable JSON with sorted keys, so a checksum survives a file being
// re-saved with its fields in a different order.
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.keys(value).sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export async function sha256Hex(data, subtle) {
  const api = subtle ?? globalThis.crypto?.subtle;
  if (!api) throw new Error('WebCrypto is not available in this browser, so backup checksums cannot run here.');
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const digest = await api.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function checksumOf(value, subtle) {
  return `sha256:${await sha256Hex(canonicalJson(value), subtle)}`;
}

/**
 * Plain export with a checksum. The checksum field is additive: an older
 * app importing this file ignores it and still reads the slips.
 */
export async function serializeQueueBackupWithChecksum(queue, seenNullifiers = [], exportedAt, subtle) {
  const backup = buildQueueBackup(queue, seenNullifiers, exportedAt);
  const checksum = await checksumOf(backup, subtle);
  return JSON.stringify({ ...backup, checksum }, null, 2) + '\n';
}

/**
 * Seal the queue backup under a passphrase. The envelope keeps only the
 * export time and slip count readable, so the operator can tell backups
 * apart without opening them; both are cross-checked after decryption.
 */
export async function encryptQueueBackup(queue, seenNullifiers = [], passphrase, exportedAt, subtle) {
  const backup = buildQueueBackup(queue, seenNullifiers, exportedAt);
  const payload = { backup, checksum: await checksumOf(backup, subtle) };
  const sealed = await encryptWithPassphrase(payload, passphrase, subtle);
  const checksum = `sha256:${await sha256Hex(Buffer.from(sealed.ciphertext, 'base64'), subtle)}`;
  return {
    kind: ENCRYPTED_QUEUE_BACKUP_KIND,
    exportedAt: backup.exportedAt,
    slipCount: backup.slips.length,
    ...sealed,
    checksum
  };
}

export async function serializeEncryptedQueueBackup(queue, seenNullifiers = [], passphrase, exportedAt, subtle) {
  const envelope = await encryptQueueBackup(queue, seenNullifiers, passphrase, exportedAt, subtle);
  return JSON.stringify(envelope, null, 2) + '\n';
}

async function parseEncryptedQueueBackup(envelope, { queue, seenNullifiers, passphrase, subtle }) {
  const missing = ['salt', 'iv', 'ciphertext', 'checksum']
    .filter((field) => typeof envelope[field] !== 'string' || !envelope[field]);
  if (envelope.v !== 1) missing.push('version');
  if (!Number.isInteger(envelope.slipCount) || envelope.slipCount < 0) missing.push('slip count');
  if (missing.length) {
    throw new Error(
      `That encrypted backup is missing its ${missing.join(', ')}, so the file is incomplete or damaged. ` +
      'Nothing was imported. Export a fresh backup from the gate that holds the queue.');
  }
  if (!CHECKSUM_PATTERN.test(envelope.checksum)) {
    throw new Error('That encrypted backup has a damaged checksum. Nothing was imported.');
  }
  const actual = `sha256:${await sha256Hex(Buffer.from(envelope.ciphertext, 'base64'), subtle)}`;
  if (actual !== envelope.checksum) {
    throw new Error(
      'Backup checksum does not match: the file is corrupt or was changed after export. ' +
      'Nothing was imported. Use another copy of the backup, or export it again.');
  }
  if (!passphrase) {
    throw new Error(
      'That backup is encrypted. Enter the backup passphrase above, then choose the file again. ' +
      'There is no reset if the passphrase is lost.');
  }
  const payload = await decryptWithPassphrase(envelope, passphrase, subtle);
  if (!payload.backup || typeof payload.backup !== 'object' || typeof payload.checksum !== 'string') {
    throw new Error('That encrypted backup opened but its contents are damaged. Nothing was imported.');
  }
  if (await checksumOf(payload.backup, subtle) !== payload.checksum) {
    throw new Error(
      'Backup checksum does not match inside the encryption: the contents were changed after export. ' +
      'Nothing was imported.');
  }
  if (!Array.isArray(payload.backup.slips) || payload.backup.slips.length !== envelope.slipCount) {
    throw new Error('That encrypted backup does not hold the slip count it claims. Nothing was imported.');
  }
  if (envelope.exportedAt !== payload.backup.exportedAt) {
    throw new Error('That encrypted backup does not match the export time it claims. Nothing was imported.');
  }
  const parsed = parseQueueBackup(JSON.stringify(payload.backup), { queue, seenNullifiers });
  return { ...parsed, encrypted: true, checksumVerified: true };
}

/**
 * Import entry point for every backup shape. Plain backups from before
 * checksums existed import with checksumVerified false; anything carrying
 * a checksum must match it, and encrypted backups must also open with the
 * passphrase. Duplicate slips are skipped and reported exactly as in
 * parseQueueBackup, whichever shape the file was.
 */
export async function parseAnyQueueBackup(text, { queue = [], seenNullifiers = [], passphrase, subtle } = {}) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('That backup file is empty. Choose the JSON file exported from the Gate stop.');
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${NOT_A_BACKUP} The file may also be incomplete or corrupt.`);
  }
  if (!parsed || typeof parsed !== 'object') throw new Error(NOT_A_BACKUP);
  if (parsed.kind === ENCRYPTED_QUEUE_BACKUP_KIND) {
    return parseEncryptedQueueBackup(parsed, { queue, seenNullifiers, passphrase, subtle });
  }
  if (parsed.kind !== QUEUE_BACKUP_KIND || !Array.isArray(parsed.slips)) {
    throw new Error(NOT_A_BACKUP);
  }
  let checksumVerified = false;
  if (parsed.checksum !== undefined) {
    if (typeof parsed.checksum !== 'string' || !CHECKSUM_PATTERN.test(parsed.checksum)) {
      throw new Error('That backup has a damaged checksum. Nothing was imported.');
    }
    const { checksum, ...backup } = parsed;
    if (await checksumOf(backup, subtle) !== checksum) {
      throw new Error(
        'Backup checksum does not match: the file is corrupt or was changed after export. ' +
        'Nothing was imported. Use another copy of the backup, or export it again.');
    }
    checksumVerified = true;
  }
  return { ...parseQueueBackup(text, { queue, seenNullifiers }), encrypted: false, checksumVerified };
}
