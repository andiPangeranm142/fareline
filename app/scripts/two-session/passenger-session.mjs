// Passenger session: one standalone process, no shared memory with the gate.
//
// Online phase: create a fresh passenger account and a fresh device key in
// this process only, fund the account with Friendbot, and lock 5 Circle testnet USDC (trustline plus DEX swap of Friendbot XLM) in the
// fare vault with open_pass. The secret keys never leave this process: they
// are not printed and not written to disk.
//
// Offline phase: with the network guard installed (any fetch or TCP connect
// would throw), sign one fare slip with the device key and write only the
// slip code to the file named by --slip-out. That file is the single
// artifact handed to the gate session, exactly like showing a QR code at a
// validator. This process then exits; the gate runs afterwards, separately.
//
// Run: node app/scripts/two-session/passenger-session.mjs --slip-out /tmp/fareline-slip.txt
import * as S from '@stellar/stellar-sdk';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { args, config, ensureUsdc, fundWithFriendbot, invoke, setNetworkCut } from '../../src/stellar.js';
import { encodeSlipCode, signSlip } from '../../src/slip.js';
import { installNetworkGuard } from './network-guard.mjs';

function flag(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}
const slipOut = flag('--slip-out');
if (!slipOut) throw new Error('Usage: passenger-session.mjs --slip-out <path> [--route-id 1] [--gate-id 101]');
const route = config.routes.find((r) => r.id === Number(flag('--route-id', '1')));
const gate = config.gates.find((g) => g.id === Number(flag('--gate-id', '101')));
assert.ok(route && gate, 'Unknown route or gate id.');

console.log(`[passenger pid ${process.pid}] fresh passenger and device keys generated in this process only`);
const passenger = S.Keypair.random();
const device = S.Keypair.random();
await fundWithFriendbot(passenger.publicKey());
console.log(`[passenger pid ${process.pid}] funded ${passenger.publicKey()} via Friendbot`);

const swap = await ensureUsdc(passenger, 50_000_000n);
console.log(`[passenger pid ${process.pid}] USDC ready via trustline and DEX swap`, swap);
const passExpiry = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
const opened = await invoke(passenger, config.vaultContract, 'open_pass', [
  args.address(passenger.publicKey()),
  args.bytes(Buffer.from(device.rawPublicKey())),
  args.i128(50_000_000n), args.i128(20_000_000n), args.i128(50_000_000n), args.u64(passExpiry)
]);
const passId = Number(opened.value);
console.log(`[passenger pid ${process.pid}] pass ${passId} opened, 5 USDC locked, tx ${opened.hash}`);

// Offline from here. The app level network cut plus the hard guard make any
// network attempt throw, so a clean run proves signing needed no signal.
setNetworkCut(true);
const guard = installNetworkGuard('passenger signing');
let slipCode;
try {
  const slip = signSlip(device, {
    passId, routeId: route.id, gateId: gate.id, zone: route.zone,
    amountStroops: route.fareStroops, nonce: 1,
    expiry: Math.floor(Date.now() / 1000) + 3600
  });
  slipCode = encodeSlipCode(slip);
  writeFileSync(slipOut, `${slipCode}\n`, { mode: 0o600 });
} finally {
  guard.restore();
  setNetworkCut(false);
}
assert.equal(guard.attempts.length, 0, `Signing attempted network: ${guard.attempts.join(', ')}`);
const slipSha256 = createHash('sha256').update(slipCode).digest('hex');
console.log(`[passenger pid ${process.pid}] slip signed offline (network attempts: 0), slip code written to ${slipOut}`);
console.log(`[passenger pid ${process.pid}] slip code sha256 ${slipSha256}; secret keys were never printed or written`);

console.log(`RESULT_JSON ${JSON.stringify({
  role: 'passenger',
  pid: process.pid,
  passenger: passenger.publicKey(),
  devicePubkey: device.publicKey(),
  passId,
  openPassTx: opened.hash,
  routeId: route.id,
  gateId: gate.id,
  amountStroops: route.fareStroops,
  nonce: 1,
  slipCodeSha256: slipSha256,
  signingNetworkAttempts: guard.attempts.length
})}`);
