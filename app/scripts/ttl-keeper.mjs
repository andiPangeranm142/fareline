// TTL keeper for the deployed FareLine vault. Read-only by default.
//
// Usage:
//   node scripts/ttl-keeper.mjs --pass 24 --route 1 --gate 101
//   FARELINE_KEEPER_SECRET=... node scripts/ttl-keeper.mjs --pass 24 --submit
//
// Dry run reads liveUntilLedgerSeq for the pass, route, gate, contract
// instance and code entries from Soroban RPC, reports monitoring status,
// and prepares (but does not sign or send) an ExtendFootprintTTL
// transaction when a refresh is due. Submission needs an explicit
// --submit flag and a fee-payer secret in the environment; the secret is
// never printed or written. Anyone may pay the fee: extending TTL cannot
// move funds, change fares, or redirect payouts.
import * as S from '@stellar/stellar-sdk';
import config from '../src/deployment.js';
import { ledgerAtTimestamp, ttlStatus, SETTLE_GRACE_SECONDS } from '../src/ttl.js';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const passId = Number(arg('pass', '24'));
const routeId = Number(arg('route', '1'));
const gateId = Number(arg('gate', '101'));
const submit = argv.includes('--submit');
const rpc = new S.rpc.Server(config.rpcUrl);
const contract = S.Address.fromString(config.vaultContract).toScAddress();

function dataKey(parts) {
  return S.xdr.LedgerKey.contractData(new S.xdr.LedgerKeyContractData({
    contract,
    key: S.xdr.ScVal.scvVec(parts),
    durability: S.xdr.ContractDataDurability.persistent
  }));
}
const sym = (s) => S.xdr.ScVal.scvSymbol(s);
const u64 = (n) => S.xdr.ScVal.scvU64(S.xdr.Uint64.fromString(String(n)));
const u32 = (n) => S.xdr.ScVal.scvU32(n);

const entries = [
  { name: `pass ${passId}`, key: dataKey([sym('Pass'), u64(passId)]) },
  { name: `route ${routeId}`, key: dataKey([sym('Route'), u32(routeId)]) },
  { name: `gate ${gateId}`, key: dataKey([sym('Gate'), u32(gateId)]) },
  { name: 'contract instance', key: S.xdr.LedgerKey.contractData(new S.xdr.LedgerKeyContractData({
      contract, key: S.xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: S.xdr.ContractDataDurability.persistent })) }
];

const latest = await rpc.getLatestLedger();
const found = await rpc.getLedgerEntries(...entries.map((e) => e.key));
const byKey = new Map((found.entries ?? []).map((e) => [e.key.toXDR('base64'), e]));

// Pass expiry from chain, so needed-until covers expiry plus grace.
let neededUntilLedger = latest.sequence;
try {
  const passEntry = byKey.get(entries[0].key.toXDR('base64'));
  const passVal = S.scValToNative(passEntry.val.contractData.val);
  const deadline = Number(passVal.expiry) + SETTLE_GRACE_SECONDS;
  neededUntilLedger = ledgerAtTimestamp({
    timestamp: deadline, anchorLedger: latest.sequence,
    anchorTimestamp: Math.floor(Date.now() / 1000)
  });
  console.log(`pass ${passId} expiry ${new Date(Number(passVal.expiry) * 1000).toISOString()}, settlement deadline ${new Date(deadline * 1000).toISOString()}, needed until ledger ~${neededUntilLedger}`);
} catch {
  console.log(`pass ${passId} entry not readable (archived or absent); restore may be required.`);
}

let refreshDue = false;
for (const entry of entries) {
  const hit = byKey.get(entry.key.toXDR('base64'));
  if (!hit) {
    console.log(`${entry.name}: NOT FOUND (archived or never written)`);
    refreshDue = true;
    continue;
  }
  const status = ttlStatus({
    liveUntilLedgerSeq: hit.liveUntilLedgerSeq,
    latestLedger: latest.sequence,
    neededUntilLedger
  });
  console.log(`${entry.name}: liveUntil ${hit.liveUntilLedgerSeq}, latest ${latest.sequence}, ${status.status} (${status.remainingLedgers} ledgers left)`);
  refreshDue ||= status.refreshDue;
}

if (!refreshDue) {
  console.log('No TTL refresh due.');
  process.exit(0);
}

const extendTo = Math.max(500_000, neededUntilLedger - latest.sequence + 100_000);
console.log(`Refresh due. ExtendFootprintTTL target: extendTo ${extendTo} ledgers from latest.`);
if (!submit) {
  console.log('Dry run only. Re-run with --submit and FARELINE_KEEPER_SECRET set to send it.');
  process.exit(0);
}
const secret = process.env.FARELINE_KEEPER_SECRET;
if (!secret) throw new Error('--submit needs FARELINE_KEEPER_SECRET in the environment.');
const keeper = S.Keypair.fromSecret(secret);
const account = await rpc.getAccount(keeper.publicKey());
const sorobanData = new S.SorobanDataBuilder()
  .setReadOnly(entries.map((e) => e.key))
  .build();
let tx = new S.TransactionBuilder(account, { fee: '1000000', networkPassphrase: S.Networks.TESTNET })
  .addOperation(S.Operation.extendFootprintTtl({ extendTo }))
  .setSorobanData(sorobanData)
  .setTimeout(180)
  .build();
tx = await rpc.prepareTransaction(tx);
tx.sign(keeper);
const sent = await rpc.sendTransaction(tx);
console.log('submitted', sent.hash, sent.status);
for (let i = 0; i < 40; i += 1) {
  await new Promise((r) => setTimeout(r, 1500));
  const result = await rpc.getTransaction(sent.hash);
  if (result.status === 'SUCCESS') { console.log('SUCCESS', sent.hash); process.exit(0); }
  if (result.status === 'FAILED') throw new Error(`TTL extension failed on chain ${sent.hash}`);
}
throw new Error(`TTL extension pending too long ${sent.hash}`);
