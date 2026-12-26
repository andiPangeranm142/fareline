// End-to-end refund / closed-pass rejection proof on Stellar testnet.
// Creates fresh demo keys, locks Circle testnet USDC in a short-lived pass,
// settles one slip, waits for expiry, refunds the remainder, then proves the
// gate (offline registry check) and the vault (PassClosed) reject a second
// slip from the closed pass. No mainnet, no existing user keys.
// Run: node scripts/refund-proof.mjs
import * as S from '@stellar/stellar-sdk';
import { writeFileSync } from 'node:fs';
import {
  args, config, ensureUsdc, fundWithFriendbot, invoke, payoutStrkey, rpc,
  simulate, tokenBalance
} from '../src/stellar.js';
import { signSlip, verifySlipOffline } from '../src/slip.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (step, data = {}) => console.log(JSON.stringify({ step, ...data }));

async function horizonTx(hash) {
  const res = await fetch(`${config.horizonUrl}/transactions/${hash}`);
  if (!res.ok) throw new Error(`Horizon ${res.status} for ${hash}`);
  const body = await res.json();
  return {
    hash: body.hash, successful: body.successful, ledger: body.ledger,
    createdAt: body.created_at, feeCharged: body.fee_charged
  };
}

const passenger = S.Keypair.random();
const device = S.Keypair.random();
const gateSubmitter = S.Keypair.random();
log('keys', { passenger: passenger.publicKey(), device: device.publicKey(), gateSubmitter: gateSubmitter.publicKey() });

await fundWithFriendbot(passenger.publicKey());
await fundWithFriendbot(gateSubmitter.publicKey());
const swap = await ensureUsdc(passenger, 20_000_000n);
log('funded', { swapped: swap.swapped, swapHash: swap.hash ?? null, usdc: swap.balance });

const expiry = Math.floor(Date.now() / 1000) + 240;
const opened = await invoke(passenger, config.vaultContract, 'open_pass', [
  args.address(passenger.publicKey()),
  args.bytes(Buffer.from(device.rawPublicKey())),
  args.i128(20_000_000n), // lock 2 USDC
  args.i128(10_000_000n), // cap per slip 1 USDC
  args.i128(20_000_000n), // total cap 2 USDC
  args.u64(expiry)
]);
const passId = Number(opened.value);
log('pass-opened', { passId, expiry, hash: opened.hash });

const gate = config.gates[0];
const route = config.routes[0];
const slipFields = (nonce) => ({
  passId, routeId: route.id, gateId: gate.id, zone: route.zone,
  amountStroops: route.fareStroops, nonce, expiry
});
const slip1 = signSlip(device, slipFields(1));
const slip2 = signSlip(device, slipFields(2));

const settled = await invoke(gateSubmitter, config.vaultContract, 'settle_batch', [
  args.muxed(payoutStrkey(gate)), args.slips([slip1])
]);
log('slip1-settled', { hash: settled.hash, totalStroops: String(settled.value) });

// Prepare (but do not submit) the second settle while the pass is still
// open, so after refund the exact same signed transaction can be submitted
// and land on chain as a failed PassClosed rejection with a Horizon record.
const gateAccount = await rpc.getAccount(gateSubmitter.publicKey());
let heldTx = new S.TransactionBuilder(gateAccount, {
  fee: '1000000', networkPassphrase: S.Networks.TESTNET
})
  .addOperation(S.Operation.invokeContractFunction({
    contract: config.vaultContract, function: 'settle_batch',
    args: [args.muxed(payoutStrkey(gate)), args.slips([slip2])]
  }))
  .setTimeout(900)
  .build();
heldTx = await rpc.prepareTransaction(heldTx);
heldTx.sign(gateSubmitter);
log('slip2-held-tx-prepared', { hash: Buffer.from(heldTx.hash()).toString('hex') });

const waitMs = expiry * 1000 + 4000 - Date.now();
log('waiting-for-expiry', { waitSeconds: Math.round(waitMs / 1000) });
if (waitMs > 0) await sleep(waitMs);

