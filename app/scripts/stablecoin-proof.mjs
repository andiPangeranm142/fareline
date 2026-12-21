// Stablecoin proof: the same FareLine vault wasm, deployed against the
// Circle testnet USDC Stellar Asset Contract instead of the XLM SAC.
// USDC is obtained honestly on testnet: trustline plus a path payment that
// buys Circle-issued testnet USDC with Friendbot XLM on the Stellar DEX.
// Then lock, sign slips offline, settle batches to muxed W gate addresses,
// and prove replay rejection. Secrets go outside the repo, mode 600.
import * as S from '@stellar/stellar-sdk';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { args, fundWithFriendbot, invoke, payoutStrkey, rpc, simulate } from '../src/stellar.js';
import { signSlip } from '../src/slip.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const goalRoot = path.resolve(repoRoot, '../..');
const keysPath = path.join(goalRoot, 'hidden_files/keys/fareline-usdc-testnet.json');
const outPath = path.join(repoRoot, 'docs/stablecoin-proof.json');

const USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const USDC = new S.Asset('USDC', USDC_ISSUER);
const USDC_SAC = USDC.contractId(S.Networks.TESTNET);
// Wasm hashes of the already deployed XLM vault and merchant contracts,
// read from the testnet explorer. Same code, different token constructor.
const VAULT_WASM = '6404b37b54c12f73ef506ae85d779138925c2d6888c65949372f00b23407cfc9';
const MERCHANT_WASM = '7411c43627f9c7add2b1b399c399b9631e82c71983b89df6e273401269daaef9';
const horizon = new S.Horizon.Server('https://horizon-testnet.stellar.org');

if (fs.existsSync(outPath) && !process.argv.includes('--force')) {
  console.error('stablecoin-proof.json exists. Refusing to rerun without --force.');
  process.exit(1);
}

const operator = S.Keypair.random();
const passenger = S.Keypair.random();
const gate = S.Keypair.random();
const device = S.Keypair.random();
fs.mkdirSync(path.dirname(keysPath), { recursive: true });
fs.writeFileSync(keysPath, JSON.stringify({
  operator: operator.secret(), passenger: passenger.secret(),
  gate: gate.secret(), device: device.secret()
}, null, 2), { mode: 0o600 });
fs.chmodSync(keysPath, 0o600);
console.log('public accounts', {
  operator: operator.publicKey(), passenger: passenger.publicKey(), gate: gate.publicKey()
});
console.log('USDC SAC', USDC_SAC);

for (const [name, kp] of [['operator', operator], ['passenger', passenger], ['gate', gate]]) {
  console.log(name, 'friendbot', await fundWithFriendbot(kp.publicKey()));
}

async function submitHorizon(kp, ops, label) {
  const account = await horizon.loadAccount(kp.publicKey());
  const builder = new S.TransactionBuilder(account, {
    fee: S.BASE_FEE, networkPassphrase: S.Networks.TESTNET
  });
  for (const op of ops) builder.addOperation(op);
  const tx = builder.setTimeout(180).build();
  tx.sign(kp);
  const res = await horizon.submitTransaction(tx);
  console.log(label, 'SUCCESS', res.hash);
  return res.hash;
}

// Trustline, then buy 20 testnet USDC with XLM via path payment.
const trustlineTx = await submitHorizon(passenger,
  [S.Operation.changeTrust({ asset: USDC })], 'passenger USDC trustline');
const buyTx = await submitHorizon(passenger, [S.Operation.pathPaymentStrictReceive({
  sendAsset: S.Asset.native(), sendMax: '5000',
  destination: passenger.publicKey(), destAsset: USDC, destAmount: '20', path: []
})], 'buy 20 USDC on SDEX');
const acct = await horizon.loadAccount(passenger.publicKey());
const usdcBal = acct.balances.find((b) => b.asset_code === 'USDC');
console.log('passenger USDC balance', usdcBal?.balance);

async function submitRaw(tx, signer, label) {
  tx.sign(signer);
  const sent = await rpc.sendTransaction(tx);
  if (sent.status === 'ERROR') throw new Error(`${label} rejected: ${JSON.stringify(sent).slice(0, 300)}`);
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 1500));
    const result = await rpc.getTransaction(sent.hash);
    if (result.status === 'SUCCESS') { console.log(label, 'SUCCESS', sent.hash); return { hash: sent.hash, result }; }
    if (result.status === 'FAILED') throw new Error(`${label} failed on chain ${sent.hash}`);
  }
  throw new Error(`${label} pending too long ${sent.hash}`);
}

async function deployFromHash(wasmHashHex, constructorArgs, label) {
  const account = await rpc.getAccount(operator.publicKey());
  let create = new S.TransactionBuilder(account, { fee: '1000000', networkPassphrase: S.Networks.TESTNET })
    .addOperation(S.Operation.createCustomContract({
      address: S.Address.fromString(operator.publicKey()),
      wasmHash: Buffer.from(wasmHashHex, 'hex'),
      salt: S.hash(Buffer.from(`${label}-usdc-${Date.now()}`)),
      constructorArgs
    })).setTimeout(180).build();
  create = await rpc.prepareTransaction(create);
  const deployed = await submitRaw(create, operator, `${label} deploy`);
  const contractId = S.Address.fromScVal(deployed.result.returnValue).toString();
  console.log(label, 'contract', contractId);
  return { contractId, deployTx: deployed.hash };
}

