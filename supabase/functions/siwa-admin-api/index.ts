import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const url = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type,authorization',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const statuses = new Set(['new','confirmed','preparing','shipped','delivered','cancelled']);
const paymentMethods = new Set(['cod','cash','bank_transfer','online']);
const paymentStatuses = new Set(['pending','paid','failed','refunded']);
const collectionStatuses = new Set(['pending','collected','failed','refunded']);
const uuid = (v: unknown) => /^[0-9a-f-]{36}$/i.test(String(v || ''));

async function authorize(req: Request) {
  const header = req.headers.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return { error: 'يلزم تسجيل الدخول', status: 401 } as const;
  const { data: authData, error: authError } = await db.auth.getUser(token);
  if (authError || !authData.user) return { error: 'جلسة الدخول غير صالحة', status: 401 } as const;
  const { data: roles, error: roleError } = await db.from('user_roles').select('role,branch_id').eq('user_id', authData.user.id);
  if (roleError) return { error: 'تعذر التحقق من صلاحيات الحساب', status: 500 } as const;
  const roleRows = roles || [];
  if (roleRows.some((r: any) => r.role === 'admin')) return { userId: authData.user.id, role: 'admin' } as const;
  const { data: branch, error: branchError } = await db.from('branches').select('id').eq('code','SMO').maybeSingle();
  if (branchError || !branch?.id) return { error: 'تعذر التحقق من الفرع المصرح', status: 500 } as const;
  const allowed = roleRows.some((r: any) => ['branch_manager','branch_employee'].includes(r.role) && r.branch_id === branch.id);
  if (!allowed) return { error: 'غير مصرح لك بدخول إدارة سيوانا', status: 403 } as const;
  return { userId: authData.user.id, role: 'smouha_staff' } as const;
}
async function shiftTotals(shiftId: string) {
  // Each delivered order belongs to exactly one shift; time-window overlap cannot double-count it.
  const { data, error } = await db.from('siwa_orders')
    .select('id,total,payment_method,collection_status')
    .eq('status','delivered').eq('delivered_shift_id',shiftId);
  if (error) throw error;
  const rows = data || [];
  const cash = rows.filter((o:any)=>['cod','cash'].includes(o.payment_method || 'cod'));
  const noncash = rows.filter((o:any)=>!['cod','cash'].includes(o.payment_method || 'cod'));
  const sum = (a:any[]) => a.reduce((n,o)=>n+Number(o.total||0),0);
  const collected = (a:any[]) => sum(a.filter(o=>o.collection_status==='collected'));
  const cashTotal=sum(cash), noncashTotal=sum(noncash);
  const cashCollected=collected(cash), noncashCollected=collected(noncash);
  return {
    delivered_order_count: rows.length, total_sales: sum(rows),
    cash_total: cashTotal, cash_collected: cashCollected, cash_pending: cashTotal-cashCollected,
    noncash_total: noncashTotal, noncash_collected: noncashCollected, noncash_pending: noncashTotal-noncashCollected,
    pending_total: cashTotal-cashCollected+noncashTotal-noncashCollected,
  };
}
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'طريقة الطلب غير مدعومة' }, 405);
  try {
    const access = await authorize(req);
    if ('error' in access) return json({ error: access.error }, access.status);
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || '');
    if (action === 'session') return json({ success:true,user:{id:access.userId,role:access.role} });

    if (action === 'dashboard' || action === 'list_orders') {
      const {data,error}=await db.from('siwa_orders').select('*,siwa_order_items(*)').order('created_at',{ascending:false}).limit(500);
      if(error)return json({error:'تعذر تحميل طلبات سيوانا'},500);
      const orders=data||[];
      const ids=orders.map((o:any)=>o.id);
      let history:any[]=[];
      if(ids.length){const h=await db.from('siwa_order_status_history').select('*').in('order_id',ids).order('created_at',{ascending:false});if(!h.error)history=h.data||[];}
      const userIds=[...new Set(history.map((h:any)=>h.changed_by).filter(Boolean))];
      let people:any[]=[];
      if(userIds.length){const p=await db.from('profiles').select('id,full_name').in('id',userIds);if(!p.error)people=p.data||[];}
      const names=new Map(people.map((p:any)=>[p.id,p.full_name]));
      const historyByOrder=new Map<string,any[]>();
      for(const h of history){const arr=historyByOrder.get(h.order_id)||[];arr.push({...h,changed_by_name:names.get(h.changed_by)||''});historyByOrder.set(h.order_id,arr);}
      const enriched=orders.map((o:any)=>({...o,status_history:historyByOrder.get(o.id)||[]}));
      if(action==='dashboard'){
        const count=(s:string)=>orders.filter((o:any)=>o.status===s).length;
        return json({success:true,orders:enriched,stats:{total:orders.length,new:count('new'),confirmed:count('confirmed'),preparing:count('preparing'),shipped:count('shipped'),delivered:count('delivered'),cancelled:count('cancelled'),sales:orders.filter((o:any)=>o.status==='delivered').reduce((n:number,o:any)=>n+Number(o.total||0),0)}});
      }
      return json({success:true,orders:enriched});
    }

    if (action === 'update_order') {
      const id=String(body.order_id||'');
      if(!uuid(id))return json({error:'رقم الطلب غير صحيح'},400);
      const patch:any={updated_at:new Date().toISOString(),updated_by:access.userId};
      if(body.status!==undefined){const s=String(body.status);if(!statuses.has(s))return json({error:'حالة الطلب غير معتمدة'},400);patch.status=s;
        const stamp=new Date().toISOString();if(s==='confirmed')patch.confirmed_at=stamp;if(s==='preparing')patch.preparing_at=stamp;if(s==='shipped')patch.shipped_at=stamp;if(s==='delivered'){
          patch.delivered_at=stamp;
          const {data:openShift,error:shiftError}=await db.from('siwa_shop_shifts').select('id').eq('employee_id',access.userId).eq('status','open').maybeSingle();
          if(shiftError)return json({error:'تعذر ربط الطلب بالوردية الحالية'},500);
          patch.delivered_shift_id=openShift?.id||null;
        }}
      for(const k of ['shipping_company','tracking_number','shipping_notes','customer_notes'])if(body[k]!==undefined)patch[k]=String(body[k]||'').trim().slice(0,1000)||null;
      if(body.payment_method!==undefined){const v=String(body.payment_method);if(!paymentMethods.has(v))return json({error:'طريقة الدفع غير معتمدة'},400);patch.payment_method=v;}
      if(body.payment_status!==undefined){const v=String(body.payment_status);if(!paymentStatuses.has(v))return json({error:'حالة الدفع غير معتمدة'},400);patch.payment_status=v;}
      const {data:before,error:be}=await db.from('siwa_orders').select('status').eq('id',id).maybeSingle();
      if(be)return json({error:'تعذر قراءة الطلب'},500);if(!before)return json({error:'الطلب غير موجود'},404);
      const {data,error}=await db.from('siwa_orders').update(patch).eq('id',id).select('*,siwa_order_items(*)').maybeSingle();
      if(error)return json({error:'تعذر حفظ بيانات الطلب'},500);
      if(body.status!==undefined&&before.status!==patch.status){const h=await db.from('siwa_order_status_history').insert({order_id:id,status:patch.status,changed_by:access.userId,note:String(body.status_note||'').slice(0,500)||null});if(h.error)return json({error:'تم تحديث الطلب لكن تعذر حفظ سجل الحالة'},500);}
      return json({success:true,order:data});
    }

    if (action === 'update_collection') {
      const id=String(body.order_id||''),status=String(body.collection_status||'');
      if(!uuid(id)||!collectionStatuses.has(status))return json({error:'بيانات التحصيل غير صحيحة'},400);
      const patch:any={collection_status:status,updated_at:new Date().toISOString(),updated_by:access.userId};
      if(status==='collected'){patch.collected_at=new Date().toISOString();patch.collected_by=access.userId;patch.payment_status='paid';}
      else {patch.collected_at=null;patch.collected_by=null;if(status==='failed')patch.payment_status='failed';}
      const {data,error}=await db.from('siwa_orders').update(patch).eq('id',id).select().maybeSingle();
      if(error)return json({error:'تعذر تحديث التحصيل'},500);if(!data)return json({error:'الطلب غير موجود'},404);
      return json({success:true,order:data});
    }

    if (action === 'shift_status') {
      const {data,error}=await db.from('siwa_shop_shifts').select('*').eq('employee_id',access.userId).eq('status','open').maybeSingle();
      if(error)return json({error:'تعذر تحميل الوردية'},500);
      if(!data)return json({success:true,shift:null,stats:null});
      const stats=await shiftTotals(data.id);
      return json({success:true,shift:data,stats});
    }
    if (action === 'start_shift') {
      const {data:existing,error:ee}=await db.from('siwa_shop_shifts').select('id').eq('employee_id',access.userId).eq('status','open').maybeSingle();
      if(ee)return json({error:'تعذر التحقق من الوردية'},500);if(existing)return json({error:'لديك وردية مفتوحة بالفعل'},409);
      const {data,error}=await db.from('siwa_shop_shifts').insert({employee_id:access.userId}).select().single();
      if(error)return json({error:'تعذر فتح الوردية'},500);return json({success:true,shift:data});
    }
    if (action === 'close_shift') {
      const {data:shift,error:se}=await db.from('siwa_shop_shifts').select('*').eq('employee_id',access.userId).eq('status','open').maybeSingle();
      if(se)return json({error:'تعذر قراءة الوردية'},500);if(!shift)return json({error:'لا توجد وردية مفتوحة'},404);
      const now=new Date().toISOString(),stats=await shiftTotals(shift.id);
      const snapshot={...stats,employee_id:access.userId,started_at:shift.started_at,closed_at:now};
      const {data,error}=await db.from('siwa_shop_shifts').update({...stats,status:'closed',closed_at:now,snapshot,updated_at:now}).eq('id',shift.id).eq('status','open').select().maybeSingle();
      if(error)return json({error:'تعذر إغلاق الوردية'},500);if(!data)return json({error:'تم إغلاق الوردية بالفعل'},409);
      return json({success:true,shift:data});
    }
    if (action === 'list_shifts') {
      let q=db.from('siwa_shop_shifts').select('*').order('started_at',{ascending:false}).limit(100);if(access.role!=='admin')q=q.eq('employee_id',access.userId);const {data,error}=await q;
      if(error)return json({error:'تعذر تحميل أرشيف الورديات'},500);return json({success:true,shifts:data||[]});
    }

    if (action === 'products') {
      const [sel,prices]=await Promise.all([
        db.from('siwa_product_selections').select('product_id,enabled,sort_order,category_id,products(id,name_ar,name_en,image_url,base_price,is_active),siwa_categories(id,name_ar,enabled)').order('sort_order'),
        db.from('siwa_product_prices').select('product_id,sale_price')
      ]);
      if(sel.error||prices.error)return json({error:'تعذر تحميل منتجات سيوانا'},500);
      const priceMap=new Map((prices.data||[]).map((p:any)=>[p.product_id,p.sale_price]));
      return json({success:true,products:(sel.data||[]).map((x:any)=>({...x,sale_price:priceMap.get(x.product_id)??x.products?.base_price??0}))});
    }
    if (action === 'update_product') {
      if(!uuid(body.product_id))return json({error:'المنتج غير صحيح'},400);
      const {data,error}=await db.from('siwa_product_selections').update({enabled:Boolean(body.enabled),updated_at:new Date().toISOString()}).eq('product_id',body.product_id).select().maybeSingle();
      if(error)return json({error:'تعذر تحديث توفر المنتج'},500);if(!data)return json({error:'المنتج غير موجود في قائمة سيوانا'},404);
      return json({success:true,product:data});
    }
    if (action === 'categories') {
      const {data,error}=await db.from('siwa_categories').select('*').order('sort_order');
      if(error)return json({error:'تعذر تحميل أقسام سيوانا'},500);return json({success:true,categories:data||[]});
    }
    if (action === 'update_category') {
      if(!uuid(body.category_id))return json({error:'القسم غير صحيح'},400);
      const {data,error}=await db.from('siwa_categories').update({enabled:Boolean(body.enabled),updated_at:new Date().toISOString()}).eq('id',body.category_id).select().maybeSingle();
      if(error)return json({error:'تعذر تحديث القسم'},500);if(!data)return json({error:'القسم غير موجود'},404);
      return json({success:true,category:data});
    }
    if (action === 'shipping_zones') {
      if(access.role!=='admin')return json({error:'هذه الوظيفة متاحة لمدير النظام فقط'},403);
      const {data,error}=await db.from('siwa_shipping_zones').select('*').order('sort_order').order('governorate').order('area');
      if(error)return json({error:'تعذر تحميل مناطق الشحن'},500);return json({success:true,zones:data||[]});
    }
    if (action === 'save_shipping_zone') {
      if(access.role!=='admin')return json({error:'هذه الوظيفة متاحة لمدير النظام فقط'},403);
      const id=body.id?String(body.id):'';
      const row:any={governorate:String(body.governorate||'').trim().slice(0,120),area:String(body.area||'').trim().slice(0,160),fee:Number(body.fee),free_delivery_threshold:body.free_delivery_threshold===''||body.free_delivery_threshold==null?null:Number(body.free_delivery_threshold),enabled:body.enabled!==false,sort_order:Number(body.sort_order||0),updated_at:new Date().toISOString()};
      if(!row.governorate||!Number.isFinite(row.fee)||row.fee<0||(row.free_delivery_threshold!==null&&(!Number.isFinite(row.free_delivery_threshold)||row.free_delivery_threshold<0)))return json({error:'راجع بيانات منطقة الشحن'},400);
      const q=id?db.from('siwa_shipping_zones').update(row).eq('id',id):db.from('siwa_shipping_zones').insert(row);
      const {data,error}=await q.select().maybeSingle();if(error)return json({error:'تعذر حفظ منطقة الشحن'},500);return json({success:true,zone:data});
    }
    if (action === 'delete_shipping_zone') {
      if(access.role!=='admin')return json({error:'هذه الوظيفة متاحة لمدير النظام فقط'},403);
      if(!uuid(body.id))return json({error:'المنطقة غير صحيحة'},400);
      const {error}=await db.from('siwa_shipping_zones').delete().eq('id',body.id);if(error)return json({error:'تعذر حذف منطقة الشحن'},500);return json({success:true});
    }
    return json({ error: 'العملية غير معروفة' }, 400);
  } catch (error) {
    console.error('siwa-admin-api',error);
    return json({ error: 'حدث خطأ غير متوقع في إدارة سيوانا' }, 500);
  }
});
