import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const url = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type,authorization',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const allowedStatuses = new Set(['new', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled']);

async function authorize(req: Request) {
  const header = req.headers.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return { error: 'يلزم تسجيل الدخول', status: 401 } as const;

  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) return { error: 'جلسة الدخول غير صالحة', status: 401 } as const;

  const { data: roles, error: roleError } = await admin
    .from('user_roles')
    .select('role,branch_id')
    .eq('user_id', authData.user.id);

  if (roleError) return { error: 'تعذر التحقق من صلاحيات الحساب', status: 500 } as const;

  const roleRows = roles || [];
  if (roleRows.some((row: any) => row.role === 'admin')) {
    return { userId: authData.user.id, role: 'admin' } as const;
  }

  const { data: smouha, error: branchError } = await admin
    .from('branches')
    .select('id')
    .eq('code', 'SMO')
    .maybeSingle();

  if (branchError || !smouha?.id) return { error: 'تعذر التحقق من فرع سموحة', status: 500 } as const;

  const allowed = roleRows.some((row: any) =>
    ['branch_manager', 'branch_employee'].includes(row.role) && row.branch_id === smouha.id
  );

  if (!allowed) return { error: 'غير مصرح لك بدخول إدارة سيوانا', status: 403 } as const;
  return { userId: authData.user.id, role: 'smouha_staff' } as const;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'طريقة الطلب غير مدعومة' }, 405);

  try {
    const access = await authorize(req);
    if ('error' in access) return json({ error: access.error }, access.status);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || '');

    if (action === 'session') {
      return json({ success: true, user: { id: access.userId, role: access.role } });
    }

    if (action === 'list_orders') {
      const { data, error } = await admin
        .from('siwa_orders')
        .select('*, siwa_order_items(*)')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) return json({ error: 'تعذر تحميل طلبات سيوانا' }, 500);
      return json({ success: true, orders: data || [] });
    }

    if (action === 'get_order') {
      const orderId = String(body.order_id || '');
      if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: 'رقم الطلب غير صحيح' }, 400);
      const { data, error } = await admin
        .from('siwa_orders')
        .select('*, siwa_order_items(*)')
        .eq('id', orderId)
        .maybeSingle();
      if (error) return json({ error: 'تعذر تحميل تفاصيل الطلب' }, 500);
      if (!data) return json({ error: 'الطلب غير موجود' }, 404);
      return json({ success: true, order: data });
    }

    if (action === 'update_status') {
      const orderId = String(body.order_id || '');
      const status = String(body.status || '');
      if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: 'رقم الطلب غير صحيح' }, 400);
      if (!allowedStatuses.has(status)) return json({ error: 'حالة الطلب غير معتمدة' }, 400);

      const { data, error } = await admin
        .from('siwa_orders')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', orderId)
        .select('*')
        .maybeSingle();
      if (error) return json({ error: 'تعذر تحديث حالة الطلب' }, 500);
      if (!data) return json({ error: 'الطلب غير موجود' }, 404);
      return json({ success: true, order: data });
    }

    return json({ error: 'العملية غير معروفة' }, 400);
  } catch (_error) {
    return json({ error: 'حدث خطأ غير متوقع في إدارة سيوانا' }, 500);
  }
});
