// Register route 2 (Airport Express, 2.00 USDC, zone 2) on the Circle
// testnet USDC fare vault, using the operator key kept outside the repo
// (mode 600, never printed). Idempotent: if route 2 already exists with the
// same fare and zone, it reports that and sends nothing.
import * as S from '@stellar/stellar-sdk';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { args, invoke, simulate } from '../src/stellar.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const goalRoot = path.resolve(repoRoot, '../..');
const keysPath = path.join(goalRoot, 'hidden_files/keys/fareline-usdc-testnet.json');
const proof = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/stablecoin-proof.json'), 'utf8'));
const vault = proof.vaultContract;
const keys = JSON.parse(fs.readFileSync(keysPath, 'utf8'));
const operator = S.Keypair.fromSecret(keys.operator);
console.log('vault', vault);
console.log('operator', operator.publicKey());

const existing = await simulate(operator.publicKey(), vault, 'get_route', [args.u32(2)]).catch(() => null);
if (existing) {
  console.log('route 2 already registered', {
    fareStroops: String(existing.fare), zone: Number(existing.zone), active: Boolean(existing.active)
  });
  if (String(existing.fare) !== '20000000' || Number(existing.zone) !== 2) {
    console.error('Existing route 2 does not match 2.00 USDC zone 2. Fares are immutable; not sending anything.');
    process.exit(1);
  }
  process.exit(0);
}

const result = await invoke(operator, vault, 'register_route', [
  args.address(operator.publicKey()), args.u32(2), args.i128('20000000'), args.u32(2)
]);
console.log('route 2 registered, tx', result.hash);
const after = await simulate(operator.publicKey(), vault, 'get_route', [args.u32(2)]);
console.log('route 2 on chain', {
  fareStroops: String(after.fare), zone: Number(after.zone), active: Boolean(after.active)
});
