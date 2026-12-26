// Gate-side batch planning. The vault batch stays atomic by design: one bad
// slip rejects the whole transaction and consumes no nullifiers. That is the
// right contract behaviour, so the gate isolates bad slips before submitting
// instead of weakening the contract into per-slip partial settlement.
//
// MAX_BATCH mirrors the vault constant (contracts/fare-vault/src/lib.rs).
export const MAX_BATCH = 32;

export function chunkSlips(slips, maxBatch = MAX_BATCH) {
  if (!Number.isInteger(maxBatch) || maxBatch < 1) throw new Error('maxBatch must be a positive integer.');
  const chunks = [];
  for (let i = 0; i < slips.length; i += maxBatch) chunks.push(slips.slice(i, i + maxBatch));
  return chunks;
}

// simulateBatch(slips) resolves when the vault simulation accepts the batch
// and throws with the vault reason when it rejects. Simulation costs no fee
// and changes no state, so it is the safe preflight for isolation.
//
// Fast path: the whole chunk simulates clean, settle it as one atomic batch.
// Slow path: greedy first-settle-wins isolation. Each slip is simulated
// together with the slips already accepted into the good set, so cumulative
// cap failures quarantine the slip that crosses the cap, not the whole queue.
export async function isolateChunk(chunk, simulateBatch) {
  try {
    await simulateBatch(chunk);
    return { good: [...chunk], quarantined: [] };
  } catch {
    const good = [];
    const quarantined = [];
    for (const slip of chunk) {
      try {
        await simulateBatch([...good, slip]);
        good.push(slip);
      } catch (error) {
        quarantined.push({ slip, reason: error?.message ?? String(error) });
      }
    }
    return { good, quarantined };
  }
}

export async function planSettlement(queue, gateId, simulateBatch, maxBatch = MAX_BATCH) {
  const mine = queue.filter((slip) => Number(slip.gateId) === Number(gateId));
  const batches = [];
  const quarantined = [];
  for (const chunk of chunkSlips(mine, maxBatch)) {
    const isolated = await isolateChunk(chunk, simulateBatch);
    if (isolated.good.length) batches.push(isolated.good);
    quarantined.push(...isolated.quarantined);
  }
  return { batches, quarantined, considered: mine.length };
}
