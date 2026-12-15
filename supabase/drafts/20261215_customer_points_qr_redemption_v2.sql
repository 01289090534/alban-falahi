-- DRAFT ONLY — QR MEMBERSHIP TOKEN ISSUANCE.
-- Does not implement staff scanning/redemption.
-- Do not apply to production without explicit approval.
-- No customer balances, points, orders, products, or existing RPC permissions are changed.

begin;

create table if not exists public.customer_points_qr_tokens (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  token_hash text not null unique
    check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint customer_points_qr_tokens_expiry_check
    check (expires_at > created_at)
);

create index if not exists customer_points_qr_tokens_customer_created_idx
  on public.customer_points_qr_tokens(customer_id, created_at desc);

create unique index if not exists customer_points_qr_tokens_one_unused_per_customer_uidx
  on public.customer_points_qr_tokens(customer_id)
  where consumed_at is null;

alter table public.customer_points_qr_tokens enable row level security;
revoke all on table public.customer_points_qr_tokens from anon, authenticated;
grant all on table public.customer_points_qr_tokens to service_role;

-- Called only by the authenticated customer QR Edge Function using service_role.
-- SECURITY INVOKER is intentional: service_role has the required table privileges.
create or replace function public.issue_customer_points_qr_token_v2(
  p_customer_id uuid,
  p_token_hash text,
  p_expires_at timestamptz
)
returns void
language plpgsql
security invoker
set search_path = public
as $function$
begin
  if p_customer_id is null
     or p_token_hash is null
     or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_expires_at is null
     or p_expires_at <= now()
     or p_expires_at > now() + interval '2 minutes' then
    raise exception 'invalid QR issuance request' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_customer_id::text, 3));

  if exists (
    select 1
    from public.customer_points_qr_tokens
    where customer_id = p_customer_id
      and created_at > now() - interval '5 seconds'
  ) then
    raise exception 'QR issuance rate limited' using errcode = '22023';
  end if;

  -- Keep consumed rows for future audit/scanner integration; replace only unused tokens.
  delete from public.customer_points_qr_tokens
  where customer_id = p_customer_id
    and consumed_at is null;

  insert into public.customer_points_qr_tokens(customer_id, token_hash, expires_at)
  values (p_customer_id, p_token_hash, p_expires_at);
end;
$function$;

revoke all on function public.issue_customer_points_qr_token_v2(uuid, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.issue_customer_points_qr_token_v2(uuid, text, timestamptz)
  to service_role;

commit;

-- Verification required before deployment:
-- 1. Validate on a disposable PostgreSQL database.
-- 2. Verify service_role can call the RPC and anon/authenticated cannot.
-- 3. Verify repeated issuance is rate-limited and the previous unused token is replaced.
-- 4. Verify only token hashes persist; no raw token is stored.
-- 5. Staff scanning/redemption is intentionally out of scope for this migration.
