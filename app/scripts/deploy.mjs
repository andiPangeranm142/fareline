// HISTORICAL XLM deployment script. The live demo now runs on the Circle
// testnet USDC vault (docs/stablecoin.md); running this would overwrite
// app/src/deployment.js and docs/proof.json with a fresh XLM deployment,
// so it refuses without --xlm-historical.
// Deploy FareLine to Stellar testnet and run a full proof flow:
// lock funds, sign slips offline, settle two gate batches to W addresses,
// then prove replay is rejected. Secrets are written outside the repo with
// mode 600 and are never printed.
import * as S from '@stellar/stellar-sdk';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { args, fundWithFriendbot, invoke, payoutStrkey, rpc, simulate } from '../src/stellar.js';
import { signSlip } from '../src/slip.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const goalRoot = path.resolve(repoRoot, '../..');
const keysPath = path.join(goalRoot, 'hidden_files/keys/fareline-testnet.json');
const deploymentPath = path.join(here, '../src/deployment.js');
if (!process.argv.includes('--xlm-historical')) {
  console.error('Refusing: this is the historical XLM deployment and would overwrite the live USDC demo config. Pass --xlm-historical to run it anyway.');
  process.exit(1);
}
const XLM_SAC = S.Asset.native().contractId(S.Networks.TESTNET);

if (fs.existsSync(keysPath) && !process.argv.includes('--force')) {
  console.error('Keys already exist. Refusing to redeploy without --force.');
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
  operator: operator.publicKey(), passenger: passenger.publicKey(),
  gate: gate.publicKey(), device: device.publicKey()
});

for (const [name, kp] of [['operator', operator], ['passenger', passenger], ['gate', gate]]) {
  console.log(name, 'friendbot', await fundWithFriendbot(kp.publicKey()));
}

async function submitRaw(tx, signer, label) {
  tx.sign(signer);
  const sent = await rpc.sendTransaction(tx);
  if (sent.status === 'ERROR') throw new Error(`${label} rejected: ${JSON.stringify(sent).slice(0, 300)}`);
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 1500));
    const result = await rpc.getTransaction(sent.hash);
    if (result.status === 'SUCCESS') {
      console.log(label, 'SUCCESS', sent.hash);
      return { hash: sent.hash, result };
    }
    if (result.status === 'FAILED') throw new Error(`${label} failed on chain ${sent.hash}`);
  }
  throw new Error(`${label} pending too long ${sent.hash}`);
}

async function deploy(wasmFile, constructorArgs, label) {
  const wasm = fs.readFileSync(path.join(repoRoot, 'target/wasm32v1-none/release', wasmFile));
  let account = await rpc.getAccount(operator.publicKey());
  let upload = new S.TransactionBuilder(account, { fee: '1000000', networkPassphrase: S.Networks.TESTNET })
    .addOperation(S.Operation.uploadContractWasm({ wasm })).setTimeout(180).build();
  upload = await rpc.prepareTransaction(upload);
  const uploaded = await submitRaw(upload, operator, `${label} upload wasm`);
  account = await rpc.getAccount(operator.publicKey());
  let create = new S.TransactionBuilder(account, { fee: '1000000', networkPassphrase: S.Networks.TESTNET })
    .addOperation(S.Operation.createCustomContract({
      address: S.Address.fromString(operator.publicKey()),
      wasmHash: Buffer.from(S.hash(wasm)),
      salt: S.hash(Buffer.from(`${label}-${Date.now()}`)),
      constructorArgs
    })).setTimeout(180).build();
  create = await rpc.prepareTransaction(create);
  const deployed = await submitRaw(create, operator, `${label} deploy`);
  const contractId = S.Address.fromScVal(deployed.result.returnValue).toString();
  console.log(label, 'contract', contractId);
  return { contractId, uploadTx: uploaded.hash, deployTx: deployed.hash };
}

const merchant = await deploy('merchant_account.wasm',
  [args.address(operator.publicKey()), args.address(XLM_SAC)], 'merchant');
const vault = await deploy('fare_vault.wasm',
  [args.address(operator.publicKey()), args.address(XLM_SAC)], 'vault');

