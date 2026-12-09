-- Siwana operations parity: all operational records remain isolated from Alban Falahi tables.
alter table public.siwa_orders
  add column if not exists payment_method text not null default 'cod',
  add column if not exists payment_status text not null default 'pending',
  add column if not exists collection_status text not null default 'pending',
  add column if not exists shipping_company text,
  add column if not exists tracking_number text,
  add column if not exists shipping_notes text,
  add column if not exists customer_notes text,
  add column if not exists confirmed_at timestamptz,
  add column if not exists preparing_at timestamptz,
  add column if not exists shipped_at timestamptz,
  add column if not exists delivered_at timestamptz,
  add column if not exists collected_at timestamptz,
  add column if not exists collected_by uuid references auth.users(id) on delete set null,
  add column if not exists updated_by uuid references auth.users(id) on delete set null;

update public.siwa_orders
set delivered_at = updated_at
where status = 'delivered' and delivered_at is null;

create index if not exists siwa_orders_status_created_idx
  on public.siwa_orders(status, created_at desc);
create index if not exists siwa_orders_delivered_at_idx
  on public.siwa_orders(delivered_at)
  where delivered_at is not null;

create table if not exists public.siwa_order_status_history (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.siwa_orders(id) on delete cascade,
  status text not null,
  changed_by uuid references auth.users(id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists siwa_order_status_history_order_idx
  on public.siwa_order_status_history(order_id, created_at desc);

insert into public.siwa_order_status_history(order_id,status,created_at,note)
select o.id,o.status,o.created_at,'الحالة المسجلة قبل تفعيل سجل المتابعة'
from public.siwa_orders o
where not exists (
  select 1 from public.siwa_order_status_history h where h.order_id=o.id
);

create table if not exists public.siwa_shop_shifts (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references auth.users(id) on delete restrict,
  started_at timestamptz not null default now(),
  closed_at timestamptz,
  status text not null default 'open' check (status in ('open','closed')),
  delivered_order_count integer not null default 0,
  total_sales numeric(12,2) not null default 0,
  cash_total numeric(12,2) not null default 0,
  cash_collected numeric(12,2) not null default 0,
  cash_pending numeric(12,2) not null default 0,
  noncash_total numeric(12,2) not null default 0,
  noncash_collected numeric(12,2) not null default 0,
  noncash_pending numeric(12,2) not null default 0,
  pending_total numeric(12,2) not null default 0,
  snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists siwa_one_open_shift_per_employee
  on public.siwa_shop_shifts(employee_id) where status='open';
create index if not exists siwa_shop_shifts_started_idx
  on public.siwa_shop_shifts(started_at desc);

alter table public.siwa_orders
  add column if not exists delivered_shift_id uuid references public.siwa_shop_shifts(id) on delete set null;
create index if not exists siwa_orders_delivered_shift_idx
  on public.siwa_orders(delivered_shift_id) where delivered_shift_id is not null;

alter table public.siwa_order_status_history enable row level security;
alter table public.siwa_shop_shifts enable row level security;
revoke all on public.siwa_order_status_history from anon, authenticated;
revoke all on public.siwa_shop_shifts from anon, authenticated;
grant all on public.siwa_order_status_history to service_role;
grant all on public.siwa_shop_shifts to service_role;
