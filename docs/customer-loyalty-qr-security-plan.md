# Customer loyalty QR and redemption — security plan (draft)

Status: design only. This file does not change the live database, Edge Functions, customer experience, or production deployment.

## Current verified state

- `customer-points-secure` is an active JWT-verified Edge Function. It calls `auth.getUser()`, checks that `customers.user_id` matches the authenticated user, and only reads point transactions and store settings.
- `public.redeem_customer_points(uuid, integer)` is SECURITY DEFINER and currently executable by `authenticated`. Its body calculates a balance and inserts a redemption transaction, but does not verify that the caller owns the customer account or is authorized staff.
- Current app roles include `admin`, `branch_manager`, `branch_employee`, `driver`, `support`, and `customer`. `user_roles` stores `user_id`, `role`, and nullable `branch_id`.
- Staff authentication is already represented by `user_roles`; `admin-auth` uses authenticated user identity and role records for shop-user management.
- PR #126 is still draft and unmerged. The workflow run observed for its commit is `.github/workflows/pwa-shells.yml`, conclusion `failure`, with zero jobs returned. That workflow is configured for pushes to `main`; it is not a Cloudflare Pages preview workflow. The exact cause of the run failure is not established.

## Required security design before real redemption

1. Keep the existing customer points endpoint read-only.
2. Remove direct `authenticated` execution of `public.redeem_customer_points(uuid, integer)`; allow only trusted server-side execution after a controlled replacement path exists. Do not apply this change until the new path has been tested and approved, because it changes existing database permissions.
3. Issue a cryptographically random, short-lived, one-time QR token for an authenticated customer. Store only a SHA-256 hash of the token, never the raw token, phone number, or customer UUID in the QR payload.
4. Require a valid staff JWT for scanning/redemption. Resolve the staff user with Supabase Auth and check `user_roles` server-side. Permit only `branch_employee`, `branch_manager`, or `admin`; enforce branch scope where the business rules require it.
5. Redeem through one atomic database transaction: lock the customer balance, validate token hash + expiry + unused state, validate positive requested points and sufficient balance, mark token consumed, and insert exactly one negative `customer_point_transactions` row. Return the resulting balance and discount.
6. Make retries idempotent. A consumed token must never redeem again, even under concurrent requests or network retries.
7. Log staff user, branch, customer, points, amount, and timestamp for audit, without storing raw QR tokens.
8. Do not add a scanner button to the live staff UI or display a working QR to customers until the backend and role checks have passed tests.

## Free test strategy

- Keep all source changes on this Git branch / draft PR.
- Test token generation, expiry, invalid token, reused token, insufficient balance, unauthorized customer, unauthorized staff, branch mismatch, and concurrent duplicate scans with mocked/local test data.
- Do not use real customer records or execute real redemptions during tests.
- A local/mock test does not prove the production database path; production activation requires a separately approved deployment and read-back verification.

## Rollback plan for a future approved migration

- Snapshot the current function definition and EXECUTE grants before changing them.
- Keep the migration reversible: restore the prior grants and function definition if verification fails.
- Do not drop existing point transactions or rewrite balances.
- Deploy any new Edge Function under a new slug first; do not overwrite `customer-points-secure`.
- Do not apply migrations or deploy functions as part of this draft.

## Explicitly out of scope

- No Supabase paid branch.
- No production SQL, permission, Edge Function, or schema changes.
- No merge to `main`, Cloudflare production deployment, real QR activation, or real points deduction.
- No changes to orders, pricing, products, availability, or admin dashboard.
