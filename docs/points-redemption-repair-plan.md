# Loyalty points redemption repair — investigation and safe implementation plan

## Scope and production boundary

- Checkout currently calls the active `create-order` Edge Function (v22).
- That function redeems points before inserting the order and currently calls `redeem_customer_points`.
- No production database writes, Edge Function deployments, live website changes, or customer-data edits are part of this branch.
- Do not merge or deploy until the migration and the full checkout flow have been tested against an isolated staging copy and explicitly approved.

## Verified findings (2026-12-15)

1. `redeem_customer_points` calculates the balance with `CASE WHEN kind IN ('earn','bonus','credit') THEN points ELSE -points END`. Since `redeem`, `test_reversal`, and `cancel_reversal` rows are stored as negative values, this formula flips their sign and can incorrectly increase the calculated balance.
2. The active customer-facing points endpoints instead sum signed ledger rows by source and clamp negative source totals to zero. This still subtracts every historical redemption/reversal from current earnings, even when the redemption consumed an older earning lot that has since expired.
3. The checkout calls the real `create-order` function, not the separate `create-order-v25` function.
4. The current checkout sends a requested points amount based on subtotal, while the server applies coupon/global discounts and caps the cash discount afterward. The server must cap points redeemed to the remaining eligible subtotal before it writes the redemption.
5. There are 29 historical redemption rows; all were created before the first POS award. A read-only FIFO-by-earliest-expiry simulation allocated all 29 against program earning lots with no unallocated remainder. This makes historical source backfill possible without attributing old redemptions to POS.
6. Across 16 customers with redemption/reversal history, three currently have a mismatch between the active-lot FIFO result and the signed-ledger display:
   - 491 valid program points are displayed as 0.
   - 340 valid program points are displayed as 9.
   - 2,986 valid program points are displayed as 2,041.
   The total under-display in those three accounts is 1,767 points.
7. The QR/POS test account used in the recent counter-sale test currently has 500 active POS points and no active program earning lots. Its 500-point POS balance is consistent with the ledger; the repair must preserve it.
8. The 67 `test_reversal` rows match test-order earnings by customer/order/amount; the single `cancel_reversal` row matches a cancelled order earning. Reversal effects should be scoped to their original earning lot and its expiry, not remain as permanent negative balance entries after the source lot expires.
9. The live POS award flow is separate and has already passed invoice uniqueness and duplicate-scan checks. Keep its settings and award behavior unchanged.

## Intended implementation

- Add a private allocation ledger that links each redemption transaction to the exact earning lots consumed.
- Backfill historical redemptions chronologically, consuming earliest-expiring eligible program lots first. Abort the migration if any redemption cannot be fully allocated or if a source/amount consistency check fails.
- Replace the redemption RPC with a source-aware implementation:
  1. Program lots first.
  2. POS lots only after program lots are exhausted.
  3. Within each source, consume earliest-expiring lots first.
  4. Lock per customer to prevent concurrent overspending.
  5. Return the redemption transaction ID and source split.
- Add an idempotent refund RPC that restores the exact allocations to their original earning lots and preserves each lot's original expiry. Replace the generic unlinked refund inserts in all `create-order` failure paths.
- Use one authoritative database calculation for balance summaries, source split, and expiring-soon totals in both customer points endpoints.
- Preserve the existing point settings (1 EGP per point earned; 0.01 EGP per point redeemed) and the independent POS invoice workflow.

## Required staging tests before production approval

- Historical backfill: all 29 existing redemptions allocate fully; no duplicates or orphan allocations.
- Program-only redemption.
- POS-only redemption.
- Mixed balance: program is consumed first; POS is untouched until program reaches zero.
- Expiry ordering within each source.
- Coupon/global-discount checkout: no more points are consumed than the discount actually applied.
- Failure before order insert, coupon-redemption failure, coupon-update failure, and order-item failure: exact source and expiry are restored once.
- Repeated refund call: no duplicate credit.
- Concurrent redemption attempts: no overspend.
- Cancelled/test reversals: source-lot expiry behavior remains correct.
- Customer account, checkout widget, and points history agree.
- POS invoice award and duplicate invoice rejection still work.
- No changes to product/order workflows except the required checkout points calls; no changes to point settings or POS awarding.


## Additional source audit — active create-order v22

- The deployed `create-order` v22 Edge Function calls `redeem_customer_points` using a service-role Supabase client, then creates the order separately.
- It currently records generic positive `refund` ledger rows in three failure paths: order insert, coupon redemption/update, and order item insert. These rows are not linked to the redemption or its source lots and currently have no expiry.
- The cash discount is calculated after the redemption call. The requested points amount must be capped against the remaining eligible subtotal before the RPC is called; otherwise a customer can consume more points than the applied cash discount.
- The legacy SQL `create_customer_order` overloads also contain the inverted-sign balance formula. They must be audited and either repaired consistently or have unsafe obsolete entry points restricted, without breaking authenticated checkout compatibility.
- The `customer-points-secure` and `customer-account-secure` Edge Functions independently calculate balances from raw signed ledger rows. Both must consume the same authoritative lot-allocation result after the allocation model is introduced.
- The source audit confirms that implementing only a new redemption RPC would be incomplete: the refund path and both customer balance endpoints must change as one coordinated release.

