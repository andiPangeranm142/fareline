import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boundedRisk,
  multiGateRaceScenarios,
  recommendedCap,
  simulateMultiGateRace,
  simulateMultiGateRaceScenario
} from '../src/risk.js';

test('bounded risk caps collectible at locked and total cap', () => {
  assert.deepEqual(boundedRisk({ locked: 5, totalCap: 5, accepted: 12.5 }), {
    collectible: 5,
    uncollectible: 7.5,
    settledCeiling: 5
  });
  assert.equal(boundedRisk({ locked: 3, totalCap: 5, accepted: 4 }).uncollectible, 1);
});

test('multi gate race pays first gates and bounds the loss', () => {
  const race = simulateMultiGateRace({
    locked: 5, totalCap: 5, fare: 0.5, gates: 5, slipsPerGate: 4
  });
  assert.equal(race.accepted, 10);
  assert.equal(race.collectible, 5);
  assert.equal(race.uncollectible, 5);
  assert.equal(race.gatesFullyPaid, 2);
  assert.equal(race.gatesWithLoss, 3);
  assert.equal(race.rows[2].collectible, 1);
});

test('lower cap shrinks the race envelope linearly', () => {
  const high = simulateMultiGateRace({ locked: 10, totalCap: 10, fare: 0.5, gates: 4, slipsPerGate: 4 });
  const low = simulateMultiGateRace({ locked: 2, totalCap: 2, fare: 0.5, gates: 4, slipsPerGate: 4 });
  assert.equal(high.uncollectible, 0);
  assert.equal(low.uncollectible, 6);
  assert.equal(low.collectible, 2);
});

test('recommended ceiling keeps worst case inside tolerated loss', () => {
  const policy = recommendedCap({ fare: 0.5, gates: 4, slipsPerGate: 2, toleratedLoss: 1 });
  assert.equal(policy.worstAccepted, 4);
  assert.equal(policy.requiredCeiling, 3);
});

function scenarioById(id) {
  const scenario = multiGateRaceScenarios().find((entry) => entry.id === id);
  assert.ok(scenario, `missing scenario ${id}`);
  return simulateMultiGateRaceScenario(scenario);
}

test('scenario catalogue keeps accepted, collectible and uncollectible separate', () => {
  const scenarios = multiGateRaceScenarios();
  assert.equal(scenarios.length, 13);
  assert.equal(new Set(scenarios.map((scenario) => scenario.id)).size, 13);
  for (const scenario of scenarios) {
    const race = simulateMultiGateRaceScenario(scenario);
    assert.equal(race.collectible + race.uncollectible, race.accepted, scenario.id);
    assert.equal(race.payout, race.collectible, scenario.id);
    assert.ok(race.payout <= Math.min(scenario.locked, scenario.totalCap), scenario.id);
    assert.equal(race.invariant.payoutWithinCeiling, true, scenario.id);
    assert.equal(
      race.rows.reduce((sum, row) => sum + row.accepted, 0), race.accepted, scenario.id);
    assert.equal(
      race.rows.reduce((sum, row) => sum + row.collectible, 0), race.collectible, scenario.id);
    assert.equal(
      race.rows.reduce((sum, row) => sum + row.uncollectible, 0),
      race.uncollectible, scenario.id);
    for (const row of race.rows) {
      assert.equal(row.collectible + row.uncollectible, row.accepted, scenario.id);
    }
  }
});

test('gate count and fare move the loss, ceiling does not move', () => {
  const baseline = scenarioById('baseline-5-gates-forward-no-sync');
  assert.deepEqual(
    [baseline.accepted, baseline.collectible, baseline.uncollectible], [10, 5, 5]);
  const two = scenarioById('two-gates');
  assert.deepEqual([two.accepted, two.collectible, two.uncollectible], [4, 4, 0]);
  const ten = scenarioById('ten-gates');
  assert.deepEqual([ten.accepted, ten.collectible, ten.uncollectible], [20, 5, 15]);
  assert.equal(ten.gatesWithLoss, 8);
  const lowFare = scenarioById('low-fare-0.10');
  assert.deepEqual(
    [lowFare.accepted, lowFare.collectible, lowFare.uncollectible], [2, 2, 0]);
});

test('high fare is rejected locally past the gate ceiling and strands a remainder', () => {
  const race = scenarioById('high-fare-2.00-local-cap');
  assert.equal(race.attemptedSlips, 20);
  assert.equal(race.acceptedSlips, 10);
  assert.equal(race.rejectedLocallySlips, 10);
  assert.deepEqual([race.accepted, race.collectible, race.uncollectible], [20, 4, 16]);
  assert.equal(race.payout, 4);
  assert.equal(race.ceiling, 5);
});

test('ceiling is min(locked, totalCap) in both directions', () => {
  const lockedBelow = scenarioById('locked-below-cap');
  assert.equal(lockedBelow.ceiling, 3);
  assert.deepEqual(
    [lockedBelow.accepted, lockedBelow.collectible, lockedBelow.uncollectible], [10, 3, 7]);
  const capBelow = scenarioById('cap-below-locked');
  assert.equal(capBelow.ceiling, 2);
  assert.deepEqual(
    [capBelow.accepted, capBelow.collectible, capBelow.uncollectible], [10, 2, 8]);
});

