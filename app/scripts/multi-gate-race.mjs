// Measured multi-gate race, local and rerunnable. No network, no contract
// change. One device key signs separate gate-bound slips for five offline
// gates. Each gate verifies with only its own synced registry and queue,
// exactly like verifySlipOffline in the app. Settlement order is then
// applied against min(locked, total cap), the vault ceiling.
import { Keypair } from '@stellar/stellar-sdk';
import { signSlip, toStroops, verifySlipOffline } from '../src/slip.js';
import { simulateMultiGateRace } from '../src/risk.js';

const device = Keypair.random();
const now = Math.floor(Date.now() / 1000);
const pass = {
  devicePubkey: device.publicKey(),
  capPerSlipStroops: toStroops('2').toString(),
  totalCapStroops: toStroops('5').toString(),
  lockedStroops: toStroops('5').toString(),
  settledStroops: '0',
  expiry: now + 7 * 24 * 60 * 60,
  closed: false
};
const routes = [{ id: 1, fareStroops: toStroops('0.5').toString(), zone: 1, active: true }];
const gates = [101, 102, 103, 104, 105];
const slipsPerGate = 4;
let nonce = 1;
const accepted = [];

for (const gateId of gates) {
  const queue = [];
  const seen = [];
  for (let i = 0; i < slipsPerGate; i += 1) {
    const slip = signSlip(device, {
      passId: 9001, routeId: 1, gateId, zone: 1,
      amountStroops: toStroops('0.5'), nonce: nonce++, expiry: now + 3600
    });
    const result = verifySlipOffline(slip, {
      passes: { 9001: pass }, routes, gateId, queue, seenNullifiers: seen, nowSeconds: now
    });
    if (!result.ok) throw new Error(`gate ${gateId} rejected a valid slip`);
    queue.push(slip);
    seen.push(`${slip.passId}:${slip.nonce}`);
    accepted.push(slip);
  }
  // Same slip again at the same gate must reject locally.
  const replay = verifySlipOffline(queue[0], {
    passes: { 9001: pass }, routes, gateId, queue, seenNullifiers: seen, nowSeconds: now
  });
  if (replay.ok) throw new Error(`gate ${gateId} accepted a local replay`);
}

const race = simulateMultiGateRace({
  locked: 5, totalCap: 5, fare: 0.5, gates: gates.length, slipsPerGate
});
console.log(JSON.stringify({
  scope: 'local measured race with real ed25519 slips and offline gate verification; settlement ceiling applied arithmetically, no new on-chain transaction',
  pass: { lockedUsdc: 5, totalCapUsdc: 5, fareUsdc: 0.5 },
  gates,
  slipsPerGate,
  slipsSigned: accepted.length,
  offlineAccepted: accepted.length,
  localReplayRejectedAtEveryGate: true,
  acceptedUsdc: race.accepted,
  collectibleUsdc: race.collectible,
  uncollectibleUsdc: race.uncollectible,
  gatesFullyPaid: race.gatesFullyPaid,
  gatesWithLoss: race.gatesWithLoss,
  rows: race.rows
}, null, 2));
