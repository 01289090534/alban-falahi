import test from "node:test";
import assert from "node:assert/strict";

// Synthetic-only reference implementation for the signed-ledger convention.
// Do not wire this helper into production until every ledger writer is audited.
function calculateActiveBalance(rows, now = Date.parse("2026-12-15T12:00:00Z")) {
  const active = rows.filter((row) =>
    row.expires_at == null || Date.parse(row.expires_at) > now
  );
  const sum = active.reduce((total, row) => total + Number(row.points || 0), 0);
  return Math.max(0, Math.trunc(sum));
}

test("earn rows increase the balance", () => {
  assert.equal(calculateActiveBalance([{ points: 500, kind: "earn" }]), 500);
});

test("redeem rows are already negative and reduce the balance", () => {
  assert.equal(calculateActiveBalance([
    { points: 500, kind: "earn" },
    { points: -100, kind: "redeem" },
  ]), 400);
});

test("negative reversal rows reduce the balance", () => {
  assert.equal(calculateActiveBalance([
    { points: 500, kind: "earn" },
    { points: -100, kind: "redeem" },
    { points: -50, kind: "cancel_reversal" },
    { points: -25, kind: "test_reversal" },
  ]), 325);
});

test("expired positive earnings are excluded", () => {
  assert.equal(calculateActiveBalance([
    { points: 500, kind: "earn", expires_at: "2026-12-14T12:00:00Z" },
    { points: 200, kind: "earn", expires_at: "2026-12-16T12:00:00Z" },
  ]), 200);
});

test("balance never drops below zero", () => {
  assert.equal(calculateActiveBalance([
    { points: 100, kind: "earn" },
    { points: -150, kind: "redeem" },
  ]), 0);
});

test("expiry exactly at now is not active", () => {
  assert.equal(calculateActiveBalance([
    { points: 100, kind: "earn", expires_at: "2026-12-15T12:00:00Z" },
    { points: 20, kind: "earn" },
  ]), 20);
});
