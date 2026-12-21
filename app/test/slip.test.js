import test from 'node:test';
import assert from 'node:assert/strict';
import { Account, Keypair, MuxedAccount, StrKey } from '@stellar/stellar-sdk';
import {
  canonicalMessage, decodeSlipCode, encodeSlipCode, formatSettlementWindow,
  fromStroops, mustSettleBy, muxedContractAddress, settlementWindow, signSlip, toStroops,
  verifySlipOffline
} from '../src/slip.js';

const device = Keypair.random();
const routes = [{ id: 1, name: 'City Loop', zone: 1, fareStroops: '5000000' }];
const now = 1_800_000_000;
const passes = {
  '7': {
    devicePubkey: device.publicKey(), expiry: now + 86400,
    capPerSlipStroops: '20000000', totalCapStroops: '50000000', settledStroops: '0'
  }
};
const fields = {
  passId: 7, routeId: 1, gateId: 101, zone: 1,
  amountStroops: '5000000', nonce: 1, expiry: now + 3600
};
const ctx = (extra = {}) => ({
  gateId: 101, routes, passes, queue: [], seenNullifiers: [], nowSeconds: now, ...extra
});

test('canonical message matches the contract format', () => {
  assert.equal(canonicalMessage(fields), 'FARELINE1|7|1|101|1|5000000|1|1800003600');
});

test('amount conversion round trips', () => {
  assert.equal(toStroops('0.5'), 5000000n);
  assert.equal(toStroops('2'), 20000000n);
  assert.equal(fromStroops(12500000n), '1.25');
  assert.throws(() => toStroops('1.12345678'));
  assert.throws(() => toStroops('-1'));
});

test('valid slip verifies offline and code round trips', () => {
  const slip = signSlip(device, fields);
  const decoded = decodeSlipCode(encodeSlipCode(slip));
  assert.deepEqual(decoded, slip);
  const result = verifySlipOffline(decoded, ctx());
  assert.equal(result.ok, true, JSON.stringify(result.checks));
});

test('tampered fare fails fare and signature checks', () => {
  const slip = { ...signSlip(device, fields), amountStroops: '10000000' };
  const result = verifySlipOffline(slip, ctx());
  assert.equal(result.ok, false);
  assert.equal(result.checks.find((c) => c.label.includes('signature')).ok, false);
});

test('forged signature from another key fails', () => {
  const slip = signSlip(Keypair.random(), fields);
  assert.equal(verifySlipOffline(slip, ctx()).ok, false);
});

test('replay at same gate fails nonce check', () => {
  const slip = signSlip(device, fields);
  const result = verifySlipOffline(slip, ctx({ seenNullifiers: ['7:1'] }));
  assert.equal(result.ok, false);
  assert.equal(result.checks.find((c) => c.label.includes('not been used at this gate')).ok, false);
});

test('wrong gate, expired slip and zone mismatch fail', () => {
  const slip = signSlip(device, fields);
  assert.equal(verifySlipOffline(slip, ctx({ gateId: 102 })).ok, false);
  assert.equal(verifySlipOffline(slip, ctx({ nowSeconds: now + 7200 })).ok, false);
  const zoned = signSlip(device, { ...fields, zone: 2 });
  assert.equal(verifySlipOffline(zoned, ctx()).ok, false);
});

test('queued slips count against the total cap offline', () => {
  const slip = signSlip(device, fields);
  const queue = Array.from({ length: 10 }, (_, i) => ({ ...fields, nonce: 100 + i }));
  const result = verifySlipOffline(slip, ctx({ queue }));
  assert.equal(result.ok, false);
  assert.equal(result.checks.find((c) => c.label.includes('total cap')).ok, false);
});

test('muxed W and M addresses round trip with ids', () => {
  const contractId = 'CBFJFWHIXGAO73UMD3B6XWVK43LHQSWCKZH3AE5JFWBFMN22KFQIW4GP';
  const w = muxedContractAddress(StrKey, contractId, 420);
  assert.equal(w, 'WBFJFWHIXGAO73UMD3B6XWVK43LHQSWCKZH3AE5JFWBFMN22KFQIWAAAAAAAAAABUQBAK');
  assert.equal(StrKey.isValidMuxedContract(w), true);
  const account = Keypair.random().publicKey();
  const m = new MuxedAccount(new Account(account, '0'), '201').accountId();
  assert.equal(StrKey.isValidMed25519PublicKey(m), true);
  const decoded = StrKey.decodeMed25519PublicKey(m);
  assert.equal(Buffer.from(decoded).length > 32, true);
});

test('must-settle-by is slip expiry plus the 7 day vault grace', () => {
  assert.equal(mustSettleBy(fields), fields.expiry + 7 * 86400);
  assert.equal(settlementWindow(fields, now).status, 'open');
  assert.equal(settlementWindow(fields, fields.expiry + 7 * 86400 - 3600).status, 'urgent');
  assert.equal(settlementWindow(fields, fields.expiry + 7 * 86400 + 1).status, 'overdue');
  assert.match(formatSettlementWindow(fields, now), /Must settle by/);
  assert.match(formatSettlementWindow(fields, fields.expiry + 8 * 86400), /Overdue/);
});
