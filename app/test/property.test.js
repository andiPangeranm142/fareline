import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@stellar/stellar-sdk';
import {
  decodeSlipCode, encodeSlipCode, signSlip, verifySlipOffline
} from '../src/slip.js';

// Seeded property tests: the same pseudo-random cases run on every machine,
// so a failure reproduces exactly. The seed is printed in assertion messages.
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

const SEED = 20261221;
const CASES = 160;
const now = 1_800_000_000;

function randomCase(rand) {
  const device = Keypair.random();
  const routeId = 1 + Math.floor(rand() * 500);
  const gateId = 1 + Math.floor(rand() * 500);
  const zone = Math.floor(rand() * 6);
  const fare = BigInt(1 + Math.floor(rand() * 40_000_000));
  const passId = 1 + Math.floor(rand() * 100000);
  const fields = {
    passId,
    routeId,
    gateId,
    zone,
    amountStroops: fare.toString(),
    nonce: Math.floor(rand() * 1_000_000),
    expiry: now + 60 + Math.floor(rand() * 80000)
  };
  const routes = [{ id: routeId, name: 'Random Route', zone, fareStroops: fare.toString(), active: true }];
  const passes = {
    [String(passId)]: {
      devicePubkey: device.publicKey(),
      expiry: now + 200000,
      lockedStroops: (fare * 100n).toString(),
      capPerSlipStroops: (fare * 2n).toString(),
      totalCapStroops: (fare * 50n).toString(),
      settledStroops: '0',
      closed: false
    }
  };
  const ctx = (extra = {}) => ({
    gateId, routes, passes, queue: [], seenNullifiers: [], nowSeconds: now, ...extra
  });
  return { device, fields, routes, passes, ctx };
}

test(`property: signed slips round trip and verify (seed ${SEED})`, () => {
  const rand = mulberry32(SEED);
  for (let i = 0; i < CASES; i += 1) {
    const { device, fields, ctx } = randomCase(rand);
    const slip = signSlip(device, fields);
    const decoded = decodeSlipCode(encodeSlipCode(slip));
    assert.deepEqual(decoded, slip, `case ${i} seed ${SEED}`);
    const result = verifySlipOffline(decoded, ctx());
    assert.equal(result.ok, true, `case ${i} seed ${SEED}: ${JSON.stringify(result.checks)}`);
  }
});

test(`property: mutating any signed field is rejected (seed ${SEED})`, () => {
  const rand = mulberry32(SEED + 1);
  for (let i = 0; i < CASES; i += 1) {
    const { device, fields, ctx } = randomCase(rand);
    const slip = signSlip(device, fields);
    const flipSignature = Buffer.from(slip.signature, 'base64');
    flipSignature[0] ^= 1;
    const mutations = [
      { ...slip, passId: slip.passId + 1 },
      { ...slip, routeId: slip.routeId + 1000 },
      { ...slip, gateId: slip.gateId + 1000 },
      { ...slip, zone: slip.zone + 1 },
      { ...slip, amountStroops: (BigInt(slip.amountStroops) + 1n).toString() },
      { ...slip, nonce: slip.nonce + 1 },
      { ...slip, expiry: slip.expiry + 60 },
      { ...slip, signature: flipSignature.toString('base64') }
    ];
    for (const mutated of mutations) {
      const result = verifySlipOffline(mutated, ctx());
      assert.equal(result.ok, false,
        `case ${i} seed ${SEED} mutation accepted: ${JSON.stringify(mutated)}`);
    }
  }
});

