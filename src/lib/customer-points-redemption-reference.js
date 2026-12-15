import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const ALLOWED_STAFF_ROLES = new Set(["branch_employee", "branch_manager", "admin"]);

// Reference-only helpers. This module is not an API endpoint and has no database access.
export function createQrToken() {
  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(rawToken, "utf8").digest("hex");
  return { rawToken, tokenHash };
}

export function hashQrToken(rawToken) {
  if (typeof rawToken !== "string" || rawToken.length < 32 || rawToken.length > 256) {
    throw new TypeError("Invalid QR token format");
  }
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function tokenHashMatches(rawToken, storedHash) {
  let candidate;
  try {
    candidate = Buffer.from(hashQrToken(rawToken), "hex");
  } catch {
    return false;
  }
  if (typeof storedHash !== "string" || !/^[a-f0-9]{64}$/i.test(storedHash)) return false;
  const expected = Buffer.from(storedHash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function authorizeStaff({ userId, role, staffBranchId, targetBranchId, globalAdmin = false }) {
  if (!userId || !ALLOWED_STAFF_ROLES.has(role)) {
    return { allowed: false, reason: "staff_role_required" };
  }
  if (role === "admin" && globalAdmin === true) {
    return { allowed: true, reason: "global_admin" };
  }
  if (!staffBranchId || !targetBranchId || staffBranchId !== targetBranchId) {
    return { allowed: false, reason: "branch_mismatch" };
  }
  return { allowed: true, reason: "authorized_staff" };
}

export function validateRedemption({ points, availablePoints, token, nowMs }) {
  if (!Number.isSafeInteger(points) || points <= 0) return { valid: false, reason: "invalid_points" };
  if (!Number.isSafeInteger(availablePoints) || availablePoints < 0) {
    return { valid: false, reason: "invalid_balance" };
  }
  if (points > availablePoints) return { valid: false, reason: "insufficient_balance" };
  if (!token || token.consumedAt != null) return { valid: false, reason: "token_unavailable" };
  if (!Number.isFinite(Date.parse(token.expiresAt)) || Date.parse(token.expiresAt) <= nowMs) {
    return { valid: false, reason: "token_expired" };
  }
  return { valid: true, points };
}
