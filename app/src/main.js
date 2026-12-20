import { Buffer } from 'buffer';
window.Buffer = Buffer;
import * as S from '@stellar/stellar-sdk';
import QRCode from 'qrcode';
import '@fontsource/inter-tight/400.css';
import '@fontsource/inter-tight/700.css';
import '@fontsource/inter-tight/800.css';
import '@fontsource/jetbrains-mono/400.css';
import './style.css';
import {
  canonicalMessage, decodeSlipCode, encodeSlipCode, formatSettlementWindow,
  fromStroops, mustSettleBy, nullifierKey, settlementWindow, signSlip,
  toStroops, verifySlipOffline
} from './slip.js';
import {
  args, config, explorerContract, explorerTx, fundWithFriendbot, invoke,
  isNetworkCut, nativeBalance, networkStats, payoutStrkey, resetNetworkStats,
  setNetworkCut, simulate
} from './stellar.js';

const STORE_KEY = 'fareline-demo-state';
const $ = (id) => document.getElementById(id);
const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

function freshState() {
  return {
    passengerSecret: null, gateSecret: null, deviceSecret: null,
    pass: null, nextNonce: 1, lastSlip: null, lastSlipCode: null,
    queue: [], seenNullifiers: [], settled: [],
    syncedPasses: {}, customRoutes: [], customGates: [], offline: false
  };
}
let state = freshState();
try {
  const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
  if (saved) state = { ...freshState(), ...saved };
} catch { state = freshState(); }
function save() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
setNetworkCut(Boolean(state.offline));

const routes = () => [...config.routes, ...state.customRoutes];
const gates = () => [...config.gates, ...state.customGates];
const routeById = (id) => routes().find((r) => r.id === Number(id));
const gateById = (id) => gates().find((g) => g.id === Number(id));
const passengerKp = () => state.passengerSecret ? S.Keypair.fromSecret(state.passengerSecret) : null;
const gateKp = () => state.gateSecret ? S.Keypair.fromSecret(state.gateSecret) : null;
const deviceKp = () => state.deviceSecret ? S.Keypair.fromSecret(state.deviceSecret) : null;

function status(id, kind, html) {
  const el = $(id);
  el.className = `status show ${kind}`;
  el.innerHTML = html;
}
function clearStatus(id) { $(id).className = 'status'; $(id).innerHTML = ''; }

async function runButton(button, label, work) {
  const original = button.innerHTML;
  button.disabled = true;
  button.innerHTML = `<span class="spinner" aria-hidden="true"></span>${esc(label)}`;
  try { return await work(); }
  finally { button.disabled = false; button.innerHTML = original; }
}

function txLink(hash) {
  return `<a href="${explorerTx(hash)}" target="_blank" rel="noreferrer">View transaction ${esc(hash.slice(0, 12))}... in the explorer</a>`;
}

function render() {
  $('app').innerHTML = `
  <header class="masthead">
    <div class="masthead-inner">
      <div class="brand-row">
        <div class="logo" aria-hidden="true">
          <svg viewBox="0 0 48 48" fill="none"><rect x="6" y="20" width="36" height="8" rx="4" fill="#123a9e"/><circle cx="14" cy="24" r="6" fill="#fff" stroke="#123a9e" stroke-width="3"/><circle cx="34" cy="24" r="6" fill="#ffd400" stroke="#123a9e" stroke-width="3"/></svg>
        </div>
        <div>
          <div class="brand-name">FareLine</div>
          <div class="brand-sub">Offline fares for transport and events, settled on Stellar</div>
        </div>
        <div class="network-badge">Testnet demo</div>
      </div>
      <h1 class="headline">The gate has no signal. <mark>The fare still clears.</mark></h1>
      <p class="lede">A passenger locks funds in a Soroban vault and signs fare slips offline. The gate verifies each slip with no network, queues it, and settles the batch on chain to a muxed address per gate. The guarantee is locked funds plus hard caps, stated plainly on the Limits stop.</p>
      <nav class="route-line" role="tablist" aria-label="FareLine roles">
        ${[['trial', 'Trial'], ['passenger', 'Passenger'], ['gate', 'Gate'], ['operator', 'Operator'], ['pilot', 'Pilot'], ['limits', 'Limits']]
          .map(([id, label], i) => `<button class="station" role="tab" data-tab="${id}" aria-selected="${i === 0}"><span class="dot"></span>${label}</button>`).join('')}
      </nav>
    </div>
  </header>
  <div class="offline-banner" id="offline-banner" ${state.offline ? '' : 'hidden'}>Offline mode on. Network calls are cut in this app.</div>
  <main>
    <section class="panel active" id="panel-trial">${trialPanel()}</section>
    <section class="panel" id="panel-passenger">${passengerPanel()}</section>
    <section class="panel" id="panel-gate">${gatePanel()}</section>
    <section class="panel" id="panel-operator">${operatorPanel()}</section>
    <section class="panel" id="panel-pilot">${pilotPanel()}</section>
    <section class="panel" id="panel-limits">${limitsPanel()}</section>
  </main>
  <footer>
    <div class="card">
      <p><strong>Testnet only.</strong> Demo accounts are created in your browser and funded by Friendbot with test XLM that has no value. Secrets stay in this browser local storage. Never use these accounts on mainnet.</p>
      <p>Vault contract <a href="${explorerContract(config.vaultContract)}" target="_blank" rel="noreferrer" class="mono">${esc(config.vaultContract)}</a><br>
      Merchant contract <a href="${explorerContract(config.merchantContract)}" target="_blank" rel="noreferrer" class="mono">${esc(config.merchantContract)}</a><br>
      Token ${esc(config.tokenLabel)} <span class="mono">${esc(config.tokenContract)}</span></p>
      <div class="btn-row"><button class="btn danger-ghost" id="reset-demo">Reset demo data in this browser</button></div>
    </div>
  </footer>`;
  bind();
  refreshPassenger();
  refreshGate();
  renderNetworkCounters();
  refreshOperatorStatic();
}

function trialPanel() {
  return `
  <div class="card trial-card">
    <span class="step-tag">Judge trial, one screen</span>
    <h2>Passenger to gate to settlement, without switching stops</h2>
    <p class="muted">One guided run on Stellar testnet: fund demo accounts, lock a pass, sign a slip, sync the gate, cut the network, verify offline with a live network-attempt counter, then settle on chain. Every step below reports what actually happened, including the transaction link.</p>
    <ol class="trial-steps" id="trial-steps">
      <li data-step="accounts"><span class="trial-dot"></span><div><strong>Fund demo accounts</strong><span class="trial-detail">Friendbot test XLM, no wallet needed.</span></div></li>
      <li data-step="lock"><span class="trial-dot"></span><div><strong>Lock fare funds</strong><span class="trial-detail">Soroban vault pass with device key and hard caps.</span></div></li>
      <li data-step="sign"><span class="trial-dot"></span><div><strong>Sign fare slip</strong><span class="trial-detail">Route, zone, fare, gate, nonce and expiry under one signature.</span></div></li>
      <li data-step="sync"><span class="trial-dot"></span><div><strong>Sync gate registry</strong><span class="trial-detail">Gate reads the pass from chain while it still has signal.</span></div></li>
      <li data-step="offline"><span class="trial-dot"></span><div><strong>Verify offline</strong><span class="trial-detail">Network cut in this app. Attempt counter must stay at 0.</span></div></li>
      <li data-step="settle"><span class="trial-dot"></span><div><strong>Settle on chain</strong><span class="trial-detail">Batch pays the gate muxed address, nonce burned.</span></div></li>
    </ol>
    <div class="network-counter" id="trial-network-counter" role="status">Network attempts during offline verify: not run yet.</div>
    <div class="btn-row"><button class="btn signal" id="run-trial">Run the full trial</button></div>
    <div class="status" id="trial-status" role="status"></div>
    <div id="trial-result"></div>
    <p class="muted small">Prefer manual control? The Passenger, Gate and Operator stops run the same flow step by step.</p>
  </div>`;
}