test(`property: total cap is monotone in queued amount (seed ${SEED})`, () => {
  const rand = mulberry32(SEED + 2);
  for (let i = 0; i < CASES; i += 1) {
    const { device, fields, passes, ctx } = randomCase(rand);
    const slip = signSlip(device, fields);
    const fare = BigInt(fields.amountStroops);
    // Boundary: settled + queued + fare exactly at the cap accepts, one
    // stroop more of queued value rejects, and rejection never flips back.
    const cap = BigInt(passes[String(fields.passId)].totalCapStroops);
    let previousOk = true;
    for (const queuedStroops of [0n, cap - fare - 1n, cap - fare, cap - fare + 1n, cap, cap * 2n]) {
      const queue = queuedStroops > 0n
        ? [{ ...fields, nonce: fields.nonce + 500000, amountStroops: queuedStroops.toString() }]
        : [];
      const result = verifySlipOffline(slip, ctx({ queue }));
      const capCheck = result.checks.find((c) => c.label.includes('total cap'));
      const expected = queuedStroops + fare <= cap;
      assert.equal(capCheck.ok, expected,
        `case ${i} seed ${SEED} queued ${queuedStroops} fare ${fare} cap ${cap}`);
      if (!previousOk) {
        assert.equal(capCheck.ok, false, `case ${i} seed ${SEED} cap check flipped back to accept`);
      }
      previousOk = capCheck.ok;
    }
  }
});

test(`property: malformed slip codes never decode (seed ${SEED})`, () => {
  const rand = mulberry32(SEED + 3);
  const { device, fields } = randomCase(rand);
  const slip = signSlip(device, fields);
  const good = encodeSlipCode(slip);
  const malformed = [
    '',
    'not a slip code!!!',
    good.slice(0, Math.floor(good.length / 2)),
    Buffer.from('{"passId":1}', 'utf8').toString('base64url'),
    Buffer.from('[1,2,3]', 'utf8').toString('base64url'),
    Buffer.from('null', 'utf8').toString('base64url'),
    JSON.stringify({ ...slip, amountStroops: 5000000 }),
    JSON.stringify({ ...slip, amountStroops: '-5' }),
    JSON.stringify({ ...slip, amountStroops: '0' }),
    JSON.stringify({ ...slip, amountStroops: '999999999999999999999999999999999999999999' }),
    JSON.stringify({ ...slip, passId: 1.5 }),
    JSON.stringify({ ...slip, passId: '7' }),
    JSON.stringify({ ...slip, routeId: 0 }),
    JSON.stringify({ ...slip, gateId: 4294967296 }),
    JSON.stringify({ ...slip, zone: -1 }),
    JSON.stringify({ ...slip, nonce: -1 }),
    JSON.stringify({ ...slip, expiry: 'tomorrow' }),
    JSON.stringify({ ...slip, signature: 'AAAA' }),
    JSON.stringify({ ...slip, signature: 42 }),
    JSON.stringify(Object.fromEntries(Object.entries(slip).filter(([k]) => k !== 'nonce')))
  ];
  for (let i = 0; i < 40; i += 1) {
    const junk = Array.from({ length: 24 }, () =>
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
        .charAt(Math.floor(rand() * 64))).join('');
    malformed.push(junk);
  }
  for (const code of malformed) {
    assert.throws(() => decodeSlipCode(code), Error, `accepted malformed code: ${code}`);
  }
});

test('closed pass and inactive route are rejected offline', () => {
  const rand = mulberry32(SEED + 4);
  const { device, fields, routes, passes, ctx } = randomCase(rand);
  const slip = signSlip(device, fields);

  const closedPasses = {
    [String(fields.passId)]: { ...passes[String(fields.passId)], closed: true }
  };
  const closedResult = verifySlipOffline(slip, ctx({ passes: closedPasses }));
  assert.equal(closedResult.ok, false);
  assert.equal(closedResult.checks.find((c) => c.label.includes('Pass is open')).ok, false);

  const inactiveRoutes = routes.map((r) => ({ ...r, active: false }));
  const inactiveResult = verifySlipOffline(slip, ctx({ routes: inactiveRoutes }));
  assert.equal(inactiveResult.ok, false);
  assert.equal(inactiveResult.checks.find((c) => c.label.includes('Route is active')).ok, false);

  const malformedResult = verifySlipOffline({ ...slip, amountStroops: 'lots' }, ctx());
  assert.equal(malformedResult.ok, false);
  assert.equal(malformedResult.checks[0].label, 'Slip fields are well-formed');
});
