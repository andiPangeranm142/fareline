// TTL and settlement-window policy for the deployed vault.
//
// Deployed facts (contracts/fare-vault/src/lib.rs): on write, persistent
// entries extend to 500,000 ledgers only when remaining TTL is below the
// 100,000 ledger threshold. A new testnet persistent entry starts at the
// network minimum of 120,960 ledgers (about 7 days), so a fresh 7 day pass
// plus its 7 day settlement grace is NOT covered until a keeper extends
// the footprint or a later write crosses the threshold. Measured live
// 29 Dec 2026: pass 24 had 89,775 ledgers left while its settlement
// deadline needed about 210,000. The keeper script
// (app/scripts/ttl-keeper.mjs) reads liveUntilLedgerSeq from RPC and can
// submit ExtendFootprintTTL before entries archive; anyone may pay.

export const TTL_EXTEND_TO_LEDGERS = 500_000;
export const TTL_THRESHOLD_LEDGERS = 100_000;
export const TESTNET_MIN_PERSISTENT_TTL_LEDGERS = 120_960;
export const NOMINAL_LEDGER_SECONDS = 5;
export const SETTLE_GRACE_SECONDS = 7 * 24 * 60 * 60;
export const CONTRACT_MAX_PASS_SECONDS = 90 * 24 * 60 * 60;

export function ttlWindowSeconds(ledgers = TTL_EXTEND_TO_LEDGERS, ledgerSeconds = NOMINAL_LEDGER_SECONDS) {
  return ledgers * ledgerSeconds;
}

/**
 * Latest pass expiry that stays inside one TTL extension window including
 * the full settlement grace, measured from the last write that touched the
 * pass entry. A safety margin is subtracted because ledger close times vary.
 */
export function safePassExpirySeconds({
  lastTouchedAt,
  ledgers = TTL_EXTEND_TO_LEDGERS,
  ledgerSeconds = NOMINAL_LEDGER_SECONDS,
  graceSeconds = SETTLE_GRACE_SECONDS,
  safetyMarginSeconds = 24 * 60 * 60
} = {}) {
  const touched = Number(lastTouchedAt);
  if (!Number.isFinite(touched)) throw new Error('lastTouchedAt must be a unix timestamp.');
  return touched + ttlWindowSeconds(ledgers, ledgerSeconds) - graceSeconds - safetyMarginSeconds;
}

export function passExpiryWithinTtl({ openedAt, expiry, ...rest } = {}) {
  return Number(expiry) <= safePassExpirySeconds({ lastTouchedAt: openedAt, ...rest });
}

/**
 * Monitoring status for one persistent entry.
 * liveUntilLedgerSeq and latestLedger come from Soroban RPC getLedgerEntries
 * and getLatestLedger. neededUntilLedger is the ledger by which settlement
 * must still be possible (pass expiry plus grace, converted by the caller).
 */
export function ttlStatus({ liveUntilLedgerSeq, latestLedger, neededUntilLedger } = {}) {
  const liveUntil = Number(liveUntilLedgerSeq);
  const latest = Number(latestLedger);
  const needed = Number(neededUntilLedger);
  if (![liveUntil, latest, needed].every(Number.isFinite)) {
    throw new Error('ttlStatus needs liveUntilLedgerSeq, latestLedger and neededUntilLedger.');
  }
  const remaining = liveUntil - latest;
  if (remaining < 0) {
    return { status: 'archived', remainingLedgers: remaining, refreshDue: true,
      detail: 'Entry is archived. Restore the footprint before settlement or refund.' };
  }
  if (liveUntil < needed) {
    return { status: 'refresh-required', remainingLedgers: remaining, refreshDue: true,
      detail: 'Entry archives before pass expiry plus settlement grace. Extend footprint TTL now.' };
  }
  if (remaining <= TTL_THRESHOLD_LEDGERS) {
    return { status: 'refresh-due', remainingLedgers: remaining, refreshDue: true,
      detail: 'Entry is inside the vault TTL threshold. Refresh on the next keeper run.' };
  }
  return { status: 'healthy', remainingLedgers: remaining, refreshDue: false,
    detail: 'Entry stays live past pass expiry plus settlement grace.' };
}

/** Ledger estimate for a unix timestamp, from a known ledger/time anchor. */
export function ledgerAtTimestamp({ timestamp, anchorLedger, anchorTimestamp, ledgerSeconds = NOMINAL_LEDGER_SECONDS }) {
  return Math.ceil(Number(anchorLedger) + (Number(timestamp) - Number(anchorTimestamp)) / ledgerSeconds);
}

export function settlementDeadlineSeconds(slipExpiry) {
  return Number(slipExpiry) + SETTLE_GRACE_SECONDS;
}
