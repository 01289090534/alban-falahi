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
