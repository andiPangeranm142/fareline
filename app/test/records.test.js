import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildReceipt, csvCell, evaluatePassInvariant, formatSyncAge, isSyncStale,
  mergeReceipts, receiptsToCsv, SYNC_STALE_MS
} from '../src/records.js';

const slip = {
  passId: 7, routeId: 1, gateId: 101, zone: 1,
  amountStroops: '5000000', nonce: 3, expiry: 1800003600,
  signature: 'AAAA'
};

test('receipt carries slip fields, times, names and tx hash', () => {
  const receipt = buildReceipt(slip, {
    acceptedAt: '2026-12-21T05:00:00.000Z',
    settledAt: '2026-12-21T06:00:00.000Z',
    txHash: 'abc123',
    routeName: 'City Loop',
    gateName: 'Central Station Gate A'
  });
  assert.equal(receipt.passId, 7);
  assert.equal(receipt.routeName, 'City Loop');
  assert.equal(receipt.gateName, 'Central Station Gate A');
  assert.equal(receipt.acceptedAt, '2026-12-21T05:00:00.000Z');
  assert.equal(receipt.settledAt, '2026-12-21T06:00:00.000Z');
  assert.equal(receipt.txHash, 'abc123');
  const merged = mergeReceipts([receipt], [receipt]);
  assert.equal(merged.length, 1, 'same slip and tx must not duplicate');
});

test('csv export quotes separators and neutralises formula injection', () => {
  const receipt = buildReceipt(slip, {
    acceptedAt: '2026-12-21T05:00:00.000Z',
    settledAt: '2026-12-21T06:00:00.000Z',
    txHash: 'abc123',
    routeName: '=HYPERLINK("http://evil.example","click")',
    gateName: 'Gate "A", north\nwing'
  });
  const csv = receiptsToCsv([receipt]);
  const [header, row] = csv.split('\r\n');
  assert.match(header, /^pass_id,route_id,route_name,gate_id,gate_name,/);
  assert.ok(row.includes(`"'=HYPERLINK(""http://evil.example"",""click"")"`), row);
  assert.ok(row.includes('"Gate ""A"", north\nwing"'), row);
  assert.ok(row.includes(',0.5,5000000,3,'), row);
  for (const dangerous of ['=1+1', '+1+1', '-1+1', '@SUM(A1)', ' =1+1', '\t=1+1']) {
    assert.ok(csvCell(dangerous).startsWith("'") || csvCell(dangerous).startsWith('"\''),
      `formula cell not escaped: ${JSON.stringify(dangerous)} -> ${csvCell(dangerous)}`);
  }
  assert.equal(csvCell('City Loop'), 'City Loop');
  assert.equal(csvCell('a,b'), '"a,b"');
});

test('sync freshness ages and goes stale after the threshold', () => {
  const syncedAt = '2026-12-21T05:00:00.000Z';
  const base = Date.parse(syncedAt);
  assert.equal(formatSyncAge(syncedAt, base + 30_000), 'synced 30s ago');
  assert.equal(formatSyncAge(syncedAt, base + 5 * 60_000), 'synced 5m ago');
  assert.equal(formatSyncAge(syncedAt, base + 2 * 3600_000 + 5 * 60_000), 'synced 2h 5m ago');
  assert.equal(formatSyncAge(null, base), 'sync time unknown');
  assert.equal(isSyncStale(syncedAt, base + SYNC_STALE_MS - 1), false);
  assert.equal(isSyncStale(syncedAt, base + SYNC_STALE_MS + 1), true);
  assert.equal(isSyncStale(null, base), true);
});

test('invariant holds for a healthy pass and fails when caps are broken', () => {
  const healthy = evaluatePassInvariant({
    lockedStroops: '50000000', settledStroops: '10000000',
    refundedStroops: '0', totalCapStroops: '50000000'
  }, '5000000');
  assert.equal(healthy.ok, true, JSON.stringify(healthy.checks));
  assert.equal(healthy.remainingStroops, '40000000');

  const overCap = evaluatePassInvariant({
    lockedStroops: '50000000', settledStroops: '60000000',
    refundedStroops: '0', totalCapStroops: '50000000'
  });
  assert.equal(overCap.ok, false);
  assert.equal(overCap.checks.find((c) => c.label.includes('total cap')).ok, false);

  const overLocked = evaluatePassInvariant({
    lockedStroops: '50000000', settledStroops: '40000000',
    refundedStroops: '20000000', totalCapStroops: '50000000'
  });
  assert.equal(overLocked.ok, false);

  const localExceedsChain = evaluatePassInvariant({
    lockedStroops: '50000000', settledStroops: '10000000',
    refundedStroops: '0', totalCapStroops: '50000000'
  }, '20000000');
  assert.equal(localExceedsChain.ok, false);
});
