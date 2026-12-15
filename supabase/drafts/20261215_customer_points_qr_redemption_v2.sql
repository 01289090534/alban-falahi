-- DRAFT ONLY — DO NOT APPLY TO PRODUCTION.
-- Customer loyalty QR redemption v2.
-- Reviewed against the current public schema on 2026-12-15.
-- Requires explicit approval, endpoint implementation, and test sign-off before execution.

begin;

create table if not exists public.customer_points_qr_tokens (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint customer_points_qr_tokens_expiry_check check (expires_at > created_at)
);

create index if not exists customer_points_qr_tokens_customer_created_idx
  on public.customer_points_qr_tokens(customer_id, created_at desc);

-- At most one unconsumed QR per customer, including concurrent issue requests.
create unique index if not exists customer_points_qr_tokens_one_unused_per_customer_uidx
  on public.customer_points_qr_tokens(customer_id)
  where consumed_at is null;

create table if not exists public.customer_points_redemptions (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null unique references public.customer_points_qr_tokens(id),
  idempotency_key uuid not null unique,
  customer_id uuid not null references public.customers(id),
  staff_user_id uuid not null references public.profiles(id),
  branch_id uuid not null references public.branches(id),
  points integer not null check (points > 0),
  point_value_egp numeric not null check (point_value_egp >= 0),
  discount_egp numeric not null check (discount_egp >= 0),
  created_at timestamptz not null default now()
);

create index if not exists customer_points_redemptions_customer_created_idx
  on public.customer_points_redemptions(customer_id, created_at desc);

alter table public.customer_points_qr_tokens enable row level security;
alter table public.customer_points_redemptions enable row level security;

-- No direct client access. The issuing Edge Function uses service_role.
revoke all on table public.customer_points_qr_tokens from anon, authenticated;
revoke all on table public.customer_points_redemptions from anon, authenticated;
grant all on table public.customer_points_qr_tokens to service_role;
grant all on table public.customer_points_redemptions to service_role;

create or replace function public.issue_customer_points_qr_token_v2(
  p_customer_id uuid,
  p_token_hash text,
  p_expires_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = public
as $function$
begin
  if p_customer_id is null
     or p_token_hash is null
     or p_token_hash !~ '^[0-9a-f]{64}
  p_token text,
  p_points integer,
  p_branch_id uuid,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $function$
declare
  v_staff_id uuid := auth.uid();
  v_token_hash text;
  v_token public.customer_points_qr_tokens%rowtype;
  v_existing public.customer_points_redemptions%rowtype;
  v_is_admin boolean := false;
  v_has_branch_role boolean := false;
  v_available integer;
  v_point_value numeric;
  v_discount numeric;
begin
  if v_staff_id is null then
    raise exception 'unauthorized' using errcode = '28000';
  end if;

  if p_token is null or length(p_token) < 32 or length(p_token) > 256
     or p_points is null or p_points <= 0
     or p_branch_id is null or p_idempotency_key is null then
    raise exception 'invalid redemption request' using errcode = '22023';
  end if;

  -- Serialize retries using the same idempotency key.
  perform pg_advisory_xact_lock(hashtextextended(p_idempotency_key::text, 1));

  select * into v_existing
  from public.customer_points_redemptions
  where idempotency_key = p_idempotency_key;

  if found then
    if v_existing.staff_user_id <> v_staff_id
       or v_existing.branch_id <> p_branch_id
       or v_existing.points <> p_points then
      raise exception 'idempotency key conflict' using errcode = '22023';
    end if;
    return jsonb_build_object(
      'success', true,
      'replayed', true,
      'used_points', v_existing.points,
      'discount_egp', v_existing.discount_egp,
      'redemption_id', v_existing.id
    );
  end if;

  -- Global admin or staff explicitly assigned to this exact branch.
  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = v_staff_id
      and ur.role::text = 'admin'
      and ur.branch_id is null
  ) into v_is_admin;

  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = v_staff_id
      and ur.role::text in ('branch_employee', 'branch_manager')
      and ur.branch_id = p_branch_id
  ) into v_has_branch_role;

  if not v_is_admin and not v_has_branch_role then
    raise exception 'staff is not authorized for this branch' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.branches b
    where b.id = p_branch_id and b.is_active = true
  ) then
    raise exception 'branch unavailable' using errcode = '22023';
  end if;

  v_token_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');

  -- Row lock makes the one-time token single-use under concurrent scans.
  select * into v_token
  from public.customer_points_qr_tokens
  where token_hash = v_token_hash
  for update;

  if not found or v_token.consumed_at is not null or v_token.expires_at <= now() then
    raise exception 'QR token invalid, expired, or already used' using errcode = '22023';
  end if;

  -- Ledger rows are already signed: earn positive; redeem/reversals negative.
  -- Expired rows are excluded according to the existing ledger convention.
  perform pg_advisory_xact_lock(hashtextextended(v_token.customer_id::text, 2));

  select greatest(coalesce(sum(t.points), 0), 0)::integer
    into v_available
  from public.customer_point_transactions t
  where t.customer_id = v_token.customer_id
    and (t.expires_at is null or t.expires_at > now());

  if p_points > v_available then
    raise exception 'insufficient points balance' using errcode = '22023';
  end if;

  select coalesce(s.point_value_egp, 0.005)
    into v_point_value
  from public.store_settings s
  where s.id = true;

  if v_point_value is null or v_point_value < 0 then
    raise exception 'invalid point value configuration' using errcode = '22023';
  end if;

  v_discount := round(p_points * v_point_value, 2);

  update public.customer_points_qr_tokens
  set consumed_at = now()
  where id = v_token.id and consumed_at is null;

  if not found then
    raise exception 'QR token already consumed' using errcode = '22023';
  end if;

  insert into public.customer_point_transactions(customer_id, points, kind, expires_at)
  values (v_token.customer_id, -p_points, 'redeem', null);

  insert into public.customer_points_redemptions(
    token_id, idempotency_key, customer_id, staff_user_id, branch_id,
    points, point_value_egp, discount_egp
  )
  values (
    v_token.id, p_idempotency_key, v_token.customer_id, v_staff_id, p_branch_id,
    p_points, v_point_value, v_discount
  )
  returning * into v_existing;

  return jsonb_build_object(
    'success', true,
    'replayed', false,
    'used_points', p_points,
    'discount_egp', v_discount,
    'redemption_id', v_existing.id
  );
