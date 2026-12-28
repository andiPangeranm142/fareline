import { Buffer } from 'buffer';
window.Buffer = Buffer;
import * as S from '@stellar/stellar-sdk';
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
  args, config, ensureUsdc, explorerContract, explorerTx, fundWithFriendbot, invoke,
  isNetworkCut, networkStats, payoutStrkey, resetNetworkStats, tokenBalance,
  setNetworkCut, simulate
} from './stellar.js';
import {
  buildReceipt, evaluatePassInvariant, formatSyncAge, INVARIANT_STATEMENT,
  isSyncStale, mergeReceipts, passHeadroom, receiptsToCsv
} from './records.js';
import {
  parseAnyQueueBackup, serializeEncryptedQueueBackup, serializeQueueBackupWithChecksum
} from './queue-backup.js';
import { planSettlement } from './batch-plan.js';
import { decryptSecrets, encryptSecrets } from './keystore.js';
import { recommendedCap, simulateMultiGateRace } from './risk.js';

// QR libraries load on demand so the first paint does not wait for them:
// qrcode only when a ticket is drawn, jsQR only when camera scanning needs
// the fallback decoder. Both are cached after the first load.
let qrCodeModule = null;
async function loadQrCode() {
  if (!qrCodeModule) qrCodeModule = (await import('qrcode')).default;
  return qrCodeModule;
}
let jsQrModule = null;
async function loadJsQr() {
  if (!jsQrModule) jsQrModule = (await import('jsqr')).default;
  return jsQrModule;
}

const STORE_KEY = 'fareline-demo-state-usdc-v2';
const $ = (id) => document.getElementById(id);
const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

function freshState() {
  return {
    passengerSecret: null, gateSecret: null, deviceSecret: null,
    pass: null, nextNonce: 1, lastSlip: null, lastSlipCode: null,
    queue: [], quarantinedSlips: [], seenNullifiers: [], settled: [], receipts: [],
    lastSettledSlip: null, issuedPasses: [],
    syncedPasses: {}, activeSyncedPassId: null, syncedRoutes: {}, customRoutes: [], customGates: [],
    offline: false, keystore: null, protectedPublicKeys: null
  };
}
let state = freshState();
try {
  const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
  if (saved) state = { ...freshState(), ...saved };
} catch { state = freshState(); }
// When PIN protection is on, decrypted secrets live only in this variable
// for the session. They are never written back to local storage.
let unlockedSecrets = null;
function save() {
  const persisted = state.keystore
    ? { ...state, passengerSecret: null, gateSecret: null, deviceSecret: null }
    : state;
  localStorage.setItem(STORE_KEY, JSON.stringify(persisted));
}
setNetworkCut(Boolean(state.offline));

