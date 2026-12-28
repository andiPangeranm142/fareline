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

// ---------------------------------------------------------------------------
// Reproducible multi-gate race scenarios.
//
// simulateMultiGateRace above is the single-shape calculator the Pilot
// screen uses. The scenario engine below varies gate count, fare per gate,
// settlement order and sync behaviour, and keeps accepted, collectible and
// uncollectible separate per gate and in total. It models the same local
// rule verifySlipOffline enforces at one gate: known settled plus this
// gate's own queue plus the new slip must stay within both the locked
// balance and the total cap, that is within min(locked, totalCap). A gate
// therefore rejects locally once its own queue reaches the ceiling, but no
// offline gate can see another gate's queue.
//
// Sync is modelled honestly. A registry sync without settlement changes
// nothing, because the settled total on chain has not moved and other
// gates' queues are still invisible. Only settle-and-sync between rounds
// raises the known settled total every gate checks against, and even then
// the remaining headroom can be raced again by every gate that goes back
// offline. Settlement is slip by slip and slips are indivisible: a slip
// larger than the remaining ceiling is uncollectible, and a later smaller
// slip may still fit. The pass starts fresh, with nothing settled.
//
// All arithmetic is in integer stroop units (1e-7) so totals are exact.
// Invariant, asserted on every run: payout <= min(locked, totalCap), and
// collectible + uncollectible = accepted, per gate and in total.

const UNITS_PER_USDC = 10_000_000;

function toUnits(name, value, { allowZero = false } = {}) {
  const n = allowZero ? nonNegative(name, value) : positive(name, value);
  const units = Math.round(n * UNITS_PER_USDC);
  if (n > 0 && units === 0) throw new Error(`${name} is below one stroop.`);
  return units;
}

function fromUnits(units) {
  return units / UNITS_PER_USDC;
}

const SYNC_MODES = ['none', 'registry-only', 'settle-and-sync'];
const ORDER_MODES = ['forward', 'reverse', 'round-robin'];

/**
 * One deterministic race scenario.
 *
 * gates: [{ gateId?, fare?, slips? | attemptsByRound? }]. fare falls back
 * to the top-level fare. attemptsByRound splits attempts across rounds so
 * sync between rounds can be modelled; slips is shorthand for one round.
 * settlementOrder: 'forward' (gate by gate in listed order), 'reverse',
 * 'round-robin' (one slip per gate in turn), or an explicit array of
 * gateIds settled gate by gate in that order.
 * syncBetweenRounds: 'none', 'registry-only' or 'settle-and-sync'.
 */
