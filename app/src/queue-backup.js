// Gate queue backup: the accepted-but-unsettled slips are the operator's
// money in transit. They live in local storage, so a dead or lost gate
// phone would strand them. Export writes them to a JSON file the operator
// can keep or move to another device; import validates every slip's shape
// and refuses duplicates instead of trusting the file.
import { nullifierKey, validateSlipShape } from './slip.js';

export const QUEUE_BACKUP_KIND = 'fareline-gate-queue-backup';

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
