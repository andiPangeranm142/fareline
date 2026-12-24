// Operator records: per-slip settlement receipts, shift CSV export, sync
// freshness and the vault invariant readout. Pure functions so the test
// suite can pin the exact behaviour the operator screens render.
import { fromStroops } from './slip.js';

/**
 * One receipt per settled slip. The receipt is the operator's local trail:
 * which slip, accepted when at the gate, settled when, in which transaction,
 * on which route and gate by name. The chain remains the source of truth;
 * the explorer link on each receipt is how anyone checks it.
 */
export function buildReceipt(slip, { acceptedAt = null, settledAt, txHash, routeName, gateName }) {
  return {
    passId: Number(slip.passId),
    routeId: Number(slip.routeId),
    routeName: routeName ?? `Route ${slip.routeId}`,
    gateId: Number(slip.gateId),
    gateName: gateName ?? `Gate ${slip.gateId}`,
    zone: Number(slip.zone),
    amountStroops: BigInt(slip.amountStroops).toString(),
    nonce: Number(slip.nonce),
    expiry: Number(slip.expiry),
    acceptedAt: acceptedAt ?? slip.acceptedAt ?? null,
    settledAt,
    txHash
  };
}

export function receiptKey(receipt) {
  return `${receipt.passId}:${receipt.nonce}:${receipt.txHash}`;
}

/** Merge new receipts into the trail without duplicating a settled slip. */
export function mergeReceipts(existing, incoming) {
  const seen = new Set((existing ?? []).map(receiptKey));
  const fresh = [];
  for (const receipt of incoming) {
    if (!seen.has(receiptKey(receipt))) {
      seen.add(receiptKey(receipt));
      fresh.push(receipt);
    }
  }
  return [...fresh, ...(existing ?? [])];
}

const CSV_COLUMNS = [
  ['pass_id', (r) => r.passId],
  ['route_id', (r) => r.routeId],
  ['route_name', (r) => r.routeName],
  ['gate_id', (r) => r.gateId],
  ['gate_name', (r) => r.gateName],
  ['zone', (r) => r.zone],
  ['fare_usdc', (r) => fromStroops(r.amountStroops)],
  ['amount_stroops', (r) => r.amountStroops],
  ['nonce', (r) => r.nonce],
  ['slip_expiry_iso', (r) => new Date(Number(r.expiry) * 1000).toISOString()],
  ['accepted_at_iso', (r) => r.acceptedAt ?? ''],
  ['settled_at_iso', (r) => r.settledAt ?? ''],
  ['tx_hash', (r) => r.txHash]
];

/**
 * Escape one CSV cell. Two separate hazards:
 * 1. Quoting: commas, quotes and newlines in route or gate names must not
 *    break the column structure (RFC 4180 double-quote wrapping).
 * 2. Formula injection: a name starting with =, +, -, @ or a control
 *    character would run as a spreadsheet formula when the operator opens
 *    the shift export, so it is neutralised with a leading apostrophe.
 */
