// Offline gate throughput benchmark. No network: sign, encode, decode and
// verify fare slips locally, the exact work a gate does with no signal.
// Run: node app/scripts/benchmark.mjs
import { Keypair } from '@stellar/stellar-sdk';
import { decodeSlipCode, encodeSlipCode, signSlip, verifySlipOffline } from '../src/slip.js';

const device = Keypair.random();
const now = Math.floor(Date.now() / 1000);
const routes = [{ id: 1, name: 'City Loop', zone: 1, fareStroops: '5000000', active: true }];
const passes = { 24: { devicePubkey: device.publicKey(), expiry: now + 604800, lockedStroops: '500000000', capPerSlipStroops: '20000000', totalCapStroops: '500000000', settledStroops: '0', closed: false } };
const N = 2000;
let accepted = 0;
const start = performance.now();
for (let i = 0; i < N; i += 1) {
  const slip = signSlip(device, { passId: 24, routeId: 1, gateId: 101, zone: 1, amountStroops: '5000000', nonce: i + 1, expiry: now + 3600 });
  const scanned = decodeSlipCode(encodeSlipCode(slip));
  const verdict = verifySlipOffline(scanned, { gateId: 101, routes, passes, queue: [], seenNullifiers: [], nowSeconds: now });
  if (verdict.ok) accepted += 1;
}
const ms = performance.now() - start;
console.log(JSON.stringify({ slips: N, accepted, totalMs: Math.round(ms), perSlipMs: +(ms / N).toFixed(3), slipsPerSecond: Math.round(N / (ms / 1000)), networkCalls: 0 }, null, 2));
if (accepted !== N) process.exit(1);