function passengerPanel() {
  return `
  <div class="card">
    <span class="step-tag">Step 1</span>
    <h2>Create a funded testnet passenger account</h2>
    <p class="muted">One click creates a passenger account, a gate account for later settlement, and a separate device signing key. Friendbot funds both accounts with test XLM.</p>
    <div id="passenger-account"></div>
    <div class="btn-row"><button class="btn signal" id="create-accounts">Create and fund demo accounts</button></div>
    <div class="status" id="accounts-status" role="status"></div>
  </div>
  <div class="card">
    <span class="step-tag">Step 2</span>
    <h2>Lock fare funds in the vault</h2>
    <p class="muted">Locking registers your device public key and caps on chain. After this, signing a slip needs no network at all.</p>
    <div class="grid two">
      <div><label class="field" for="lock-amount">Lock amount (XLM testnet)</label>
      <input type="number" id="lock-amount" value="5" min="0.5" step="0.5"></div>
      <div><label class="field" for="cap-slip">Cap per slip</label>
      <input type="number" id="cap-slip" value="2" min="0.5" step="0.5"></div>
      <div><label class="field" for="cap-total">Total cap across all slips</label>
      <input type="number" id="cap-total" value="5" min="0.5" step="0.5"></div>
      <div><label class="field" for="pass-days">Pass length (days)</label>
      <input type="number" id="pass-days" value="7" min="1" max="90" step="1"></div>
    </div>
    <div id="pass-summary"></div>
    <div class="btn-row">
      <button class="btn" id="open-pass">Lock funds and open pass</button>
      <button class="btn ghost" id="top-up">Top up 1 XLM</button>
      <button class="btn ghost" id="refund">Refund after expiry</button>
    </div>
    <div class="status" id="pass-status" role="status"></div>
  </div>
  <div class="card">
    <span class="step-tag">Step 3</span>
    <h2>Sign a fare slip offline</h2>
    <p class="muted">Pick a route and gate. The slip binds route, zone, fare, gate, nonce and expiry under your device signature. Show the QR or copy the code to the Gate stop.</p>
    <div class="grid two">
      <div><label class="field" for="slip-route">Route</label>
      <select id="slip-route">${routes().map((r) => `<option value="${r.id}">${esc(r.name)} - zone ${r.zone} - ${fromStroops(r.fareStroops)} XLM</option>`).join('')}</select></div>
      <div><label class="field" for="slip-gate">Gate</label>
      <select id="slip-gate">${gates().map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}</select></div>
    </div>
    <div class="btn-row"><button class="btn signal" id="issue-slip">Sign fare slip</button></div>
    <div class="status" id="slip-status" role="status"></div>
    <div id="ticket-slot"></div>
  </div>`;
}

function gatePanel() {
  return `
  <div class="card">
    <span class="step-tag">Before going offline</span>
    <h2>Sync the pass registry</h2>
    <p class="muted">While the gate still has signal, it reads the passenger pass from chain: device public key, caps and expiry. Verification after that is fully local.</p>
    <label class="field" for="sync-pass-id">Pass id to sync</label>
    <input type="number" id="sync-pass-id" min="1" step="1" placeholder="Pass id from the Passenger stop">
    <div class="btn-row"><button class="btn ghost" id="sync-pass">Sync pass from chain</button></div>
    <div class="status" id="sync-status" role="status"></div>
    <div id="synced-summary"></div>
  </div>
  <div class="card">
    <div class="switch-row">
      <div>
        <h2 style="margin:0">Offline mode</h2>
        <p class="muted" style="margin:4px 0 0">Cut every network call in this app and prove the gate still verifies slips.</p>
      </div>
      <label class="switch" aria-label="Offline mode">
        <input type="checkbox" id="offline-toggle" ${state.offline ? 'checked' : ''}>
        <span class="track"></span>
      </label>
    </div>
    <div class="network-counter" id="gate-network-counter" role="status">Network attempts during offline verify: not run yet.</div>
  </div>
  <div class="card">
    <span class="step-tag">Validator</span>
    <h2>Accept a fare slip</h2>
    <label class="field" for="gate-select">This gate</label>
    <select id="gate-select">${gates().map((g) => `<option value="${g.id}">${esc(g.name)} (gate ${g.id})</option>`).join('')}</select>
    <label class="field" for="slip-code">Slip code from the passenger</label>
    <textarea id="slip-code" placeholder="Paste the slip code here"></textarea>
    <div class="btn-row">
      <button class="btn signal" id="verify-slip">Verify offline and queue</button>
      <button class="btn ghost" id="scan-slip">Scan QR with camera</button>
    </div>
    <div class="status" id="gate-status" role="status"></div>
    <div class="verdict" id="verdict" role="status"></div>
    <ul class="checks" id="gate-checks"></ul>
  </div>
  <div class="card">
    <span class="step-tag">Settlement</span>
    <h2>Queued slips</h2>
    <p class="muted">Queued slips settle in one batch per gate. Anyone may submit the batch because funds can only go to the gate payout registered on chain. A replayed nonce is rejected by the vault nullifier.</p>
    <div id="queue-slot"></div>
    <div class="btn-row"><button class="btn" id="settle-batch">Settle queued batch on chain</button></div>
    <div class="status" id="settle-status" role="status"></div>
    <div id="settled-slot"></div>
  </div>`;
}

function operatorPanel() {
  return `
  <div class="card">
    <span class="step-tag">Reconciliation</span>
    <h2>Fares collected per gate and route</h2>
    <p class="muted">Totals come from the vault on chain. Payouts land in one merchant contract balance, while each gate payout address carries its mux id so every transfer event names the gate that earned it.</p>
    <div class="btn-row"><button class="btn signal" id="load-recon">Load reconciliation from chain</button></div>
    <div class="status" id="recon-status" role="status"></div>
    <div id="recon-slot"><div class="empty">No reconciliation loaded yet. Load it from chain to see settled fares per gate and route.</div></div>
  </div>
  <div class="card">
    <h2>Gate payout addresses</h2>
    <div id="payout-slot"></div>
  </div>
  <div class="card">
    <span class="step-tag">Network setup</span>
    <h2>Register a route or gate</h2>
    <p class="muted">Route fares and gate payouts are immutable once registered, so slips signed offline can never be repriced or redirected. A new price or payout means a new id. Registration uses your demo gate account.</p>
    <div class="grid two">
      <div><label class="field" for="new-route-name">Route name (shown in this app)</label>
      <input type="text" id="new-route-name" placeholder="Night Bus"></div>
      <div><label class="field" for="new-route-fare">Fare (XLM)</label>
      <input type="number" id="new-route-fare" value="0.75" min="0.01" step="0.05"></div>
      <div><label class="field" for="new-route-zone">Zone</label>
      <input type="number" id="new-route-zone" value="1" min="1" step="1"></div>
    </div>
    <div class="btn-row"><button class="btn ghost" id="register-route">Register route</button></div>
    <div class="grid two">
      <div><label class="field" for="new-gate-name">Gate name (shown in this app)</label>
      <input type="text" id="new-gate-name" placeholder="Depot Gate B"></div>
      <div><label class="field" for="new-gate-mux">Mux id for payout</label>
      <input type="number" id="new-gate-mux" value="201" min="1" step="1"></div>
    </div>
    <p class="muted small">The new gate payout base is your demo gate account, so its payout address is a muxed M address. Seeded gates pay the merchant contract through W addresses.</p>
    <div class="btn-row"><button class="btn ghost" id="register-gate">Register gate</button></div>
    <div class="status" id="operator-status" role="status"></div>
  </div>`;
}

