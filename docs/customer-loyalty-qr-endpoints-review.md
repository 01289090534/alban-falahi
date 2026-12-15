# Customer loyalty QR — implementation review

Status: customer QR issuance is prepared on the feature branch only. The CORS source and SQL draft are not deployed or applied.

## Customer QR issuance

- `customer-points-qr-issue` verifies the customer's JWT, derives the customer row from the verified Auth user ID, creates a 256-bit random token, stores only its SHA-256 hash through a service-role-only RPC, and renders a PNG QR data URL inside the Edge Function using the pinned `qrcode@1.5.4` package.
- The raw token is never returned separately, stored in browser storage, logged, or sent to a third-party QR image service.
- The token lifetime is 90 seconds. Re-issuance replaces the customer's previous unused token and is rate-limited.
- The Edge Function CORS allowlist now includes the exact preview origin `https://02a3292d.alban-falahi.pages.dev` and the production origin `https://alban-falahi.pages.dev`. The preview change is source-only until the function is deployed.

## Database scope

The SQL draft now contains only what is needed to issue a customer QR token:
- a private token-hash table with RLS enabled and no direct anon/authenticated table access;
- a service-role-only issuance RPC;
- one unused token per customer, 90-second expiry supplied by the server, and a short re-issue rate limit.

It does not modify customer point balances, the points ledger, orders, products, branch availability, existing redemption functions, or existing permissions.

The SQL has not been executed and has not been syntax-validated by PostgreSQL. The environment has no disposable PostgreSQL instance available for an isolated test, so do not apply this draft to production yet.

## Explicit scope boundary

This phase only displays a short-lived membership QR in the customer's account. A staff scanner, token redemption, point deduction, and branch validation are not implemented in this phase. The existing unused draft redemption source is not part of this deployment.

## Required sequence — not performed

1. Validate the issuance SQL in a disposable PostgreSQL database.
2. Deploy the issuance SQL only after explicit approval.
3. Deploy `customer-points-qr-issue` with JWT verification enabled only after explicit approval.
4. Confirm the function's read-back version and CORS behavior from both the exact preview origin and production origin.
5. Test with a dedicated synthetic customer account; verify QR PNG rendering, 90-second expiry, re-issue, and rate limiting.
6. Verify the database contains only token hashes, not raw tokens.
7. Keep production site files and order processing unchanged.

## Current limitations

- The customer account page has a QR button and 90-second countdown.
- The QR endpoint is not deployed and the SQL is not applied, so QR issuance is not live yet.
- The preview CORS fix is committed to the feature branch, not deployed to Supabase.
- QR PNG rendering with `qrcode@1.5.4` has not been tested in Supabase Edge Runtime.
- No staff scanner or redemption workflow exists in this phase.

## Safety boundary

No production SQL, grants, Edge Functions, customer records, orders, balances, prices, products, branch availability, or live site files were changed. No paid Supabase branch or resource was created.
