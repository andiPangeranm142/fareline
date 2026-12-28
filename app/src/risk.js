// Operator risk arithmetic for the offline multi-gate race.
//
// A slip is bound to one gate, so the race is not the same slip at two
// gates. The race is a passenger signing separate valid slips for several
// gates before any gate syncs or settles. Every gate can accept locally.
// On chain, first settlements win until min(locked, total cap) is reached.
// This module prices that bound. It does not claim to prevent the race.

function positive(name, value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be positive.`);
  return n;
}

function nonNegative(name, value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must not be negative.`);
  return n;
}

export function boundedRisk({ locked, totalCap, accepted }) {
  const lockedValue = nonNegative('locked', locked);
  const capValue = nonNegative('totalCap', totalCap);
  const acceptedValue = nonNegative('accepted', accepted);
  const collectible = Math.min(lockedValue, capValue, acceptedValue);
  return {
    collectible,
    uncollectible: Math.max(0, acceptedValue - Math.min(lockedValue, capValue)),
    settledCeiling: Math.min(lockedValue, capValue)
  };
}

/**
 * Deterministic worst-case race: each offline gate accepts slipsPerGate
 * slips at the fixed fare from one pass, then gates settle in order.
 * Settlement is slip by slip so a gate can be partly paid and partly not.
 */
export function simulateMultiGateRace({
  locked,
  totalCap,
  fare,
  gates,
  slipsPerGate
}) {
  const lockedValue = positive('locked', locked);
  const capValue = positive('totalCap', totalCap);
  const fareValue = positive('fare', fare);
  const gateCount = Math.floor(positive('gates', gates));
  const perGate = Math.floor(positive('slipsPerGate', slipsPerGate));
  const ceiling = Math.min(lockedValue, capValue);
  let remaining = ceiling;
  const rows = [];
  for (let gate = 1; gate <= gateCount; gate += 1) {
    const accepted = fareValue * perGate;
    const collectibleSlips = Math.min(perGate, Math.floor(remaining / fareValue));
    const collectible = collectibleSlips * fareValue;
    remaining -= collectible;
    rows.push({
      gate,
      acceptedSlips: perGate,
      accepted,
      collectibleSlips,
      collectible,
      uncollectibleSlips: perGate - collectibleSlips,
      uncollectible: accepted - collectible
    });
  }
  const accepted = rows.reduce((sum, row) => sum + row.accepted, 0);
  const collectible = rows.reduce((sum, row) => sum + row.collectible, 0);
  return {
    ceiling,
    accepted,
    collectible,
    uncollectible: accepted - collectible,
    gatesFullyPaid: rows.filter((row) => row.uncollectible === 0).length,
    gatesWithLoss: rows.filter((row) => row.uncollectible > 0).length,
    rows
  };
}

/**
 * Operator policy helper. Given a fare, how many offline gates could see
 * this pass before a sync, and the loss the operator tolerates per pass,
 * return the locked ceiling that keeps the worst case inside tolerance
 * when locked funds are at least the cap. This is a policy bound, not a
 * field measurement.
 */
export function recommendedCap({ fare, gates, slipsPerGate, toleratedLoss }) {
  const fareValue = positive('fare', fare);
  const gateCount = Math.floor(positive('gates', gates));
  const perGate = Math.floor(positive('slipsPerGate', slipsPerGate));
  const tolerance = nonNegative('toleratedLoss', toleratedLoss);
  const worstAccepted = fareValue * gateCount * perGate;
  return {
    worstAccepted,
    requiredCeiling: Math.max(fareValue, worstAccepted - tolerance),
    note: 'Keep locked funds at or above the cap, sync before the gate count grows, and settle before pass expiry.'
  };
}
