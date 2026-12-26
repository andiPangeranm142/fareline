import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_BATCH, chunkSlips, isolateChunk, planSettlement } from '../src/batch-plan.js';

const slip = (nonce, gateId = 101, amountStroops = '5000000') => ({
  passId: 8, routeId: 1, gateId, zone: 1, amountStroops, nonce, expiry: 1999999999, signature: 'x'
});

test('queue larger than MAX_BATCH chunks at the vault limit of 32', () => {
  const queue = Array.from({ length: 40 }, (_, i) => slip(i + 1));
  const chunks = chunkSlips(queue);
  assert.equal(MAX_BATCH, 32);
  assert.deepEqual(chunks.map((c) => c.length), [32, 8]);
});

test('clean chunk settles as one atomic batch with one simulation', async () => {
  let simulations = 0;
  const chunk = [slip(1), slip(2), slip(3)];
  const result = await isolateChunk(chunk, async () => { simulations += 1; });
  assert.equal(simulations, 1);
  assert.deepEqual(result.good, chunk);
  assert.deepEqual(result.quarantined, []);
});

test('poison slip number 4 is quarantined and the other 9 stay settleable', async () => {
  const chunk = Array.from({ length: 10 }, (_, i) => slip(i + 1));
  const simulate = async (batch) => {
    if (batch.some((s) => s.nonce === 4)) throw new Error('Nullifier already used: replay rejected on chain.');
  };
  const result = await isolateChunk(chunk, simulate);
  assert.deepEqual(result.good.map((s) => s.nonce), [1, 2, 3, 5, 6, 7, 8, 9, 10]);
  assert.equal(result.quarantined.length, 1);
  assert.equal(result.quarantined[0].slip.nonce, 4);
  assert.match(result.quarantined[0].reason, /Nullifier/);
});

test('cumulative cap failure quarantines only the slip crossing the cap', async () => {
  const chunk = [slip(1), slip(2), slip(3)];
  const simulate = async (batch) => {
    const total = batch.reduce((sum, s) => sum + BigInt(s.amountStroops), 0n);
    if (total > 10000000n) throw new Error('Cap exceeded: this slip would pass the locked total cap.');
  };
  const result = await isolateChunk(chunk, simulate);
  assert.deepEqual(result.good.map((s) => s.nonce), [1, 2]);
  assert.deepEqual(result.quarantined.map((q) => q.slip.nonce), [3]);
});

test('planSettlement only considers the selected gate and keeps batches within 32', async () => {
  const queue = [
    ...Array.from({ length: 35 }, (_, i) => slip(i + 1, 101)),
    slip(900, 102)
  ];
  const plan = await planSettlement(queue, 101, async () => {});
  assert.equal(plan.considered, 35);
  assert.deepEqual(plan.batches.map((b) => b.length), [32, 3]);
  assert.deepEqual(plan.quarantined, []);
});
