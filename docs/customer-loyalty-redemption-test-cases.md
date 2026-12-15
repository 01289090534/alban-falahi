# Loyalty balance and QR redemption — test cases (draft)

Status: documentation and synthetic test vectors only. No live SQL, customer data, or production endpoint was changed.

## Confirmed ledger kinds currently present

A read-only aggregate query found these transaction kinds:
- `earn`: positive points
- `redeem`: negative points
- `cancel_reversal`: negative points
- `test_reversal`: negative points

The current balance formula in both `get_customer_points_balance` and `redeem_customer_points` is:

```sql
sum(case when kind in ('earn','bonus','credit') then points else -points end)
```

This reverses the sign of negative redemption/reversal rows and can increase the computed balance. The ledger values are already signed, so the candidate formula for the observed ledger convention is `sum(points)`, subject to a full audit of every writer and transaction kind before any production correction.

## Synthetic balance test vectors

| Scenario | Ledger entries (points) | Expected balance |
|---|---:|---:|
| New customer earns points | +500 | 500 |
| Customer redeems points | +500, -100 | 400 |
| Cancellation reversal | +500, -100, -50 | 350 |
| Test reversal | +500, -100, -50, -25 | 325 |
| Expired earning excluded | +500 expired, +200 active | 200 |
| Balance floor | +100, -150 | 0 |

The test must also assert that expired positive earning rows are excluded while negative redemption rows remain included.

## QR and redemption tests using synthetic fixtures only

1. Valid unexpired token + authenticated branch employee assigned to the target branch: one redemption succeeds.
2. Missing/invalid token: rejected, no ledger write.
3. Expired token: rejected, no ledger write.
4. Already consumed token: rejected, no second ledger write.
5. Customer JWT presented to staff redemption endpoint: rejected.
6. Staff JWT with role `customer`, `driver`, or `support`: rejected.
7. Branch employee or manager from a different branch: rejected.
8. Admin role: allowed only according to an explicit global-admin rule.
9. Zero, negative, null, non-integer, or over-balance point amount: rejected.
10. Two concurrent redemption attempts with the same token: exactly one succeeds.
11. Network retry with same idempotency key: return original result, do not insert a second ledger row.
12. Audit record captures staff user, branch, customer, points, discount, and timestamp; raw QR token is never stored.

## Candidate balance calculation (not applied)

```sql
select greatest(
  coalesce(sum(points), 0),
  0
)::integer
from public.customer_point_transactions
where customer_id = p_customer_id
  and (expires_at is null or expires_at > now());
```

Before using this in production, audit every transaction writer and verify whether any legacy positive/negative conventions exist outside the currently observed four kinds.

## Safe next steps

- Add automated tests around a pure balance-calculation helper using the synthetic vectors above.
- Create a new redemption endpoint under a new function slug; keep the existing customer points endpoint read-only.
- Keep SQL changes as a reviewed migration draft until test coverage and rollback are approved.
- Do not deploy, revoke grants, modify existing functions, or deduct points as part of this draft.
