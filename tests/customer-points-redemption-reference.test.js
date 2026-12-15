import test from "node:test";
import assert from "node:assert/strict";
import {
  authorizeStaff,
  createQrToken,
  hashQrToken,
  tokenHashMatches,
  validateRedemption,
} from "../src/lib/customer-points-redemption-reference.js";

test("QR token is random and only its SHA-256 hash is intended for storage", () => {
  const first = createQrToken();
  const second = createQrToken();
  assert.notEqual(first.rawToken, second.rawToken);
  assert.match(first.tokenHash, /^[a-f0-9]{64}$/);
  assert.equal(hashQrToken(first.rawToken), first.tokenHash);
  assert.equal(tokenHashMatches(first.rawToken, first.tokenHash), true);
  assert.equal(tokenHashMatches(second.rawToken, first.tokenHash), false);
});

test("invalid token formats do not match", () => {
  assert.equal(tokenHashMatches("short", "a".repeat(64)), false);
});

test("only approved staff roles can proceed", () => {
  for (const role of ["customer", "driver", "support", "unknown"]) {
    assert.equal(authorizeStaff({
      userId: "staff-1", role, staffBranchId: "branch-a", targetBranchId: "branch-a",
    }).allowed, false);
  }
  assert.equal(authorizeStaff({
    userId: "staff-1", role: "branch_employee",
    staffBranchId: "branch-a", targetBranchId: "branch-a",
  }).allowed, true);
});

test("staff from a different branch are rejected", () => {
  assert.deepEqual(authorizeStaff({
    userId: "staff-1", role: "branch_manager",
    staffBranchId: "branch-a", targetBranchId: "branch-b",
  }), { allowed: false, reason: "branch_mismatch" });
});

test("global admin access requires explicit global-admin confirmation", () => {
  assert.equal(authorizeStaff({
    userId: "admin-1", role: "admin", staffBranchId: null,
    targetBranchId: "branch-a",
  }).allowed, false);
  assert.equal(authorizeStaff({
    userId: "admin-1", role: "admin", staffBranchId: null,
    targetBranchId: "branch-a", globalAdmin: true,
  }).allowed, true);
});

test("valid redemption requires positive integer points within balance and live token", () => {
  assert.deepEqual(validateRedemption({
    points: 100, availablePoints: 250,
    token: { expiresAt: "2026-12-15T13:00:00Z", consumedAt: null },
    nowMs: Date.parse("2026-12-15T12:00:00Z"),
  }), { valid: true, points: 100 });
});

test("zero, negative, fractional and over-balance redemptions are rejected", () => {
  const token = { expiresAt: "2026-12-15T13:00:00Z", consumedAt: null };
  for (const points of [0, -1, 1.5, 251]) {
    assert.equal(validateRedemption({
      points, availablePoints: 250, token,
      nowMs: Date.parse("2026-12-15T12:00:00Z"),
    }).valid, false);
  }
});

test("expired and already consumed tokens are rejected", () => {
  const nowMs = Date.parse("2026-12-15T12:00:00Z");
  assert.equal(validateRedemption({
    points: 10, availablePoints: 20,
    token: { expiresAt: "2026-12-15T11:59:59Z", consumedAt: null }, nowMs,
  }).reason, "token_expired");
  assert.equal(validateRedemption({
    points: 10, availablePoints: 20,
    token: { expiresAt: "2026-12-15T13:00:00Z", consumedAt: "2026-12-15T11:00:00Z" }, nowMs,
  }).reason, "token_unavailable");
});