function pilotPanel() {
  return `
  <div class="card honest">
    <span class="step-tag">Operator pilot</span>
    <h2>How FareLine earns its first operator</h2>
    <p>Status first, so nothing here reads as traction: FareLine has no customer, no signed pilot and no real passengers yet. This stop is the plan for the first pilot. Every price is labelled an assumption and every metric is a target set before the pilot, not a result.</p>
    <p class="muted">Each path starts in shadow mode beside the existing cash or QR lane. The operator risks staff time, not the gate, and can stop at any point.</p>
  </div>
  <div class="pilot-grid">
    <div class="card">
      <span class="step-tag">Path 1</span>
      <h2>Stadium or event gate</h2>
      <p>2 to 4 entry gates, one fixed event fare, passes that expire at the end of the event day. Signal collapses when the crowd arrives, which is when boarding speed decides whether queues clear.</p>
      <p class="muted"><strong>First ask:</strong> the venue operations manager, one event, two gates, cash lanes untouched.</p>
      <p class="muted"><strong>Deciding metric:</strong> seconds per passenger against the cash lane next to it, same evening.</p>
    </div>
    <div class="card">
      <span class="step-tag">Path 2</span>
      <h2>Campus shuttle</h2>
      <p>One shuttle loop, 3 to 6 stops as gates, flat fare or two zones, weekly student passes. Registry sync at the depot each morning, settlement each evening.</p>
      <p class="muted"><strong>First ask:</strong> the campus transport office, one loop, nothing replaced until counts match their manual tally.</p>
      <p class="muted"><strong>Deciding metric:</strong> vault totals per stop against the manual rider count, plus repeat pass usage.</p>
    </div>
    <div class="card">
      <span class="step-tag">Path 3</span>
      <h2>Rural route</h2>
      <p>One route, the driver phone is the gate, zone fares by distance band, weekly passes. Sync and settlement whenever the vehicle reaches coverage, at least daily at the depot.</p>
      <p class="muted"><strong>First ask:</strong> the route operator or cooperative that reconciles driver cash by hand, one vehicle.</p>
      <p class="muted"><strong>Deciding metric:</strong> share of fares settled without driver cash handling, zero losses beyond locked caps.</p>
    </div>
  </div>
  <div class="card">
    <span class="step-tag">Two week pilot</span>
    <h2>From scope freeze to a decision in 14 days</h2>
    <ol class="pilot-steps">
      <li><strong>Days 1 to 2, scope freeze.</strong> Gates, fixed fares, pass expiry and caps agreed. The offline risk bound is put in writing before anything runs.</li>
      <li><strong>Days 3 to 4, setup.</strong> Routes and gates registered with muxed payouts, gate staff trained on sync, accept and settle.</li>
      <li><strong>Days 5 to 7, shadow mode.</strong> FareLine accepts slips beside cash or QR. Daily settlement, daily reconciliation against manual counts.</li>
      <li><strong>Days 8 to 11, limited live.</strong> One lane or one vehicle takes FareLine as the primary fare. The fallback lane stays open.</li>
      <li><strong>Days 12 to 14, review.</strong> Metrics compared against the targets below, including failures. Continue, adjust, or stop.</li>
    </ol>
    <p class="muted">Stop rule agreed before day 1: any settlement loss beyond locked caps, or a lane slower than the existing one after shadow mode, pauses the pilot. Passenger refunds after pass expiry stay open in the vault either way.</p>
  </div>
  <div class="card">
    <span class="step-tag">Pricing</span>
    <h2>Pricing assumption, labelled as one</h2>
    <p><span class="assumption-tag">Assumption</span> A flat platform fee of 100 dollars per active gate per month plus a small settlement fee per batch, not per slip, because batching is where the chain cost already sits. The pilot itself is assumed free for the operator except staff time.</p>
    <div class="table-wrap"><table class="pilot-table">
      <thead><tr><th>Scenario (assumption)</th><th class="num">Gates</th><th class="num">Passes a month</th><th class="num">Fee a month</th></tr></thead>
      <tbody>
        <tr><td>Campus shuttle loop</td><td class="num">5 stops</td><td class="num">8,000</td><td class="num">$500</td></tr>
        <tr><td>Mid size venue</td><td class="num">20 gates</td><td class="num">30,000</td><td class="num">$2,000</td></tr>
        <tr><td>Rural route fleet</td><td class="num">10 vehicles</td><td class="num">12,000</td><td class="num">$1,000</td></tr>
      </tbody>
    </table></div>
    <p class="muted">No savings percentage is claimed, because none has been measured. The pilot review prices the fee against costs the operator already carries: cash handling, terminal rental, failed payments and manual reconciliation. If the fee does not clear that bar, the assumption is wrong and changes.</p>
  </div>
  <div class="card">
    <span class="step-tag">Success metrics</span>
    <h2>Targets set before the pilot, measured in the open</h2>
    <div class="table-wrap"><table class="pilot-table">
      <thead><tr><th>Metric</th><th>How it is measured</th><th>Pilot target</th></tr></thead>
      <tbody>
        <tr><td>Gate throughput</td><td>Timed passengers per minute against the existing lane, same period</td><td>At least as fast as the existing lane</td></tr>
        <tr><td>Offline accept rate</td><td>Accepted slips over presented slips while the gate has no signal</td><td>98 percent or higher, rejects explained by named checks</td></tr>
        <tr><td>Settlement completeness</td><td>Settled value over accepted slip value per gate, from vault totals</td><td>100 percent inside the 7 day settlement grace</td></tr>
        <tr><td>Loss beyond locked caps</td><td>Accepted value that cannot settle because caps were reached</td><td>Zero. Any occurrence pauses the pilot</td></tr>
        <tr><td>Reconciliation match</td><td>Vault per-gate totals against the operator manual count</td><td>Exact match, or every difference traced to a named slip</td></tr>
        <tr><td>Staff burden</td><td>Gate staff minutes per shift on sync, settlement and exceptions</td><td>Under 15 minutes per shift</td></tr>
      </tbody>
    </table></div>
  </div>
  <div class="card honest">
    <h2>What is not proven yet</h2>
    <ul class="plain-list">
      <li>No operator has agreed to a pilot. The paths above are the plan for the first conversation, not a pipeline.</li>
      <li>No real passengers or real money. This demo is testnet XLM with browser generated accounts.</li>
      <li>Gate throughput with real QR scanning in a crowd is unmeasured. No timed field test exists.</li>
      <li>Mainnet and a stablecoin balance are not deployed. The vault takes any SEP-41 token at deployment, untested with real value.</li>
      <li>Passenger onboarding is open: no passkey flow in this build, and funding a pass from cash or a bank account is unsolved.</li>
      <li>The offline race loss rate in the field is unknown. The bound is enforced on chain, the frequency has never been observed.</li>
      <li>Existing validator hardware has not been integrated, and fare collection regulation has not been reviewed for any specific market.</li>
    </ul>
    <div class="btn-row">
      <button class="btn signal" data-goto="passenger">Try the demo flow</button>
      <button class="btn ghost" data-goto="limits">Read the limits</button>
      <a class="btn ghost" href="https://github.com/andiPangeranm142/fareline/blob/main/docs/market.md" target="_blank" rel="noreferrer">Full market notes</a>
    </div>
  </div>`;
}

