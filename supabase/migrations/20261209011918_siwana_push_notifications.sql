-- Send background push notifications for Siwana orders using the existing shop-push service.
-- This trigger is isolated to siwa_orders and does not alter Alban Falahi orders or their trigger.
create or replace function public.notify_siwana_push_new_order()
returns trigger
language plpgsql
security definer
set search_path to public
as $function$
declare
  v_secret text;
  v_branch_id uuid;
begin
  if new.status is distinct from 'new' then
    return new;
  end if;

  select id into v_branch_id
  from public.branches
  where code = 'SMO'
  limit 1;

  if v_branch_id is null then
    return new;
  end if;

  v_secret := public.get_shop_push_cron_secret();
  if v_secret is null or v_secret = '' then
    return new;
  end if;

  perform net.http_post(
    url := 'https://qxwvuxkbcghbkztjrzon.supabase.co/functions/v1/shop-push',
    headers := jsonb_build_object(
      'Content-Type','application/json',
      'Authorization','Bearer ' || v_secret
    ),
    body := jsonb_build_object(
      'action','send',
      'branch_id',v_branch_id,
      'order_id',new.id,
      'title','🚨 طلب جديد - سيوانا',
      'body','وصل طلب جديد رقم #' || coalesce(new.order_number::text,new.id::text) || ' من متجر سيوانا',
      'url','/siwa-admin/',
      'tag','siwana-order-' || new.id
    ),
    timeout_milliseconds := 5000
  );

  return new;
end;
$function$;

revoke all on function public.notify_siwana_push_new_order() from public, anon, authenticated;

drop trigger if exists trg_siwana_push_new_order on public.siwa_orders;
create trigger trg_siwana_push_new_order
after insert on public.siwa_orders
for each row
when (new.status = 'new')
execute function public.notify_siwana_push_new_order();