export function simulateMultiGateRaceScenario({
  locked,
  totalCap,
  fare,
  gates,
  settlementOrder = 'forward',
  syncBetweenRounds = 'none'
}) {
  const lockedUnits = toUnits('locked', locked, { allowZero: true });
  const capUnits = toUnits('totalCap', totalCap, { allowZero: true });
  const ceilingUnits = Math.min(lockedUnits, capUnits);
  if (!Array.isArray(gates) || gates.length === 0) {
    throw new Error('gates must be a non-empty array.');
  }
  if (!SYNC_MODES.includes(syncBetweenRounds)) {
    throw new Error(`syncBetweenRounds must be one of ${SYNC_MODES.join(', ')}.`);
  }

  const state = gates.map((gate, index) => {
    const gateId = gate.gateId ?? index + 1;
    const fareUnits = toUnits(`fare for gate ${gateId}`, gate.fare ?? fare);
    let attemptsByRound;
    if (gate.attemptsByRound !== undefined) {
      if (!Array.isArray(gate.attemptsByRound) || gate.attemptsByRound.length === 0) {
        throw new Error(`attemptsByRound for gate ${gateId} must be a non-empty array.`);
      }
      attemptsByRound = gate.attemptsByRound.map((count) => {
        const n = Number(count);
        if (!Number.isSafeInteger(n) || n < 0) {
          throw new Error(`attemptsByRound for gate ${gateId} must hold whole numbers, none negative.`);
        }
        return n;
      });
    } else {
      const slips = Number(gate.slips);
      if (!Number.isSafeInteger(slips) || slips < 0) {
        throw new Error(`slips for gate ${gateId} must be a whole number, not negative.`);
      }
      attemptsByRound = [slips];
    }
    return {
      gateId,
      fareUnits,
      attemptsByRound,
      queueUnits: [],
      attemptedSlips: 0,
      acceptedSlips: 0,
      rejectedLocallySlips: 0,
      acceptedUnits: 0,
      collectibleSlips: 0,
      collectibleUnits: 0,
      uncollectibleSlips: 0,
      uncollectibleUnits: 0
    };
  });
  if (new Set(state.map((gate) => gate.gateId)).size !== state.length) {
    throw new Error('gateIds must be unique.');
  }
  const byGateId = new Map(state.map((gate) => [gate.gateId, gate]));

  let orderLabel;
  let orderedGates;
  if (Array.isArray(settlementOrder)) {
    orderLabel = 'explicit';
    if (settlementOrder.length !== state.length
      || new Set(settlementOrder).size !== state.length
      || settlementOrder.some((gateId) => !byGateId.has(gateId))) {
      throw new Error('settlementOrder array must list every gateId exactly once.');
    }
    orderedGates = settlementOrder.map((gateId) => byGateId.get(gateId));
  } else if (ORDER_MODES.includes(settlementOrder)) {
    orderLabel = settlementOrder;
    orderedGates = settlementOrder === 'reverse' ? [...state].reverse() : [...state];
  } else {
    throw new Error(`settlementOrder must be one of ${ORDER_MODES.join(', ')} or an array of gateIds.`);
  }

  let payoutUnits = 0;
  const settleQueued = () => {
    const sequence = [];
    if (orderLabel === 'round-robin') {
      const longest = Math.max(0, ...state.map((gate) => gate.queueUnits.length));
      for (let i = 0; i < longest; i += 1) {
        for (const gate of orderedGates) {
          if (i < gate.queueUnits.length) sequence.push(gate);
        }
      }
    } else {
      for (const gate of orderedGates) {
        for (let i = 0; i < gate.queueUnits.length; i += 1) sequence.push(gate);
      }
    }
    for (const gate of sequence) {
      if (gate.fareUnits <= ceilingUnits - payoutUnits) {
        payoutUnits += gate.fareUnits;
        gate.collectibleSlips += 1;
        gate.collectibleUnits += gate.fareUnits;
      } else {
        gate.uncollectibleSlips += 1;
        gate.uncollectibleUnits += gate.fareUnits;
      }
    }
    for (const gate of state) gate.queueUnits = [];
  };

  const rounds = Math.max(...state.map((gate) => gate.attemptsByRound.length));
  for (let round = 0; round < rounds; round += 1) {
    // Gates only learn a settled total above zero when a settlement wave
    // actually happened and they synced after it.
    const knownSettledUnits = syncBetweenRounds === 'settle-and-sync' ? payoutUnits : 0;
    for (const gate of state) {
      const attempts = gate.attemptsByRound[round] ?? 0;
      const ownQueuedUnits = gate.queueUnits.reduce((sum, units) => sum + units, 0);
      let queuedUnits = ownQueuedUnits;
      for (let i = 0; i < attempts; i += 1) {
        gate.attemptedSlips += 1;
        if (knownSettledUnits + queuedUnits + gate.fareUnits <= ceilingUnits) {
          gate.acceptedSlips += 1;
          gate.acceptedUnits += gate.fareUnits;
          gate.queueUnits.push(gate.fareUnits);
          queuedUnits += gate.fareUnits;
        } else {
          gate.rejectedLocallySlips += 1;
        }
      }
    }
    const lastRound = round === rounds - 1;
    if (!lastRound && syncBetweenRounds === 'settle-and-sync') settleQueued();
  }
  settleQueued();

  const rows = state.map((gate) => ({
    gate: gate.gateId,
    fare: fromUnits(gate.fareUnits),
    attemptedSlips: gate.attemptedSlips,
    acceptedSlips: gate.acceptedSlips,
    rejectedLocallySlips: gate.rejectedLocallySlips,
    accepted: fromUnits(gate.acceptedUnits),
    collectibleSlips: gate.collectibleSlips,
    collectible: fromUnits(gate.collectibleUnits),
    uncollectibleSlips: gate.uncollectibleSlips,
    uncollectible: fromUnits(gate.uncollectibleUnits)
  }));
  const sum = (field) => state.reduce((total, gate) => total + gate[field], 0);
  const acceptedUnits = sum('acceptedUnits');
  const collectibleUnits = sum('collectibleUnits');
  const uncollectibleUnits = sum('uncollectibleUnits');
  if (payoutUnits !== collectibleUnits
    || payoutUnits > ceilingUnits
    || collectibleUnits + uncollectibleUnits !== acceptedUnits) {
    throw new Error('Multi-gate race invariant violated.');
  }

  return {
    locked: fromUnits(lockedUnits),
    totalCap: fromUnits(capUnits),
    ceiling: fromUnits(ceilingUnits),
    settlementOrder: orderLabel,
    settlementGateOrder: orderedGates.map((gate) => gate.gateId),
    syncBetweenRounds,
    rounds,
    attemptedSlips: sum('attemptedSlips'),
    acceptedSlips: sum('acceptedSlips'),
    rejectedLocallySlips: sum('rejectedLocallySlips'),
    accepted: fromUnits(acceptedUnits),
    collectible: fromUnits(collectibleUnits),
    uncollectible: fromUnits(uncollectibleUnits),
    payout: fromUnits(payoutUnits),
    gatesFullyPaid: state.filter(
      (gate) => gate.acceptedSlips > 0 && gate.uncollectibleUnits === 0
    ).length,
    gatesWithLoss: state.filter((gate) => gate.uncollectibleUnits > 0).length,
    invariant: {
      payoutWithinCeiling: payoutUnits <= ceilingUnits,
      payout: fromUnits(payoutUnits),
      ceiling: fromUnits(ceilingUnits),
      collectiblePlusUncollectibleEqualsAccepted:
        collectibleUnits + uncollectibleUnits === acceptedUnits
    },
    rows
  };
}

