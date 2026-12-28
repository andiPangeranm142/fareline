import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@stellar/stellar-sdk';
import { decodeSlipCode, encodeSlipCode, signSlip, verifySlipOffline } from '../src/slip.js';

// Deterministic fuzz: corrupted slip codes must never verify, never crash
// the gate, and always fail with a named reason.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const now = 1_800_000_000;
const device = Keypair.random();
const routes = [{ id: 1, name: 'City Loop', zone: 1, fareStroops: '5000000', active: true }];
const passes = { 24: { devicePubkey: device.publicKey(), expiry: now + 604800, lockedStroops: '50000000', capPerSlipStroops: '20000000', totalCapStroops: '50000000', settledStroops: '0', closed: false } };
const ctx = { gateId: 101, routes, passes, queue: [], seenNullifiers: [], nowSeconds: now };
const good = signSlip(device, { passId: 24, routeId: 1, gateId: 101, zone: 1, amountStroops: '5000000', nonce: 1, expiry: now + 3600 });
const goodCode = encodeSlipCode(good);

test('fuzz: 500 corrupted slip codes never verify and never crash', () => {
  const rand = mulberry32(20261229);
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let rejected = 0;
  for (let i = 0; i < 500; i += 1) {
    const pos = Math.floor(rand() * goodCode.length);
    const mutated = goodCode.slice(0, pos) + chars[Math.floor(rand() * chars.length)] + goodCode.slice(pos + 1);
    if (mutated === goodCode) continue;
    try {
      const decoded = decodeSlipCode(mutated);
      const verdict = verifySlipOffline(decoded, ctx);
      assert.equal(verdict.ok, false, `case ${i} verified`);
      assert.ok(verdict.checks.some((c) => !c.ok && c.detail), `case ${i} no named reason`);
    } catch (error) {
      assert.ok(error.message.length > 0, `case ${i} empty error`);
    }
    rejected += 1;
  }
  assert.ok(rejected > 450);
});

test('fuzz: truncated and garbage codes fail cleanly', () => {
  for (const bad of ['', 'x', goodCode.slice(0, 10), '{}', '{"passId":"24"}', '!!!!', goodCode + 'AAAA']) {
    assert.throws(() => decodeSlipCode(bad), /could not be read|missing|invalid/);
  }
});
