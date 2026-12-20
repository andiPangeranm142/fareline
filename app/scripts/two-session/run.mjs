// Two-session proof orchestrator.
//
// Spawns the passenger session as a child process and waits for it to exit.
// Only then spawns the gate session as a second child process. The two
// processes share no memory and no environment beyond the defaults; the
// single artifact between them is the slip code file in the run directory,
// whose sha256 both sides report so the handoff can be checked. The gate
// builds its pass registry from chain events, verifies the slip offline
// under a network guard, and settles on Stellar testnet.
//
// Run: node app/scripts/two-session/run.mjs [run-directory]
// Without a run directory a fresh temporary directory is created and kept,
// and its path is printed. Each run creates fresh testnet accounts, opens a
// new pass and produces new transactions. Nothing is reused between runs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const runDir = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'fareline-two-session-'));
mkdirSync(runDir, { recursive: true });
const slipFile = join(runDir, 'slip-code.txt');
const gateResultFile = join(runDir, 'gate-result.json');

function runSession(label, script, scriptArgs) {
  console.log(`\n=== ${label} session: node ${script} ${scriptArgs.join(' ')} ===`);
  const child = spawnSync(process.execPath, [join(here, script), ...scriptArgs], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit']
  });
  process.stdout.write(child.stdout);
  assert.equal(child.status, 0, `${label} session exited with status ${child.status}.`);
  const line = child.stdout.split('\n').find((l) => l.startsWith('RESULT_JSON '));
  assert.ok(line, `${label} session did not report RESULT_JSON.`);
  return JSON.parse(line.slice('RESULT_JSON '.length));
}

const passenger = runSession('passenger', 'passenger-session.mjs', ['--slip-out', slipFile]);
console.log('\nPassenger process has exited. Starting the gate as a separate process.');
const gate = runSession('gate', 'gate-session.mjs', ['--slip-in', slipFile, '--result-out', gateResultFile]);

assert.notEqual(passenger.pid, gate.pid, 'Sessions ran in the same process.');
assert.equal(passenger.slipCodeSha256, gate.slipCodeSha256, 'Slip code changed between sessions.');
assert.equal(passenger.passId, gate.slipPassId, 'Gate settled a different pass than the passenger opened.');
assert.equal(passenger.signingNetworkAttempts, 0);
assert.equal(gate.verifyNetworkAttempts, 0);
assert.equal(gate.offlineVerdict, 'ACCEPT');

console.log('\n=== Two-session proof summary ===');
console.log(`Run directory (slip code file is the only handoff): ${runDir}`);
console.log(`Passenger pid ${passenger.pid}, gate pid ${gate.pid}: separate processes, passenger exited first`);
console.log(`Pass ${passenger.passId} opened by ${passenger.passenger}, open tx ${passenger.openPassTx}`);
console.log(`Slip code sha256 matched on both sides: ${passenger.slipCodeSha256}`);
console.log(`Gate synced ${gate.registryPassesSynced} passes from chain events, verified offline ACCEPT with 0 network attempts`);
console.log(`Settled ${gate.settledStroops} stroops to ${gate.payout}, settle tx ${gate.settleTx}`);
console.log(`Explorer: https://stellar.expert/explorer/testnet/tx/${gate.settleTx}`);
console.log('TWO-SESSION PROOF PASSED');