function uniformGates(count, shape) {
  return Array.from({ length: count }, (_, index) => ({ gateId: 101 + index, ...shape }));
}

/**
 * The fixed scenario catalogue scripts/multi-gate-race.mjs measures with
 * real signed slips. Fresh objects on every call so callers cannot mutate
 * the catalogue. Every pass locks 5 against a 5 cap unless the scenario
 * is the one varying locked against cap.
 */
export function multiGateRaceScenarios() {
  return [
    {
      id: 'baseline-5-gates-forward-no-sync',
      description: 'Five offline gates, four slips each, settle in gate order.',
      locked: 5, totalCap: 5, fare: 0.5,
      gates: uniformGates(5, { slips: 4 }),
      settlementOrder: 'forward', syncBetweenRounds: 'none'
    },
    {
      id: 'two-gates',
      description: 'Two offline gates, four slips each. Accepted value stays inside the ceiling.',
      locked: 5, totalCap: 5, fare: 0.5,
      gates: uniformGates(2, { slips: 4 }),
      settlementOrder: 'forward', syncBetweenRounds: 'none'
    },
    {
      id: 'ten-gates',
      description: 'Ten offline gates, four slips each. The loss grows with gate count.',
      locked: 5, totalCap: 5, fare: 0.5,
      gates: uniformGates(10, { slips: 4 }),
      settlementOrder: 'forward', syncBetweenRounds: 'none'
    },
    {
      id: 'low-fare-0.10',
      description: 'Five gates, four slips each at a 0.10 fare.',
      locked: 5, totalCap: 5, fare: 0.1,
      gates: uniformGates(5, { slips: 4 }),
      settlementOrder: 'forward', syncBetweenRounds: 'none'
    },
    {
      id: 'high-fare-2.00-local-cap',
      description: 'Five gates, four attempts each at a 2.00 fare. Each gate rejects locally past its own ceiling, and a 1.00 remainder is stranded because no 2.00 slip fits it.',
      locked: 5, totalCap: 5, fare: 2,
      gates: uniformGates(5, { slips: 4 }),
      settlementOrder: 'forward', syncBetweenRounds: 'none'
    },
    {
      id: 'locked-below-cap',
      description: 'Locked 3 against a cap of 5. The locked balance is the ceiling.',
      locked: 3, totalCap: 5, fare: 0.5,
      gates: uniformGates(5, { slips: 4 }),
      settlementOrder: 'forward', syncBetweenRounds: 'none'
    },
    {
      id: 'cap-below-locked',
      description: 'Locked 10 against a cap of 2. The total cap is the ceiling.',
      locked: 10, totalCap: 2, fare: 0.5,
      gates: uniformGates(5, { slips: 4 }),
      settlementOrder: 'forward', syncBetweenRounds: 'none'
    },
    {
      id: 'reverse-settlement-order',
      description: 'Baseline race, gates settle in reverse order. Totals match the baseline, the loss moves to the first gates.',
      locked: 5, totalCap: 5, fare: 0.5,
      gates: uniformGates(5, { slips: 4 }),
      settlementOrder: 'reverse', syncBetweenRounds: 'none'
    },
    {
      id: 'round-robin-settlement',
      description: 'Baseline race, slips settle one per gate in turn. Totals match the baseline, the loss is spread over every gate.',
      locked: 5, totalCap: 5, fare: 0.5,
      gates: uniformGates(5, { slips: 4 }),
      settlementOrder: 'round-robin', syncBetweenRounds: 'none'
    },
    {
      id: 'uneven-gates-and-fares',
      description: 'Five gates at different fares, three slips each.',
      locked: 5, totalCap: 5,
      gates: [1, 0.5, 0.5, 0.25, 0.25].map((fare, index) => ({
        gateId: 101 + index, fare, slips: 3
      })),
      settlementOrder: 'forward', syncBetweenRounds: 'none'
    },
    {
      id: 'sync-registry-only-no-settlement',
      description: 'Two rounds of two slips per gate, registry sync between rounds, no settlement. The sync alone shrinks nothing.',
      locked: 5, totalCap: 5, fare: 0.5,
      gates: uniformGates(5, { attemptsByRound: [2, 2] }),
      settlementOrder: 'forward', syncBetweenRounds: 'registry-only'
    },
    {
      id: 'settle-and-sync-full-first-wave',
      description: 'Two rounds of two slips per gate, settle and sync between rounds. The first wave fills the ceiling, so every second-round slip is rejected locally.',
      locked: 5, totalCap: 5, fare: 0.5,
      gates: uniformGates(5, { attemptsByRound: [2, 2] }),
      settlementOrder: 'forward', syncBetweenRounds: 'settle-and-sync'
    },
    {
      id: 'settle-and-sync-partial-first-wave',
      description: 'Rounds of one then three slips per gate, settle and sync between rounds. The remaining headroom is raced again, so the loss returns.',
      locked: 5, totalCap: 5, fare: 0.5,
      gates: uniformGates(5, { attemptsByRound: [1, 3] }),
      settlementOrder: 'forward', syncBetweenRounds: 'settle-and-sync'
    }
  ];
}