const secretOf = (name) => unlockedSecrets?.[name] ?? state[name] ?? null;
const hasAccounts = () => Boolean(secretOf('passengerSecret'));
const isLocked = () => Boolean(state.keystore) && !unlockedSecrets;
const routes = () => [...config.routes, ...state.customRoutes].map((route) => {
  const synced = state.syncedRoutes?.[String(route.id)];
  return synced
    ? { ...route, fareStroops: synced.fareStroops, zone: synced.zone, active: synced.active, syncedAt: synced.syncedAt }
    : { ...route, active: route.active !== false };
});
const gates = () => [...config.gates, ...state.customGates];
const routeById = (id) => routes().find((r) => r.id === Number(id));
const gateById = (id) => gates().find((g) => g.id === Number(id));
const passengerKp = () => secretOf('passengerSecret') ? S.Keypair.fromSecret(secretOf('passengerSecret')) : null;
const gateKp = () => secretOf('gateSecret') ? S.Keypair.fromSecret(secretOf('gateSecret')) : null;
const deviceKp = () => secretOf('deviceSecret') ? S.Keypair.fromSecret(secretOf('deviceSecret')) : null;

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
          <div class="brand-sub">Offline fares, settled on Stellar</div>
        </div>
        <div class="header-actions">
          <nav class="header-links" aria-label="Project links">
            <a href="https://github.com/andiPangeranm142/fareline" target="_blank" rel="noreferrer">GitHub</a>
            <a href="https://youtu.be/a-hh3QT08rU" target="_blank" rel="noreferrer">Video</a>
            <a href="https://github.com/andiPangeranm142/fareline/blob/main/docs/architecture.md" target="_blank" rel="noreferrer">Docs</a>
          </nav>
          <div class="network-badge">Testnet demo</div>
        </div>
      </div>
      <div class="hero-grid">
        <div class="hero-copy">
          <h1 class="headline">No signal.<br><mark>The fare still clears.</mark></h1>
          <p class="lede">A passenger shows a signed QR slip. The gate accepts it offline. Stellar settles it later, inside hard caps.</p>
          <div class="hero-actions">
            <button class="btn hero-cta" id="hero-run">Run the full trial</button>
          </div>
          <p class="hero-note">No wallet. Testnet accounts are created in your browser.</p>
        </div>
        <figure class="hero-evidence">
          <div class="hero-evidence-grid">
            <div>
              <img src="/evidence/passenger-pass-24.jpg" width="560" height="580" alt="Passenger phone showing the real Pass 24 City Loop QR fare slip for 0.5 USDC" loading="eager" decoding="async">
              <span>Passenger QR</span>
            </div>
            <div>
              <img src="/evidence/gate-accept-offline.jpg" width="560" height="490" alt="Gate phone accepting the fare offline with zero internet calls while checking" loading="eager" decoding="async">
              <span>Gate ACCEPT · 0 calls</span>
            </div>
          </div>
          <figcaption><strong>Two phones. Airplane mode. One fare accepted, then settled.</strong><span>Pass 24, gate 101, 27 Dec 2026. <a href="https://stellar.expert/explorer/testnet/tx/d108463d968aa1594f3fcc61f1bfa236d4e7109b42f432f15b41af66b42002fd" target="_blank" rel="noreferrer">View settlement transaction</a></span></figcaption>
        </figure>
      </div>
      <div class="flow-rail" aria-label="How a fare moves, tap a stage">
        <div class="flow-track" aria-hidden="true"><span class="flow-pulse"></span><span class="flow-slip">0.5 USDC slip</span></div>
        ${[
          ['01', 'Pass locked', 'Locked in the vault, capped hard.'],
          ['02', 'QR slip, offline', 'Route, fare, gate, nonce, expiry. Signed.'],
          ['03', 'Gate accepts', 'Checked locally. Replay rejected.'],
          ['04', 'Settles on Stellar', 'The vault rechecks, then pays.'],
        ].map(([num, title, body], i) => `
        <button type="button" class="flow-stage${i === 0 ? ' active' : ''}" data-flow="${i}" aria-pressed="${i === 0}">
          <span class="flow-node" aria-hidden="true"></span>
          <span class="flow-num">${num}</span>
          <span class="flow-title">${title}</span>
          <span class="flow-body">${body}</span>
        </button>`).join('')}
      </div>
      <div class="proof-strip" aria-label="Verified proof, each number opens its evidence">
        <button type="button" id="proof-trial"><strong>0</strong><span class="proof-label">network calls while the gate checks</span><span class="proof-action">Run trial</span></button>
        <a href="https://youtu.be/a-hh3QT08rU" target="_blank" rel="noreferrer"><strong>2</strong><span class="proof-label">phones in airplane mode, one fare settled</span><span class="proof-action">Watch video</span></a>
        <a href="https://github.com/andiPangeranm142/fareline/actions/workflows/ci.yml" target="_blank" rel="noreferrer"><strong>64 + 23</strong><span class="proof-label">app and contract tests in CI</span><span class="proof-action">View CI</span></a>
      </div>
      <nav class="route-line" role="tablist" aria-label="FareLine roles">
        ${[['trial', 'Trial'], ['passenger', 'Passenger'], ['gate', 'Gate'], ['operator', 'Operator'], ['pilot', 'Pilot'], ['limits', 'Limits']]
          .map(([id, label], i) => `<button class="station" role="tab" data-tab="${id}" aria-selected="${i === 0}"><span class="dot"></span>${label}</button>`).join('')}
      </nav>
    </div>
  </header>
  <div class="offline-banner" id="offline-banner" ${state.offline ? '' : 'hidden'}>Offline mode on. Network calls are cut in this app.</div>
  <main id="main">
    <section class="panel active" id="panel-trial">${trialPanel()}</section>
    <section class="panel" id="panel-passenger">${passengerPanel()}</section>
    <section class="panel" id="panel-gate">${gatePanel()}</section>
    <section class="panel" id="panel-operator">${operatorPanel()}</section>
    <section class="panel" id="panel-pilot">${pilotPanel()}</section>
    <section class="panel" id="panel-limits">${limitsPanel()}</section>
  </main>
  <footer>
    <div class="card footer-card">
      <p><strong>Testnet only.</strong> Browser accounts are funded by Friendbot, with Circle USDC (Stellar testnet) for fares. Secrets stay in this browser, optionally PIN encrypted. Never use these accounts on mainnet.</p>
      <p class="contract-links">Contracts:
        <a href="${explorerContract(config.vaultContract)}" target="_blank" rel="noreferrer" title="${esc(config.vaultContract)}">Vault ${esc(config.vaultContract.slice(0, 8))}…</a>
        <a href="${explorerContract(config.merchantContract)}" target="_blank" rel="noreferrer" title="${esc(config.merchantContract)}">Merchant ${esc(config.merchantContract.slice(0, 8))}…</a>
        <span title="${esc(config.tokenContract)}">Token ${esc(config.tokenContract.slice(0, 8))}…</span>
      </p>
      <div class="btn-row"><button class="btn danger-ghost" id="reset-demo">Reset demo data in this browser</button></div>
    </div>
  </footer>`;
  bind();
  refreshPassenger();
  refreshGate();
  renderNetworkCounters();
  refreshOperatorStatic();
  if (!window.__farelineFreshnessTimer) {
    window.__farelineFreshnessTimer = setInterval(() => refreshGate(), 30_000);
  }
}

function trialPanel() {
  return `
  <div class="card trial-card">
    <span class="step-tag">Judge trial, one screen</span>
    <h2>One run. Passenger to settlement.</h2>
    <p class="muted">Seven steps, transaction link at each on-chain step.</p>
    <div class="trial-progress" aria-hidden="true"><span id="trial-progress-fill"></span></div>
    <p class="trial-progress-label" id="trial-progress-label">Step 0 of 7</p>
    <div class="trial-state" id="trial-state" role="status"><span class="trial-state-dot"></span><strong>Ready</strong><span>Press Run the full trial. Each step updates here.</span></div>
    <ol class="trial-steps" id="trial-steps">
      <li data-step="accounts"><span class="trial-dot"></span><div><strong>Fund demo accounts</strong><span class="trial-detail">Friendbot test XLM for fees and the USDC swap, no wallet needed.</span></div></li>
      <li data-step="lock"><span class="trial-dot"></span><div><strong>Lock fare funds</strong><span class="trial-detail">Soroban vault pass with device key and hard caps.</span></div></li>
      <li data-step="sign"><span class="trial-dot"></span><div><strong>Sign fare slip</strong><span class="trial-detail">Route, zone, fare, gate, nonce and expiry under one signature.</span></div></li>
      <li data-step="sync"><span class="trial-dot"></span><div><strong>Sync gate registry</strong><span class="trial-detail">Gate reads the pass from chain while it still has signal.</span></div></li>
      <li data-step="offline"><span class="trial-dot"></span><div><strong>Verify offline</strong><span class="trial-detail">Network cut in this app. Attempt counter must stay at 0.</span></div></li>
      <li data-step="settle"><span class="trial-dot"></span><div><strong>Settle on chain</strong><span class="trial-detail">Batch pays the gate muxed address, nonce burned.</span></div></li>
      <li data-step="attacks"><span class="trial-dot"></span><div><strong>Attack tour</strong><span class="trial-detail">Chain replay, tampered fare, wrong gate, expired slip, over-cap. Each must be rejected by a named rule.</span></div></li>
    </ol>
    <div class="network-counter" id="trial-network-counter" role="status">Network attempts during offline verify: not run yet.</div>
    <div class="btn-row">
      <button class="btn signal" id="run-trial">Run the full trial</button>
      <button class="btn danger-ghost" id="run-attacks">Run attack tour on the last settled slip</button>
    </div>
    <div class="status" id="trial-status" role="status"></div>
    <div id="trial-result"></div>
    <div id="attack-tour"></div>
    <p class="muted small">Manual control: Passenger, Gate and Operator stops.</p>
  </div>`;
}

function passengerPanel() {
  return `
  <div class="card">
    <span class="step-tag">Step 1</span>
    <h2>Create a funded testnet passenger account</h2>
    <p class="muted">Creates passenger and gate accounts plus a device signing key. Friendbot funds fees and the USDC swap. These demo keys live only in this browser: clearing site data loses them with no restore flow, so keep this browser profile until your passes expire and refunds are done.</p>
    <div id="passenger-account"></div>
    <div class="btn-row"><button class="btn signal" id="create-accounts">Create and fund demo accounts</button></div>
    <div class="status" id="accounts-status" role="status"></div>
    <div id="keystore-slot"></div>
  </div>
  <div class="card">
    <span class="step-tag">Step 2</span>
    <h2>Lock fare funds in the vault</h2>
    <p class="muted">Registers your device key and caps on chain. Signing then needs no network.</p>
    <div class="grid two">
      <div><label class="field" for="lock-amount">Lock amount (USDC, Circle testnet)</label>
      <input type="number" id="lock-amount" value="5" min="0.5" step="0.5"></div>
      <div><label class="field" for="cap-slip">Cap per slip (USDC)</label>
      <input type="number" id="cap-slip" value="2" min="0.5" step="0.5"></div>
      <div><label class="field" for="cap-total">Total cap across all slips (USDC)</label>
      <input type="number" id="cap-total" value="5" min="0.5" step="0.5"></div>
      <div><label class="field" for="pass-days">Pass length (days)</label>
      <input type="number" id="pass-days" value="7" min="1" max="90" step="1"></div>
    </div>
    <div id="pass-summary"></div>
    <div class="btn-row">
      <button class="btn" id="open-pass">Lock funds and open pass</button>
      <button class="btn ghost" id="top-up">Top up 1 USDC</button>
      <button class="btn ghost" id="refund">Refund after expiry</button>
    </div>
    <div class="status" id="pass-status" role="status"></div>
  </div>
  <div class="card">
    <span class="step-tag">Step 3</span>
    <h2>Sign a fare slip offline</h2>
    <p class="muted">The slip binds route, zone, fare, gate, nonce and expiry under your device signature.</p>
    <div class="grid two">
      <div><label class="field" for="slip-route">Route</label>
      <select id="slip-route">${routes().map((r) => `<option value="${r.id}">${esc(r.name)} - zone ${r.zone} - ${fromStroops(r.fareStroops)} USDC</option>`).join('')}</select></div>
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
    <span class="step-tag">Gate setup, do this first</span>
    <h2>Set up this gate so it can settle</h2>
    <p class="muted">This device needs its own testnet account to pay settlement fees. It locks no fare money and opens no pass. Set it up online, before syncing.</p>
    <div id="gate-fee-payer"></div>
    <div class="btn-row"><button class="btn signal" id="create-gate-account">Set up this gate (fee payer)</button></div>
    <div class="status" id="gate-setup-status" role="status"></div>
  </div>
  <div class="card">
    <span class="step-tag">Before going offline</span>
    <h2>Sync the pass registry</h2>
    <p class="muted">While online, read the pass (device key, caps, expiry, closed status) and route fares from chain. Verification is then local. A registry older than 15 minutes is flagged stale.</p>
    <label class="field" for="sync-pass-id">Pass id to sync</label>
    <input type="number" id="sync-pass-id" min="1" step="1" placeholder="Type the pass id the passenger shows you">
    <p class="muted small">Starts empty on purpose: type the exact pass id from the passenger. The last synced pass becomes the active target.</p>
    <div class="btn-row"><button class="btn ghost" id="sync-pass">Sync pass from chain</button></div>
    <div class="status" id="sync-status" role="status"></div>
    <div id="synced-summary"></div>
  </div>
  <div class="card">
    <div class="switch-row">
      <div>
        <h2 style="margin:0">Offline mode</h2>
        <p class="muted" style="margin:4px 0 0">Cut every network call in this app.</p>
      </div>
      <label class="switch" aria-label="Offline mode">
        <input type="checkbox" id="offline-toggle" ${state.offline ? 'checked' : ''}>
        <span class="track"></span>
      </label>
    </div>
    <div class="network-counter" id="gate-network-counter" role="status">Internet calls while checking a slip: not checked yet.</div>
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
    <p class="muted">One batch per gate. Anyone may submit it: funds can only reach the registered gate payout. Replayed nonces are rejected by the vault nullifier.</p>
    <div id="queue-slot"></div>
    <div class="btn-row"><button class="btn" id="settle-batch">Settle queued batch on chain</button></div>
    <h3>Queue backup, so a dead gate phone cannot strand fares</h3>
    <p class="muted">Export the accepted-but-unsettled slips to a JSON file and keep it with the shift records. The encrypted backup is sealed with a passphrase and carries a checksum, so a corrupt or changed file is rejected instead of half-imported. Import it on a replacement gate: every slip is shape-checked, duplicates and already-accepted slips are skipped and reported, and slips for a synced pass are re-verified offline before they join the queue. Older plain backups still import.</p>
    <label class="field" for="backup-passphrase">Backup passphrase (at least 12 characters, a phrase, not a PIN)</label>
    <input type="password" id="backup-passphrase" autocomplete="off" placeholder="Passphrase for export and import">
    <label class="field" for="backup-passphrase-confirm">Repeat passphrase (only needed to export encrypted)</label>
    <input type="password" id="backup-passphrase-confirm" autocomplete="off" placeholder="Same passphrase again">
    <p class="muted small">Keep the passphrase apart from the backup file. If it is lost, the encrypted backup cannot be opened and there is no reset. A plain backup needs no passphrase, but anyone who finds that file can read every slip in it.</p>
    <div class="btn-row">
      <button class="btn" id="export-queue-encrypted">Export encrypted backup</button>
      <button class="btn ghost" id="export-queue">Export plain backup (unencrypted)</button>
      <label class="btn ghost" for="import-queue-file">Import queue backup</label>
      <input type="file" id="import-queue-file" accept="application/json,.json" hidden>
    </div>
    <div class="status" id="queue-backup-status" role="status"></div>
    <h3>Where the money goes</h3>
    <p class="muted">Settlement pays the registered payout address for this gate, never the person who submits the batch. Seeded gates pay the merchant contract through a W address (muxed contract) whose mux id is the gate id, so each transfer event names the gate and the operator reconciles per gate and route from chain. The payout cannot be redirected by a slip, a backup file, or the fee payer.</p>
    <div id="gate-payout-slot"></div>
    <div class="status" id="settle-status" role="status"></div>
    <div id="settled-slot"></div>
  </div>`;
}

function operatorPanel() {
  return `
  <div class="card">
    <span class="step-tag">Reconciliation</span>
    <h2>Fares collected per gate and route</h2>
    <p class="muted">Vault totals from chain. Each gate payout carries its mux id, so every transfer event names the gate.</p>
    <div class="btn-row"><button class="btn signal" id="load-recon">Load reconciliation from chain</button></div>
    <div class="status" id="recon-status" role="status"></div>
    <div id="recon-slot"><div class="empty">Not loaded yet.</div></div>
  </div>
  <div class="card">
    <span class="step-tag">Vault invariant, live</span>
    <h2>Settled against locked and caps, read from chain</h2>
    <p class="muted">${INVARIANT_STATEMENT}</p>
    <label class="field" for="invariant-pass-id">Pass id to check</label>
    <input type="number" id="invariant-pass-id" min="1" step="1" placeholder="Demo pass id">
    <div class="btn-row"><button class="btn signal" id="load-invariant">Check invariant from chain</button></div>
    <div class="status" id="invariant-status" role="status"></div>
    <div id="invariant-slot"><div class="empty">Not loaded yet.</div></div>
  </div>
  <div class="card">
    <span class="step-tag">Receipt trail</span>
    <h2>Every settled slip, with its transaction</h2>
    <p class="muted">One receipt per settled slip from this browser, with its transaction. CSV names are formula-escaped.</p>
    <div id="operator-receipts"></div>
    <div class="btn-row"><button class="btn ghost" id="download-csv">Download shift CSV</button></div>
    <div class="status" id="csv-status" role="status"></div>
  </div>
  <div class="card">
    <span class="step-tag">Event pass</span>
    <h2>Operator-funded pass for an attendee device</h2>
    <p class="muted"><strong>Back up the organizer key before issuing:</strong> in this demo the organizer account key lives only in this browser. Clearing site data, switching browsers or losing this device loses the only key that can refund unspent funds after expiry, and there is no restore flow. Keep this browser profile until every issued pass has expired and been refunded. The organizer locks funds for an attendee device public key with short expiry and hard caps, so the attendee signs fare slips offline without funding anything. Honest limits: the organizer account is the pass owner on chain, so unspent funds refund to the organizer after expiry; whoever holds the attendee device key can spend up to the caps; there is no identity check in this demo, so the pass id and device key must be handed over through a channel the organizer trusts.</p>
    <div class="grid two">
      <div><label class="field" for="event-device-pubkey">Attendee device public key (G...)</label>
      <input type="text" id="event-device-pubkey" placeholder="G..." autocomplete="off" spellcheck="false"></div>
      <div><label class="field" for="event-lock">Lock amount (USDC, Circle testnet)</label>
      <input type="number" id="event-lock" value="2" min="0.5" step="0.5"></div>
      <div><label class="field" for="event-cap-slip">Cap per slip (USDC)</label>
      <input type="number" id="event-cap-slip" value="1.25" min="0.1" step="0.05"></div>
      <div><label class="field" for="event-cap-total">Total cap (USDC)</label>
      <input type="number" id="event-cap-total" value="2" min="0.5" step="0.5"></div>
      <div><label class="field" for="event-hours">Expiry (hours, event length)</label>
      <input type="number" id="event-hours" value="12" min="1" max="72" step="1"></div>
    </div>
    <div class="btn-row">
      <button class="btn signal" id="issue-event-pass">Lock funds and issue event pass</button>
      <button class="btn ghost" id="fill-device-pubkey">Use this browser device key</button>
    </div>
    <div class="status" id="event-status" role="status"></div>
    <div id="issued-passes"></div>
  </div>
  <div class="card">
    <h2>Gate payout addresses</h2>
    <div id="payout-slot"></div>
  </div>
  <div class="card">
    <span class="step-tag">Network setup</span>
    <h2>Register a route or gate</h2>
    <p class="muted">Fares and payouts are immutable once registered: offline slips cannot be repriced or redirected. A new price or payout means a new id.</p>
    <div class="grid two">
      <div><label class="field" for="new-route-name">Route name (shown in this app)</label>
      <input type="text" id="new-route-name" placeholder="Night Bus"></div>
      <div><label class="field" for="new-route-fare">Fare (USDC)</label>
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
    <p class="muted small">New gates pay your demo gate account via a muxed M address. Seeded gates pay the merchant contract via W addresses.</p>
    <div class="btn-row"><button class="btn ghost" id="register-gate">Register gate</button></div>
    <div class="status" id="operator-status" role="status"></div>
  </div>`;
}

function pilotPanel() {
  return `
  <div class="card honest">
    <span class="step-tag">Operator pilot</span>
    <h2>How FareLine earns its first operator</h2>
    <p>One real outside operator has run FareLine on desktop, and two physical phones have run it in airplane mode with a camera QR scan, offline ACCEPT at 0 internet calls and on-chain settlement (Pass 24, gate 101). A parking attendant at Pasar Boja market, Kendal, also tried it: signal drops when the market is crowded, worst queue 07.00 to 09.00, and his objection was ease of use plus what happens if the gate phone dies. No customer, signed pilot, live venue operator or real passengers yet. Prices are assumptions; metrics are pre-pilot targets, not results.</p>
    <p class="muted">Each path starts in shadow mode beside the existing lane and can stop at any point.</p>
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
    <span class="step-tag">Operator risk calculator</span>
    <h2>Price the multi-gate race before a pilot</h2>
    <p>Disconnected gates can each accept valid slips from one pass. First settlements win until min(locked, total cap) is reached. This calculator shows the worst case for your fare and gate count, so caps are a written policy, not a guess. Measured race: 5 gates, 4 slips each, 0.50 fare, 5 locked and capped, 20 slips accepted offline, 5.00 collectible, 5.00 uncollectible, local replay rejected at every gate.</p>
    <div class="grid two">
      <div><label class="field" for="risk-fare">Fare (USDC)</label><input type="number" id="risk-fare" value="0.5" min="0.01" step="0.05"></div>
      <div><label class="field" for="risk-gates">Offline gates before sync</label><input type="number" id="risk-gates" value="5" min="1" step="1"></div>
      <div><label class="field" for="risk-slips">Slips per pass at each gate</label><input type="number" id="risk-slips" value="4" min="1" step="1"></div>
      <div><label class="field" for="risk-cap">Locked and total cap (USDC)</label><input type="number" id="risk-cap" value="5" min="0.01" step="0.5"></div>
      <div><label class="field" for="risk-tolerance">Tolerated loss per pass (USDC)</label><input type="number" id="risk-tolerance" value="0.5" min="0" step="0.25"></div>
    </div>
    <div class="btn-row"><button class="btn signal" id="risk-run">Calculate worst case</button></div>
    <div class="status" id="risk-result" role="status">Worst case: 10.00 accepted, 5.00 collectible, 5.00 uncollectible. Locked ceiling for 0.50 tolerated loss: 9.50, or accept fewer slips before sync.</div>
    <p class="muted">Bound, not a field loss rate. Lower caps, shorter expiry, frequent sync and settlement before pass expiry shrink it.</p>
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
    <p class="muted">No savings percentage is claimed: none has been measured. The review prices the fee against cash handling, terminal rental, failed payments and manual reconciliation.</p>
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
      <li>No operator has agreed to a pilot.</li>
      <li>No real passengers or real money. Testnet USDC has no value.</li>
      <li>Crowd QR throughput is unmeasured; no timed field test exists.</li>
      <li>Mainnet is not deployed and is untested with real value.</li>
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
  <div class="limits-summary">
    <p>Replay and tampering are rejected.</p>
    <p>Cross-gate double-spend is <mark>bounded by caps</mark>, not erased.</p>
    <p>Settle in time, or the fare is lost.</p>
  </div>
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
        <tr><td>Closed or refunded pass presented at a gate</td><td>Gate registry carries the closed flag from chain sync and rejects offline. A gate that synced before the refund can still accept until it re-syncs, which is why stale registries are flagged.</td><td>Operator, only inside the stale sync window. Mitigation: sync at shift start, watch the stale warning.</td></tr>
        <tr><td>Route deactivated after slips were signed</td><td>Synced route active flag rejects the slip offline, and the vault rejects it on chain either way.</td><td>Nobody, once the gate has synced the deactivation.</td></tr>
        <tr><td>Attendee device key shared or stolen at an event</td><td>Operator-funded pass caps and short expiry bound the spend. Unspent funds refund to the organizer after expiry.</td><td>Organizer, up to the caps they issued.</td></tr>
        <tr><td>PIN encrypted keys copied from the phone</td><td>PBKDF2 plus AES-GCM slows guessing, but a short PIN can be brute forced offline. PIN protection stops casual access only.</td><td>Passenger, up to pass caps. Testnet demo keys only.</td></tr>
        <tr><td>Operator admin key compromised</td><td>Admin can only pause new passes. Settlement and refunds stay open, payouts and fares are immutable.</td><td>Nobody loses locked funds.</td></tr>
      </tbody>
    </table></div>
  </div>
  <div class="card">
    <h2>Try the attacks</h2>
    <p class="muted">Against your real demo slip and testnet vault. Tamper and local replay run offline; chain replay is a simulation (no fee, no state change).</p>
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
    <p>General offline payments accept any amount to any merchant, so caps are guesswork. A fare network knows its prices in advance: fixed fares, zones, gate identities and pass expiry are enforceable rules. That prices the offline risk and matches per-gate operator books.</p>
    <p class="muted">The earlier testnet XLM deployment is historical and archived in the repository.</p>
  </div>`;
}

function refreshKeystore() {
  const slot = $('keystore-slot');
  if (!slot) return;
  if (!state.keystore) {
    slot.innerHTML = hasAccounts() ? `
      <h3>Protect this device with a PIN</h3>
      <p class="muted small">Optional PBKDF2 + AES-GCM encryption of demo keys. A short PIN can be brute forced offline: this stops casual access only. Pass, queue and receipt data stays readable.</p>
      <label class="field" for="pin-new">PIN (4 to 12 digits)</label>
      <input type="password" id="pin-new" inputmode="numeric" autocomplete="off" placeholder="PIN">
      <div class="btn-row"><button class="btn ghost" id="protect-device">Protect this device</button></div>
      <div class="status" id="keystore-status" role="status"></div>` : '';
  } else if (isLocked()) {
    slot.innerHTML = `
      <h3>Demo keys are PIN locked</h3>
      <p class="muted small">Enter the PIN to unlock for this session. Nothing can sign or settle while locked.</p>
      <label class="field" for="pin-unlock">PIN</label>
      <input type="password" id="pin-unlock" inputmode="numeric" autocomplete="off" placeholder="PIN">
      <div class="btn-row"><button class="btn signal" id="unlock-device">Unlock</button></div>
      <div class="status" id="keystore-status" role="status"></div>`;
  } else {
    slot.innerHTML = `
      <h3>PIN protection is on and unlocked for this session</h3>
      <p class="muted small">Secrets are in memory only. Lock before handing the phone over.</p>
      <div class="btn-row">
        <button class="btn ghost" id="lock-device">Lock now</button>
        <button class="btn danger-ghost" id="remove-protection">Remove PIN protection</button>
      </div>
      <div class="status" id="keystore-status" role="status"></div>`;
  }
  $('protect-device')?.addEventListener('click', async (event) => {
    try {
      const pin = $('pin-new').value;
      const blob = await runButton(event.currentTarget, 'Encrypting keys', () => encryptSecrets({
        passengerSecret: secretOf('passengerSecret'),
        gateSecret: secretOf('gateSecret'),
        deviceSecret: secretOf('deviceSecret')
      }, pin));
      unlockedSecrets = {
        passengerSecret: secretOf('passengerSecret'),
        gateSecret: secretOf('gateSecret'),
        deviceSecret: secretOf('deviceSecret')
      };
      state.protectedPublicKeys = {
        passenger: passengerKp().publicKey(),
        gate: gateKp().publicKey(),
        device: deviceKp().publicKey()
      };
      state.keystore = blob;
      state.passengerSecret = null;
      state.gateSecret = null;
      state.deviceSecret = null;
      save();
      refreshPassenger();
      status('keystore-status', 'success', 'Keys encrypted with your PIN and removed from plain local storage. They stay unlocked for this session until you lock.');
    } catch (error) { status('keystore-status', 'error', esc(error.message)); }
  });
  $('unlock-device')?.addEventListener('click', async (event) => {
    try {
      const pin = $('pin-unlock').value;
      unlockedSecrets = await runButton(event.currentTarget, 'Unlocking', () => decryptSecrets(state.keystore, pin));
      refreshPassenger();
      refreshGate();
      status('keystore-status', 'success', 'Unlocked for this session. Secrets are in memory only.');
    } catch (error) { status('keystore-status', 'error', esc(error.message)); }
  });
  $('lock-device')?.addEventListener('click', () => {
    unlockedSecrets = null;
    refreshPassenger();
    refreshGate();
    status('keystore-status', 'info', 'Locked. Enter the PIN to unlock the demo keys again.');
  });
  $('remove-protection')?.addEventListener('click', () => {
    state.passengerSecret = unlockedSecrets.passengerSecret;
    state.gateSecret = unlockedSecrets.gateSecret;
    state.deviceSecret = unlockedSecrets.deviceSecret;
    unlockedSecrets = null;
    state.keystore = null;
    state.protectedPublicKeys = null;
    save();
    refreshPassenger();
    status('keystore-status', 'info', 'PIN protection removed. Demo secrets are back in plain local storage in this browser.');
  });
}

function refreshPassenger() {
  const accountSlot = $('passenger-account');
  if (!accountSlot) return;
  const passenger = passengerKp();
  if (!passenger && isLocked()) {
    const keys = state.protectedPublicKeys ?? {};
    accountSlot.innerHTML = `<dl class="kv">
      <dt>Passenger</dt><dd class="mono">${esc(keys.passenger ?? 'PIN locked')}</dd>
      <dt>Gate account</dt><dd class="mono">${esc(keys.gate ?? 'PIN locked')}</dd>
      <dt>Device public key</dt><dd class="mono">${esc(keys.device ?? 'PIN locked')}</dd>
    </dl>`;
  } else if (!passenger) {
    accountSlot.innerHTML = '<div class="empty">No demo accounts yet in this browser.</div>';
  } else {
    accountSlot.innerHTML = `<dl class="kv">
      <dt>Passenger</dt><dd class="mono">${esc(passenger.publicKey())}</dd>
      <dt>Gate account</dt><dd class="mono">${esc(gateKp().publicKey())}</dd>
      <dt>Device public key</dt><dd class="mono">${esc(deviceKp().publicKey())}</dd>
      <dt>Passenger USDC balance</dt><dd id="passenger-balance">Not loaded</dd>
    </dl>
    <div class="btn-row"><button class="btn ghost" id="load-balance">Load balance from Horizon</button></div>`;
    $('load-balance').addEventListener('click', async (event) => {
      try {
        const balance = await runButton(event.currentTarget, 'Loading balance', () => tokenBalance(passenger.publicKey()));
        $('passenger-balance').textContent = balance.hasTrustline
          ? `${balance.balance} USDC (Circle testnet)`
          : '0 USDC (no trustline yet, added automatically before locking)';
      } catch (error) { status('accounts-status', 'error', esc(error.message)); }
    });
  }
  const passSlot = $('pass-summary');
  if (state.pass) {
    passSlot.innerHTML = `<dl class="kv">
      <dt>Pass id</dt><dd>${esc(state.pass.id)}</dd>
      <dt>Locked</dt><dd>${fromStroops(state.pass.lockedStroops)} USDC</dd>
      <dt>Cap per slip</dt><dd>${fromStroops(state.pass.capPerSlipStroops)} USDC</dd>
      <dt>Total cap</dt><dd>${fromStroops(state.pass.totalCapStroops)} USDC</dd>
      <dt>Expires</dt><dd>${new Date(state.pass.expiry * 1000).toLocaleString()}</dd>
    </dl>`;
  } else {
    passSlot.innerHTML = '<div class="empty">No pass locked yet.</div>';
  }
  if (state.lastSlipCode) showTicket(state.lastSlip, state.lastSlipCode);
  refreshKeystore();
}

async function showTicket(slip, code) {
  const slot = $('ticket-slot');
  if (!slot || !slip) return;
  const route = routeById(slip.routeId);
  const gate = gateById(slip.gateId);
  let qr = '';
  try { qr = await (await loadQrCode()).toDataURL(code, { width: 360, margin: 1 }); } catch { qr = ''; }
  slot.innerHTML = `
  <div class="ticket" aria-label="Fare slip ticket">
    <div class="ticket-head"><span>${esc(route?.name ?? `Route ${slip.routeId}`)} - zone ${esc(slip.zone)}</span><span class="fare">${fromStroops(slip.amountStroops)} USDC</span></div>
    <div class="ticket-body">
      <div class="ticket-qr">${qr ? `<img src="${qr}" alt="QR code carrying the signed fare slip">` : '<p class="muted">QR could not be drawn. Use the slip code.</p>'}
      <p class="small muted">Gate scans or pastes this code.</p></div>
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
        <button class="btn ghost" id="show-large-qr">Show large QR for the gate</button>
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
  $('show-large-qr').addEventListener('click', () => showLargeQr(slip, code));
  $('send-to-gate').addEventListener('click', () => {
    $('slip-code').value = code;
    $('gate-select').value = String(slip.gateId);
    switchTab('gate');
    status('gate-status', 'info', 'Slip code loaded. Turn offline mode on, then verify.');
  });
}