export function csvCell(value) {
  let text = String(value ?? '');
  if (/^[\t\r\n ]*[=+\-@|%]/.test(text) || /^[\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    text = `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

export function receiptsToCsv(receipts) {
  const header = CSV_COLUMNS.map(([name]) => name).join(',');
  const rows = (receipts ?? []).map((receipt) =>
    CSV_COLUMNS.map(([, read]) => csvCell(read(receipt))).join(','));
  return [header, ...rows].join('\r\n') + '\r\n';
}

// A gate registry older than this is flagged stale at the validator. The
// gate still verifies (offline work cannot wait for signal), but the
// operator sees that caps, settled totals and route status may have moved.
export const SYNC_STALE_MS = 15 * 60 * 1000;

export function syncAgeMs(syncedAt, nowMs = Date.now()) {
  if (!syncedAt) return null;
  const then = typeof syncedAt === 'number' ? syncedAt : Date.parse(syncedAt);
  if (!Number.isFinite(then)) return null;
  return Math.max(0, nowMs - then);
}

export function isSyncStale(syncedAt, nowMs = Date.now()) {
  const age = syncAgeMs(syncedAt, nowMs);
  return age === null || age > SYNC_STALE_MS;
}

export function formatSyncAge(syncedAt, nowMs = Date.now()) {
  const age = syncAgeMs(syncedAt, nowMs);
  if (age === null) return 'sync time unknown';
  const seconds = Math.floor(age / 1000);
  if (seconds < 60) return `synced ${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `synced ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `synced ${hours}h ${minutes % 60}m ago`;
  return `synced ${Math.floor(hours / 24)}d ${hours % 24}h ago`;
}

/**
 * The vault invariant, evaluated against live pass state read from chain:
 * settled never exceeds the total cap, and settled plus refunded never
 * exceeds what was locked. Local receipts are a subset (other gates may
 * have settled slips this browser never saw), so they must not exceed the
 * chain settled total either.
 */
export function evaluatePassInvariant(pass, localReceiptsTotalStroops = null) {
  const locked = BigInt(pass.lockedStroops);
  const settled = BigInt(pass.settledStroops);
  const refunded = BigInt(pass.refundedStroops ?? 0);
  const totalCap = BigInt(pass.totalCapStroops);
  const remaining = locked - settled - refunded;
  const checks = [
    {
      label: 'Settled within total cap',
      ok: settled <= totalCap,
      detail: `Settled ${fromStroops(settled)} of ${fromStroops(totalCap)} total cap.`
    },
    {
      label: 'Settled plus refunded within locked',
      ok: settled + refunded <= locked,
      detail: `Settled ${fromStroops(settled)} plus refunded ${fromStroops(refunded)} of ${fromStroops(locked)} locked.`
    },
    {
      label: 'Remaining locked balance is not negative',
      ok: remaining >= 0n,
      detail: `Remaining ${fromStroops(remaining)} still backing unsettled slips.`
    },
    {
      label: 'Total cap within locked balance',
      ok: totalCap <= locked,
      detail: `Total cap ${fromStroops(totalCap)}, locked ${fromStroops(locked)}.`
    }
  ];
  if (localReceiptsTotalStroops !== null && localReceiptsTotalStroops !== undefined) {
    const local = BigInt(localReceiptsTotalStroops);
    checks.push({
      label: 'Local receipts do not exceed chain settled',
      ok: local <= settled,
      detail: `This browser holds receipts for ${fromStroops(local)}; chain settled is ${fromStroops(settled)}. Receipts are a subset when other gates settled slips.`
    });
  }
  return {
    ok: checks.every((c) => c.ok),
    checks,
    lockedStroops: locked.toString(),
    settledStroops: settled.toString(),
    refundedStroops: refunded.toString(),
    totalCapStroops: totalCap.toString(),
    remainingStroops: remaining.toString()
  };
}

/**
 * What a synced pass can still honour, from the registry figures the gate
 * read from chain plus the slips already queued on this device. Returns
 * null when the synced record lacks the figures, so the screen can say
 * the data is unavailable instead of inventing a number. Remaining locked
 * and remaining cap are floored at zero for display; the vault enforces
 * the real bound at settlement.
 */
export function passHeadroom(pass, queue = []) {
  if (!pass || pass.lockedStroops === undefined || pass.totalCapStroops === undefined
    || pass.settledStroops === undefined) {
    return null;
  }
  const locked = BigInt(pass.lockedStroops);
  const settled = BigInt(pass.settledStroops);
  const refunded = BigInt(pass.refundedStroops ?? 0);
  const totalCap = BigInt(pass.totalCapStroops);
  const queued = (queue ?? [])
    .filter((s) => String(s.passId) === String(pass.id))
    .reduce((sum, s) => sum + BigInt(s.amountStroops), 0n);
  const floor0 = (v) => (v < 0n ? 0n : v);
  return {
    lockedStroops: locked.toString(),
    settledStroops: settled.toString(),
    refundedStroops: refunded.toString(),
    queuedStroops: queued.toString(),
    totalCapStroops: totalCap.toString(),
    capPerSlipStroops: pass.capPerSlipStroops !== undefined
      ? BigInt(pass.capPerSlipStroops).toString() : null,
    remainingLockedStroops: floor0(locked - settled - refunded - queued).toString(),
    remainingCapStroops: floor0(totalCap - settled - queued).toString()
  };
}

export const INVARIANT_STATEMENT =
  'Invariant: for every pass, settled never exceeds the total cap, and settled plus refunded never exceeds the locked balance. The vault enforces both on every settlement, so a gate can never collect more than the passenger locked.';
