// Browser QA against the production build: mobile and desktop screenshots,
// console errors, horizontal overflow, and the full judge flow in the UI
// (trial with attack tour, receipts, invariant, CSV export, event pass,
// PIN keystore, manual stops, reconcile).
// Prerequisite: npm run build. Run: node app/scripts/qa.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const shotsDir = process.env.FARELINE_QA_SHOTS || '/tmp/fareline-qa-screenshots';
fs.mkdirSync(shotsDir, { recursive: true });

const server = spawn('python3', ['-m', 'http.server', '4173', '--bind', '127.0.0.1', '--directory', path.join(here, '../dist')], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1200));

const executablePath = path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell');
// Some sandboxes route egress through an authenticated proxy that Chromium
// cannot use directly. A tiny local forwarder injects the proxy auth header
// on CONNECT. Without a proxy in the environment this is skipped entirely.
let forwarder = null;
const proxyUrl = process.env.https_proxy || process.env.HTTPS_PROXY;
if (proxyUrl) {
  const u = new URL(proxyUrl);
  const auth = 'Basic ' + Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64');
  forwarder = net.createServer((client) => {
    const upstream = net.connect(Number(u.port), u.hostname);
    let first = true;
    client.on('data', (chunk) => {
      if (first) {
        first = false;
        let text = chunk.toString('latin1');
        if (!/proxy-authorization/i.test(text)) text = text.replace('\r\n', `\r\nProxy-Authorization: ${auth}\r\n`);
        upstream.write(Buffer.from(text, 'latin1'));
      } else upstream.write(chunk);
    });
    upstream.on('data', (c) => client.write(c));
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.on('close', () => upstream.destroy());
    upstream.on('close', () => client.destroy());
  });
  await new Promise((r) => forwarder.listen(3129, '127.0.0.1', r));
}
const browser = await chromium.launch({
  executablePath,
  proxy: forwarder ? { server: 'http://127.0.0.1:3129', bypass: '127.0.0.1,localhost' } : undefined,
  args: ['--no-sandbox']
});
const failures = [];
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` - ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    ignoreHTTPSErrors: true,
    acceptDownloads: true,
    permissions: ['clipboard-read', 'clipboard-write']
  });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (error) => consoleErrors.push(String(error)));

  await page.goto('http://127.0.0.1:4173/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.brand-name');
  check('mobile page loads', await page.locator('.headline').isVisible());
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('no horizontal overflow at 390px', overflow <= 0, `overflow ${overflow}px`);
  await page.screenshot({ path: path.join(shotsDir, 'trial-mobile.png'), fullPage: true });

  // One-screen judge trial: fund, lock, sign, sync, offline verify with the
  // network counter at 0, settle. No tab switching.
  check('trial is the first screen', await page.locator('#panel-trial.active').isVisible());
  await page.click('#run-trial');
  await page.waitForFunction(() => document.querySelector('#trial-result')?.textContent.includes('Trial complete'), null, { timeout: 300000 });
  check('one-screen trial completes passenger to settlement', true);
  const counterText = await page.locator('#trial-network-counter').textContent();
  check('network counter proves 0 attempts during offline verify', counterText.includes('checking that slip: 0'), counterText.trim());
  const trialText = await page.locator('#trial-steps').textContent();
  check('trial shows must-settle-by clock', trialText.includes('Must settle by'));
  check('trial settle step links the transaction', await page.locator('#trial-steps a[href*="stellar.expert"]').first().isVisible());
  check('trial locks and settles in USDC, not XLM fares',
    trialText.includes('locked 5 USDC') && trialText.includes('USDC to gate') && !/\d XLM/.test(trialText.replace('10 test XLM', '')), trialText.slice(0, 300));
  const footerText = await page.locator('footer').textContent();
  check('footer names Circle USDC token', footerText.includes('Circle USDC (Stellar testnet)'));
  const tourText = await page.locator('#attack-tour').textContent();
  check('attack tour rejects 5 of 5 attacks', tourText.includes('5 of 5 attacks rejected'), tourText.slice(0, 200));
  for (const attackName of ['Replay on chain', 'Tampered fare', 'Wrong gate', 'Expired slip', 'Over-cap slip']) {
    check(`attack tour rejected: ${attackName}`, tourText.includes(`${attackName}: REJECTED`));
  }
  check('offline attacks used 0 network attempts',
    (tourText.match(/Internet calls during this attack: 0/g) ?? []).length === 4);
  await page.screenshot({ path: path.join(shotsDir, 'trial-mobile.png'), fullPage: true });

  // Manual stops still work after the trial: sign another slip, queue it at
  // the gate, and read the must-settle-by clock in the queue.
  await page.click('[data-tab="passenger"]');
  await page.click('#load-balance');
  await page.waitForFunction(() => document.querySelector('#passenger-balance')?.textContent.includes('USDC'), null, { timeout: 60000 });
  const balanceText = await page.locator('#passenger-balance').textContent();
  check('passenger balance shown in USDC after swap', /USDC \(Circle testnet\)/.test(balanceText), balanceText.trim());
  await page.click('#issue-slip');
  await page.waitForSelector('.ticket', { timeout: 30000 });
  check('fare slip ticket with QR issued', await page.locator('.ticket-qr img').isVisible());
  await page.screenshot({ path: path.join(shotsDir, 'ticket-mobile.png'), fullPage: true });
  await page.click('#send-to-gate');
  await page.waitForSelector('#panel-gate.active');
  await page.click('#offline-toggle');
  await page.waitForSelector('#offline-banner:not([hidden])');
  await page.click('#verify-slip');
  await page.waitForSelector('.verdict.accept', { timeout: 30000 });
  check('offline gate verdict ACCEPT with network cut', true);
  const gateCounter = await page.locator('#gate-network-counter').textContent();
  check('gate counter proves 0 attempts during offline verify', gateCounter.includes('checking that slip: 0'), gateCounter.trim());
  const queueText = await page.locator('#queue-slot').textContent();
  check('queue shows must-settle-by clock', queueText.includes('Must settle by') && queueText.includes('Earliest deadline'));
  await page.screenshot({ path: path.join(shotsDir, 'gate-accept-mobile.png'), fullPage: true });
  check('slip code box cleared after ACCEPT', (await page.locator('#slip-code').inputValue()) === '');
  check('gate setup card present with fee payer done', (await page.locator('#gate-fee-payer').textContent()).includes('Gate setup done'));
  check('active pass target marked', (await page.locator('#synced-summary').textContent()).includes('Active pass target'));
  check('sync pass id field starts empty, no stale default', (await page.locator('#sync-pass-id').inputValue()) === '');
  // Replay needs the code pasted again now that ACCEPT clears the box.
  await page.click('[data-tab="passenger"]');
  const replayCode = await page.locator('#ticket-code').inputValue();
  await page.click('[data-tab="gate"]');
  await page.fill('#slip-code', replayCode);
  await page.click('#verify-slip');
  await page.waitForSelector('.verdict.reject', { timeout: 30000 });
  check('local replay verdict REJECT', true);
  check('duplicate rejection in operator words', (await page.locator('#gate-checks').textContent()).includes('Already used here'));
  await page.click('#offline-toggle');
  await page.click('#settle-batch');
  await page.waitForFunction(() => document.querySelector('#settle-status')?.textContent.includes('Settled'), null, { timeout: 90000 });
  check('batch settled from UI', true);
  await page.screenshot({ path: path.join(shotsDir, 'settled-mobile.png'), fullPage: true });

  await page.click('[data-tab="operator"]');
  const operatorReceipts = await page.locator('#operator-receipts').textContent();
  check('operator receipt trail has settled slips with explorer links',
    operatorReceipts.includes('City Loop') && await page.locator('#operator-receipts a[href*="stellar.expert"]').count() >= 1);
  await page.click('#load-invariant');
  await page.waitForFunction(() => document.querySelector('#invariant-slot')?.textContent.includes('Invariant holds'), null, { timeout: 90000 });
  check('live vault invariant holds for demo pass', true);
  const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
  await page.click('#download-csv');
  const download = await downloadPromise;
  const csvText = fs.readFileSync(await download.path(), 'utf8');
  check('shift CSV downloads with receipt rows',
    csvText.startsWith('pass_id,route_id,route_name,') && csvText.includes('City Loop'),
    csvText.split('\r\n')[1]?.slice(0, 120));
  await page.click('#fill-device-pubkey');
  await page.click('#issue-event-pass');
  await page.waitForFunction(() => document.querySelector('#issued-passes')?.textContent.includes('Issued event passes'), null, { timeout: 180000 });
  check('operator-funded event pass issued and listed', true);
  await page.click('[data-tab="gate"]');
  await page.click('#sync-pass');
  await page.waitForFunction(() => document.querySelector('#sync-status')?.textContent.includes('route fares'), null, { timeout: 120000 });
  const syncText = await page.locator('#synced-summary').textContent();
  check('gate sync shows freshness age', /synced \d+s ago/.test(syncText), syncText.slice(0, 200));
  await page.click('[data-tab="operator"]');
  await page.click('#load-recon');
  await page.waitForFunction(() => document.querySelector('#recon-status')?.textContent.includes('loaded'), null, { timeout: 90000 });
  check('operator reconciliation loaded', await page.locator('#recon-slot table').isVisible());
  await page.screenshot({ path: path.join(shotsDir, 'operator-mobile.png'), fullPage: true });

  await page.click('[data-tab="limits"]');
  await page.click('#attack-tamper');
  await page.waitForFunction(() => document.querySelector('#attack-status')?.textContent.includes('rejected'), null, { timeout: 30000 });
  check('tamper attack rejected in UI', true);
  await page.click('#attack-replay-chain');
  await page.waitForFunction(() => document.querySelector('#attack-status')?.textContent.includes('rejected'), null, { timeout: 60000 });
  check('chain replay simulation rejected in UI', true);
  await page.screenshot({ path: path.join(shotsDir, 'limits-mobile.png'), fullPage: true });

  // PIN keystore: protect, verify plaintext is gone, lock, wrong PIN, unlock.
  await page.click('[data-tab="passenger"]');
  await page.fill('#pin-new', '2468');
  await page.click('#protect-device');
  await page.waitForSelector('#lock-device', { timeout: 30000 });
  const storedState = await page.evaluate(() => localStorage.getItem('fareline-demo-state-usdc-v2'));
  check('PIN protect removes plaintext secrets from local storage',
    !/"passengerSecret":"S/.test(storedState) && storedState.includes('PBKDF2-SHA256'));
  await page.click('#lock-device');
  await page.waitForSelector('#unlock-device');
  await page.fill('#pin-unlock', '9999');
  await page.click('#unlock-device');
  await page.waitForFunction(() => document.querySelector('#keystore-status')?.textContent.includes('Wrong PIN'), null, { timeout: 30000 });
  check('wrong PIN rejected in UI', true);
  await page.fill('#pin-unlock', '2468');
  await page.click('#unlock-device');
  await page.waitForSelector('#lock-device', { timeout: 30000 });
  check('correct PIN unlocks in UI', true);

  check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

  const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true });
  const desktopPage = await desktop.newPage();
  await desktopPage.goto('http://127.0.0.1:4173/', { waitUntil: 'domcontentloaded' });
  await desktopPage.waitForSelector('.brand-name');
  const desktopOverflow = await desktopPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('no horizontal overflow at desktop', desktopOverflow <= 0, `overflow ${desktopOverflow}px`);
  await desktopPage.screenshot({ path: path.join(shotsDir, 'passenger-desktop.png'), fullPage: true });
} finally {
  await browser.close();
  server.kill();
  forwarder?.close();
}

if (failures.length) {
  console.error('QA FAILURES:', failures.join(', '));
  process.exit(1);
}
console.log('BROWSER QA PASSED');
