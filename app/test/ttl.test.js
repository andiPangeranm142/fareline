import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CONTRACT_MAX_PASS_SECONDS, SETTLE_GRACE_SECONDS, TESTNET_MIN_PERSISTENT_TTL_LEDGERS, TTL_EXTEND_TO_LEDGERS,
  ledgerAtTimestamp, passExpiryWithinTtl, safePassExpirySeconds,
  settlementDeadlineSeconds, ttlStatus, ttlWindowSeconds
} from '../src/ttl.js';

const DAY = 24 * 60 * 60;
const NOW = 1_800_000_000;

test('deployed TTL window is about 29 days and does not cover a 90 day pass plus grace', () => {
  const window = ttlWindowSeconds();
  assert.equal(TTL_EXTEND_TO_LEDGERS, 500_000);
  assert.ok(window > 28 * DAY && window < 30 * DAY);
  assert.ok(window < CONTRACT_MAX_PASS_SECONDS + SETTLE_GRACE_SECONDS);
});

test('fresh testnet entry needs keeper for 7 day pass plus grace; refreshed entry covers it', () => {
  assert.equal(TESTNET_MIN_PERSISTENT_TTL_LEDGERS, 120_960);
  assert.equal(passExpiryWithinTtl({ openedAt: NOW, expiry: NOW + 7 * DAY, ledgers: TESTNET_MIN_PERSISTENT_TTL_LEDGERS }), false);
  assert.equal(passExpiryWithinTtl({ openedAt: NOW, expiry: NOW + 7 * DAY }), true);
  assert.equal(passExpiryWithinTtl({ openedAt: NOW, expiry: NOW + 72 * 3600 }), true);
  assert.equal(passExpiryWithinTtl({ openedAt: NOW, expiry: NOW + 20 * DAY }), true);
  assert.equal(passExpiryWithinTtl({ openedAt: NOW, expiry: NOW + CONTRACT_MAX_PASS_SECONDS }), false);
  const safe = safePassExpirySeconds({ lastTouchedAt: NOW });
  assert.ok(safe + SETTLE_GRACE_SECONDS + DAY <= NOW + ttlWindowSeconds());
});

test('keeper monitoring flags archived, short, due and healthy entries', () => {
  assert.equal(ttlStatus({ liveUntilLedgerSeq: 90, latestLedger: 100, neededUntilLedger: 200 }).status, 'archived');
  assert.equal(ttlStatus({ liveUntilLedgerSeq: 150, latestLedger: 100, neededUntilLedger: 200 }).status, 'refresh-required');
  assert.equal(ttlStatus({ liveUntilLedgerSeq: 100_050, latestLedger: 100, neededUntilLedger: 200 }).status, 'refresh-due');
  const healthy = ttlStatus({ liveUntilLedgerSeq: 600_000, latestLedger: 100, neededUntilLedger: 200 });
  assert.equal(healthy.status, 'healthy');
  assert.equal(healthy.refreshDue, false);
});

test('settlement deadline is slip expiry plus seven day grace', () => {
  assert.equal(settlementDeadlineSeconds(NOW), NOW + 7 * DAY);
  assert.equal(ledgerAtTimestamp({ timestamp: NOW + 50, anchorLedger: 1000, anchorTimestamp: NOW }), 1010);
});