test('settlement order redistributes the loss without changing totals', () => {
  const forward = scenarioById('baseline-5-gates-forward-no-sync');
  const reverse = scenarioById('reverse-settlement-order');
  const roundRobin = scenarioById('round-robin-settlement');
  for (const race of [reverse, roundRobin]) {
    assert.deepEqual(
      [race.accepted, race.collectible, race.uncollectible],
      [forward.accepted, forward.collectible, forward.uncollectible]);
  }
  assert.deepEqual(reverse.rows.map((row) => row.collectible), [0, 0, 1, 2, 2]);
  assert.deepEqual(roundRobin.rows.map((row) => row.collectible), [1, 1, 1, 1, 1]);
  assert.equal(roundRobin.gatesFullyPaid, 0);
  assert.equal(roundRobin.gatesWithLoss, 5);
  const explicit = simulateMultiGateRaceScenario({
    locked: 5, totalCap: 5, fare: 0.5,
    gates: [101, 102, 103].map((gateId) => ({ gateId, slips: 4 })),
    settlementOrder: [103, 101, 102]
  });
  assert.deepEqual(explicit.rows.map((row) => row.collectible), [2, 1, 2]);
  assert.deepEqual(explicit.settlementGateOrder, [103, 101, 102]);
});

test('uneven fares settle slip by slip against the remaining ceiling', () => {
  const race = scenarioById('uneven-gates-and-fares');
  assert.deepEqual([race.accepted, race.collectible, race.uncollectible], [7.5, 5, 2.5]);
  assert.deepEqual(race.rows.map((row) => row.collectible), [3, 1.5, 0.5, 0, 0]);
});

test('registry sync without settlement shrinks nothing', () => {
  const race = scenarioById('sync-registry-only-no-settlement');
  assert.deepEqual([race.accepted, race.collectible, race.uncollectible], [10, 5, 5]);
  assert.equal(race.rejectedLocallySlips, 0);
});

test('settle and sync caps acceptance only when the first wave fills the ceiling', () => {
  const full = scenarioById('settle-and-sync-full-first-wave');
  assert.deepEqual([full.accepted, full.collectible, full.uncollectible], [5, 5, 0]);
  assert.equal(full.acceptedSlips, 10);
  assert.equal(full.rejectedLocallySlips, 10);
  const partial = scenarioById('settle-and-sync-partial-first-wave');
  assert.deepEqual(
    [partial.accepted, partial.collectible, partial.uncollectible], [10, 5, 5]);
  assert.deepEqual(partial.rows.map((row) => row.collectible), [2, 1.5, 0.5, 0.5, 0.5]);
});

test('payout invariant holds across a deterministic parameter grid', () => {
  let checked = 0;
  for (const locked of [0, 1.5, 3, 5, 10]) {
    for (const totalCap of [0.5, 2, 5, 7.5]) {
      for (const fare of [0.1, 0.25, 0.5, 2]) {
        for (const gateCount of [1, 2, 5, 9]) {
          for (const settlementOrder of ['forward', 'reverse', 'round-robin']) {
            for (const syncBetweenRounds of ['none', 'registry-only', 'settle-and-sync']) {
              const race = simulateMultiGateRaceScenario({
                locked,
                totalCap,
                fare,
                gates: Array.from({ length: gateCount }, (_, index) => ({
                  gateId: 101 + index,
                  attemptsByRound: [3, 2]
                })),
                settlementOrder,
                syncBetweenRounds
              });
              assert.ok(race.payout <= Math.min(locked, totalCap));
              assert.equal(race.collectible + race.uncollectible, race.accepted);
              assert.equal(race.acceptedSlips + race.rejectedLocallySlips, race.attemptedSlips);
              checked += 1;
            }
          }
        }
      }
    }
  }
  assert.equal(checked, 5 * 4 * 4 * 4 * 3 * 3);
});

test('scenario engine is deterministic and rejects invalid input', () => {
  const input = {
    locked: 5, totalCap: 5, fare: 0.5,
    gates: [{ gateId: 101, attemptsByRound: [2, 2] }, { gateId: 102, slips: 3 }],
    settlementOrder: 'round-robin',
    syncBetweenRounds: 'settle-and-sync'
  };
  assert.deepEqual(
    simulateMultiGateRaceScenario(input), simulateMultiGateRaceScenario(input));
  assert.throws(() => simulateMultiGateRaceScenario({ ...input, gates: [] }));
  assert.throws(() => simulateMultiGateRaceScenario({
    ...input, gates: [{ gateId: 101, slips: -1 }]
  }));
  assert.throws(() => simulateMultiGateRaceScenario({
    ...input, gates: [{ gateId: 101, slips: 1 }, { gateId: 101, slips: 1 }]
  }));
  assert.throws(() => simulateMultiGateRaceScenario({
    ...input, settlementOrder: [101]
  }));
  assert.throws(() => simulateMultiGateRaceScenario({
    ...input, settlementOrder: 'fastest-first'
  }));
  assert.throws(() => simulateMultiGateRaceScenario({
    ...input, syncBetweenRounds: 'telepathy'
  }));
  assert.throws(() => simulateMultiGateRaceScenario({ ...input, fare: 0 }));
});
