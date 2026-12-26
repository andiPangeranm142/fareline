// Judge verify in 10 seconds. Read-only checks against Stellar testnet:
// vault token, gate 101 muxed W payout, Maskur outside-operator settle tx,
// its nullifier, and the refund proof pass state. No keys, no transactions.
// Run from app/: node scripts/judge-verify.mjs
import { args, config, payoutStrkey, simulate } from '../src/stellar.js';

const MASKUR_TX = 'e4631437518586db2e1477a3d2a99647a36c1b7a01f461857d2b5f9387a26ccc';
const checks = [];
const check = (name, ok, detail) => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
};

const reader = config.operator;
const token = await simulate(reader, config.vaultContract, 'token', []);
check('vault token is Circle testnet USDC SAC', token === config.tokenContract, token);

const gate = await simulate(reader, config.vaultContract, 'get_gate', [args.u32(101)]);
const payout = payoutStrkey({ payout: gate.payout, muxId: Number(gate.mux_id) });
check('gate 101 payout is muxed contract W address, mux id 101',
  gate.payout === config.merchantContract && Number(gate.mux_id) === 101 && payout.startsWith('W'),
  payout);

const txRes = await fetch(`${config.horizonUrl}/transactions/${MASKUR_TX}`);
const tx = await txRes.json();
check('outside-operator settle tx successful at ledger 6369449',
  tx.successful === true && tx.ledger === 6369449,
  `ledger ${tx.ledger}, fee_charged ${tx.fee_charged} stroops, ${tx.created_at}`);

const nullifier = await simulate(reader, config.vaultContract, 'nullifier_used', [args.u64(8), args.u64(1)]);
check('Maskur pass 8 nonce 1 nullifier burned', nullifier === true, String(nullifier));

const pass19 = await simulate(reader, config.vaultContract, 'get_pass', [args.u64(19)]);
check('refund proof pass 19 closed, locked 2, settled 0.5, refunded 1.5 USDC',
  Boolean(pass19?.closed) && BigInt(pass19.locked) === 20000000n
    && BigInt(pass19.settled) === 5000000n && BigInt(pass19.refunded) === 15000000n,
  `closed ${pass19?.closed}, locked ${pass19?.locked}, settled ${pass19?.settled}, refunded ${pass19?.refunded}`);

const totals = await simulate(reader, config.vaultContract, 'gate_route_totals', [args.u32(101), args.u32(1)]);
check('gate 101 route 1 totals readable from chain', BigInt(totals.amount) > 0n,
  `amount ${totals.amount} stroops across ${totals.count} slips`);

const failed = checks.filter((c) => !c.ok);
console.log(failed.length ? `\n${failed.length} check(s) FAILED` : `\nAll ${checks.length} checks passed.`);
process.exit(failed.length ? 1 : 0);