function limitsPanel() {
  return `
  <div class="card honest">
    <h2>What FareLine guarantees, and what it does not</h2>
    <p>Offline double-spend across two gates that never talk to each other cannot be prevented by cryptography alone. Any product claiming otherwise is hiding the risk somewhere. FareLine prices the risk instead of pretending it away.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Attack</th><th>What happens</th><th>Who bears the loss</th></tr></thead>
      <tbody>
        <tr><td>Same slip shown twice at one gate</td><td>Gate nonce registry rejects it locally, before any network.</td><td>Nobody.</td></tr>
        <tr><td>Same slip settled twice on chain</td><td>Vault nullifier rejects the second settlement. Try the replay simulation below.</td><td>Nobody.</td></tr>
        <tr><td>Tampered fare, route, zone or gate</td><td>Device signature breaks. Gate rejects offline, vault rejects on chain.</td><td>Nobody.</td></tr>
        <tr><td>Forged slip without the device key</td><td>Signature check fails at the gate and again in the vault.</td><td>Nobody.</td></tr>
        <tr><td>Stolen device key</td><td>Attacker can sign slips until caps bite: per-slip cap, total cap, locked balance and pass expiry all bound the damage.</td><td>Passenger, up to the caps they chose.</td></tr>
        <tr><td>Passenger races many offline gates</td><td>Every gate sees valid slips. First settlements win until the locked total cap is reached. Later slips cannot settle.</td><td>Operator, only for fares accepted beyond the locked cap. Mitigation: lower caps, shorter pass expiry, frequent gate sync.</td></tr>
        <tr><td>Gate never comes back online</td><td>Slips settle up to 7 days after slip expiry. After that the vault refuses and the fare is lost.</td><td>Operator. Mitigation: settle daily.</td></tr>
        <tr><td>Operator admin key compromised</td><td>Admin can only pause new passes. Settlement and refunds stay open, payouts and fares are immutable.</td><td>Nobody loses locked funds.</td></tr>
      </tbody>
    </table></div>
  </div>
  <div class="card">
    <h2>Try the attacks</h2>
    <p class="muted">These run against your real demo slip and the real testnet vault. Tamper and local replay run offline. Chain replay is a simulation, so it costs no fee and changes no state.</p>
    <div class="btn-row">
      <button class="btn danger-ghost" id="attack-tamper">Tamper the fare and verify</button>
      <button class="btn danger-ghost" id="attack-replay-local">Replay slip at this gate</button>
      <button class="btn danger-ghost" id="attack-replay-chain">Simulate replay on chain</button>
    </div>
    <div class="status" id="attack-status" role="status"></div>
    <ul class="checks" id="attack-checks"></ul>
  </div>
  <div class="card">
    <h2>Why a fare vertical, not general offline payments</h2>
    <p>General offline payment tools must accept any amount to any merchant, so caps are guesswork. A fare network knows its prices in advance: fixed route fares, zones, gate identities and pass expiry are all enforceable rules. That is what makes the offline risk small enough to price, and what makes per-gate muxed reconciliation match how operators already close their books.</p>
    <p class="muted">The demo locks testnet XLM through its Stellar Asset Contract. The vault takes any SEP-41 token address at deployment, so a stablecoin SAC is the same integration with a different constructor argument. No stablecoin balance is claimed in this demo.</p>
  </div>`;
}

function refreshPassenger() {
  const accountSlot = $('passenger-account');
  if (!accountSlot) return;
  const passenger = passengerKp();
  if (!passenger) {
    accountSlot.innerHTML = '<div class="empty">No demo accounts yet in this browser.</div>';
  } else {
    accountSlot.innerHTML = `<dl class="kv">
      <dt>Passenger</dt><dd class="mono">${esc(passenger.publicKey())}</dd>
      <dt>Gate account</dt><dd class="mono">${esc(gateKp().publicKey())}</dd>
      <dt>Device public key</dt><dd class="mono">${esc(deviceKp().publicKey())}</dd>
      <dt>Passenger balance</dt><dd id="passenger-balance">Not loaded</dd>
    </dl>
    <div class="btn-row"><button class="btn ghost" id="load-balance">Load balance from Horizon</button></div>`;
    $('load-balance').addEventListener('click', async (event) => {
      try {
        const balance = await runButton(event.currentTarget, 'Loading balance', () => nativeBalance(passenger.publicKey()));
        $('passenger-balance').textContent = `${balance} XLM testnet`;
      } catch (error) { status('accounts-status', 'error', esc(error.message)); }
    });
  }
  const passSlot = $('pass-summary');
  if (state.pass) {
    passSlot.innerHTML = `<dl class="kv">
      <dt>Pass id</dt><dd>${esc(state.pass.id)}</dd>
      <dt>Locked</dt><dd>${fromStroops(state.pass.lockedStroops)} XLM</dd>
      <dt>Cap per slip</dt><dd>${fromStroops(state.pass.capPerSlipStroops)} XLM</dd>
      <dt>Total cap</dt><dd>${fromStroops(state.pass.totalCapStroops)} XLM</dd>
      <dt>Expires</dt><dd>${new Date(state.pass.expiry * 1000).toLocaleString()}</dd>
    </dl>`;
    const syncInput = $('sync-pass-id');
    if (syncInput && !syncInput.value) syncInput.value = state.pass.id;
  } else {
    passSlot.innerHTML = '<div class="empty">No pass locked yet. Lock funds to start signing slips.</div>';
  }
  if (state.lastSlipCode) showTicket(state.lastSlip, state.lastSlipCode);
}

async function showTicket(slip, code) {
  const slot = $('ticket-slot');
  if (!slot || !slip) return;
  const route = routeById(slip.routeId);
  const gate = gateById(slip.gateId);
  let qr = '';
  try { qr = await QRCode.toDataURL(code, { width: 360, margin: 1 }); } catch { qr = ''; }
  slot.innerHTML = `
  <div class="ticket" aria-label="Fare slip ticket">
    <div class="ticket-head"><span>${esc(route?.name ?? `Route ${slip.routeId}`)} - zone ${esc(slip.zone)}</span><span class="fare">${fromStroops(slip.amountStroops)} XLM</span></div>
    <div class="ticket-body">
      <div class="ticket-qr">${qr ? `<img src="${qr}" alt="QR code carrying the signed fare slip">` : '<p class="muted">QR could not be drawn. Use the slip code.</p>'}
      <p class="small muted">Gate scans or pastes this code. No signal needed.</p></div>
      <dl class="kv">
        <dt>Pass</dt><dd>${esc(slip.passId)}</dd>
        <dt>Gate</dt><dd>${esc(gate?.name ?? slip.gateId)}</dd>
        <dt>Nonce</dt><dd>${esc(slip.nonce)}</dd>
        <dt>Expires</dt><dd>${new Date(slip.expiry * 1000).toLocaleString()}</dd>
        <dt>Signed message</dt><dd class="mono">${esc(canonicalMessage(slip))}</dd>
      </dl>
    </div>
    <div class="perforation"></div>
    <div class="ticket-foot">
      <label class="field" for="ticket-code">Slip code</label>
      <textarea id="ticket-code" readonly>${esc(code)}</textarea>
      <div class="btn-row">
        <button class="btn ghost" id="copy-slip">Copy slip code</button>
        <button class="btn signal" id="send-to-gate">Send to Gate stop</button>
      </div>
    </div>
  </div>`;
  $('copy-slip').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code);
      status('slip-status', 'success', 'Slip code copied. Paste it at the Gate stop.');
    } catch {
      $('ticket-code').select();
      status('slip-status', 'info', 'Clipboard was blocked. The slip code is selected, copy it manually.');
    }
  });
  $('send-to-gate').addEventListener('click', () => {
    $('slip-code').value = code;
    $('gate-select').value = String(slip.gateId);
    switchTab('gate');
    status('gate-status', 'info', 'Slip code loaded. Turn offline mode on, then verify.');
  });
}

