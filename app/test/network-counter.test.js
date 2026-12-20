import test from 'node:test';
import assert from 'node:assert/strict';

// The counter wraps fetch at import time, so install a stub first.
let fetchCalls = 0;
globalThis.fetch = async () => { fetchCalls += 1; return { ok: true }; };
const { networkStats, resetNetworkStats, setNetworkCut, fundWithFriendbot } =
  await import('../src/stellar.js');

test('network counter counts fetch attempts and blocked offline calls', async () => {
  resetNetworkStats();
  assert.equal(networkStats().attempts, 0);
  await globalThis.fetch('https://example.invalid/');
  assert.equal(fetchCalls, 1);
  assert.equal(networkStats().attempts, 1);
  setNetworkCut(true);
  await assert.rejects(() => fundWithFriendbot('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'));
  assert.equal(networkStats().blockedAttempts, 1);
  assert.equal(networkStats().attempts, 1, 'blocked call must not reach the network');
  setNetworkCut(false);
  resetNetworkStats();
  assert.deepEqual(networkStats(), { fetchAttempts: 0, xhrAttempts: 0, blockedAttempts: 0, attempts: 0 });
});
