// End-to-end demo path against the deployed testnet contracts, using fresh
// accounts each run: fund, lock, sign offline, verify offline at the gate,
// settle the batch, read reconciliation, prove replay and tamper rejection.
// Run: node app/scripts/e2e.mjs   (from the repo root, after npm install in app/)
import * as S from '@stellar/stellar-sdk';
import assert from 'node:assert/strict';
import { args, config, ensureUsdc, fundWithFriendbot, invoke, payoutStrkey, simulate } from '../src/stellar.js';
import { decodeSlipCode, encodeSlipCode, signSlip, verifySlipOffline } from '../src/slip.js';

const passenger = S.Keypair.random();
const gateAccount = S.Keypair.random();
const device = S.Keypair.random();
await fundWithFriendbot(passenger.publicKey());
await fundWithFriendbot(gateAccount.publicKey());
console.log('funded fresh passenger and gate accounts');

const swap = await ensureUsdc(passenger, 50_000_000n);
console.log('passenger USDC ready', swap);
const expiry = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
const opened = await invoke(passenger, config.vaultContract, 'open_pass', [
  args.address(passenger.publicKey()),
  args.bytes(Buffer.from(device.rawPublicKey())),
  args.i128(50_000_000n), args.i128(20_000_000n), args.i128(50_000_000n), args.u64(expiry)
]);
const passId = Number(opened.value);
console.log('pass', passId, 'locked 5 USDC, tx', opened.hash);

// Gate syncs the pass while online, exactly like the web app.
const onChain = await simulate(gateAccount.publicKey(), config.vaultContract, 'get_pass', [args.u64(passId)]);
const syncedPass = {
  devicePubkey: S.StrKey.encodeEd25519PublicKey(Buffer.from(onChain.device_pubkey)),
  expiry: Number(onChain.expiry),
  capPerSlipStroops: String(onChain.cap_per_slip),
  totalCapStroops: String(onChain.total_cap),
  settledStroops: String(onChain.settled)
};
assert.equal(syncedPass.devicePubkey, device.publicKey());

// Offline from here: signing and gate verification touch no network.
const route = config.routes[0];
const gate = config.gates[0];
const slip = signSlip(device, {
  passId, routeId: route.id, gateId: gate.id, zone: route.zone,
  amountStroops: route.fareStroops, nonce: 1,
  expiry: Math.floor(Date.now() / 1000) + 3600
});
const scanned = decodeSlipCode(encodeSlipCode(slip));
const verdict = verifySlipOffline(scanned, {
  gateId: gate.id, routes: config.routes,
  passes: { [String(passId)]: syncedPass }, queue: [], seenNullifiers: []
});
assert.equal(verdict.ok, true, JSON.stringify(verdict.checks));
console.log('gate verified slip offline: ACCEPT');

const tampered = { ...scanned, amountStroops: '10000000' };
assert.equal(verifySlipOffline(tampered, {
  gateId: gate.id, routes: config.routes,
  passes: { [String(passId)]: syncedPass }, queue: [], seenNullifiers: []
}).ok, false);
console.log('tampered fare rejected offline');

const settled = await invoke(gateAccount, config.vaultContract, 'settle_batch',
  [args.muxed(payoutStrkey(gate)), args.slips([scanned])]);
assert.equal(String(settled.value), route.fareStroops);
console.log('settled batch to', payoutStrkey(gate), 'tx', settled.hash);

await assert.rejects(
  simulate(gateAccount.publicKey(), config.vaultContract, 'settle_batch',
    [args.muxed(payoutStrkey(gate)), args.slips([scanned])]),
  /Nullifier/
);
console.log('replay rejected on chain by nullifier');

const totals = await simulate(gateAccount.publicKey(), config.vaultContract,
  'gate_route_totals', [args.u32(gate.id), args.u32(route.id)]);
console.log('reconciliation gate', gate.id, 'route', route.id,
  'amount stroops', String(totals.amount), 'count', Number(totals.count));
console.log('E2E DEMO PATH PASSED');
