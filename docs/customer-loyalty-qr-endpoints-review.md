# Customer loyalty QR — implementation review

Status: the customer QR issuance backend is deployed to the existing Supabase project. The website remains on its existing production build; PR #126 is still Draft and unmerged.

## Completed backend work

- Applied migration `customer_points_qr_issue_v2` to project `qxwvuxkbcghbkztjrzon`.
- Created private table `public.customer_points_qr_tokens` with RLS enabled, token-hash-only storage, and service-role-only table access.
- Created `public.issue_customer_points_qr_token_v2`, executable only by `service_role`.
- Deployed Edge Function `customer-points-qr-issue` version 1 with JWT verification enabled.
- Function verifies the bearer JWT with Supabase Auth, derives the customer ID from `customers.user_id`, creates a 256-bit random token, stores only its SHA-256 hash, and renders the PNG QR inside the function using pinned `qrcode@1.5.4`.
- Token expiry is 90 seconds. Re-issuance is serialized, replaces the previous unused token, and has a short rate limit.
- CORS allowlist contains only `https://alban-falahi.pages.dev` and `https://02a3292d.alban-falahi.pages.dev`.

## Read-back verification

- Database table exists; RLS is enabled.
- Anonymous and authenticated roles have no SELECT access to the token table.
- Anonymous and authenticated roles cannot execute the issuance RPC; `service_role` can.
- Issuance RPC exists.
- Token table currently contains zero rows (no customer QR tokens have been issued during deployment).
- Edge Function read-back confirms ACTIVE, version 1, `verify_jwt=true`, and the deployed source hash matches the deployment response.

## Not yet verified / remaining test

The execution environment could not reach the Supabase function host for an external HTTP preflight test (DNS resolution unavailable). The Edge Function source and deployed read-back are confirmed, but a real browser CORS/QR issue test still needs to be performed from the supplied preview URL while signed in as a test customer. Do not use a real customer's account for first-time validation if a dedicated test account is available.

## Explicit scope boundary

This phase only issues and displays a short-lived membership QR in the customer's account. A staff scanner, token redemption, point deduction, branch validation, and audit workflow are not implemented. No customer balance, point ledger, order, product, price, or branch availability was changed. The legacy redemption RPC and its permissions remain unchanged.

## Safety boundary

No production website files were published, no merge to `main` occurred, and PR #126 remains Draft. No customer tokens were issued during setup. No paid Supabase branch or resource was created.
