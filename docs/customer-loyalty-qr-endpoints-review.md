# Customer loyalty QR Edge Functions — implementation review

Status: source-only drafts on the feature branch. Neither function has been deployed. The SQL migration has not been executed.

## Added function sources

- `customer-points-qr-issue`: verifies the customer's JWT, derives the customer row from `auth.uid()`, creates a 256-bit random token, hashes it with SHA-256, and renders a PNG QR data URL inside the Edge Function using the pinned `qrcode@1.5.4` npm package. It never accepts a customer ID from the client and never sends the token to a third-party QR image service. The raw token is not returned separately.
- `customer-points-qr-redeem`: verifies the staff JWT and forwards the caller JWT to `redeem_customer_points_v2`. The database RPC performs role, branch, token, balance, idempotency, and single-use checks.

Both sources use `verify_jwt=true` as the intended deployment setting and restrict browser CORS to `https://alban-falahi.pages.dev`. An approved preview origin must be added explicitly before browser testing against a preview deployment. CORS is not an authorization boundary; JWT and database checks remain mandatory.

## SQL draft repair

The QR SQL draft was malformed in its previous revision. It has now been rewritten as one ordered transaction containing the token/audit tables, the service-role-only issuance RPC, and the authenticated staff redemption RPC. This is a source correction only; it has not been run by PostgreSQL and is not considered syntax- or integration-validated.

## Required deployment sequence — not performed

1. Validate the SQL syntax in a disposable local PostgreSQL database, then test issuance and redemption transactions.
2. Confirm that global admins are represented by `user_roles.branch_id IS NULL`.
3. Confirm point expiry rules, every ledger writer, and point-value rounding policy before relying on the signed-ledger sum.
4. Review and approve the SQL draft and rollback.
5. Apply the SQL migration in a controlled maintenance window.
6. Deploy `customer-points-qr-issue` and `customer-points-qr-redeem` with JWT verification enabled.
7. Verify the server-side QR PNG generation and the account-page countdown using a local Edge Runtime or controlled test deployment. Do not send the token to a third-party QR image service.
8. Test customer token issuance and staff redemption using dedicated synthetic accounts.
9. Test duplicate scans, concurrent requests, idempotent retries, branch mismatch, expired tokens, and insufficient balance.
10. Verify read-back of function versions, grants, and audit records.
11. Only after the new path is verified, separately plan removal of `authenticated` EXECUTE from the legacy `redeem_customer_points(uuid, integer)`. Do not revoke it as part of the initial deployment.

## Known limitations / explicit blockers

- The customer account page now has a button-driven QR panel with a 90-second countdown and renewal action.
- The QR image renderer is server-side in the Edge Function; the browser only displays the returned PNG data URL.
- The customer account page calls the issuance endpoint, but the endpoint is not deployed and the required SQL has not been applied, so the QR button is not live yet.
- No staff interface is wired to the redemption endpoint.
- Preview-origin CORS must be configured for the exact approved preview host before preview browser testing.
- Production issuance and redemption have not been tested. Local reference tests do not validate Postgres locking or Supabase Auth behavior.
- The current legacy redemption RPC remains unchanged and its authenticated EXECUTE grant remains in place until a replacement is deployed and verified.
- The new SQL is a draft and still requires local PostgreSQL validation.
- The `qrcode` npm dependency and PNG output have not yet been checked with `deno check` or a local Supabase Edge Runtime.

## Safety boundary

No production SQL, grants, Edge Functions, customer records, orders, balances, prices, products, branch availability, or live site files were changed. No paid Supabase branch or resource was created.