function refreshGate() {
  const synced = Object.values(state.syncedPasses);
  const slot = $('synced-summary');
  if (slot) {
    slot.innerHTML = synced.length
      ? synced.map((p) => `<dl class="kv"><dt>Synced pass</dt><dd>${esc(p.id)}</dd><dt>Device key</dt><dd class="mono">${esc(p.devicePubkey)}</dd><dt>Total cap</dt><dd>${fromStroops(p.totalCapStroops)} XLM</dd><dt>Settled on chain</dt><dd>${fromStroops(p.settledStroops)} XLM</dd></dl>`).join('')
      : '<div class="empty">This gate has no synced passes yet.</div>';
  }
  const queueSlot = $('queue-slot');
  if (queueSlot) {
    if (!state.queue.length) {
      queueSlot.innerHTML = '<div class="empty">Queue is empty. Accept a slip at the validator and it will wait here for settlement.</div>';
    } else {
      const total = state.queue.reduce((sum, s) => sum + BigInt(s.amountStroops), 0n);
      const earliest = [...state.queue].sort((a, b) => mustSettleBy(a) - mustSettleBy(b))[0];
      queueSlot.innerHTML = state.queue.map((s) => {
        const window_ = settlementWindow(s);
        return `
        <div class="queue-item"><span><strong>${esc(routeById(s.routeId)?.name ?? `Route ${s.routeId}`)}</strong> - pass ${esc(s.passId)} nonce ${esc(s.nonce)}<span class="settle-clock ${window_.status}">${esc(formatSettlementWindow(s))}</span></span><strong>${fromStroops(s.amountStroops)} XLM</strong></div>`;
      }).join('')
        + `<p><strong>Queued total: ${fromStroops(total)} XLM across ${state.queue.length} slip${state.queue.length === 1 ? '' : 's'}.</strong></p>`
        + `<p class="settle-clock ${settlementWindow(earliest).status}"><strong>Earliest deadline in this queue:</strong> ${esc(formatSettlementWindow(earliest))} Settlement grace is 7 days after slip expiry, enforced by the vault.</p>`;
    }
  }
  const settledSlot = $('settled-slot');
  if (settledSlot && state.settled.length) {
    settledSlot.innerHTML = '<h3>Settled batches</h3>' + state.settled.map((entry) => `
      <div class="queue-item"><span>${esc(entry.count)} slips, ${fromStroops(entry.totalStroops)} XLM to gate ${esc(entry.gateId)}</span><span>${txLink(entry.hash)}</span></div>`).join('');
  }
}

function refreshOperatorStatic() {
  const slot = $('payout-slot');
  if (!slot) return;
  slot.innerHTML = gates().map((gate) => {
    let payout = 'Payout base is set after deployment.';
    try { payout = payoutStrkey(gate); } catch { /* keep message */ }
    return `<dl class="kv"><dt>${esc(gate.name)}</dt><dd>gate ${esc(gate.id)}, mux id ${esc(gate.muxId)}</dd><dt>Payout address</dt><dd class="mono">${esc(payout)}</dd></dl>`;
  }).join('');
}