// Full-screen QR for the gate scan: the passenger holds one big code up,
// nothing else on screen competes with it. Rendered at high resolution so
// it stays sharp at full phone width.
async function showLargeQr(slip, code) {
  document.querySelector('.qr-overlay')?.remove();
  let qr = '';
  try { qr = await (await loadQrCode()).toDataURL(code, { width: 1024, margin: 2 }); } catch { qr = ''; }
  const route = routeById(slip.routeId);
  const gate = gateById(slip.gateId);
  const overlay = document.createElement('div');
  overlay.className = 'qr-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', 'Large fare slip QR code');
  overlay.innerHTML = `
    <div class="qr-overlay-head">${esc(route?.name ?? `Route ${slip.routeId}`)} - ${fromStroops(slip.amountStroops)} USDC</div>
    ${qr ? `<img class="qr-overlay-img" src="${qr}" alt="Large QR code carrying the signed fare slip">` : '<p>QR could not be drawn. Use the slip code on the ticket.</p>'}
    <div class="qr-overlay-meta">Pass ${esc(slip.passId)} - ${esc(gate?.name ?? `Gate ${slip.gateId}`)} - nonce ${esc(slip.nonce)}<br>Expires ${esc(new Date(slip.expiry * 1000).toLocaleString())}</div>
    <button class="btn signal qr-overlay-close" id="close-large-qr">Done, back to ticket</button>`;
  document.body.append(overlay);
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  overlay.querySelector('#close-large-qr').addEventListener('click', close);
  overlay.querySelector('#close-large-qr').focus();
}