end;
$function$;

revoke all on function public.redeem_customer_points_v2(text, integer, uuid, uuid) from public, anon;
grant execute on function public.redeem_customer_points_v2(text, integer, uuid, uuid) to authenticated;

commit;

-- IMPORTANT:
-- 1. This draft intentionally does NOT revoke EXECUTE from the legacy
--    public.redeem_customer_points(uuid, integer). That is a separate cutover
--    action after the new endpoint is deployed and verified.
-- 2. QR issuance must be done by a server-side Edge Function using service_role:
--    generate >= 32 random bytes, return the raw token once, store only SHA-256.
-- 3. The QR should be short-lived (recommended 60–120 seconds) and refreshed
--    by the signed-in customer. Never put customer UUID/phone in the QR.
-- 4. Keep customer_points_secure read-only.

     or p_expires_at is null
     or p_expires_at <= now()
     or p_expires_at > now() + interval '2 minutes' then
    raise exception 'invalid QR issuance request' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_customer_id::text, 3));

  if exists (
    select 1 from public.customer_points_qr_tokens
    where customer_id = p_customer_id
      and created_at > now() - interval '5 seconds'
  ) then
    raise exception 'QR issuance rate limited' using errcode = '22023';
  end if;

  delete from public.customer_points_qr_tokens
  where customer_id = p_customer_id and consumed_at is null;

  insert into public.customer_points_qr_tokens(customer_id, token_hash, expires_at)
  values (p_customer_id, p_token_hash, p_expires_at);
end;
$function$;