## Release gate

Do not apply a partial database migration or deploy a partial Edge Function update. The full migration, historical allocation backfill, redemption RPC, idempotent source-preserving refund RPC, account balance RPC, and all three affected Edge Function changes must be reviewed and tested together. No isolated staging Supabase project is currently available; production data must not be used as a test fixture.


## Additional legacy RPC audit — 2026-12-15

- The browser-side `menu-points.js` still contains a direct PostgREST call to `/rest/v1/rpc/create_customer_order`, so the legacy checkout path is still wired in the client source.
- The database has three overloads of `create_customer_order`. The active full overload is `SECURITY DEFINER`, verifies `auth.uid()` maps to the requested customer, and writes a negative `redeem` row linked to the newly created order. However, its available-points calculation uses the same inverted-sign `CASE` expression and does not allocate redemptions to source earning lots.
- A second shorter overload also calculates balance using the inverted-sign expression and inserts an unexpired negative `redeem` row. It does not apply coupon/global discount logic in the same way as the full overload.
- The compatibility overload that accepts `_auth_access_token` is not itself `SECURITY DEFINER`; it delegates to the authenticated full overload. The token argument is not trusted by the function.
- `get_customer_points_balance(uuid)` is `SECURITY DEFINER` but checks that `auth.uid()` owns the customer before returning data. Its balance arithmetic is still incorrect for negative `redeem` and reversal rows.
- The legacy RPC grants include `PUBLIC`/anon execution on some overloads, but the SECURITY DEFINER checkout overloads enforce customer ownership through `auth.uid()`. Review and tighten grants only after enumerating all live callers and preserving authenticated compatibility.
- The repository does not currently define a test runner. A zero-dependency Node built-in test file has therefore been added on the isolated Git branch `test/points-lot-allocation`, with `npm run test:points`. It tests the intended reference rules using synthetic data only; it does not execute SQL or contact Supabase, and is not a substitute for database integration tests.

## Current offline reference test coverage

- Program-first source priority, even when POS lots expire sooner.
- Earliest expiry within each source and exclusion of expired lots.
- Partial allocation bounded by eligible available points.
- Exact source-lot restoration with original expiry metadata.
- Idempotent duplicate refund behavior.
- Checkout redemption cap after coupon/global discounts.



## Security finding requiring priority handling

- The current `redeem_customer_points(uuid, integer)` function is `SECURITY DEFINER` and has `EXECUTE` granted to `authenticated`, but its function body does not verify that `p_customer_id` belongs to `auth.uid()`.
- This means an authenticated caller may be able to submit another customer's ID and insert a negative redemption row against that customer's ledger. The deployed `create-order` path uses the service-role client, but that does not remove the separately granted direct RPC surface.
- This is a confirmed authorization gap in the function definition and grants; there is no evidence in this audit that it has been exploited.
- The repair must make this RPC service-role-only if all legitimate callers can be moved behind the authenticated Edge Function, or add an in-function ownership check while preserving a separately authorized internal service-role path. Do not simply revoke grants until all callers and compatibility paths are accounted for.
- Add a negative security test: an authenticated customer must not be able to redeem against a different customer's ID. Also test that the legitimate checkout service-role flow still works.


## Additional live verification and offline test execution — 2026-12-15

- Re-read the deployed `create-order` source directly from Supabase: active version 22, SHA-256 `1b408ad8436083e984d5a8d6ad5730a9e400363f2e16e8fd0a0c585c7ab8620e`.
- Confirmed its three compensation paths insert generic positive `refund` transactions with `expires_at = null`, rather than restoring the exact source earning lot.
- Read-only ledger counts: 202 positive `earn` rows, 29 `redeem` rows, 67 `test_reversal` rows, and one `cancel_reversal` row. All 29 `redeem` rows have null `order_id`; all 67 `test_reversal` rows link to test orders; the one `cancel_reversal` links to a cancelled order.
- Executed the six tests from the branch's reference test suite locally with Node.js v22.16.0: 6 passed, 0 failed. This validates only the pure JavaScript reference model.
- Confirmed the free local environment does not have Deno, PostgreSQL, or Docker installed. No database integration test has been run.
- Added `docs/points-redemption-implementation-design.md` on the isolated test branch. It specifies the private allocation/refund ledger, historical backfill checks, ownership validation, shared balance calculation, legacy checkout compatibility, and v22 compensation changes. It is explicitly a draft design, not executable SQL and not deployed.