const routes = [
  { id: 1, name: 'City Loop', zone: 1, fareStroops: '5000000' },
  { id: 2, name: 'Airport Express', zone: 2, fareStroops: '20000000' },
  { id: 3, name: 'Stadium Shuttle', zone: 3, fareStroops: '12500000' }
];
const gates = [
  { id: 101, name: 'Central Station Gate A', payout: merchant.contractId, muxId: 101 },
  { id: 102, name: 'Stadium Gate 4', payout: merchant.contractId, muxId: 102 }
];
const proof = {
  merchantUploadTx: merchant.uploadTx, merchantDeployTx: merchant.deployTx,
  vaultUploadTx: vault.uploadTx, vaultDeployTx: vault.deployTx,
  routeTxs: {}, gateTxs: {}
};
for (const route of routes) {
  const r = await invoke(operator, vault.contractId, 'register_route',
    [args.address(operator.publicKey()), args.u32(route.id), args.i128(route.fareStroops), args.u32(route.zone)]);
  proof.routeTxs[route.id] = r.hash;
  console.log('route', route.id, r.hash);
}
for (const gateDef of gates) {
  const r = await invoke(operator, vault.contractId, 'register_gate',
    [args.address(operator.publicKey()), args.u32(gateDef.id), args.address(merchant.contractId), args.u64(gateDef.muxId)]);
  proof.gateTxs[gateDef.id] = r.hash;
  console.log('gate', gateDef.id, 'payout', payoutStrkey(gateDef), r.hash);
}

// Proof flow with a real passenger pass.
const expiry = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
const opened = await invoke(passenger, vault.contractId, 'open_pass', [
  args.address(passenger.publicKey()),
  args.bytes(Buffer.from(device.rawPublicKey())),
  args.i128(50_000_000n), args.i128(20_000_000n), args.i128(50_000_000n), args.u64(expiry)
]);
const passId = Number(opened.value);
proof.openPassTx = opened.hash;
proof.proofPassId = passId;
console.log('pass opened', passId, opened.hash);

const slipExpiry = Math.floor(Date.now() / 1000) + 6 * 60 * 60;
const slip1 = signSlip(device, { passId, routeId: 1, gateId: 101, zone: 1, amountStroops: '5000000', nonce: 1, expiry: slipExpiry });
const slip2 = signSlip(device, { passId, routeId: 1, gateId: 101, zone: 1, amountStroops: '5000000', nonce: 2, expiry: slipExpiry });
const slip3 = signSlip(device, { passId, routeId: 3, gateId: 102, zone: 3, amountStroops: '12500000', nonce: 3, expiry: slipExpiry });

const settled101 = await invoke(gate, vault.contractId, 'settle_batch',
  [args.muxed(payoutStrkey(gates[0])), args.slips([slip1, slip2])]);
proof.settleGate101Tx = settled101.hash;
console.log('settled gate 101 total stroops', String(settled101.value), settled101.hash);

const settled102 = await invoke(gate, vault.contractId, 'settle_batch',
  [args.muxed(payoutStrkey(gates[1])), args.slips([slip3])]);
proof.settleGate102Tx = settled102.hash;
console.log('settled gate 102 total stroops', String(settled102.value), settled102.hash);

// Replay must be rejected. Simulation only, no fee spent.
try {
  await simulate(gate.publicKey(), vault.contractId, 'settle_batch',
    [args.muxed(payoutStrkey(gates[0])), args.slips([slip1])]);
  throw new Error('Replay simulation unexpectedly succeeded.');
} catch (error) {
  proof.replayRejected = error.message;
  console.log('replay rejected as expected:', error.message);
}

const merchantBalance = await simulate(gate.publicKey(), merchant.contractId, 'balance', []);
proof.merchantBalanceStroops = String(merchantBalance);
console.log('merchant balance stroops', String(merchantBalance));
const totals101 = await simulate(gate.publicKey(), vault.contractId, 'gate_route_totals', [args.u32(101), args.u32(1)]);
const totals102 = await simulate(gate.publicKey(), vault.contractId, 'gate_route_totals', [args.u32(102), args.u32(3)]);
proof.totals = {
  gate101Route1: { amount: String(totals101.amount), count: Number(totals101.count) },
  gate102Route3: { amount: String(totals102.amount), count: Number(totals102.count) }
};
console.log('totals', proof.totals);

const deployment = {
  network: 'testnet',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  horizonUrl: 'https://horizon-testnet.stellar.org',
  vaultContract: vault.contractId,
  merchantContract: merchant.contractId,
  tokenContract: XLM_SAC,
  tokenLabel: 'XLM (testnet)',
  operator: operator.publicKey(),
  routes, gates, proof
};
fs.writeFileSync(deploymentPath, `// Testnet deployment addresses and proof transactions. Written by app/scripts/deploy.mjs.\nexport default ${JSON.stringify(deployment, null, 2)};\n`);
fs.mkdirSync(path.join(repoRoot, 'docs'), { recursive: true });
fs.writeFileSync(path.join(repoRoot, 'docs/proof.json'), `${JSON.stringify(deployment, null, 2)}\n`);
console.log('deployment written', deploymentPath);