const beforeRefund = await tokenBalance(passenger.publicKey());
const refunded = await invoke(passenger, config.vaultContract, 'refund', [args.u64(passId)]);
const afterRefund = await tokenBalance(passenger.publicKey());
log('refunded', {
  hash: refunded.hash, refundStroops: String(refunded.value),
  passengerUsdcBefore: beforeRefund.balance, passengerUsdcAfter: afterRefund.balance
});

const pass = await simulate(passenger.publicKey(), config.vaultContract, 'get_pass', [args.u64(passId)]);
log('pass-state', {
  closed: pass.closed, locked: String(pass.locked), settled: String(pass.settled),
  refunded: String(pass.refunded), expiry: Number(pass.expiry)
});

// Gate offline rejection against a registry synced after the refund.
const gateVerdict = verifySlipOffline(slip2, {
  gateId: gate.id,
  routes: config.routes.map((r) => ({ ...r, active: true })),
  passes: {
    [String(passId)]: {
      closed: Boolean(pass.closed), expiry: Number(pass.expiry),
      devicePubkey: device.publicKey(),
      capPerSlipStroops: String(pass.cap_per_slip),
      totalCapStroops: String(pass.total_cap),
      lockedStroops: String(pass.locked),
      settledStroops: String(pass.settled)
    }
  },
  queue: [], seenNullifiers: [`${passId}:1`]
});
log('gate-offline-verdict', {
  ok: gateVerdict.ok,
  failedChecks: gateVerdict.checks.filter((c) => !c.ok).map((c) => c.label)
});

// Vault rejection, simulation view.
let simulationError = null;
try {
  await simulate(gateSubmitter.publicKey(), config.vaultContract, 'settle_batch', [
    args.muxed(payoutStrkey(gate)), args.slips([slip2])
  ]);
} catch (error) {
  simulationError = error.message;
}
log('vault-simulation', { error: simulationError });

// Vault rejection, submitted held transaction.
const sent = await rpc.sendTransaction(heldTx);
log('held-tx-sent', { hash: sent.hash, status: sent.status });
let heldResult = null;
for (let i = 0; i < 40; i += 1) {
  await sleep(1500);
  const result = await rpc.getTransaction(sent.hash);
  if (result.status !== 'NOT_FOUND') { heldResult = result.status; break; }
}
log('held-tx-result', { hash: sent.hash, status: heldResult });

const proof = {
  network: 'Stellar testnet',
  vaultContract: config.vaultContract,
  passId, expiry,
  passenger: passenger.publicKey(),
  devicePubkey: device.publicKey(),
  gateSubmitter: gateSubmitter.publicKey(),
  lockedStroops: '20000000',
  route: { id: route.id, name: route.name, fareStroops: route.fareStroops },
  gate: { id: gate.id, name: gate.name },
  openPassTx: await horizonTx(opened.hash),
  settleSlip1Tx: await horizonTx(settled.hash),
  settledStroops: String(settled.value),
  refundTx: await horizonTx(refunded.hash),
  refundStroops: String(refunded.value),
  passengerUsdcBeforeRefund: beforeRefund.balance,
  passengerUsdcAfterRefund: afterRefund.balance,
  passState: {
    closed: Boolean(pass.closed), locked: String(pass.locked),
    settled: String(pass.settled), refunded: String(pass.refunded)
  },
  gateOfflineVerdict: {
    ok: gateVerdict.ok,
    failedChecks: gateVerdict.checks.filter((c) => !c.ok)
  },
  vaultSimulationError: simulationError,
  closedPassSettleAttemptTx: await horizonTx(sent.hash).catch((e) => ({ hash: sent.hash, horizonError: e.message })),
  closedPassSettleRpcStatus: heldResult
};
writeFileSync(new URL('../../docs/refund-proof.json', import.meta.url), `${JSON.stringify(proof, null, 2)}\n`);
log('proof-written', { passId });
console.log(JSON.stringify(proof, null, 2));
