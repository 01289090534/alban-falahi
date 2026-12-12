create table if not exists public.branch_alerts (
 id uuid primary key default gen_random_uuid(), title text not null, body text not null default '',
 branch_id uuid not null references public.branches(id) on delete cascade, schedule_time time not null,
 schedule_date date, repeat_daily boolean not null default false, is_active boolean not null default true,
 created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.branch_alert_runs (
 id uuid primary key default gen_random_uuid(), alert_id uuid not null references public.branch_alerts(id) on delete cascade,
 branch_id uuid not null references public.branches(id) on delete cascade, scheduled_for timestamptz not null,
 reminder_sent_at timestamptz, created_at timestamptz not null default now(), unique(alert_id,scheduled_for)
);
create table if not exists public.branch_alert_receipts (
 id uuid primary key default gen_random_uuid(), run_id uuid not null references public.branch_alert_runs(id) on delete cascade,
 user_id uuid not null, acknowledged_at timestamptz not null default now(), unique(run_id,user_id)
);
create table if not exists public.branch_checklist_templates (
 id uuid primary key default gen_random_uuid(), name text not null, created_by uuid,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.branch_checklist_template_items (
 id uuid primary key default gen_random_uuid(), template_id uuid not null references public.branch_checklist_templates(id) on delete cascade,
 item_name text not null, sort_order integer not null default 0
);
create table if not exists public.branch_checklist_runs (
 id uuid primary key default gen_random_uuid(), template_id uuid references public.branch_checklist_templates(id) on delete set null,
 template_name text not null, branch_id uuid not null references public.branches(id) on delete cascade,
 sent_by uuid, sent_at timestamptz not null default now(), submitted_by uuid, submitted_at timestamptz
);
create table if not exists public.branch_checklist_run_items (
 id uuid primary key default gen_random_uuid(), run_id uuid not null references public.branch_checklist_runs(id) on delete cascade,
 item_name text not null, sort_order integer not null default 0, quantity numeric, unique(run_id,sort_order)
);
create index if not exists branch_alerts_active_time_idx on public.branch_alerts(is_active,schedule_time);
create index if not exists branch_alert_runs_branch_idx on public.branch_alert_runs(branch_id,scheduled_for desc);
create index if not exists branch_checklist_runs_branch_idx on public.branch_checklist_runs(branch_id,sent_at desc);
alter table public.branch_alerts enable row level security;
alter table public.branch_alert_runs enable row level security;
alter table public.branch_alert_receipts enable row level security;
alter table public.branch_checklist_templates enable row level security;
alter table public.branch_checklist_template_items enable row level security;
alter table public.branch_checklist_runs enable row level security;
alter table public.branch_checklist_run_items enable row level security;
do $$
begin
 if not exists (select 1 from cron.job where jobname='branch-alerts-dispatch') then
  perform cron.schedule(
   'branch-alerts-dispatch','* * * * *',
   $job$
   select net.http_post(
    url := 'https://qxwvuxkbcghbkztjrzon.supabase.co/functions/v1/branch-alerts',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='shop_push_cron_secret')),
    body := '{"action":"cron"}'::jsonb, timeout_milliseconds := 10000
   );
   $job$
  );
 end if;
end $$;
