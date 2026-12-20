// Gate session: one standalone process, started after the passenger process
// has exited. It receives exactly one artifact from the passenger: the slip
// code file named by --slip-in. It never sees the passenger or device secret
// keys, and it does not learn the pass id from the passenger.
//
// Phase 1, online sync: create and fund a fresh gate account, then build the
// pass registry from chain data alone. The vault has no "list passes" call,
// so the gate scans recent pass_opened contract events (the same way an
// operator backend would index them), reads each pass with get_pass, and
// checks the route fare and gate payout against get_route and get_gate.
//
// Phase 2, offline verify: with the network guard installed (any fetch or
// TCP connect would throw and be counted), read the slip code file, decode
// it, and run verifySlipOffline against the synced registry. A tampered
// copy is rejected in the same offline phase.
//
// Phase 3, online settle: guard removed, settle_batch pays the registered
// muxed gate payout, then totals, pass state and the nullifier are read
// back from chain and a replay of the same slip is shown to be rejected.
//
// Run: node app/scripts/two-session/gate-session.mjs --slip-in /tmp/fareline-slip.txt
import * as S from '@stellar/stellar-sdk';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { args, config, fundWithFriendbot, invoke, payoutStrkey, rpc, setNetworkCut, simulate } from '../../src/stellar.js';
import { decodeSlipCode, verifySlipOffline } from '../../src/slip.js';
import { installNetworkGuard } from './network-guard.mjs';

function flag(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}
const slipIn = flag('--slip-in');
if (!slipIn) throw new Error('Usage: gate-session.mjs --slip-in <path> [--gate-id 101] [--result-out <path>]');
const gate = config.gates.find((g) => g.id === Number(flag('--gate-id', '101')));
assert.ok(gate, 'Unknown gate id.');
const SYNC_WINDOW_LEDGERS = 100_000;
const MAX_REGISTRY_PASSES = 50;

console.log(`[gate pid ${process.pid}] fresh gate account generated in this process only`);
const gateAccount = S.Keypair.random();
await fundWithFriendbot(gateAccount.publicKey());
console.log(`[gate pid ${process.pid}] funded ${gateAccount.publicKey()} via Friendbot`);

// Phase 1: online sync from chain data alone.
const latest = await rpc.getLatestLedger();
const startLedger = Math.max(1, latest.sequence - SYNC_WINDOW_LEDGERS);
const discoveredPassIds = [];
let request = { startLedger, filters: [{ contractIds: [config.vaultContract] }], limit: 200 };
for (let page = 0; page < 500; page += 1) {
  const response = await rpc.getEvents(request);
  for (const event of response.events) {
    const topics = event.topic.map((t) => S.scValToNative(t));
    if (topics[0] === 'pass_opened') discoveredPassIds.push(Number(topics[1]));
  }
  if (!response.cursor) break;
  const cursorLedger = Number(BigInt(response.cursor.split('-')[0]) >> 32n);
  if (cursorLedger >= response.latestLedger) break;
  request = { cursor: response.cursor, filters: [{ contractIds: [config.vaultContract] }], limit: 200 };
}
const registryPassIds = [...new Set(discoveredPassIds)].slice(-MAX_REGISTRY_PASSES);
console.log(`[gate pid ${process.pid}] sync scanned ledgers ${startLedger}..${latest.sequence}, found ${discoveredPassIds.length} pass_opened events, syncing newest ${registryPassIds.length} passes`);

const passes = {};
for (const passId of registryPassIds) {
  const onChain = await simulate(gateAccount.publicKey(), config.vaultContract, 'get_pass', [args.u64(passId)]);
  if (!onChain) continue;
  passes[String(passId)] = {
    devicePubkey: S.StrKey.encodeEd25519PublicKey(Buffer.from(onChain.device_pubkey)),
    expiry: Number(onChain.expiry),
    capPerSlipStroops: String(onChain.cap_per_slip),
    totalCapStroops: String(onChain.total_cap),
    settledStroops: String(onChain.settled),
    closed: Boolean(onChain.closed)
  };
}

for (const route of config.routes) {
  const routeOnChain = await simulate(gateAccount.publicKey(), config.vaultContract, 'get_route', [args.u32(route.id)]);
  assert.equal(String(routeOnChain.fare), route.fareStroops, `Route ${route.id} fare on chain differs from the synced fare table.`);
  assert.equal(Number(routeOnChain.zone), route.zone, `Route ${route.id} zone on chain differs from the synced fare table.`);
  assert.equal(Boolean(routeOnChain.active), true, `Route ${route.id} is inactive on chain.`);
}
const gateOnChain = await simulate(gateAccount.publicKey(), config.vaultContract, 'get_gate', [args.u32(gate.id)]);
assert.equal(String(gateOnChain.payout), gate.payout, 'Gate payout on chain differs from the synced registry.');
assert.equal(Number(gateOnChain.mux_id), gate.muxId, 'Gate mux id on chain differs from the synced registry.');
const totalsBeforeByRoute = {};
for (const route of config.routes) {
  const totals = await simulate(gateAccount.publicKey(), config.vaultContract,
    'gate_route_totals', [args.u32(gate.id), args.u32(route.id)]);
  totalsBeforeByRoute[route.id] = { amount: String(totals.amount), count: Number(totals.count) };
}
console.log(`[gate pid ${process.pid}] registry synced: ${Object.keys(passes).length} passes, all ${config.routes.length} route fares and gate ${gate.id} payout confirmed on chain`);