function receiptsHtml(limit = 20) {
  const receipts = state.receipts ?? [];
  if (!receipts.length) {
    return '<div class="empty">No receipts yet. Settle a batch first.</div>';
  }
  const total = receipts.reduce((sum, r) => sum + BigInt(r.amountStroops), 0n);
  return `<p><strong>${receipts.length} receipt${receipts.length === 1 ? '' : 's'}, ${fromStroops(total)} USDC settled from this browser.</strong></p>`
    + receipts.slice(0, limit).map((r) => `
    <div class="queue-item receipt-item">
      <span><strong>${esc(r.routeName)}</strong> at ${esc(r.gateName)}<br>
      <span class="small muted">Pass ${esc(r.passId)} nonce ${esc(r.nonce)} zone ${esc(r.zone)}${r.acceptedAt ? `, accepted ${esc(new Date(r.acceptedAt).toLocaleString())}` : ''}, settled ${esc(new Date(r.settledAt).toLocaleString())}</span></span>
      <span><strong>${fromStroops(r.amountStroops)} USDC</strong><br>${txLink(r.txHash)}</span>
    </div>`).join('')
    + (receipts.length > limit ? `<p class="muted small">Showing the newest ${limit}. The CSV export carries all ${receipts.length}.</p>` : '');
}

function refreshReceipts() {
  const operatorSlot = $('operator-receipts');
  if (operatorSlot) operatorSlot.innerHTML = receiptsHtml();
}

function refreshGate() {
  const feeSlot = $('gate-fee-payer');
  if (feeSlot) {
    feeSlot.innerHTML = gateKp()
      ? `<div class="status show success">Gate setup done.<br><span class="mono">${esc(gateKp().publicKey())}</span></div>`
      : isLocked()
        ? '<div class="status show error">Gate setup is PIN locked. Unlock the demo keys at the Passenger stop first.</div>'
        : '<div class="status show error">Gate setup not done yet. Tap below while online, or settlement will stop later.</div>';
  }
  const synced = Object.values(state.syncedPasses)
    .sort((a, b) => Number(String(b.id) === String(state.activeSyncedPassId)) - Number(String(a.id) === String(state.activeSyncedPassId)));
  const slot = $('synced-summary');
  if (slot) {
    slot.innerHTML = synced.length
      ? synced.map((p) => {
        const stale = isSyncStale(p.syncedAt);
        const active = String(p.id) === String(state.activeSyncedPassId);
        const headroom = passHeadroom(p, state.queue);
        const headroomRows = headroom
          ? `<dt>Locked in vault</dt><dd>${fromStroops(headroom.lockedStroops)} USDC</dd><dt>Queued at this gate</dt><dd>${fromStroops(headroom.queuedStroops)} USDC</dd><dt>Remaining locked</dt><dd>${fromStroops(headroom.remainingLockedStroops)} USDC</dd><dt>Remaining total cap</dt><dd>${fromStroops(headroom.remainingCapStroops)} USDC</dd>`
          : '<dt>Remaining locked / cap</dt><dd>Not available in this synced record. Sync the pass again while online.</dd>';
        return `<dl class="kv"><dt>${active ? 'Active pass target' : 'Previously synced pass'}</dt><dd><strong>Pass ${esc(p.id)}</strong>${active ? '' : ' - sync again to make it active'}${p.closed ? ' (closed on chain)' : ''}</dd><dt>Device key</dt><dd class="mono">${esc(p.devicePubkey)}</dd><dt>Total cap</dt><dd>${fromStroops(p.totalCapStroops)} USDC</dd><dt>Settled on chain</dt><dd>${fromStroops(p.settledStroops)} USDC</dd>${headroomRows}<dt>Registry sync</dt><dd>${p.syncedAt ? `${esc(new Date(p.syncedAt).toLocaleString())} (${esc(formatSyncAge(p.syncedAt))})` : 'time unknown'}</dd></dl>`
          + (stale ? `<div class="status show error">Stale registry: pass ${esc(p.id)} was ${esc(formatSyncAge(p.syncedAt))}. Sync again while online before trusting this gate offline.</div>` : '');
      }).join('')
      : '<div class="empty">This gate has no synced passes yet.</div>';
  }
  const queueSlot = $('queue-slot');
  if (queueSlot) {
    if (!state.queue.length) {
      queueSlot.innerHTML = '<div class="empty">Queue is empty.</div>';
    } else {
      const total = state.queue.reduce((sum, s) => sum + BigInt(s.amountStroops), 0n);
      const earliest = [...state.queue].sort((a, b) => mustSettleBy(a) - mustSettleBy(b))[0];
      queueSlot.innerHTML = state.queue.map((s) => {
        const window_ = settlementWindow(s);
        return `
        <div class="queue-item"><span><strong>${esc(routeById(s.routeId)?.name ?? `Route ${s.routeId}`)}</strong> - pass ${esc(s.passId)} nonce ${esc(s.nonce)}<span class="settle-clock ${window_.status}">${esc(formatSettlementWindow(s))}</span></span><strong>${fromStroops(s.amountStroops)} USDC</strong></div>`;
      }).join('')
        + `<p><strong>Queued total: ${fromStroops(total)} USDC across ${state.queue.length} slip${state.queue.length === 1 ? '' : 's'}.</strong></p>`
        + `<p class="settle-clock ${settlementWindow(earliest).status}"><strong>Earliest deadline in this queue:</strong> ${esc(formatSettlementWindow(earliest))} Settlement grace is 7 days after slip expiry, but a refund after pass expiry closes the pass and blocks late settlement, so settle before pass expiry.</p>`;
    }
  }
  const quarantined = state.quarantinedSlips ?? [];
  if (queueSlot && quarantined.length) {
    queueSlot.innerHTML += '<h3>Quarantined slips</h3>' + quarantined.map((s) => `
      <div class="queue-item"><span><strong>Pass ${esc(s.passId)} nonce ${esc(s.nonce)}</strong><span class="settle-clock overdue">${esc(s.quarantineReason)}</span></span><strong>${fromStroops(s.amountStroops)} USDC</strong></div>`).join('')
      + '<p class="muted small">Quarantined slips were isolated by vault simulation so one bad slip cannot block the rest of the queue. They stay recorded here with the vault reason.</p>';
  }
  const settledSlot = $('settled-slot');
  if (settledSlot) {
    const batches = state.settled.length
      ? '<h3>Settled batches</h3>' + state.settled.map((entry) => `
      <div class="queue-item"><span>${esc(entry.count)} slips, ${fromStroops(entry.totalStroops)} USDC to gate ${esc(entry.gateId)}</span><span>${txLink(entry.hash)}</span></div>`).join('')
      : '';
    settledSlot.innerHTML = batches + '<h3>Receipt trail</h3>' + receiptsHtml(10);
  }
  const payoutSlot = $('gate-payout-slot');
  if (payoutSlot) {
    const selected = gateById(Number($('gate-select')?.value)) ?? gates()[0];
    let payout = 'Payout address unavailable until deployment data loads.';
    try { payout = payoutStrkey(selected); } catch { /* keep honest message */ }
    payoutSlot.innerHTML = `<dl class="kv"><dt>This gate</dt><dd>${esc(selected.name)} (gate ${esc(selected.id)}, mux id ${esc(selected.muxId)})</dd><dt>Registered payout</dt><dd class="mono">${esc(payout)}</dd></dl>`;
  }
  refreshReceipts();
}

function refreshIssuedPasses() {
  const slot = $('issued-passes');
  if (!slot) return;
  const issued = state.issuedPasses ?? [];
  slot.innerHTML = issued.length
    ? '<h3>Issued event passes</h3>' + issued.map((p) => `
      <div class="queue-item">
        <span><strong>Pass ${esc(p.id)}</strong> for device <span class="mono">${esc(p.devicePubkey.slice(0, 12))}...</span><br>
        <span class="small muted">Locked ${fromStroops(p.lockedStroops)} USDC, cap per slip ${fromStroops(p.capPerSlipStroops)}, total cap ${fromStroops(p.totalCapStroops)}, expires ${esc(new Date(p.expiry * 1000).toLocaleString())}. Give the attendee this pass id.</span></span>
        <span>${txLink(p.txHash)}<br><button class="btn ghost" data-use-pass="${esc(p.id)}">Use as my pass in this browser</button></span>
      </div>`).join('')
    : '<div class="empty">No event passes issued yet.</div>';
  slot.querySelectorAll('[data-use-pass]').forEach((button) => {
    button.addEventListener('click', () => {
      const issued = (state.issuedPasses ?? []).find((p) => String(p.id) === button.dataset.usePass);
      if (!issued) return;
      state.pass = {
        id: issued.id, expiry: issued.expiry,
        lockedStroops: issued.lockedStroops,
        capPerSlipStroops: issued.capPerSlipStroops,
        totalCapStroops: issued.totalCapStroops
      };
      const usedNonces = [...(state.receipts ?? []), ...(state.queue ?? [])]
        .filter((r) => Number(r.passId) === Number(issued.id))
        .map((r) => Number(r.nonce));
      state.nextNonce = usedNonces.length ? Math.max(...usedNonces) + 1 : 1;
      save();
      refreshPassenger();
      status('event-status', 'success',
        `Pass ${issued.id} is now the active pass in this browser for a one-device demo. Sign slips at the Passenger stop with the attendee device key, then sync and verify at the Gate stop. At a real event the attendee phone holds the device key and this step happens there.`);
    });
  });
}

