-- DRAFT ONLY — rollback for the new QR issuance/redemption RPCs.
-- Run only after explicit approval if the new flow must be disabled.
-- Preserve token and redemption audit rows for investigation.

revoke execute on function public.issue_customer_points_qr_token_v2(uuid, text, timestamptz)
  from service_role;

revoke execute on function public.redeem_customer_points_v2(text, integer, uuid, uuid)
  from authenticated;

-- Disable the two Edge Functions separately.
-- Do NOT drop the token or redemption audit tables.
-- Do NOT open direct client access to either table.
-- Legacy function permissions are intentionally unchanged.