// Phase 2: offline verify. The slip code file is read only now, under the
// guard, so the verdict cannot depend on any chain call.
setNetworkCut(true);
const guard = installNetworkGuard('gate offline verify');
let slip;
let verdict;
let tamperVerdict;
let slipSha256;
try {
  const slipCode = readFileSync(slipIn, 'utf8').trim();
  slipSha256 = createHash('sha256').update(slipCode).digest('hex');
  slip = decodeSlipCode(slipCode);
  const context = { gateId: gate.id, routes: config.routes, passes, queue: [], seenNullifiers: [] };
  verdict = verifySlipOffline(slip, context);
  tamperVerdict = verifySlipOffline({ ...slip, amountStroops: '10000000' }, context);
} finally {
  guard.restore();
  setNetworkCut(false);
}
for (const check of verdict.checks) {
  console.log(`[gate pid ${process.pid}] offline check ${check.ok ? 'PASS' : 'FAIL'}: ${check.label} (${check.detail})`);
}
assert.equal(guard.attempts.length, 0, `Offline verify attempted network: ${guard.attempts.join(', ')}`);
assert.equal(verdict.ok, true, 'Gate rejected the slip offline.');
assert.equal(tamperVerdict.ok, false, 'Gate accepted a tampered slip offline.');
assert.equal(passes[String(slip.passId)]?.closed, false, 'Slip pass is closed.');
console.log(`[gate pid ${process.pid}] ACCEPT pass ${slip.passId} route ${slip.routeId} gate ${slip.gateId} amount ${slip.amountStroops} stroops, verified offline with 0 network attempts`);
console.log(`[gate pid ${process.pid}] tampered fare rejected offline; slip code sha256 ${slipSha256}`);

// Phase 3: online settle and readback from chain.
const settled = await invoke(gateAccount, config.vaultContract, 'settle_batch',
  [args.muxed(payoutStrkey(gate)), args.slips([slip])]);
assert.equal(String(settled.value), String(slip.amountStroops));
console.log(`[gate pid ${process.pid}] settled to ${payoutStrkey(gate)}, tx ${settled.hash}`);

const totalsBefore = totalsBeforeByRoute[slip.routeId];
const totalsAfter = await simulate(gateAccount.publicKey(), config.vaultContract,
  'gate_route_totals', [args.u32(gate.id), args.u32(slip.routeId)]);
assert.equal(BigInt(totalsAfter.amount) - BigInt(totalsBefore.amount), BigInt(slip.amountStroops));
assert.equal(Number(totalsAfter.count) - totalsBefore.count, 1);
const passAfter = await simulate(gateAccount.publicKey(), config.vaultContract, 'get_pass', [args.u64(slip.passId)]);
const nullifierUsed = await simulate(gateAccount.publicKey(), config.vaultContract,
  'nullifier_used', [args.u64(slip.passId), args.u64(slip.nonce)]);
assert.equal(nullifierUsed, true);
let replayError = '';
try {
  await simulate(gateAccount.publicKey(), config.vaultContract, 'settle_batch',
    [args.muxed(payoutStrkey(gate)), args.slips([slip])]);
} catch (error) {
  replayError = error.message;
}
assert.match(replayError, /Nullifier/);
console.log(`[gate pid ${process.pid}] readback: totals amount ${String(totalsAfter.amount)} stroops count ${Number(totalsAfter.count)}, pass settled ${String(passAfter.settled)} stroops, nullifier used, replay rejected (${replayError})`);

const result = {
  role: 'gate',
  pid: process.pid,
  gateAccount: gateAccount.publicKey(),
  gateId: gate.id,
  payout: payoutStrkey(gate),
  syncWindowLedgers: SYNC_WINDOW_LEDGERS,
  syncStartLedger: startLedger,
  syncLatestLedger: latest.sequence,
  passOpenedEventsFound: discoveredPassIds.length,
  registryPassesSynced: Object.keys(passes).length,
  slipPassId: Number(slip.passId),
  routeId: Number(slip.routeId),
  amountStroops: String(slip.amountStroops),
  nonce: Number(slip.nonce),
  slipCodeSha256: slipSha256,
  offlineVerdict: 'ACCEPT',
  offlineChecks: verdict.checks.map((c) => ({ label: c.label, ok: c.ok })),
  tamperedFareRejectedOffline: tamperVerdict.ok === false,
  verifyNetworkAttempts: guard.attempts.length,
  settleTx: settled.hash,
  settledStroops: String(settled.value),
  totalsBefore,
  totalsAfter: { amount: String(totalsAfter.amount), count: Number(totalsAfter.count) },
  passSettledStroopsAfter: String(passAfter.settled),
  nullifierUsedAfter: nullifierUsed,
  replayRejected: replayError
};
const resultOut = flag('--result-out');
if (resultOut) writeFileSync(resultOut, `${JSON.stringify(result, null, 2)}\n`);
console.log(`RESULT_JSON ${JSON.stringify(result)}`);