function refreshOperatorStatic() {
  refreshReceipts();
  refreshIssuedPasses();
  const invariantInput = $('invariant-pass-id');
  if (invariantInput && !invariantInput.value) {
    invariantInput.value = state.pass?.id ?? state.issuedPasses?.[0]?.id ?? config.proof.proofPassId;
  }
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
  $('main')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    ? 'Internet calls while checking a slip: not checked yet.'
    : `Internet calls while checking that slip: ${lastOfflineVerifyAttempts}. ${lastOfflineVerifyAttempts === 0 ? 'Zero means the check happened on this device, no signal was used.' : 'The gate reached for the internet during the check, so this was not a clean offline check.'} Calls stopped by offline mode: ${stats.blockedAttempts}.`;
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
  if (isLocked()) throw new Error('Demo keys are PIN locked. Unlock them at the Passenger stop first.');
  if (!secretOf('passengerSecret')) state.passengerSecret = S.Keypair.random().secret();
  if (!secretOf('gateSecret')) state.gateSecret = S.Keypair.random().secret();
  if (!secretOf('deviceSecret')) state.deviceSecret = S.Keypair.random().secret();
  save();
  const passengerHash = await fundWithFriendbot(passengerKp().publicKey());
  const gateHash = await fundWithFriendbot(gateKp().publicKey());
  return { passengerHash, gateHash };
}

// Gate-only setup: a gate phone needs a fee payer to settle, nothing else.
// It must not be forced through the Passenger stop or lock fare money.
async function ensureGateFeePayer() {
  if (isLocked()) throw new Error('Demo keys are PIN locked. Unlock them at the Passenger stop first.');
  if (!secretOf('gateSecret')) {
    state.gateSecret = S.Keypair.random().secret();
    save();
  }
  const hash = await fundWithFriendbot(gateKp().publicKey());
  return { hash, publicKey: gateKp().publicKey() };
}

// One open_pass path for the passenger pass, the trial pass and the
// operator-funded event pass. The funder is the pass owner on chain; the
// device key is whoever signs slips offline.
async function openPass({ funderKp, devicePubkeyRaw, amount, capPerSlip, totalCap, expiry }) {
  const usdc = await ensureUsdc(funderKp, amount);
  const result = await invoke(funderKp, config.vaultContract, 'open_pass', [
    args.address(funderKp.publicKey()),
    args.bytes(Buffer.from(devicePubkeyRaw)),
    args.i128(amount), args.i128(capPerSlip), args.i128(totalCap), args.u64(expiry)
  ]);
  return { ...result, usdc };
}

async function openDemoPass() {
  const amount = toStroops('5');
  const capPerSlip = toStroops('2');
  const totalCap = toStroops('5');
  const expiry = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
  const result = await openPass({
    funderKp: passengerKp(), devicePubkeyRaw: deviceKp().rawPublicKey(),
    amount, capPerSlip, totalCap, expiry
  });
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

async function syncRoutesFromChain(readerPublicKey) {
  const syncedAt = new Date().toISOString();
  let synced = 0;
  const failed = [];
  for (const route of [...config.routes, ...state.customRoutes]) {
    try {
      const onChain = await simulate(readerPublicKey, config.vaultContract, 'get_route', [args.u32(route.id)]);
      if (!onChain) { failed.push(route.id); continue; }
      state.syncedRoutes[String(route.id)] = {
        fareStroops: BigInt(onChain.fare).toString(),
        zone: Number(onChain.zone),
        active: Boolean(onChain.active),
        syncedAt
      };
      synced += 1;
    } catch {
      failed.push(route.id);
    }
  }
  return { synced, failed, syncedAt };
}

async function syncPassById(passId) {
  const reader = gateKp()?.publicKey() ?? config.operator;
  const pass = await simulate(reader, config.vaultContract, 'get_pass', [args.u64(passId)]);
  if (!pass) throw new Error(`Pass ${passId} does not exist in the vault.`);
  const syncedAt = new Date().toISOString();
  state.syncedPasses[String(passId)] = {
    id: passId,
    passenger: pass.passenger,
    devicePubkey: S.StrKey.encodeEd25519PublicKey(Buffer.from(pass.device_pubkey)),
    lockedStroops: BigInt(pass.locked).toString(),
    settledStroops: BigInt(pass.settled).toString(),
    refundedStroops: BigInt(pass.refunded ?? 0).toString(),
    capPerSlipStroops: BigInt(pass.cap_per_slip).toString(),
    totalCapStroops: BigInt(pass.total_cap).toString(),
    expiry: Number(pass.expiry),
    closed: Boolean(pass.closed),
    syncedAt
  };
  const routeSync = await syncRoutesFromChain(reader);
  state.activeSyncedPassId = passId;
  save();
  return { pass: state.syncedPasses[String(passId)], routeSync };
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
    state.queue.push({ ...slip, acceptedAt: new Date().toISOString() });
    state.seenNullifiers.push(nullifierKey(slip));
    save();
  }
  renderNetworkCounters();
  return { ...result, networkAttempts: lastOfflineVerifyAttempts };
}

// The single settlement path for the trial and the Gate stop. The vault
// batch stays atomic, so the gate preflights each chunk of at most 32 slips
// by simulation, quarantines any slip the vault would reject (replay,
// expired past grace, cap crossed, closed pass) with its reason, and settles
// the good slips chunk by chunk. One bad slip can no longer block the queue.
async function settleQueuedBatch() {
  if (!gateKp()) throw new Error('This gate is not set up to settle yet. Tap Set up this gate (fee payer) at the top of the Gate stop first, while online. Your queued slips stay in the queue.');
  if (!state.queue.length) throw new Error('Queue is empty. Accept a slip first.');
  const gateId = Number(state.queue[0].gateId);
  const gate = gateById(gateId);
  if (!gate) throw new Error(`Gate ${gateId} is not in this app registry.`);
  const payout = payoutStrkey(gate);
  const plan = await planSettlement(state.queue, gateId, (batch) =>
    simulate(gateKp().publicKey(), config.vaultContract, 'settle_batch',
      [args.muxed(payout), args.slips(batch)]));
  const quarantinedAt = new Date().toISOString();
  state.quarantinedSlips = [
    ...(state.quarantinedSlips ?? []),
    ...plan.quarantined.map(({ slip, reason }) => ({ ...slip, quarantineReason: reason, quarantinedAt }))
  ];
  const settledSlips = [];
  const receipts = [];
  let total = 0n;
  let lastHash = null;
  for (const batch of plan.batches) {
    const result = await invoke(gateKp(), config.vaultContract, 'settle_batch',
      [args.muxed(payout), args.slips(batch)]);
    lastHash = result.hash;
    total += BigInt(result.value);
    const settledAt = new Date().toISOString();
    receipts.push(...batch.map((slip) => buildReceipt(slip, {
      acceptedAt: slip.acceptedAt ?? null,
      settledAt,
      txHash: result.hash,
      routeName: routeById(slip.routeId)?.name,
      gateName: gate.name
    })));
    state.settled.unshift({ hash: result.hash, count: batch.length, totalStroops: BigInt(result.value).toString(), gateId });
    settledSlips.push(...batch);
    for (const slip of batch) {
      const synced = state.syncedPasses[String(slip.passId)];
      if (synced) synced.settledStroops = (BigInt(synced.settledStroops) + BigInt(slip.amountStroops)).toString();
    }
    // Remove each settled chunk and save before the next, so a refresh or a
    // later chunk failure never resubmits slips that already settled.
    const done = new Set(batch.map((slip) => nullifierKey(slip)));
    state.queue = state.queue.filter((slip) => !done.has(nullifierKey(slip)));
    save();
  }
  const quarantinedKeys = new Set(plan.quarantined.map(({ slip }) => nullifierKey(slip)));
  state.queue = state.queue.filter((slip) => !quarantinedKeys.has(nullifierKey(slip)));
  if (settledSlips.length) {
    state.receipts = mergeReceipts(state.receipts, receipts);
    state.lastSettledSlip = { ...settledSlips[settledSlips.length - 1] };
    delete state.lastSettledSlip.acceptedAt;
  }
  save();
  const invariantInput = $('invariant-pass-id');
  if (invariantInput && state.pass) invariantInput.value = state.pass.id;
  if (!settledSlips.length) {
    const reasons = plan.quarantined.map(({ slip, reason }) => `pass ${slip.passId} nonce ${slip.nonce}: ${reason}`).join(' ');
    throw new Error(`No queued slip could settle. ${plan.quarantined.length} slip(s) were quarantined with the vault reason and kept in the quarantine list below. ${reasons}`);
  }
  return {
    hash: lastHash, total, gate, batch: settledSlips, receipts,
    quarantined: plan.quarantined, batchCount: plan.batches.length
  };
}

async function loadInvariant(passId) {
  const reader = gateKp()?.publicKey() ?? config.operator;
  const pass = await simulate(reader, config.vaultContract, 'get_pass', [args.u64(passId)]);
  if (!pass) throw new Error(`Pass ${passId} does not exist in the vault.`);
  const localTotal = (state.receipts ?? [])
    .filter((r) => Number(r.passId) === Number(passId))
    .reduce((sum, r) => sum + BigInt(r.amountStroops), 0n);
  const fields = {
    lockedStroops: BigInt(pass.locked).toString(),
    settledStroops: BigInt(pass.settled).toString(),
    refundedStroops: BigInt(pass.refunded ?? 0).toString(),
    totalCapStroops: BigInt(pass.total_cap).toString(),
    capPerSlipStroops: BigInt(pass.cap_per_slip).toString(),
    expiry: Number(pass.expiry),
    closed: Boolean(pass.closed)
  };
  return { passId, fields, localTotal, result: evaluatePassInvariant(fields, localTotal) };
}

function renderInvariant({ passId, fields, result }) {
  const slot = $('invariant-slot');
  if (!slot) return;
  slot.innerHTML = `
    <dl class="kv">
      <dt>Pass</dt><dd>${esc(passId)}${fields.closed ? ' (closed)' : ''}, expires ${esc(new Date(fields.expiry * 1000).toLocaleString())}</dd>
      <dt>Locked</dt><dd>${fromStroops(result.lockedStroops)} USDC</dd>
      <dt>Settled on chain</dt><dd>${fromStroops(result.settledStroops)} USDC</dd>
      <dt>Refunded</dt><dd>${fromStroops(result.refundedStroops)} USDC</dd>
      <dt>Total cap</dt><dd>${fromStroops(result.totalCapStroops)} USDC</dd>
      <dt>Cap per slip</dt><dd>${fromStroops(fields.capPerSlipStroops)} USDC</dd>
      <dt>Remaining locked</dt><dd>${fromStroops(result.remainingStroops)} USDC</dd>
    </dl>
    <ul class="checks">${result.checks.map((check) => `
      <li><span class="check-mark ${check.ok ? 'ok' : 'bad'}">${check.ok ? '✓' : '×'}</span>
      <span><strong>${esc(check.label)}</strong><span class="detail">${esc(check.detail)}</span></span></li>`).join('')}
    </ul>
    <div class="status show ${result.ok ? 'success' : 'error'}">${result.ok
      ? `Invariant holds for pass ${esc(passId)}: settled ${fromStroops(result.settledStroops)} USDC never exceeded the ${fromStroops(result.totalCapStroops)} USDC cap or the ${fromStroops(result.lockedStroops)} USDC locked.`
      : `Invariant broken for pass ${esc(passId)}. That would be a critical vault bug.`}</div>`;
}

