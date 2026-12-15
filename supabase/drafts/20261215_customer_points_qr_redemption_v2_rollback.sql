-- DRAFT ONLY — rollback for the new QR redemption RPC.
-- Run only after explicit approval if the new endpoint must be disabled.
-- This preserves token and redemption audit rows for investigation.

revoke execute on function public.redeem_customer_points_v2(text, integer, uuid, uuid)
  from authenticated;

-- Disable the Edge Function endpoint separately.
-- Do NOT drop the audit tables or delete redemption records.
-- Do NOT restore client access to the QR token tables.
-- Legacy function permissions are intentionally unchanged by this rollback.