const merchant = await deployFromHash(MERCHANT_WASM,
  [args.address(operator.publicKey()), args.address(USDC_SAC)], 'merchant-usdc');
const vault = await deployFromHash(VAULT_WASM,
  [args.address(operator.publicKey()), args.address(USDC_SAC)], 'vault-usdc');

const routes = [
  { id: 1, name: 'City Loop', zone: 1, fareStroops: '5000000', fareLabel: '0.50 USDC' },
  { id: 3, name: 'Stadium Shuttle', zone: 3, fareStroops: '12500000', fareLabel: '1.25 USDC' }
];
const gates = [
  { id: 101, name: 'Central Station Gate A', payout: merchant.contractId, muxId: 101 },
  { id: 102, name: 'Stadium Gate 4', payout: merchant.contractId, muxId: 102 }
];
const proof = { trustlineTx, buyUsdcTx: buyTx, routeTxs: {}, gateTxs: {} };
for (const route of routes) {
  const r = await invoke(operator, vault.contractId, 'register_route',
    [args.address(operator.publicKey()), args.u32(route.id), args.i128(route.fareStroops), args.u32(route.zone)]);
  proof.routeTxs[route.id] = r.hash; console.log('route', route.id, r.hash);
}
for (const g of gates) {
  const r = await invoke(operator, vault.contractId, 'register_gate',
    [args.address(operator.publicKey()), args.u32(g.id), args.address(merchant.contractId), args.u64(g.muxId)]);
  proof.gateTxs[g.id] = r.hash; console.log('gate', g.id, payoutStrkey(g), r.hash);
}

const expiry = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
const opened = await invoke(passenger, vault.contractId, 'open_pass', [
  args.address(passenger.publicKey()), args.bytes(Buffer.from(device.rawPublicKey())),
  args.i128(50_000_000n), args.i128(20_000_000n), args.i128(50_000_000n), args.u64(expiry)
]);
const passId = Number(opened.value);
proof.openPassTx = opened.hash; proof.passId = passId;
console.log('locked 5 USDC, pass', passId, opened.hash);

const slipExpiry = Math.floor(Date.now() / 1000) + 6 * 60 * 60;
const slip1 = signSlip(device, { passId, routeId: 1, gateId: 101, zone: 1, amountStroops: '5000000', nonce: 1, expiry: slipExpiry });
const slip2 = signSlip(device, { passId, routeId: 1, gateId: 101, zone: 1, amountStroops: '5000000', nonce: 2, expiry: slipExpiry });
const slip3 = signSlip(device, { passId, routeId: 3, gateId: 102, zone: 3, amountStroops: '12500000', nonce: 3, expiry: slipExpiry });

const s101 = await invoke(gate, vault.contractId, 'settle_batch',
  [args.muxed(payoutStrkey(gates[0])), args.slips([slip1, slip2])]);
proof.settleGate101Tx = s101.hash;
console.log('settled gate 101 stroops', String(s101.value), s101.hash);
const s102 = await invoke(gate, vault.contractId, 'settle_batch',
  [args.muxed(payoutStrkey(gates[1])), args.slips([slip3])]);
proof.settleGate102Tx = s102.hash;
console.log('settled gate 102 stroops', String(s102.value), s102.hash);

try {
  await simulate(gate.publicKey(), vault.contractId, 'settle_batch',
    [args.muxed(payoutStrkey(gates[0])), args.slips([slip1])]);
  throw new Error('Replay simulation unexpectedly succeeded.');
} catch (error) {
  proof.replayRejected = error.message;
  console.log('replay rejected:', error.message);
}

const merchantBalance = await simulate(gate.publicKey(), merchant.contractId, 'balance', []);
proof.merchantBalanceStroops = String(merchantBalance);
console.log('merchant USDC balance stroops', String(merchantBalance));

const record = {
  network: 'testnet',
  token: 'USDC (Circle testnet)',
  tokenIssuer: USDC_ISSUER,
  tokenContract: USDC_SAC,
  vaultContract: vault.contractId,
  merchantContract: merchant.contractId,
  vaultWasmHash: VAULT_WASM,
  merchantWasmHash: MERCHANT_WASM,
  operator: operator.publicKey(),
  passenger: passenger.publicKey(),
  routes, gates: gates.map((g) => ({ ...g, payoutW: payoutStrkey(g) })),
  proof,
  note: 'Same vault wasm as the XLM deployment, token constructor is the Circle testnet USDC SAC. USDC bought with Friendbot XLM on the Stellar DEX testnet order book. Testnet USDC has no real value.'
};
fs.writeFileSync(outPath, `${JSON.stringify(record, null, 2)}\n`);
console.log('written', outPath);