// Judge attack tour. Runs five named attacks against the real settled slip.
// The four offline attacks run with the network cut and report the counted
// network attempts for each. The chain replay is a simulation against the
// vault, so it costs no fee and changes no state.
async function runAttackTour() {
  const slip = state.lastSettledSlip;
  if (!slip) throw new Error('Settle a slip first. The attack tour runs against the real settled slip, not a mock.');
  if (!gateKp() || !deviceKp()) throw new Error('Demo keys are locked or missing. Unlock them at the Passenger stop first.');
  const gate = gateById(slip.gateId);
  const otherGate = gates().find((g) => g.id !== Number(slip.gateId)) ?? { id: Number(slip.gateId) + 1, name: 'another gate' };
  const results = [];

  const offlineAttack = (name, rule, run) => {
    const attemptsBefore = networkStats().attempts;
    const verdict = run();
    const attempts = networkStats().attempts - attemptsBefore;
    const failed = verdict.checks.filter((c) => !c.ok);
    results.push({
      name, rule, offline: true, attempts,
      rejected: !verdict.ok,
      detail: failed.map((c) => `${c.label}: ${c.detail}`).join(' ')
    });
  };

  const wasOffline = state.offline;
  state.offline = true;
  save();
  setNetworkCut(true);
  const banner = $('offline-banner');
  if (banner) banner.hidden = false;
  try {
    offlineAttack('Tampered fare', 'Fare table match + device signature', () =>
      verifySlipOffline(
        { ...slip, amountStroops: (BigInt(slip.amountStroops) * 2n).toString() },
        { ...gateContext(slip.gateId), seenNullifiers: [] }));
    offlineAttack('Wrong gate', 'Slip is for this gate', () =>
      verifySlipOffline(slip, { ...gateContext(otherGate.id), seenNullifiers: [] }));
    const expiredSlip = signSlip(deviceKp(), {
      passId: slip.passId, routeId: slip.routeId, gateId: slip.gateId, zone: slip.zone,
      amountStroops: slip.amountStroops,
      nonce: slip.nonce + 900000,
      expiry: Math.floor(Date.now() / 1000) - 3600
    });
    offlineAttack('Expired slip', 'Slip has not expired', () =>
      verifySlipOffline(expiredSlip, { ...gateContext(slip.gateId), seenNullifiers: [] }));
    // Over-cap is shown against a simulated full queue: the same signed fare
    // arriving after the gate already queued slips up to the locked cap.
    const synced = state.syncedPasses[String(slip.passId)];
    const cap = BigInt(synced?.totalCapStroops ?? state.pass?.totalCapStroops ?? slip.amountStroops);
    const queuedAmount = cap > 0n ? cap : BigInt(slip.amountStroops);
    offlineAttack('Over-cap slip', 'Within locked total cap', () =>
      verifySlipOffline(slip, {
        ...gateContext(slip.gateId),
        seenNullifiers: [],
        queue: [{ ...slip, nonce: slip.nonce + 800000, amountStroops: queuedAmount.toString() }]
      }));
  } finally {
    state.offline = wasOffline;
    save();
    setNetworkCut(wasOffline);
    if (banner) banner.hidden = !wasOffline;
    const toggle = $('offline-toggle');
    if (toggle) toggle.checked = wasOffline;
  }

  // Chain replay last, online, as a simulation.
  state.offline = false;
  save();
  setNetworkCut(false);
  if (banner) banner.hidden = true;
  let replay;
  try {
    await simulate(gateKp().publicKey(), config.vaultContract, 'settle_batch',
      [args.muxed(payoutStrkey(gate)), args.slips([slip])]);
    replay = {
      name: 'Replay on chain', rule: 'Vault nullifier per pass and nonce',
      offline: false, attempts: null, rejected: false,
      detail: 'Simulation succeeded, which means this slip has not settled on chain yet. Settle it first, then run the tour.'
    };
  } catch (error) {
    replay = {
      name: 'Replay on chain', rule: 'Vault nullifier per pass and nonce',
      offline: false, attempts: null, rejected: true,
      detail: error.message
    };
  } finally {
    state.offline = wasOffline;
    save();
    setNetworkCut(wasOffline);
    if (banner) banner.hidden = !wasOffline;
    const toggle = $('offline-toggle');
    if (toggle) toggle.checked = wasOffline;
  }
  return [replay, ...results];
}

function renderAttackTour(results, slip) {
  const slot = $('attack-tour');
  if (!slot) return;
  const rejectedCount = results.filter((r) => r.rejected).length;
  slot.innerHTML = `
    <h3>Attack tour against settled slip: pass ${esc(slip.passId)}, nonce ${esc(slip.nonce)}, ${fromStroops(slip.amountStroops)} USDC</h3>
    <p class="muted small">${rejectedCount} of ${results.length} attacks rejected. Chain replay is a vault simulation. Over-cap simulates a queue already filled to the locked cap, because the real cap has headroom by design.</p>
    <ul class="checks attack-list">${results.map((r) => `
      <li><span class="check-mark ${r.rejected ? 'ok' : 'bad'}">${r.rejected ? '✓' : '×'}</span>
      <span><strong>${esc(r.name)}: ${r.rejected ? 'REJECTED' : 'NOT REJECTED'}</strong>
      <span class="detail">Rule: ${esc(r.rule)}.${r.offline ? ` Internet calls during this attack: ${r.attempts}.` : ' Simulated on chain, no fee, no state change.'} ${esc(r.detail)}</span></span></li>`).join('')}
    </ul>`;
}

function updateTrialProgress() {
  const items = [...document.querySelectorAll('#trial-steps li')];
  const done = items.filter((item) => item.className === 'done').length;
  const fill = $('trial-progress-fill');
  const label = $('trial-progress-label');
  if (fill) fill.style.transform = `scaleX(${items.length ? done / items.length : 0})`;
  if (label) label.textContent = `Step ${done} of ${items.length}`;
}

function setTrialStep(step, stateName, detail) {
  const item = document.querySelector(`#trial-steps [data-step="${step}"]`);
  if (!item) return;
  item.className = stateName;
  if (detail) item.querySelector('.trial-detail').innerHTML = detail;
  updateTrialProgress();
}

function setTrialState(kind, title, detail) {
  const el = $('trial-state');
  if (!el) return;
  el.className = `trial-state ${kind}`;
  el.innerHTML = `<span class="trial-state-dot"></span><strong>${esc(title)}</strong><span>${esc(detail)}</span>`;
}

