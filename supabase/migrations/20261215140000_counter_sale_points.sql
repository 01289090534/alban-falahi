-- Counter-sale loyalty awards are independent from website orders.
create table if not exists public.counter_sale_point_awards (
  id uuid primary key default gen_random_uuid(),
  invoice_number text not null unique,
  branch_id uuid not null references public.branches(id),
  customer_id uuid not null references public.customers(id),
  employee_id uuid not null,
  invoice_amount numeric(12,2) not null check (invoice_amount > 0),
  points_awarded integer not null check (points_awarded > 0),
  point_transaction_id uuid not null references public.customer_point_transactions(id),
  created_at timestamptz not null default now()
);

alter table public.counter_sale_point_awards enable row level security;
revoke all on public.counter_sale_point_awards from anon, authenticated;
grant all on public.counter_sale_point_awards to service_role;

create or replace function public.award_counter_sale_points(
  p_invoice_number text,
  p_invoice_amount numeric,
  p_customer_id uuid,
  p_branch_id uuid,
  p_employee_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  normalized_invoice text;
  step_amount numeric;
  points_per_step integer;
  awarded integer;
  transaction_id uuid;
  existing_id uuid;
begin
  normalized_invoice := upper(btrim(coalesce(p_invoice_number, '')));
  if normalized_invoice = '' or length(normalized_invoice) > 80 then
    raise exception 'invalid_invoice_number' using errcode = '22023';
  end if;
  if p_invoice_amount is null or p_invoice_amount <= 0 or p_invoice_amount > 1000000 then
    raise exception 'invalid_invoice_amount' using errcode = '22023';
  end if;
  if p_customer_id is null or p_branch_id is null or p_employee_id is null then
    raise exception 'missing_required_fields' using errcode = '22023';
  end if;
  if not exists (select 1 from public.customers where id = p_customer_id) then
    raise exception 'customer_not_found' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.branches where id = p_branch_id and is_active = true) then
    raise exception 'branch_not_found' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('counter-sale:' || normalized_invoice, 0));
  select id into existing_id from public.counter_sale_point_awards where invoice_number = normalized_invoice;
  if existing_id is not null then
    return jsonb_build_object('success', false, 'duplicate', true, 'error', 'invoice_already_recorded');
  end if;

  select points_egp_step, points_per_step into step_amount, points_per_step
  from public.store_settings where id = true;
  step_amount := coalesce(step_amount, 1);
  points_per_step := coalesce(points_per_step, 1);
  if step_amount <= 0 or points_per_step <= 0 then
    raise exception 'invalid_points_settings' using errcode = '22023';
  end if;
  awarded := floor(p_invoice_amount / step_amount)::integer * points_per_step;
  if awarded <= 0 then
    raise exception 'invoice_amount_below_points_threshold' using errcode = '22023';
  end if;

  insert into public.customer_point_transactions(customer_id, order_id, points, kind, expires_at)
  values (p_customer_id, null, awarded, 'earn', now() + interval '30 days')
  returning id into transaction_id;

  insert into public.counter_sale_point_awards(
    invoice_number, branch_id, customer_id, employee_id, invoice_amount, points_awarded, point_transaction_id
  ) values (
    normalized_invoice, p_branch_id, p_customer_id, p_employee_id, p_invoice_amount, awarded, transaction_id
  );

  return jsonb_build_object(
    'success', true, 'invoice_number', normalized_invoice, 'invoice_amount', p_invoice_amount,
    'points_awarded', awarded, 'point_transaction_id', transaction_id
  );
end;
$$;

revoke all on function public.award_counter_sale_points(text, numeric, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.award_counter_sale_points(text, numeric, uuid, uuid, uuid) to service_role;
