// Browser QA against the production build: mobile and desktop screenshots,
// console errors, horizontal overflow, and the full judge flow in the UI
// (create accounts, lock, sign, sync, offline verify, settle, reconcile).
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
const shotsDir = path.join(repoRoot, 'docs/screenshots');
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
  await page.screenshot({ path: path.join(shotsDir, 'passenger-mobile.png'), fullPage: true });

  await page.click('#create-accounts');
  await page.waitForFunction(() => document.querySelector('#accounts-status')?.textContent.includes('funded'), null, { timeout: 90000 });
  check('demo accounts funded from UI', true);

  await page.click('#open-pass');
  await page.waitForFunction(() => document.querySelector('#pass-status')?.textContent.includes('is open'), null, { timeout: 90000 });
  check('pass locked from UI', true);
  await page.screenshot({ path: path.join(shotsDir, 'pass-locked-mobile.png'), fullPage: true });

  await page.click('#issue-slip');
  try {
    await page.waitForSelector('.ticket', { timeout: 30000 });
  } catch (error) {
    console.log('slip status:', await page.locator('#slip-status').textContent());
    console.log('console errors:', consoleErrors);
    throw error;
  }
  check('fare slip ticket with QR issued', await page.locator('.ticket-qr img').isVisible());
  await page.screenshot({ path: path.join(shotsDir, 'ticket-mobile.png'), fullPage: true });

  await page.click('#send-to-gate');
  await page.waitForSelector('#panel-gate.active');
  await page.click('#sync-pass');
  await page.waitForFunction(() => document.querySelector('#sync-status')?.textContent.includes('synced'), null, { timeout: 60000 });
  check('gate synced pass registry', true);

  await page.click('#offline-toggle');
  await page.waitForSelector('#offline-banner:not([hidden])');
  await page.click('#verify-slip');
  await page.waitForSelector('.verdict.accept', { timeout: 30000 });
  check('offline gate verdict ACCEPT with network cut', true);
  await page.screenshot({ path: path.join(shotsDir, 'gate-accept-mobile.png'), fullPage: true });

  // Replay at the same gate must reject locally.
  await page.click('#verify-slip');
  await page.waitForSelector('.verdict.reject', { timeout: 30000 });
  check('local replay verdict REJECT', true);

  await page.click('#offline-toggle');
  await page.click('#settle-batch');
  await page.waitForFunction(() => document.querySelector('#settle-status')?.textContent.includes('Settled'), null, { timeout: 90000 });
  check('batch settled from UI', true);
  await page.screenshot({ path: path.join(shotsDir, 'settled-mobile.png'), fullPage: true });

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