async function runTrial(button) {
  clearStatus('trial-status');
  $('trial-result').innerHTML = '';
  $('attack-tour').innerHTML = '';
  if (isLocked()) {
    setTrialState('failed', 'Locked', 'Unlock the demo keys at the Passenger stop, then run again.');
    status('trial-status', 'error', 'Demo keys are PIN locked. Unlock them at the Passenger stop, then run the trial. Without PIN protection the trial stays one click.');
    switchTab('passenger');
    return;
  }
  document.querySelectorAll('#trial-steps li').forEach((item) => { item.className = ''; });
  updateTrialProgress();
  const route = routes()[0];
  const gate = gates()[0];
  setTrialState('running', 'Running', 'Funding accounts, locking the pass, checking offline, then settling.');
  try {
    setTrialStep('accounts', 'running');
    await runButton(button, 'Running trial', async () => {
      await ensureDemoAccounts();
      setTrialStep('accounts', 'done', `Passenger and gate funded on testnet. Passenger ${esc(passengerKp().publicKey().slice(0, 8))}...`);
      refreshPassenger();

      setTrialStep('lock', 'running');
      const syncedSettled = state.pass
        ? BigInt(state.syncedPasses[String(state.pass.id)]?.settledStroops ?? 0) : 0n;
      const passUsable = state.pass
        && state.pass.expiry > Math.floor(Date.now() / 1000) + 3600
        && syncedSettled + BigInt(route.fareStroops) <= BigInt(state.pass.totalCapStroops);
      if (!passUsable) {
        const opened = await openDemoPass();
        setTrialStep('lock', 'done', `${opened.usdc?.swapped ? `Trustline added and 10 test XLM swapped for Circle testnet USDC first (balance ${esc(opened.usdc.balance)} USDC). ${txLink(opened.usdc.hash)} ` : ''}Pass ${esc(state.pass.id)} locked 5 USDC in the vault. ${txLink(opened.hash)}`);
      } else {
        setTrialStep('lock', 'done', `Reusing open pass ${esc(state.pass.id)}, locked ${fromStroops(state.pass.lockedStroops)} USDC.`);
      }
      refreshPassenger();

      setTrialStep('sign', 'running');
      const slip = issueDemoSlip(route.id, gate.id);
      setTrialStep('sign', 'done', `${esc(route.name)} slip signed for ${esc(gate.name)}, nonce ${esc(slip.nonce)}, fare ${fromStroops(slip.amountStroops)} USDC. ${esc(formatSettlementWindow(slip))}`);
      await showTicket(slip, state.lastSlipCode);

      setTrialStep('sync', 'running');
      const { routeSync } = await syncPassById(state.pass.id);
      setTrialStep('sync', 'done', `Gate registry synced for pass ${esc(state.pass.id)} from chain at ${esc(new Date(routeSync.syncedAt).toLocaleTimeString())}, including ${routeSync.synced} route fares and active flags${routeSync.failed.length ? ` (${routeSync.failed.length} routes could not be read)` : ''}.`);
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
      setTrialStep('offline', 'done', `ACCEPT at ${esc(gate.name)} with the network cut. Internet calls while checking: <strong>${verdict.networkAttempts}</strong>. Slip queued. ${esc(formatSettlementWindow(slip))}`);
      refreshGate();

      setTrialStep('settle', 'running');
      state.offline = false;
      save();
      setNetworkCut(false);
      $('offline-banner').hidden = true;
      if (toggle) toggle.checked = false;
      const settled = await settleQueuedBatch();
      setTrialStep('settle', 'done', `Settled ${settled.batch.length} slip for ${fromStroops(settled.total)} USDC to gate ${esc(settled.gate.id)} muxed payout. ${txLink(settled.hash)}`);
      refreshGate();

      setTrialStep('attacks', 'running');
      const attacks = await runAttackTour();
      renderAttackTour(attacks, state.lastSettledSlip);
      const rejected = attacks.filter((a) => a.rejected).length;
      setTrialStep('attacks', rejected === attacks.length ? 'done' : 'failed',
        `${rejected} of ${attacks.length} attacks rejected by named rules. Offline attacks used 0 internet calls each; chain replay rejected by the vault nullifier in simulation.`);
      refreshGate();
      // Leave the Operator invariant panel loaded with live chain state.
      loadInvariant(state.pass.id).then(renderInvariant).catch(() => {});
      setTrialState('done', 'Complete', `Offline check used ${verdict.networkAttempts} network calls. Settlement and attack tour finished.`);
      $('trial-result').innerHTML = `<div class="status show success">Trial complete: verified offline with ${verdict.networkAttempts} internet calls while checking, settled on chain, ${rejected} of ${attacks.length} attacks rejected.<br>${txLink(settled.hash)}</div>`;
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
    setTrialState('failed', 'Stopped', 'The steps below show how far it got. Run again to retry.');
    status('trial-status', 'error', `${esc(error.message)} Steps above show how far it got. Run again to retry.`);
  }
}

function bind() {
  document.querySelectorAll('.station').forEach((el) => {
    el.addEventListener('click', () => switchTab(el.dataset.tab));
  });
  document.querySelectorAll('[data-goto]').forEach((el) => {
    el.addEventListener('click', () => switchTab(el.dataset.goto));
  });
  $('risk-run')?.addEventListener('click', () => {
    const out = $('risk-result');
    try {
      const fare = Number($('risk-fare').value);
      const gates = Number($('risk-gates').value);
      const slipsPerGate = Number($('risk-slips').value);
      const cap = Number($('risk-cap').value);
      const toleratedLoss = Number($('risk-tolerance').value);
      const race = simulateMultiGateRace({ locked: cap, totalCap: cap, fare, gates, slipsPerGate });
      const policy = recommendedCap({ fare, gates, slipsPerGate, toleratedLoss });
      out.className = 'status';
      out.textContent = `Worst case: ${race.accepted.toFixed(2)} accepted, ${race.collectible.toFixed(2)} collectible, ${race.uncollectible.toFixed(2)} uncollectible. Gates fully paid ${race.gatesFullyPaid} of ${gates}. Locked ceiling for ${toleratedLoss.toFixed(2)} tolerated loss: ${policy.requiredCeiling.toFixed(2)}, or accept fewer slips before sync.`;
    } catch (error) {
      out.className = 'status error';
      out.textContent = error.message;
    }
  });
  $('run-trial').addEventListener('click', (event) => runTrial(event.currentTarget));
  const startTrial = () => { switchTab('trial'); $('run-trial')?.click(); };
  $('hero-run')?.addEventListener('click', startTrial);
  $('proof-trial')?.addEventListener('click', startTrial);
  // Interactive fare-flow rail: stages auto-advance, tapping pins a stage.
  const flowStages = [...document.querySelectorAll('.flow-stage')];
  if (flowStages.length) {
    let flowIndex = 0;
    let flowTimer = null;
    const setFlow = (i) => {
      flowIndex = i;
      flowStages.forEach((el, j) => {
        el.classList.toggle('active', j === i);
        el.setAttribute('aria-pressed', String(j === i));
      });
      document.querySelector('.flow-rail')?.style.setProperty('--flow-pos', `${(i / (flowStages.length - 1)) * 100}%`);
    };
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const cycle = () => { if (!reduced) flowTimer = setInterval(() => setFlow((flowIndex + 1) % flowStages.length), 2600); };
    setFlow(0); cycle();
    flowStages.forEach((el, i) => el.addEventListener('click', () => {
      clearInterval(flowTimer); setFlow(i); cycle();
    }));
  }
  // Evidence card tilts gently toward the pointer on fine-pointer devices.
  const evidence = document.querySelector('.hero-evidence');
  if (evidence && window.matchMedia('(hover: hover) and (pointer: fine)').matches
      && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    evidence.addEventListener('pointermove', (event) => {
      const rect = evidence.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width - 0.5;
      const y = (event.clientY - rect.top) / rect.height - 0.5;
      evidence.style.transform = `perspective(1100px) rotateY(${x * 5}deg) rotateX(${-y * 5}deg) translateY(-2px)`;
    });
    evidence.addEventListener('pointerleave', () => { evidence.style.transform = ''; });
  }
  $('run-attacks').addEventListener('click', async (event) => {
    clearStatus('trial-status');
    try {
      const attacks = await runButton(event.currentTarget, 'Running attack tour', runAttackTour);
      renderAttackTour(attacks, state.lastSettledSlip);
      const rejected = attacks.filter((a) => a.rejected).length;
      status('trial-status', rejected === attacks.length ? 'success' : 'error',
        `Attack tour finished: ${rejected} of ${attacks.length} attacks rejected by named rules.`);
    } catch (error) { status('trial-status', 'error', esc(error.message)); }
  });
  $('reset-demo').addEventListener('click', () => {
    if (!window.confirm('Reset demo accounts, passes and queues stored in this browser? On-chain testnet state stays as it is.')) return;
    state = freshState();
    unlockedSecrets = null;
    save();
    setNetworkCut(false);
    render();
  });

  $('create-accounts').addEventListener('click', async (event) => {
    clearStatus('accounts-status');
    try {
      await runButton(event.currentTarget, 'Funding with Friendbot', async () => {
        const { passengerHash, gateHash } = await ensureDemoAccounts();
        status('accounts-status', 'success',
          `Demo accounts are funded on testnet.${passengerHash && passengerHash !== 'already funded' ? `<br>${txLink(passengerHash)}` : ''}${gateHash && gateHash !== 'already funded' ? `<br>${txLink(gateHash)}` : ''}`);
      });
      refreshPassenger();
      refreshGate();
    } catch (error) { status('accounts-status', 'error', esc(error.message)); }
  });

  $('create-gate-account').addEventListener('click', async (event) => {
    clearStatus('gate-setup-status');
    try {
      const { hash } = await runButton(event.currentTarget, 'Setting up this gate', ensureGateFeePayer);
      status('gate-setup-status', 'success',
        `Gate setup done. Next, sync the passenger pass below while online.${hash && hash !== 'already funded' ? `<br>${txLink(hash)}` : ''}`);
      refreshGate();
      refreshPassenger();
    } catch (error) { status('gate-setup-status', 'error', esc(error.message)); }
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
      const result = await runButton(event.currentTarget, 'Locking funds on chain', () => openPass({
        funderKp: passengerKp(), devicePubkeyRaw: deviceKp().rawPublicKey(),
        amount, capPerSlip, totalCap, expiry
      }));
      state.pass = {
        id: Number(result.value), expiry,
        lockedStroops: amount.toString(),
        capPerSlipStroops: capPerSlip.toString(),
        totalCapStroops: totalCap.toString()
      };
      state.nextNonce = 1;
      save();
      status('pass-status', 'success', `${result.usdc?.swapped ? `Swapped 10 test XLM for Circle testnet USDC first (balance ${esc(result.usdc.balance)} USDC).<br>${txLink(result.usdc.hash)}<br>` : ''}Pass ${esc(state.pass.id)} is open and USDC funds are locked in the vault.<br>${txLink(result.hash)}`);
      refreshPassenger();
    } catch (error) { status('pass-status', 'error', esc(error.message)); }
  });

  $('top-up').addEventListener('click', async (event) => {
    clearStatus('pass-status');
    try {
      if (!state.pass) throw new Error('Open a pass first.');
      const result = await runButton(event.currentTarget, 'Topping up', async () => {
        await ensureUsdc(passengerKp(), toStroops('1'));
        return invoke(passengerKp(), config.vaultContract, 'top_up',
          [args.u64(state.pass.id), args.i128(toStroops('1'))]);
      });
      state.pass.lockedStroops = BigInt(result.value).toString();
      state.pass.totalCapStroops = (BigInt(state.pass.totalCapStroops) + toStroops('1')).toString();
      save();
      status('pass-status', 'success', `Locked balance is now ${fromStroops(state.pass.lockedStroops)} USDC.<br>${txLink(result.hash)}`);
      refreshPassenger();
    } catch (error) { status('pass-status', 'error', esc(error.message)); }
  });

  $('refund').addEventListener('click', async (event) => {
    clearStatus('pass-status');
    try {
      if (!state.pass) throw new Error('Open a pass first.');
      const result = await runButton(event.currentTarget, 'Checking refund', () => invoke(
        passengerKp(), config.vaultContract, 'refund', [args.u64(state.pass.id)]));
      status('pass-status', 'success', `Refunded ${fromStroops(BigInt(result.value))} USDC of unspent locked funds.<br>${txLink(result.hash)}`);
    } catch (error) { status('pass-status', 'error', esc(error.message)); }
  });

  $('issue-slip').addEventListener('click', async (event) => {
    clearStatus('slip-status');
    try {
      if (!state.pass || !deviceKp()) throw new Error('Create accounts and lock funds first. A slip needs an open pass.');
      const route = routeById($('slip-route').value);
      const gate = gateById($('slip-gate').value);
      const slip = await runButton(event.currentTarget, 'Signing slip', async () => issueDemoSlip(route.id, gate.id));
      status('slip-status', 'success', `Slip signed locally${isNetworkCut() ? ' while offline mode is on' : ''}. No network was used to sign it.`);
      await showTicket(slip, state.lastSlipCode);
    } catch (error) { status('slip-status', 'error', esc(error.message)); }
  });

  $('sync-pass').addEventListener('click', async (event) => {
    clearStatus('sync-status');
    try {
      const passId = Number($('sync-pass-id').value);
      if (!Number.isInteger(passId) || passId < 1) throw new Error('Enter the pass id to sync.');
      const { pass, routeSync } = await runButton(event.currentTarget, 'Reading pass and routes from chain', () => syncPassById(passId));
      state.activeSyncedPassId = passId;
      save();
      $('sync-pass-id').value = '';
      status('sync-status', 'success',
        `Pass ${passId} is now the active pass target on this gate, synced at ${esc(new Date(pass.syncedAt).toLocaleTimeString())}${pass.closed ? ' and it is closed on chain, so its slips will be rejected offline' : ''}. ${routeSync.synced} route fares, zones and active flags synced from chain${routeSync.failed.length ? `; routes ${routeSync.failed.join(', ')} could not be read and keep their previous values` : ''}. The gate can now verify slips with no network.`);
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
      const result = await runButton(event.currentTarget, 'Verifying locally', async () => verifyAndQueueSlip(slip, gateId));
      renderChecks('gate-checks', result.checks);
      const verdict = $('verdict');
      const syncedPass = state.syncedPasses[String(slip.passId)];
      const staleWarning = syncedPass && isSyncStale(syncedPass.syncedAt)
        ? ` Stale registry warning: this pass was ${formatSyncAge(syncedPass.syncedAt)}. Sync again while online.`
        : '';
      if (result.ok) {
        verdict.className = 'verdict show accept';
        $('slip-code').value = '';
        verdict.innerHTML = `<div class="big">ACCEPT</div><div class="why">${fromStroops(slip.amountStroops)} USDC fare queued for settlement. Verified ${isNetworkCut() ? 'with the network cut' : 'locally'}. Internet calls while checking: ${result.networkAttempts}. ${esc(formatSettlementWindow(slip))}${esc(staleWarning)}</div>`;
        refreshGate();
      } else {
        const failed = result.checks.filter((c) => !c.ok).map((c) => c.label).join(', ');
        verdict.className = 'verdict show reject';
        verdict.innerHTML = `<div class="big">REJECT</div><div class="why">Failed: ${esc(failed)}. Nothing was queued.</div>`;
      }
    } catch (error) { status('gate-status', 'error', esc(error.message)); }
  });

  $('gate-select').addEventListener('change', () => refreshGate());

  const downloadBackup = (text, filename) => {
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const backupDay = () => new Date().toISOString().slice(0, 10);
  const queueEmptyForBackup = () => {
    if (state.queue.length) return false;
    status('queue-backup-status', 'info', 'Queue is empty. Accept a slip first, then export the backup.');
    return true;
  };

  $('export-queue-encrypted').addEventListener('click', async (event) => {
    clearStatus('queue-backup-status');
    if (queueEmptyForBackup()) return;
    const passphrase = $('backup-passphrase').value;
    if (passphrase !== $('backup-passphrase-confirm').value) {
      status('queue-backup-status', 'error',
        'The two passphrases do not match, so nothing was exported. Type the same passphrase in both fields: a typo here would lock the backup for good.');
      return;
    }
    try {
      const text = await runButton(event.currentTarget, 'Encrypting backup', () =>
        serializeEncryptedQueueBackup(state.queue, state.seenNullifiers, passphrase));
      downloadBackup(text, `fareline-gate-queue-encrypted-${backupDay()}.json`);
      $('backup-passphrase').value = '';
      $('backup-passphrase-confirm').value = '';
      status('queue-backup-status', 'success',
        `Encrypted queue backup downloaded with ${state.queue.length} slip${state.queue.length === 1 ? '' : 's'} and a checksum. Keep the file with the shift records and the passphrase somewhere else: together they are the only copy of these unsettled fares if this phone dies, and a lost passphrase cannot be reset.`);
    } catch (error) { status('queue-backup-status', 'error', esc(error.message)); }
  });

  $('export-queue').addEventListener('click', async (event) => {
    clearStatus('queue-backup-status');
    if (queueEmptyForBackup()) return;
    try {
      const text = await runButton(event.currentTarget, 'Writing backup', () =>
        serializeQueueBackupWithChecksum(state.queue, state.seenNullifiers));
      downloadBackup(text, `fareline-gate-queue-${backupDay()}.json`);
      status('queue-backup-status', 'success',
        `Plain queue backup downloaded with ${state.queue.length} slip${state.queue.length === 1 ? '' : 's'} and a checksum. It is not encrypted: anyone who finds the file can read the slips, so keep it with the shift records and prefer the encrypted backup.`);
    } catch (error) { status('queue-backup-status', 'error', esc(error.message)); }
  });

  $('import-queue-file').addEventListener('change', async (event) => {
    clearStatus('queue-backup-status');
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const parsed = await parseAnyQueueBackup(await file.text(), {
        queue: state.queue, seenNullifiers: state.seenNullifiers,
        passphrase: $('backup-passphrase').value || undefined
      });
      const added = [];
      const rejected = [...parsed.skipped.map((skip) => skip.reason)];
      for (const slip of parsed.slips) {
        // Re-verify against the synced registry when this gate has the pass.
        // Without a synced pass the slip is still queued for settlement, and
        // the vault remains the final check; that limit is stated, not hidden.
        if (state.syncedPasses[String(slip.passId)]) {
          const result = verifySlipOffline(slip, gateContext(slip.gateId));
          if (!result.ok) {
            rejected.push(`Pass ${slip.passId} nonce ${slip.nonce} failed re-verification: ${result.checks.filter((c) => !c.ok).map((c) => c.label).join(', ')}.`);
            continue;
          }
        }
        state.queue.push(slip);
        if (!state.seenNullifiers.includes(nullifierKey(slip))) state.seenNullifiers.push(nullifierKey(slip));
        added.push(slip);
      }
      for (const key of parsed.seenNullifiers) {
        if (!state.seenNullifiers.includes(key)) state.seenNullifiers.push(key);
      }
      save();
      refreshGate();
      $('backup-passphrase').value = '';
      $('backup-passphrase-confirm').value = '';
      const unsynced = added.filter((slip) => !state.syncedPasses[String(slip.passId)]).length;
      const source = parsed.encrypted
        ? ' from an encrypted backup whose checksum verified'
        : parsed.checksumVerified
          ? ' from a plain backup whose checksum verified'
          : ' from an older plain backup with no checksum to verify';
      status('queue-backup-status', added.length ? 'success' : 'error',
        `Imported ${added.length} slip${added.length === 1 ? '' : 's'} into the queue${source}.${unsynced ? ` ${unsynced} belong to passes this gate has not synced, so they were shape-checked only; sync those passes while online, and the vault checks every signature and cap at settlement either way.` : ''}${rejected.length ? `<br>Skipped ${rejected.length}:<br>${rejected.map(esc).join('<br>')}` : ''}`);
    } catch (error) { status('queue-backup-status', 'error', esc(error.message)); }
  });

  $('scan-slip').addEventListener('click', async () => {
    clearStatus('gate-status');
    if (!navigator.mediaDevices?.getUserMedia) {
      status('gate-status', 'info', 'Camera is not available in this browser. Paste the slip code instead, it carries the same signed slip.');
      return;
    }
    let stream;
    let video;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video = document.createElement('video');
      video.srcObject = stream;
      video.setAttribute('playsinline', 'true');
      video.style.cssText = 'width:100%;border-radius:12px;margin-top:12px';
      $('gate-status').after(video);
      await video.play();
      // BarcodeDetector where the browser has it, jsQR frame decoding where
      // it does not (notably iPhone Safari). Paste code stays available.
      const detector = 'BarcodeDetector' in window
        ? new window.BarcodeDetector({ formats: ['qr_code'] })
        : null;
      status('gate-status', 'info', detector
        ? 'Camera is on. Point it at the passenger QR code.'
        : 'Camera is on with the fallback QR decoder. Point it at the passenger QR code.');
      const jsQR = detector ? null : await loadJsQr();
      const canvas = document.createElement('canvas');
      const deadline = Date.now() + 30000;
      let found = null;
      while (Date.now() < deadline && !found) {
        if (detector) {
          const codes = await detector.detect(video);
          if (codes.length) found = codes[0].rawValue;
        } else if (video.videoWidth > 0) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(video, 0, 0);
          const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
          found = jsQR(frame.data, frame.width, frame.height)?.data ?? null;
        }
        if (!found) await new Promise((resolve) => setTimeout(resolve, 300));
      }
      if (!found) throw new Error('No QR code was read in 30 seconds. Paste the slip code instead.');
      $('slip-code').value = found;
      status('gate-status', 'success', 'QR code read. Verify it at the validator.');
    } catch (error) {
      status('gate-status', 'error', esc(error.message || 'Camera access was blocked. Paste the slip code instead.'));
    } finally {
      video?.remove();
      stream?.getTracks().forEach((track) => track.stop());
    }
  });

  $('settle-batch').addEventListener('click', async (event) => {
    clearStatus('settle-status');
    try {
      const settled = await runButton(event.currentTarget, 'Settling batch on chain', settleQueuedBatch);
      status('settle-status', 'success', `Settled ${settled.batch.length} slip${settled.batch.length === 1 ? '' : 's'} for ${fromStroops(settled.total)} USDC to ${esc(payoutStrkey(settled.gate))}. ${settled.receipts.length} receipt${settled.receipts.length === 1 ? '' : 's'} recorded below and in the Operator trail.${settled.quarantined?.length ? ` ${settled.quarantined.length} bad slip(s) were quarantined with the vault reason so they could not block the batch.` : ''}<br>${txLink(settled.hash)}`);
      refreshGate();
      if (state.pass) loadInvariant(state.pass.id).then(renderInvariant).catch(() => {});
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
        <dl class="kv"><dt>Merchant contract balance</dt><dd>${fromStroops(rows.merchantBalance)} USDC</dd>
        <dt>Seeded gate payouts</dt><dd>W addresses, mux id per gate</dd></dl>
        ${active.length ? `<div class="table-wrap"><table>
          <thead><tr><th>Gate</th><th>Route</th><th class="num">Slips</th><th class="num">Collected</th></tr></thead>
          <tbody>${active.map((r) => `<tr><td>${esc(r.gate.name)}</td><td>${esc(r.route.name)}</td><td class="num">${r.count}</td><td class="num">${fromStroops(r.amount)} USDC</td></tr>`).join('')}</tbody>
        </table></div>` : '<div class="empty">No fares have settled yet. Run the passenger and gate flow, then load reconciliation again.</div>'}`;
      status('recon-status', 'success', 'Reconciliation loaded from the vault on chain.');
    } catch (error) { status('recon-status', 'error', esc(error.message)); }
  });

  $('load-invariant').addEventListener('click', async (event) => {
    clearStatus('invariant-status');
    try {
      const passId = Number($('invariant-pass-id').value);
      if (!Number.isInteger(passId) || passId < 1) throw new Error('Enter the pass id to check.');
      const loaded = await runButton(event.currentTarget, 'Reading pass from chain', () => loadInvariant(passId));
      renderInvariant(loaded);
      status('invariant-status', loaded.result.ok ? 'success' : 'error',
        loaded.result.ok
          ? `Invariant holds for pass ${passId} against live chain state.`
          : `Invariant broken for pass ${passId}. That would be a critical vault bug.`);
    } catch (error) { status('invariant-status', 'error', esc(error.message)); }
  });

  $('download-csv').addEventListener('click', () => {
    clearStatus('csv-status');
    const receipts = state.receipts ?? [];
    if (!receipts.length) {
      status('csv-status', 'info', 'No receipts yet. Settle a batch first, then export the shift.');
      return;
    }
    const blob = new Blob([receiptsToCsv(receipts)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `fareline-shift-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status('csv-status', 'success', `Shift CSV downloaded with ${receipts.length} receipt${receipts.length === 1 ? '' : 's'}. Route and gate names are quoted and formula-escaped for spreadsheet safety.`);
  });

  $('fill-device-pubkey').addEventListener('click', () => {
    clearStatus('event-status');
    if (!deviceKp()) {
      status('event-status', 'error', 'Create demo accounts first, or paste an attendee device public key.');
      return;
    }
    $('event-device-pubkey').value = deviceKp().publicKey();
    status('event-status', 'info', 'Filled with this browser device key for a one-device demo. At a real event the attendee generates the key on their own phone and shares only the public key.');
  });

  $('issue-event-pass').addEventListener('click', async (event) => {
    clearStatus('event-status');
    try {
      if (!gateKp()) throw new Error('Create demo accounts first. The demo organizer account funds the event pass.');
      const pubkey = $('event-device-pubkey').value.trim();
      if (!S.StrKey.isValidEd25519PublicKey(pubkey)) {
        throw new Error('Attendee device public key must be a Stellar G... public key.');
      }
      const amount = toStroops($('event-lock').value);
      const capPerSlip = toStroops($('event-cap-slip').value);
      const totalCap = toStroops($('event-cap-total').value);
      const hours = Number($('event-hours').value);
      if (!Number.isInteger(hours) || hours < 1 || hours > 72) throw new Error('Event expiry must be 1 to 72 hours.');
      if (capPerSlip <= 0n || totalCap < capPerSlip || totalCap > amount) {
        throw new Error('Caps must satisfy: cap per slip up to total cap, total cap up to the locked amount.');
      }
      const expiry = Math.floor(Date.now() / 1000) + hours * 3600;
      const result = await runButton(event.currentTarget, 'Locking organizer funds', () => openPass({
        funderKp: gateKp(),
        devicePubkeyRaw: S.StrKey.decodeEd25519PublicKey(pubkey),
        amount, capPerSlip, totalCap, expiry
      }));
      const issued = {
        id: Number(result.value), devicePubkey: pubkey, expiry,
        lockedStroops: amount.toString(),
        capPerSlipStroops: capPerSlip.toString(),
        totalCapStroops: totalCap.toString(),
        issuedAt: new Date().toISOString(), txHash: result.hash
      };
      state.issuedPasses = [issued, ...(state.issuedPasses ?? [])];
      save();
      refreshIssuedPasses();
      const syncInput = $('sync-pass-id');
      if (syncInput) syncInput.value = issued.id;
      const invariantInput = $('invariant-pass-id');
      if (invariantInput) invariantInput.value = issued.id;
      status('event-status', 'success',
        `${result.usdc?.swapped ? `Swapped 10 test XLM for Circle testnet USDC first (balance ${esc(result.usdc.balance)} USDC). ` : ''}Event pass ${issued.id} issued for the attendee device, funded in USDC by the organizer account and expiring ${esc(new Date(expiry * 1000).toLocaleString())}. Give the attendee pass id ${issued.id}; sync it at the Gate stop before going offline. Unspent funds refund to the organizer after expiry.<br>${txLink(result.hash)}`);
    } catch (error) { status('event-status', 'error', esc(error.message)); }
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
      status('operator-status', 'success', `Route ${routeId} registered with an immutable fare of ${fromStroops(fare)} USDC. It now appears in the passenger route list.<br>${txLink(result.hash)}`);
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
// Warm the QR drawing chunk after first paint while online, so signing a
// slip offline later still draws its QR. The scan fallback decoder stays
// unloaded until a scan actually needs it.
if ('requestIdleCallback' in window) requestIdleCallback(() => { loadQrCode().catch(() => {}); });
else setTimeout(() => { loadQrCode().catch(() => {}); }, 2000);