function switchTab(id) {
  document.querySelectorAll('.station').forEach((el) => el.setAttribute('aria-selected', String(el.dataset.tab === id)));
  document.querySelectorAll('.panel').forEach((el) => el.classList.toggle('active', el.id === `panel-${id}`));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderChecks(slotId, checks) {
  $(slotId).innerHTML = checks.map((check) => `
    <li><span class="check-mark ${check.ok ? 'ok' : 'bad'}">${check.ok ? '✓' : '×'}</span>
    <span><strong>${esc(check.label)}</strong><span class="detail">${esc(check.detail)}</span></span></li>`).join('');
}

let lastOfflineVerifyAttempts = null;
function renderNetworkCounters() {
  const stats = networkStats();
  const text = lastOfflineVerifyAttempts === null
    ? 'Network attempts during offline verify: not run yet.'
    : `Network attempts during offline verify: ${lastOfflineVerifyAttempts}. Fetch and XHR are both counted; blocked calls: ${stats.blockedAttempts}.`;
  for (const id of ['gate-network-counter', 'trial-network-counter']) {
    const el = $(id);
    if (el) {
      el.textContent = text;
      el.classList.toggle('zero', lastOfflineVerifyAttempts === 0);
      el.classList.toggle('nonzero', lastOfflineVerifyAttempts !== null && lastOfflineVerifyAttempts > 0);
    }
  }
}

function gateContext(gateId) {
  return {
    gateId,
    routes: routes(),
    passes: state.syncedPasses,
    queue: state.queue,
    seenNullifiers: state.seenNullifiers
  };
}

// Core operations shared by the manual stops and the one-screen trial, so
// both paths run exactly the same product logic.
async function ensureDemoAccounts() {
  if (!state.passengerSecret) {
    state.passengerSecret = S.Keypair.random().secret();
    state.gateSecret = S.Keypair.random().secret();
    state.deviceSecret = S.Keypair.random().secret();
    save();
  }
  const passengerHash = await fundWithFriendbot(passengerKp().publicKey());
  const gateHash = await fundWithFriendbot(gateKp().publicKey());
  return { passengerHash, gateHash };
}

async function openDemoPass() {
  const amount = toStroops('5');
  const capPerSlip = toStroops('2');
  const totalCap = toStroops('5');
  const expiry = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
  const result = await invoke(passengerKp(), config.vaultContract, 'open_pass', [
    args.address(passengerKp().publicKey()),
    args.bytes(Buffer.from(deviceKp().rawPublicKey())),
    args.i128(amount), args.i128(capPerSlip), args.i128(totalCap), args.u64(expiry)
  ]);
  state.pass = {
    id: Number(result.value), expiry,
    lockedStroops: amount.toString(),
    capPerSlipStroops: capPerSlip.toString(),
    totalCapStroops: totalCap.toString()
  };
  state.nextNonce = 1;
  save();
  return result;
}

async function syncPassById(passId) {
  const pass = await simulate(gateKp().publicKey(), config.vaultContract, 'get_pass', [args.u64(passId)]);
  if (!pass) throw new Error(`Pass ${passId} does not exist in the vault.`);
  state.syncedPasses[String(passId)] = {
    id: passId,
    passenger: pass.passenger,
    devicePubkey: S.StrKey.encodeEd25519PublicKey(Buffer.from(pass.device_pubkey)),
    lockedStroops: BigInt(pass.locked).toString(),
    settledStroops: BigInt(pass.settled).toString(),
    capPerSlipStroops: BigInt(pass.cap_per_slip).toString(),
    totalCapStroops: BigInt(pass.total_cap).toString(),
    expiry: Number(pass.expiry),
    closed: Boolean(pass.closed)
  };
  save();
  return state.syncedPasses[String(passId)];
}

function issueDemoSlip(routeId, gateId) {
  const route = routeById(routeId);
  const gate = gateById(gateId);
  const slip = signSlip(deviceKp(), {
    passId: state.pass.id,
    routeId: route.id,
    gateId: gate.id,
    zone: route.zone,
    amountStroops: route.fareStroops,
    nonce: state.nextNonce,
    expiry: Math.min(state.pass.expiry, Math.floor(Date.now() / 1000) + 6 * 60 * 60)
  });
  state.nextNonce += 1;
  state.lastSlip = slip;
  state.lastSlipCode = encodeSlipCode(slip);
  save();
  return slip;
}

function verifyAndQueueSlip(slip, gateId) {
  const attemptsBefore = networkStats().attempts;
  const result = verifySlipOffline(slip, gateContext(gateId));
  lastOfflineVerifyAttempts = networkStats().attempts - attemptsBefore;
  if (result.ok) {
    state.queue.push(slip);
    state.seenNullifiers.push(nullifierKey(slip));
    save();
  }
  renderNetworkCounters();
  return { ...result, networkAttempts: lastOfflineVerifyAttempts };
}

async function settleQueuedBatch() {
  const gateId = Number(state.queue[0].gateId);
  const batch = state.queue.filter((slip) => Number(slip.gateId) === gateId);
  const gate = gateById(gateId);
  const result = await invoke(gateKp(), config.vaultContract, 'settle_batch',
    [args.muxed(payoutStrkey(gate)), args.slips(batch)]);
  const total = BigInt(result.value);
  state.queue = state.queue.filter((slip) => Number(slip.gateId) !== gateId);
  state.settled.unshift({ hash: result.hash, count: batch.length, totalStroops: total.toString(), gateId });
  for (const slip of batch) {
    const synced = state.syncedPasses[String(slip.passId)];
    if (synced) synced.settledStroops = (BigInt(synced.settledStroops) + BigInt(slip.amountStroops)).toString();
  }
  save();
  return { ...result, total, gate, batch };
}

function setTrialStep(step, stateName, detail) {
  const item = document.querySelector(`#trial-steps [data-step="${step}"]`);
  if (!item) return;
  item.className = stateName;
  if (detail) item.querySelector('.trial-detail').innerHTML = detail;
}

async function runTrial(button) {
  clearStatus('trial-status');
  $('trial-result').innerHTML = '';
  document.querySelectorAll('#trial-steps li').forEach((item) => { item.className = ''; });
  const route = routes()[0];
  const gate = gates()[0];
  try {
    setTrialStep('accounts', 'running');
    await runButton(button, 'Running trial', async () => {
      await ensureDemoAccounts();
      setTrialStep('accounts', 'done', `Passenger and gate funded on testnet. Passenger ${esc(passengerKp().publicKey().slice(0, 8))}...`);
      refreshPassenger();

      setTrialStep('lock', 'running');
      const passUsable = state.pass && state.pass.expiry > Math.floor(Date.now() / 1000) + 3600;
      if (!passUsable) {
        const opened = await openDemoPass();
        setTrialStep('lock', 'done', `Pass ${esc(state.pass.id)} locked 5 XLM in the vault. ${txLink(opened.hash)}`);
      } else {
        setTrialStep('lock', 'done', `Reusing open pass ${esc(state.pass.id)}, locked ${fromStroops(state.pass.lockedStroops)} XLM.`);
      }
      refreshPassenger();

      setTrialStep('sign', 'running');
      const slip = issueDemoSlip(route.id, gate.id);
      setTrialStep('sign', 'done', `${esc(route.name)} slip signed for ${esc(gate.name)}, nonce ${esc(slip.nonce)}, fare ${fromStroops(slip.amountStroops)} XLM. ${esc(formatSettlementWindow(slip))}`);
      await showTicket(slip, state.lastSlipCode);

      setTrialStep('sync', 'running');
      await syncPassById(state.pass.id);
      setTrialStep('sync', 'done', `Gate registry synced for pass ${esc(state.pass.id)} from chain.`);
      refreshGate();

      setTrialStep('offline', 'running');
      state.offline = true;
      save();
      setNetworkCut(true);
      $('offline-banner').hidden = false;
      const toggle = $('offline-toggle');
      if (toggle) toggle.checked = true;
      resetNetworkStats();
      const verdict = verifyAndQueueSlip(slip, gate.id);
      if (!verdict.ok) {
        const failed = verdict.checks.filter((c) => !c.ok).map((c) => c.label).join(', ');
        throw new Error(`Offline verification rejected the trial slip: ${failed}.`);
      }
      setTrialStep('offline', 'done', `ACCEPT at ${esc(gate.name)} with the network cut. Network attempts during verify: <strong>${verdict.networkAttempts}</strong>. Slip queued. ${esc(formatSettlementWindow(slip))}`);
      refreshGate();

      setTrialStep('settle', 'running');
      state.offline = false;
      save();
      setNetworkCut(false);
      $('offline-banner').hidden = true;
      if (toggle) toggle.checked = false;
      const settled = await settleQueuedBatch();
      setTrialStep('settle', 'done', `Settled ${settled.batch.length} slip for ${fromStroops(settled.total)} XLM to gate ${esc(settled.gate.id)} muxed payout. ${txLink(settled.hash)}`);
      refreshGate();
      $('trial-result').innerHTML = `<div class="status show success">Trial complete on one screen: locked, signed, verified offline with ${verdict.networkAttempts} network attempts, and settled on chain.<br>${txLink(settled.hash)}<br>Load Operator reconciliation to see this fare in the per-gate totals.</div>`;
    });
  } catch (error) {
    state.offline = false;
    save();
    setNetworkCut(false);
    const banner = $('offline-banner');
    if (banner) banner.hidden = true;
    const toggle = $('offline-toggle');
    if (toggle) toggle.checked = false;
    document.querySelectorAll('#trial-steps li.running').forEach((item) => { item.className = 'failed'; });
    status('trial-status', 'error', `${esc(error.message)} Nothing was hidden: steps above show exactly how far the trial got. Run it again to retry.`);
  }
}

function bind() {
  document.querySelectorAll('.station').forEach((el) => {
    el.addEventListener('click', () => switchTab(el.dataset.tab));
  });
  document.querySelectorAll('[data-goto]').forEach((el) => {
    el.addEventListener('click', () => switchTab(el.dataset.goto));
  });
  $('run-trial').addEventListener('click', (event) => runTrial(event.currentTarget));
  $('reset-demo').addEventListener('click', () => {
    if (!window.confirm('Reset demo accounts, passes and queues stored in this browser? On-chain testnet state stays as it is.')) return;
    state = freshState();
    save();
    setNetworkCut(false);
    render();
  });

  $('create-accounts').addEventListener('click', async (event) => {
    clearStatus('accounts-status');
    try {
      await runButton(event.currentTarget, 'Funding with Friendbot', async () => {
        if (!state.passengerSecret) {
          state.passengerSecret = S.Keypair.random().secret();
          state.gateSecret = S.Keypair.random().secret();
          state.deviceSecret = S.Keypair.random().secret();
          save();
        }
        const passengerHash = await fundWithFriendbot(passengerKp().publicKey());
        const gateHash = await fundWithFriendbot(gateKp().publicKey());
        status('accounts-status', 'success',
          `Demo accounts are funded on testnet.${passengerHash && passengerHash !== 'already funded' ? `<br>${txLink(passengerHash)}` : ''}${gateHash && gateHash !== 'already funded' ? `<br>${txLink(gateHash)}` : ''}`);
      });
      refreshPassenger();
    } catch (error) { status('accounts-status', 'error', esc(error.message)); }
  });

  $('open-pass').addEventListener('click', async (event) => {
    clearStatus('pass-status');
    try {
      if (!passengerKp()) throw new Error('Create and fund demo accounts first.');
      const amount = toStroops($('lock-amount').value);
      const capPerSlip = toStroops($('cap-slip').value);
      const totalCap = toStroops($('cap-total').value);
      const days = Number($('pass-days').value);
      if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error('Pass length must be 1 to 90 days.');
      const expiry = Math.floor(Date.now() / 1000) + days * 24 * 60 * 60;
      const result = await runButton(event.currentTarget, 'Locking funds on chain', () => invoke(
        passengerKp(), config.vaultContract, 'open_pass', [
          args.address(passengerKp().publicKey()),
          args.bytes(Buffer.from(deviceKp().rawPublicKey())),
          args.i128(amount), args.i128(capPerSlip), args.i128(totalCap), args.u64(expiry)
        ]));
      state.pass = {
        id: Number(result.value), expiry,
        lockedStroops: amount.toString(),
        capPerSlipStroops: capPerSlip.toString(),
        totalCapStroops: totalCap.toString()
      };
      state.nextNonce = 1;
      save();
      status('pass-status', 'success', `Pass ${esc(state.pass.id)} is open and funds are locked in the vault.<br>${txLink(result.hash)}`);
      refreshPassenger();
    } catch (error) { status('pass-status', 'error', esc(error.message)); }
  });

  $('top-up').addEventListener('click', async (event) => {
    clearStatus('pass-status');
    try {
      if (!state.pass) throw new Error('Open a pass first.');
      const result = await runButton(event.currentTarget, 'Topping up', () => invoke(
        passengerKp(), config.vaultContract, 'top_up',
        [args.u64(state.pass.id), args.i128(toStroops('1'))]));
      state.pass.lockedStroops = BigInt(result.value).toString();
      state.pass.totalCapStroops = (BigInt(state.pass.totalCapStroops) + toStroops('1')).toString();
      save();
      status('pass-status', 'success', `Locked balance is now ${fromStroops(state.pass.lockedStroops)} XLM.<br>${txLink(result.hash)}`);
      refreshPassenger();
    } catch (error) { status('pass-status', 'error', esc(error.message)); }
  });

  $('refund').addEventListener('click', async (event) => {
    clearStatus('pass-status');
    try {
      if (!state.pass) throw new Error('Open a pass first.');
      const result = await runButton(event.currentTarget, 'Checking refund', () => invoke(
        passengerKp(), config.vaultContract, 'refund', [args.u64(state.pass.id)]));
      status('pass-status', 'success', `Refunded ${fromStroops(BigInt(result.value))} XLM of unspent locked funds.<br>${txLink(result.hash)}`);
    } catch (error) { status('pass-status', 'error', esc(error.message)); }
  });

  $('issue-slip').addEventListener('click', async (event) => {
    clearStatus('slip-status');
    try {
      if (!state.pass || !deviceKp()) throw new Error('Create accounts and lock funds first. A slip needs an open pass.');
      const route = routeById($('slip-route').value);
      const gate = gateById($('slip-gate').value);
      const slip = await runButton(event.currentTarget, 'Signing slip', async () => signSlip(deviceKp(), {
        passId: state.pass.id,
        routeId: route.id,
        gateId: gate.id,
        zone: route.zone,
        amountStroops: route.fareStroops,
        nonce: state.nextNonce,
        expiry: Math.min(state.pass.expiry, Math.floor(Date.now() / 1000) + 6 * 60 * 60)
      }));
      state.nextNonce += 1;
      state.lastSlip = slip;
      state.lastSlipCode = encodeSlipCode(slip);
      save();
      status('slip-status', 'success', `Slip signed locally${isNetworkCut() ? ' while offline mode is on' : ''}. No network was used to sign it.`);
      await showTicket(slip, state.lastSlipCode);
    } catch (error) { status('slip-status', 'error', esc(error.message)); }
  });

  $('sync-pass').addEventListener('click', async (event) => {
    clearStatus('sync-status');
    try {
      if (!gateKp()) throw new Error('Create demo accounts first so the gate has an account to read with.');
      const passId = Number($('sync-pass-id').value);
      if (!Number.isInteger(passId) || passId < 1) throw new Error('Enter the pass id to sync.');
      const pass = await runButton(event.currentTarget, 'Reading pass from chain', () => simulate(
        gateKp().publicKey(), config.vaultContract, 'get_pass', [args.u64(passId)]));
      if (!pass) throw new Error(`Pass ${passId} does not exist in the vault.`);
      state.syncedPasses[String(passId)] = {
        id: passId,
        passenger: pass.passenger,
        devicePubkey: S.StrKey.encodeEd25519PublicKey(Buffer.from(pass.device_pubkey)),
        lockedStroops: BigInt(pass.locked).toString(),
        settledStroops: BigInt(pass.settled).toString(),
        capPerSlipStroops: BigInt(pass.cap_per_slip).toString(),
        totalCapStroops: BigInt(pass.total_cap).toString(),
        expiry: Number(pass.expiry),
        closed: Boolean(pass.closed)
      };
      save();
      status('sync-status', 'success', `Pass ${passId} synced. The gate can now verify its slips with no network.`);
      refreshGate();
    } catch (error) { status('sync-status', 'error', esc(error.message)); }
  });

  $('offline-toggle').addEventListener('change', (event) => {
    state.offline = event.target.checked;
    save();
    setNetworkCut(state.offline);
    $('offline-banner').hidden = !state.offline;
    status('gate-status', 'info', state.offline
      ? 'Offline mode on. Every network call in this app is now cut. Verification below is local.'
      : 'Offline mode off. Network calls work again.');
  });

  $('verify-slip').addEventListener('click', async (event) => {
    clearStatus('gate-status');
    $('verdict').className = 'verdict';
    try {
      const slip = decodeSlipCode($('slip-code').value);
      const gateId = Number($('gate-select').value);
      const attemptsBefore = networkStats().attempts;
      const result = await runButton(event.currentTarget, 'Verifying locally', async () => verifySlipOffline(slip, gateContext(gateId)));
      lastOfflineVerifyAttempts = networkStats().attempts - attemptsBefore;
      renderNetworkCounters();
      renderChecks('gate-checks', result.checks);
      const verdict = $('verdict');
      if (result.ok) {
        state.queue.push(slip);
        state.seenNullifiers.push(nullifierKey(slip));
        save();
        verdict.className = 'verdict show accept';
        verdict.innerHTML = `<div class="big">ACCEPT</div><div class="why">${fromStroops(slip.amountStroops)} XLM fare queued for settlement. Verified ${isNetworkCut() ? 'with the network cut' : 'locally'}. Network attempts during verify: ${lastOfflineVerifyAttempts}. ${esc(formatSettlementWindow(slip))}</div>`;
        refreshGate();
      } else {
        const failed = result.checks.filter((c) => !c.ok).map((c) => c.label).join(', ');
        verdict.className = 'verdict show reject';
        verdict.innerHTML = `<div class="big">REJECT</div><div class="why">Failed: ${esc(failed)}. Nothing was queued.</div>`;
      }
    } catch (error) { status('gate-status', 'error', esc(error.message)); }
  });

  $('scan-slip').addEventListener('click', async () => {
    clearStatus('gate-status');
    if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
      status('gate-status', 'info', 'Camera QR scanning is not available in this browser. Paste the slip code instead, it carries the same signed slip.');
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const video = document.createElement('video');
      video.srcObject = stream;
      video.setAttribute('playsinline', 'true');
      video.style.cssText = 'width:100%;border-radius:12px;margin-top:12px';
      $('gate-status').after(video);
      await video.play();
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      status('gate-status', 'info', 'Camera is on. Point it at the passenger QR code.');
      const deadline = Date.now() + 30000;
      let found = null;
      while (Date.now() < deadline && !found) {
        const codes = await detector.detect(video);
        if (codes.length) found = codes[0].rawValue;
        else await new Promise((resolve) => setTimeout(resolve, 300));
      }
      video.remove();
      if (!found) throw new Error('No QR code was read in 30 seconds. Paste the slip code instead.');
      $('slip-code').value = found;
      status('gate-status', 'success', 'QR code read. Verify it at the validator.');
    } catch (error) {
      status('gate-status', 'error', esc(error.message || 'Camera access was blocked. Paste the slip code instead.'));
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
    }
  });

  $('settle-batch').addEventListener('click', async (event) => {
    clearStatus('settle-status');
    try {
      if (!gateKp()) throw new Error('Create demo accounts first so settlement has a fee payer.');
      if (!state.queue.length) throw new Error('Queue is empty. Accept a slip first.');
      const gateId = Number(state.queue[0].gateId);
      const batch = state.queue.filter((s) => Number(s.gateId) === gateId);
      const gate = gateById(gateId);
      if (!gate) throw new Error(`Gate ${gateId} is not in this app registry.`);
      const result = await runButton(event.currentTarget, 'Settling batch on chain', () => invoke(
        gateKp(), config.vaultContract, 'settle_batch',
        [args.muxed(payoutStrkey(gate)), args.slips(batch)]));
      const total = BigInt(result.value);
      state.queue = state.queue.filter((s) => Number(s.gateId) !== gateId);
      state.settled.unshift({ hash: result.hash, count: batch.length, totalStroops: total.toString(), gateId });
      // Keep the synced pass settled total honest after settlement.
      for (const slip of batch) {
        const synced = state.syncedPasses[String(slip.passId)];
        if (synced) synced.settledStroops = (BigInt(synced.settledStroops) + BigInt(slip.amountStroops)).toString();
      }
      save();
      status('settle-status', 'success', `Settled ${batch.length} slip${batch.length === 1 ? '' : 's'} for ${fromStroops(total)} XLM to ${esc(payoutStrkey(gate))}.<br>${txLink(result.hash)}`);
      refreshGate();
    } catch (error) { status('settle-status', 'error', esc(error.message)); }
  });

  $('load-recon').addEventListener('click', async (event) => {
    clearStatus('recon-status');
    try {
      if (!gateKp()) throw new Error('Create demo accounts first so reconciliation has an account to read with.');
      const rows = await runButton(event.currentTarget, 'Reading vault totals', async () => {
        const out = [];
        for (const gate of gates()) {
          for (const route of routes()) {
            const totals = await simulate(gateKp().publicKey(), config.vaultContract,
              'gate_route_totals', [args.u32(gate.id), args.u32(route.id)]);
            out.push({ gate, route, amount: BigInt(totals.amount), count: Number(totals.count) });
          }
        }
        const merchantBalance = await simulate(gateKp().publicKey(), config.merchantContract, 'balance', []);
        return { out, merchantBalance: BigInt(merchantBalance) };
      });
      const active = rows.out.filter((r) => r.count > 0);
      $('recon-slot').innerHTML = `
        <dl class="kv"><dt>Merchant contract balance</dt><dd>${fromStroops(rows.merchantBalance)} XLM</dd>
        <dt>Seeded gate payouts</dt><dd>W addresses, mux id per gate</dd></dl>
        ${active.length ? `<div class="table-wrap"><table>
          <thead><tr><th>Gate</th><th>Route</th><th class="num">Slips</th><th class="num">Collected</th></tr></thead>
          <tbody>${active.map((r) => `<tr><td>${esc(r.gate.name)}</td><td>${esc(r.route.name)}</td><td class="num">${r.count}</td><td class="num">${fromStroops(r.amount)} XLM</td></tr>`).join('')}</tbody>
        </table></div>` : '<div class="empty">No fares have settled yet. Run the passenger and gate flow, then load reconciliation again.</div>'}`;
      status('recon-status', 'success', 'Reconciliation loaded from the vault on chain.');
    } catch (error) { status('recon-status', 'error', esc(error.message)); }
  });

  $('register-route').addEventListener('click', async (event) => {
    clearStatus('operator-status');
    try {
      if (!gateKp()) throw new Error('Create demo accounts first.');
      const name = $('new-route-name').value.trim();
      if (!name) throw new Error('Give the route a name for this app.');
      const fare = toStroops($('new-route-fare').value);
      const zone = Number($('new-route-zone').value);
      const routeId = 1000 + Math.floor(Math.random() * 800000);
      const result = await runButton(event.currentTarget, 'Registering route', () => invoke(
        gateKp(), config.vaultContract, 'register_route',
        [args.address(gateKp().publicKey()), args.u32(routeId), args.i128(fare), args.u32(zone)]));
      state.customRoutes.push({ id: routeId, name, zone, fareStroops: fare.toString() });
      save();
      status('operator-status', 'success', `Route ${routeId} registered with an immutable fare of ${fromStroops(fare)} XLM. It now appears in the passenger route list.<br>${txLink(result.hash)}`);
      render();
      switchTab('operator');
      status('operator-status', 'success', `Route ${routeId} registered. It now appears in the passenger route list.`);
    } catch (error) { status('operator-status', 'error', esc(error.message)); }
  });

  $('register-gate').addEventListener('click', async (event) => {
    clearStatus('operator-status');
    try {
      if (!gateKp()) throw new Error('Create demo accounts first.');
      const name = $('new-gate-name').value.trim();
      if (!name) throw new Error('Give the gate a name for this app.');
      const muxId = Number($('new-gate-mux').value);
      const gateId = 1000 + Math.floor(Math.random() * 800000);
      const result = await runButton(event.currentTarget, 'Registering gate', () => invoke(
        gateKp(), config.vaultContract, 'register_gate',
        [args.address(gateKp().publicKey()), args.u32(gateId), args.address(gateKp().publicKey()), args.u64(muxId)]));
      state.customGates.push({ id: gateId, name, payout: gateKp().publicKey(), muxId });
      save();
      render();
      switchTab('operator');
      status('operator-status', 'success', `Gate ${gateId} registered with immutable payout ${esc(payoutStrkey(state.customGates[state.customGates.length - 1]))}.<br>${txLink(result.hash)}`);
    } catch (error) { status('operator-status', 'error', esc(error.message)); }
  });

  const needSlip = () => {
    if (!state.lastSlip) throw new Error('Sign a fare slip at the Passenger stop first, then run the attacks against it.');
    return state.lastSlip;
  };
  $('attack-tamper').addEventListener('click', () => {
    clearStatus('attack-status');
    try {
      const slip = { ...needSlip(), amountStroops: (BigInt(needSlip().amountStroops) * 2n).toString() };
      const result = verifySlipOffline(slip, gateContext(slip.gateId));
      renderChecks('attack-checks', result.checks);
      status('attack-status', result.ok ? 'error' : 'success',
        result.ok ? 'Tampered slip passed. That would be a critical bug.' : 'Tampered fare rejected offline. The fare table check and the signature check both fail.');
    } catch (error) { status('attack-status', 'error', esc(error.message)); }
  });
  $('attack-replay-local').addEventListener('click', () => {
    clearStatus('attack-status');
    try {
      const slip = needSlip();
      const result = verifySlipOffline(slip, gateContext(slip.gateId));
      renderChecks('attack-checks', result.checks);
      const nonceCheck = result.checks.find((c) => c.label.startsWith('Nonce'));
      status('attack-status', 'info', nonceCheck && !nonceCheck.ok
        ? 'Replay rejected at this gate by the local nonce registry. No network was used.'
        : 'This gate has not accepted that slip yet, so there is nothing to replay. Accept it at the Gate stop first, then replay it here.');
    } catch (error) { status('attack-status', 'error', esc(error.message)); }
  });
  $('attack-replay-chain').addEventListener('click', async (event) => {
    clearStatus('attack-status');
    try {
      const slip = needSlip();
      if (!gateKp()) throw new Error('Create demo accounts first.');
      const gate = gateById(slip.gateId);
      await runButton(event.currentTarget, 'Simulating settlement', () => simulate(
        gateKp().publicKey(), config.vaultContract, 'settle_batch',
        [args.muxed(payoutStrkey(gate)), args.slips([slip])]));
      status('attack-status', 'info', 'Simulation succeeded, which means this slip has not settled on chain yet. Settle it at the Gate stop first, then simulate the replay.');
    } catch (error) {
      status('attack-status', 'success', `Chain replay rejected in simulation: ${esc(error.message)}`);
    }
  });
}

render();
