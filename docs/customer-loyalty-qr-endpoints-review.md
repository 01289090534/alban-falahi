# Customer loyalty QR Edge Functions — implementation review

Status: source-only drafts on the feature branch. Neither function has been deployed. The SQL migration has not been executed.

## Added function sources

- `customer-points-qr-issue`: verifies the customer's JWT, derives the customer row from `auth.uid()`, creates a 256-bit random token, hashes it with SHA-256, and returns the raw token once for QR rendering. It never accepts a customer ID from the client.
- `customer-points-qr-redeem`: verifies the staff JWT and forwards the caller JWT to `redeem_customer_points_v2`. The database RPC performs role, branch, token, balance, idempotency, and single-use checks.

Both sources use `verify_jwt=true` as the intended deployment setting and restrict browser CORS to `https://alban-falahi.pages.dev`. An approved preview origin must be added explicitly before browser testing against a preview deployment. CORS is not an authorization boundary; JWT and database checks remain mandatory.

## Required deployment sequence — not performed

1. Review and approve the SQL draft and rollback.
2. Apply the SQL migration in a controlled maintenance window.
3. Deploy `customer-points-qr-issue` and `customer-points-qr-redeem` with JWT verification enabled.
4. Test customer token issuance and staff redemption using dedicated synthetic accounts.
5. Test duplicate scans, concurrent requests, idempotent retries, branch mismatch, expired tokens, and insufficient balance.
6. Verify read-back of function versions, grants, and audit records.
7. Only after the new path is verified, separately plan removal of `authenticated` EXECUTE from the legacy `redeem_customer_points(uuid, integer)`. Do not revoke it as part of the initial deployment.

## Known limitations / explicit blockers

- No real QR scanner UI or QR image renderer has been connected.
- The customer account page does not yet call the issuance endpoint.
- No staff interface is wired to the redemption endpoint.
- Preview-origin CORS must be configured for the exact approved preview host before preview browser testing.
- Production issuance and redemption have not been tested. Local reference tests do not validate Postgres locking or Supabase Auth behavior.
- The current legacy redemption RPC remains unchanged and its authenticated EXECUTE grant remains in place until a replacement is deployed and verified.
- The new RPC is a draft; confirm the global-admin role convention and the point-value/rounding policy before applying it.

## Safety boundary

No production SQL, grants, Edge Functions, customer records, orders, balances, prices, products, branch availability, or live site files were changed by this work. No paid Supabase branch or resource was created.
