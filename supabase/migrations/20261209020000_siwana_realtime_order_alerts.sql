-- Allow only the same staff roles already authorized by siwa-admin-api to receive Siwana order INSERT events.
-- RLS remains enabled; no anonymous/public access is granted.
grant select on table public.siwa_orders to authenticated;

create policy "siwa_orders_staff_realtime_read"
on public.siwa_orders
for select
to authenticated
using (
  public.has_role((select auth.uid()), 'admin'::public.app_role)
  or public.has_role((select auth.uid()), 'branch_manager'::public.app_role, 'b1842f05-c352-4737-abf1-a33ff544d3e5'::uuid)
  or public.has_role((select auth.uid()), 'branch_employee'::public.app_role, 'b1842f05-c352-4737-abf1-a33ff544d3e5'::uuid)
);

alter publication supabase_realtime add table public.siwa_orders;
