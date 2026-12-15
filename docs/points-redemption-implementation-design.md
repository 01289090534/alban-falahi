# Points redemption repair — implementation design (draft, not deployable)

Date: 2026-12-15  
Target branch: `test/points-lot-allocation`

## Production boundary

This document is an implementation design only. It is not an applied migration and is not authorization to modify production. The Supabase project has no paid branch/staging database available, and the user explicitly declined additional cost. Do not test writes against production. Do not deploy any Edge Function or apply DDL until the complete release has passed isolated tests and the user explicitly approves activation.

## Verified live facts

- Active `create-order` Edge Function is version 22 (source SHA-256: `1b408ad8436083e984d5a8d6ad5730a9e400363f2e16e8fd0a0c585c7ab8620e`).
- v22 calls `redeem_customer_points` before creating the order. It calculates `points_discount` after redemption, then applies generic `refund` ledger rows if order insert, coupon redemption/update, or order-item insertion fails.
- `redeem_customer_points(uuid,integer)` is `SECURITY DEFINER`, and its current function body does not check that the requested customer belongs to `auth.uid()`. It is executable by authenticated callers. This is a confirmed authorization gap; no evidence of exploitation was found.
- `get_customer_points_balance(uuid)` checks customer ownership but repeats the incorrect signed-ledger CASE expression.
- The browser source still calls the legacy `create_customer_order` PostgREST RPC. There are three overloads; the main full overload is `SECURITY DEFINER`, checks customer ownership, but calculates available points with the same incorrect CASE expression.
- Current ledger contains 202 positive `earn` rows, 29 negative `redeem` rows, 67 `test_reversal` rows, and one `cancel_reversal` row. All 29 historic redemptions have `order_id IS NULL`; the 67 test reversals each link to a test order; the single cancel reversal links to a cancelled order.
- Current `counter_sale_point_awards` identifies POS earning transactions through `point_transaction_id`. Do not change this table or the counter-sale award function.
- The previous read-only FIFO simulation successfully allocated all 29 historic redemptions against eligible program earning lots, with no remainder.
- The points settings and POS award settings remain unchanged.

## Target accounting model

Treat every positive earning transaction (`earn`, `bonus`, `credit`) as an earning lot. The source is:
- `counter_sale` when its transaction ID exists in `counter_sale_point_awards`;
- `program` otherwise.

The available amount for a lot is calculated from the original earning amount, less source-specific reversal adjustments and outstanding redemption allocations, plus completed refunds. A lot is eligible at time T only if its earning timestamp is not later than T and its expiry is null or later than T.

Redemption priority:
1. Consume all eligible program lots first.
2. Consume POS lots only after eligible program lots are exhausted.
3. Within each source, consume the earliest-expiring lot first; non-expiring lots are last.
4. Lock the customer's redemption stream to prevent concurrent overspend.

Never treat a negative `redeem` or reversal row as a positive balance contribution. A reversal must reduce its original earning lot, not permanently reduce unrelated future lots.

## Proposed private allocation ledger

Create a non-exposed schema (for example, `private`) and keep its tables inaccessible through the public Data API.

1. `private.customer_point_redemption_allocations`
   - `id uuid primary key`
   - `redemption_transaction_id uuid not null references public.customer_point_transactions(id)`
   - `earning_transaction_id uuid not null references public.customer_point_transactions(id)`
   - `customer_id uuid not null references public.customers(id)`
   - `source text not null check (source in ('program','counter_sale'))`
   - `points integer not null check (points > 0)`
   - `refunded_points integer not null default 0 check (refunded_points between 0 and points)`
   - unique pair `(redemption_transaction_id, earning_transaction_id)`
   - indexes for customer/earning-lot and redemption lookup.

2. `private.customer_point_allocation_refunds`
   - one row per allocation, enforced by unique `allocation_id`;
   - records refund transaction ID and amount;
   - prevents a retry from creating a second positive refund.

The allocation record preserves source and original expiry by referencing the earning transaction. Refund ledger rows use the original earning transaction's `expires_at`, not null. If that expiry has passed by the time of refund, the refund remains expired and does not revive points beyond their original validity.

## Historical backfill rules