revoke all on function public.issue_customer_points_qr_token_v2(uuid, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.issue_customer_points_qr_token_v2(uuid, text, timestamptz)
  to service_role;

create or replace function public.redeem_customer_points_v2(
  p_token text,
  p_points integer,
  p_branch_id uuid,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $function$
declare
  v_staff_id uuid := auth.uid();
  v_token_hash text;
  v_token public.customer_points_qr_tokens%rowtype;
  v_existing public.customer_points_redemptions%rowtype;
  v_is_admin boolean := false;
  v_has_branch_role boolean := false;
  v_available integer;
  v_point_value numeric;
  v_discount numeric;
begin
  if v_staff_id is null then
    raise exception 'unauthorized' using errcode = '28000';
  end if;

  if p_token is null or length(p_token) < 32 or length(p_token) > 256
     or p_points is null or p_points <= 0
     or p_branch_id is null or p_idempotency_key is null then
    raise exception 'invalid redemption request' using errcode = '22023';
  end if;

  -- Serialize retries using the same idempotency key.
  perform pg_advisory_xact_lock(hashtextextended(p_idempotency_key::text, 1));

  select * into v_existing
  from public.customer_points_redemptions
  where idempotency_key = p_idempotency_key;

  if found then
    if v_existing.staff_user_id <> v_staff_id
       or v_existing.branch_id <> p_branch_id
       or v_existing.points <> p_points then
      raise exception 'idempotency key conflict' using errcode = '22023';
    end if;
    return jsonb_build_object(
      'success', true,
      'replayed', true,
      'used_points', v_existing.points,
      'discount_egp', v_existing.discount_egp,
      'redemption_id', v_existing.id
    );
  end if;

  -- Global admin or staff explicitly assigned to this exact branch.
  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = v_staff_id
      and ur.role::text = 'admin'
      and ur.branch_id is null
  ) into v_is_admin;

  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = v_staff_id
      and ur.role::text in ('branch_employee', 'branch_manager')
      and ur.branch_id = p_branch_id
  ) into v_has_branch_role;

  if not v_is_admin and not v_has_branch_role then
    raise exception 'staff is not authorized for this branch' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.branches b
    where b.id = p_branch_id and b.is_active = true
  ) then
    raise exception 'branch unavailable' using errcode = '22023';
  end if;

  v_token_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');

  -- Row lock makes the one-time token single-use under concurrent scans.
  select * into v_token
  from public.customer_points_qr_tokens
  where token_hash = v_token_hash
  for update;

  if not found or v_token.consumed_at is not null or v_token.expires_at <= now() then
    raise exception 'QR token invalid, expired, or already used' using errcode = '22023';
  end if;

  -- Ledger rows are already signed: earn positive; redeem/reversals negative.
  -- Expired rows are excluded according to the existing ledger convention.
  perform pg_advisory_xact_lock(hashtextextended(v_token.customer_id::text, 2));

  select greatest(coalesce(sum(t.points), 0), 0)::integer
    into v_available
  from public.customer_point_transactions t
  where t.customer_id = v_token.customer_id
    and (t.expires_at is null or t.expires_at > now());

  if p_points > v_available then
    raise exception 'insufficient points balance' using errcode = '22023';
  end if;

  select coalesce(s.point_value_egp, 0.005)
    into v_point_value
  from public.store_settings s
  where s.id = true;

  if v_point_value is null or v_point_value < 0 then
    raise exception 'invalid point value configuration' using errcode = '22023';
  end if;

  v_discount := round(p_points * v_point_value, 2);

  update public.customer_points_qr_tokens
  set consumed_at = now()
  where id = v_token.id and consumed_at is null;

  if not found then
    raise exception 'QR token already consumed' using errcode = '22023';
  end if;

  insert into public.customer_point_transactions(customer_id, points, kind, expires_at)
  values (v_token.customer_id, -p_points, 'redeem', null);

  insert into public.customer_points_redemptions(
    token_id, idempotency_key, customer_id, staff_user_id, branch_id,
    points, point_value_egp, discount_egp
  )
  values (
    v_token.id, p_idempotency_key, v_token.customer_id, v_staff_id, p_branch_id,
    p_points, v_point_value, v_discount
  )
  returning * into v_existing;

  return jsonb_build_object(
    'success', true,
    'replayed', false,
    'used_points', p_points,
    'discount_egp', v_discount,
    'redemption_id', v_existing.id
  );
end;
$function$;

revoke all on function public.redeem_customer_points_v2(text, integer, uuid, uuid) from public, anon;
grant execute on function public.redeem_customer_points_v2(text, integer, uuid, uuid) to authenticated;

commit;

-- IMPORTANT:
-- 1. This draft intentionally does NOT revoke EXECUTE from the legacy
--    public.redeem_customer_points(uuid, integer). That is a separate cutover
--    action after the new endpoint is deployed and verified.
-- 2. QR issuance must be done by a server-side Edge Function using service_role:
--    generate >= 32 random bytes, return the raw token once, store only SHA-256.
-- 3. The QR should be short-lived (recommended 60–120 seconds) and refreshed
--    by the signed-in customer. Never put customer UUID/phone in the QR.
-- 4. Keep customer_points_secure read-only.
