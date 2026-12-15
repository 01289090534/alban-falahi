import test from 'node:test';
import assert from 'node:assert/strict';

// Pure reference model for the proposed SQL lot-allocation behavior.
// No Supabase connection, credentials, or production data are used.
function allocate(lots, requested, now) {
  let remaining = Math.max(0, Math.floor(requested));
  const eligible = lots
    .filter(l => l.remaining > 0 && (!l.expiresAt || Date.parse(l.expiresAt) > now))
    .sort((a, b) => {
      const sourceOrder = (a.source === 'program' ? 0 : 1) - (b.source === 'program' ? 0 : 1);
      if (sourceOrder) return sourceOrder;
      const ae = a.expiresAt ? Date.parse(a.expiresAt) : Number.MAX_SAFE_INTEGER;
      const be = b.expiresAt ? Date.parse(b.expiresAt) : Number.MAX_SAFE_INTEGER;
      return ae - be || a.id.localeCompare(b.id);
    });
  const allocations = [];
  for (const lot of eligible) {
    if (!remaining) break;
    const take = Math.min(remaining, lot.remaining);
    lot.remaining -= take;
    remaining -= take;
    allocations.push({ lotId: lot.id, source: lot.source, points: take, expiresAt: lot.expiresAt });
  }
  return { used: Math.floor(requested) - remaining, unfilled: remaining, allocations };
}

function refund(lots, allocations, alreadyRefunded = false) {
  if (alreadyRefunded) return { refunded: false, duplicate: true };
  for (const a of allocations) {
    const lot = lots.find(l => l.id === a.lotId);
    assert.ok(lot, `missing source lot ${a.lotId}`);
    lot.remaining += a.points;
  }
  return { refunded: true, duplicate: false };
}

function capPoints(requested, pointValue, subtotal, couponDiscount, globalDiscount) {
  const eligibleCash = Math.max(0, subtotal - couponDiscount - globalDiscount);
  const maxPoints = pointValue > 0 ? Math.floor((eligibleCash + 1e-9) / pointValue) : 0;
  return Math.max(0, Math.min(Math.floor(requested), maxPoints));
}

const now = Date.parse('2026-12-15T15:00:00Z');
const lots = () => [
  { id: 'prog-soon', source: 'program', remaining: 40, expiresAt: '2026-12-20T00:00:00Z' },
  { id: 'prog-late', source: 'program', remaining: 60, expiresAt: '2027-01-20T00:00:00Z' },
  { id: 'pos-soon', source: 'pos', remaining: 500, expiresAt: '2026-12-25T00:00:00Z' },
  { id: 'expired', source: 'program', remaining: 999, expiresAt: '2026-12-01T00:00:00Z' },
];

test('program lots are consumed before POS lots, even when POS expires sooner', () => {
  const data = lots();
  const result = allocate(data, 120, now);
  assert.equal(result.used, 120);
  assert.deepEqual(result.allocations.map(x => [x.lotId, x.points]), [['prog-soon', 40], ['prog-late', 60], ['pos-soon', 20]]);
  assert.equal(data.find(x => x.id === 'pos-soon').remaining, 480);
});

test('within each source, earliest expiry is consumed first and expired lots are ignored', () => {
  const data = lots();
  const result = allocate(data, 50, now);
  assert.deepEqual(result.allocations.map(x => x.lotId), ['prog-soon', 'prog-late']);
  assert.equal(data.find(x => x.id === 'expired').remaining, 999);
});

test('partial redemption never consumes more than available eligible lots', () => {
  const data = [{ id: 'p', source: 'pos', remaining: 12, expiresAt: null }];
  const result = allocate(data, 20, now);
  assert.equal(result.used, 12);
  assert.equal(result.unfilled, 8);
});

test('refund restores the exact original source lots and their original expiry metadata', () => {
  const data = lots();
  const before = data.map(x => ({ ...x }));
  const result = allocate(data, 120, now);
  assert.equal(refund(data, result.allocations).refunded, true);
  assert.deepEqual(data, before);
  assert.deepEqual(result.allocations.map(x => x.expiresAt), [before[0].expiresAt, before[1].expiresAt, before[2].expiresAt]);
});

test('repeated refund is idempotent', () => {
  const data = [{ id: 'p', source: 'program', remaining: 0, expiresAt: null }];
  const allocations = [{ lotId: 'p', source: 'program', points: 10, expiresAt: null }];
  assert.equal(refund(data, allocations).refunded, true);
  assert.deepEqual(refund(data, allocations, true), { refunded: false, duplicate: true });
  assert.equal(data[0].remaining, 10);
});

test('checkout caps redeemed points after coupon and global discounts', () => {
  assert.equal(capPoints(500, 0.01, 100, 40, 30), 500);
  assert.equal(capPoints(5000, 0.01, 100, 40, 30), 3000);
  assert.equal(capPoints(5000, 0.01, 50, 50, 0), 0);
});