Run backfill in a transaction with preflight assertions:
- Process redemptions ordered by `created_at, id`.
- For each redemption, consider only earning lots created no later than the redemption and unexpired at the redemption timestamp.
- Exclude earning lots fully reversed by their matching `test_reversal` / `cancel_reversal` entry. Validate reversal matches by customer, order, and exact amount.
- Consume program lots before POS lots, then earliest expiry first.
- Abort the entire migration if any redemption cannot be fully allocated, if an allocation exceeds its source lot, if duplicate mapping is found, or if a reversal is ambiguous.
- Historical audit says all 29 redemptions can be allocated from program lots. Re-run this assertion in the migration itself; do not rely on the old simulation alone.
- Do not delete, rewrite, or re-date any historical customer ledger transaction.

## Function contract

Use one private allocation routine that assumes the caller has already authenticated/authorized the customer and holds the customer lock. It inserts the negative `redeem` transaction and exact allocation rows in the same database transaction.

Public-facing `redeem_customer_points(p_customer_id, p_points)`:
- rejects null/negative requests and invalid customer IDs;
- checks `auth.uid()` ownership whenever an end-user JWT is present;
- permits service-role invocation from the authenticated `create-order` Edge Function;
- returns the existing `used_points`, `balance_points`, `point_value_egp`, and `discount_egp` fields plus `redemption_transaction_id` and a source split;
- keeps the existing point value and point-earning settings unchanged.

`refund_customer_points(p_redemption_transaction_id)`:
- only callable by the service-role path or an explicitly authorized internal checkout function;
- locks the redemption;
- restores every allocation once to its original earning lot/source;
- writes positive `refund` rows with the original lot expiry;
- returns success for a repeated call without issuing additional points.

One authoritative summary function should calculate total, program, POS, and expiring-soon balances from lots and outstanding allocations. Both `customer-points-secure` and `customer-account-secure` should call it after validating the bearer token and customer ownership.

## Checkout integration

### Active Edge Function v22

- Compute eligible cash after coupon/global discount first.
- Cap requested points to `floor(eligible_cash / point_value_egp)` before calling the redemption RPC.
- Use the returned `redemption_transaction_id` for compensation.
- On each of the three existing failure paths (order insert, coupon redemption/update, order items), call the idempotent refund RPC instead of inserting a generic unlinked `refund` row.
- If refund itself fails, log the redemption transaction ID and return an explicit recoverable failure; never silently claim the points were restored.
- Preserve current order payload, coupon logic, product validation, delivery fees, notifications, Meta event behavior, and response keys.

### Legacy SQL checkout

- Keep all three `create_customer_order` overloads compatible.
- The full overload already runs order creation in a single PostgreSQL transaction. Replace its inline negative ledger insert with the shared private allocation routine after coupon/global discount and point cap calculations.
- Any later exception rolls back the order, redemption transaction, and allocation rows together, so no compensating generic refund is needed for this SQL path.
- Keep the compatibility overload delegating to the full overload. The shorter overload must use the same source-aware allocation routine and must retain its existing input/output contract.
- Preserve customer ownership checks and tighten function grants only after verifying all legitimate call paths.

## Security requirements

- Fix the direct RPC ownership gap without breaking the service-role Edge Function.
- Do not trust user-editable `user_metadata` for authorization.
- Keep allocation tables in a non-exposed schema, revoke access from `anon` and `authenticated`, and grant only to the function owner/service-role paths required.
- Every `SECURITY DEFINER` function must have a fixed safe `search_path`, explicit ownership checks for end-user calls, and minimal execute grants.
- Run Supabase security advisors after the migration is staged.

## Test gates

Existing offline reference tests cover program-first allocation, expiry ordering, expired-lot exclusion, partial balance, exact refund restoration, idempotency, and coupon/global discount caps. These six tests were executed locally with Node.js v22.16.0 and passed. They do not execute PostgreSQL or contact Supabase.

Before activation, add isolated integration tests for:
- historical backfill and all 29 redemption allocations;
- no allocation to expired, reversed, test, or cancelled earning lots;
- source split and source priority;
- service-role redemption and rejection of cross-customer authenticated redemption;
- both legacy checkout overloads;
- all three Edge Function compensation paths;
- repeated refunds and concurrent redemption;
- customer summary/history consistency;
- unchanged POS invoice uniqueness, award settings, and duplicate rejection.

No PostgreSQL server, Deno runtime, or isolated Supabase branch is currently available in the free workflow. Therefore the SQL migration and Edge Function changes must remain draft until a safe test environment is available. Do not claim integration testing is complete.
