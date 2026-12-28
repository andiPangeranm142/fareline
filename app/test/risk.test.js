import test from 'node:test';
import assert from 'node:assert/strict';
import { boundedRisk, recommendedCap, simulateMultiGateRace } from '../src/risk.js';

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
