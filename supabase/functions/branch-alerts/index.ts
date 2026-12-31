import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
const url=Deno.env.get('SUPABASE_URL')!, key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db=createClient(url,key);
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'POST,OPTIONS'};
const json=(x:unknown,s=200)=>new Response(JSON.stringify(x),{status:s,headers:{...cors,'Content-Type':'application/json'}});
async function actor(req:Request){
 const token=(req.headers.get('authorization')||'').replace(/^Bearer\s+/i,'').trim();
 if(!token)return null;
 const {data:{user}}=await db.auth.getUser(token); if(!user)return null;
 const {data:roles}=await db.from('user_roles').select('role,branch_id').eq('user_id',user.id).in('role',['admin','branch_manager','branch_employee']).limit(5);
 const role=roles?.find((r:any)=>r.role==='admin')||roles?.[0];
 return role?{user,role}:null;
}
async function pushConfig(){
 const {data,error}=await db.from('shop_push_config').select('vapid_public_key,vapid_private_key,subject').eq('id',true).single();
 if(error||!data?.vapid_public_key||!data?.vapid_private_key)throw new Error('إعدادات الإشعارات غير مكتملة');
 webpush.setVapidDetails(data.subject,data.vapid_public_key,data.vapid_private_key); return data;
}
async function pushBranch(branchId:string,title:string,body:string,tag:string,urlPath=(branchId==='b1842f05-c352-4737-abf1-a33ff544d3e5'?'/branch-alerts/smoha/':'/branch-alerts/asafra/')){
 const {data:subs,error}=await db.from('shop_push_subscriptions').select('id,endpoint,p256dh,auth').eq('branch_id',branchId);
 if(error)throw error; let sent=0,failed=0;
 for(const s of subs||[]){try{await webpush.sendNotification({endpoint:s.endpoint,keys:{p256dh:s.p256dh,auth:s.auth}},JSON.stringify({title,body,tag,url:urlPath}),{TTL:300});sent++;}
 catch(e){failed++;const status=Number((e as any)?.statusCode||0);console.error('branch push delivery failed',{branchId,status,message:String((e as any)?.body|| (e as any)?.message||e)});if(status===404||status===410){const {error:deleteError}=await db.from('shop_push_subscriptions').delete().eq('id',s.id);if(deleteError)console.error('could not remove expired push subscription',{branchId,error:deleteError.message});}}}
 return {sent,failed};
}
async function adminAction(a:any,action:string){
 const uid=a.user.id;
 if(action==='list_admin'){
  const [alerts,templates,runs]=await Promise.all([
   db.from('branch_alerts').select('*,branches(name_ar)').order('created_at',{ascending:false}),
   db.from('branch_checklist_templates').select('*,branch_checklist_template_items(*)').order('created_at',{ascending:false}),
   db.from('branch_checklist_runs').select('*,branches(name_ar),branch_checklist_run_items(*)').order('sent_at',{ascending:false}).limit(100)
  ]);
  if(alerts.error||templates.error||runs.error)throw alerts.error||templates.error||runs.error;
  return {alerts:alerts.data,templates:templates.data,runs:runs.data};
 }
 if(action==='save_alert'){
  const b=arguments[1] as any; // overwritten below by request dispatcher payload
 }
 return {};
}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
 try{
  const b=await req.json().catch(()=>({})); const action=String(b.action||'');
  if(action==='cron'){
   const {data:secret}=await db.rpc('get_shop_push_cron_secret');
   const token=(req.headers.get('authorization')||'').replace(/^Bearer\s+/i,'');
   if(!secret||token!==String(secret))return json({error:'غير مصرح'},403);
   await pushConfig();
   const now=new Date();
   const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',minute:'2-digit',year:'numeric',month:'2-digit',day:'2-digit',hourCycle:'h23'}).formatToParts(now);
   const part=(t:string)=>parts.find(p=>p.type===t)?.value||'';
   const localDate=part('year')+'-'+part('month')+'-'+part('day'), localTime=part('hour')+':'+part('minute'), localDay=new Date(localDate+'T12:00:00Z').getUTCDay();
   const {data:due,error}=await db.from('branch_alerts').select('*').eq('is_active',true).eq('schedule_time',localTime);
   if(error)throw error;let created=0,reminded=0;const pushResults:any[]=[];
   for(const al of due||[]){
    if(al.schedule_date&&al.schedule_date!==localDate)continue;
    const repeatDays=Array.isArray(al.repeat_days)?al.repeat_days.map(Number):[];
    if(repeatDays.length&&!repeatDays.includes(localDay))continue;
    const runAt=new Date(now);runAt.setSeconds(0,0);
    const {data:run,error:re}=await db.from('branch_alert_runs').insert({alert_id:al.id,branch_id:al.branch_id,scheduled_for:runAt.toISOString()}).select().maybeSingle();
    if(re){if(!String(re.code||'').includes('23505'))console.error(re);continue;}
    created++; const push=await pushBranch(al.branch_id,'🔔 '+al.title,al.body,'branch-alert-'+run.id);pushResults.push({branch_id:al.branch_id,run_id:run.id,...push});
    if(!al.repeat_daily&&!repeatDays.length)await db.from('branch_alerts').update({is_active:false,updated_at:now.toISOString()}).eq('id',al.id);
   }
   const cutoff=new Date(now.getTime()-5*60*1000).toISOString();
   const {data:pending,error:pe}=await db.from('branch_alert_runs').select('id,branch_id,alert_id,branch_alerts(title,body)').is('reminder_sent_at',null).lte('scheduled_for',cutoff).limit(100);
   if(pe)throw pe;
   for(const run of pending||[]){
    const {data:employees,error:employeesError}=await db.from('user_roles').select('user_id').eq('branch_id',run.branch_id).in('role',['branch_employee','branch_manager']);
    if(employeesError)throw employeesError;
    const ids=(employees||[]).map((x:any)=>x.user_id);
    const {data:acks,error:acksError}=await db.from('branch_alert_receipts').select('user_id').eq('run_id',run.id);
    if(acksError)throw acksError;
    const acked=new Set((acks||[]).map((x:any)=>x.user_id));
    if(ids.some((id:string)=>!acked.has(id))){
     const al=(run as any).branch_alerts||{};
     const push=await pushBranch(run.branch_id,'تذكير: '+(al.title||'تنبيه الفرع'),al.body||'يرجى مراجعة التنبيه','branch-alert-reminder-'+run.id);
     pushResults.push({branch_id:run.branch_id,run_id:run.id,reminder:true,...push});
     if(push.sent>0){
      const {error:markError}=await db.from('branch_alert_runs').update({reminder_sent_at:now.toISOString()}).eq('id',run.id);
      if(markError)throw markError;
      reminded++;
     }else{
      console.warn('branch alert reminder was not delivered; keeping it pending for retry',{runId:run.id,branchId:run.branch_id,failed:push.failed});
     }
    }else{
     const {error:markError}=await db.from('branch_alert_runs').update({reminder_sent_at:now.toISOString()}).eq('id',run.id);
     if(markError)throw markError;
    }
   }
   return json({success:true,created,reminded,pushResults});
  }
  const a=await actor(req); if(!a)return json({error:'انتهت الجلسة أو الحساب غير مصرح'},401);
  if(['list_admin','save_alert','delete_alert','save_template','delete_template','send_checklist','list_runs'].includes(action)&&a.role.role!=='admin')return json({error:'هذه العملية لمدير النظام فقط'},403);
  if(action==='list_admin'){
   const [alerts,templates,runs,branches,alertRuns,roles]=await Promise.all([
    db.from('branch_alerts').select('*,branches(name_ar)').order('created_at',{ascending:false}),
    db.from('branch_checklist_templates').select('*,branch_checklist_template_items(*)').order('created_at',{ascending:false}),
    db.from('branch_checklist_runs').select('*,branches(name_ar),branch_checklist_run_items(*)').order('sent_at',{ascending:false}).limit(100),
    db.from('branches').select('id,name_ar').eq('is_active',true),
    db.from('branch_alert_runs').select('*,branches(name_ar),branch_alerts(title),branch_alert_receipts(user_id,acknowledged_at)').order('scheduled_for',{ascending:false}).limit(100),
    db.from('user_roles').select('user_id,branch_id,role').in('role',['branch_employee','branch_manager'])
   ]);
   for(const x of [alerts,templates,runs,branches,alertRuns,roles])if(x.error)throw x.error;
   const userIds=[...new Set((roles.data||[]).map((x:any)=>x.user_id).concat((runs.data||[]).map((x:any)=>x.submitted_by).filter(Boolean)))];
   const {data:profiles,error:profileError}=userIds.length?await db.from('profiles').select('id,full_name').in('id',userIds):{data:[],error:null};
   if(profileError)throw profileError;
   const names=new Map((profiles||[]).map((x:any)=>[x.id,x.full_name]));
   const enrichedAlertRuns=(alertRuns.data||[]).map((r:any)=>{
    const staff=(roles.data||[]).filter((x:any)=>x.branch_id===r.branch_id);
    const ackMap=new Map((r.branch_alert_receipts||[]).map((x:any)=>[x.user_id,x.acknowledged_at]));
    return {...r,receipts:staff.filter((x:any)=>ackMap.has(x.user_id)).map((x:any)=>({user_id:x.user_id,name:names.get(x.user_id)||'موظف',acknowledged_at:ackMap.get(x.user_id)})),pendingEmployees:staff.filter((x:any)=>!ackMap.has(x.user_id)).map((x:any)=>({user_id:x.user_id,name:names.get(x.user_id)||'موظف'}))};
   });
   const enrichedRuns=(runs.data||[]).map((r:any)=>({...r,submitted_by_name:names.get(r.submitted_by)||null}));
   return json({alerts:alerts.data,templates:templates.data,runs:enrichedRuns,alertRuns:enrichedAlertRuns,branches:branches.data});
  }
  if(action==='save_alert'){
   const title=String(b.title||'').trim(),body=String(b.body||'').trim(),time=String(b.schedule_time||'');
   const branchIds=Array.isArray(b.branch_ids)?b.branch_ids:[];
   const repeatDays=Array.isArray(b.repeat_days)?b.repeat_days.map(Number):null;
   if(Array.isArray(b.repeat_days)&&(!repeatDays.length||repeatDays.some((x:number)=>!Number.isInteger(x)||x<0||x>6)||new Set(repeatDays).size!==repeatDays.length))return json({error:'اختار أيامًا صحيحة للتكرار'},400);
   if(!title||!time||!branchIds.length)return json({error:'اكتب اسم التنبيه وحدد الموعد والفروع'},400);
   if(b.id){
    const {data:old,error:oe}=await db.from('branch_alerts').select('id').eq('id',b.id).maybeSingle();if(oe||!old)return json({error:'التنبيه غير موجود'},404);
    const patch:any={title,body,schedule_time:time,schedule_date:b.schedule_date||null,repeat_daily:!!b.repeat_daily,is_active:b.is_active!==false,updated_at:new Date().toISOString()};
    if(Object.prototype.hasOwnProperty.call(b,'repeat_days'))patch.repeat_days=b.repeat_daily?null:repeatDays;
    const {data,error}=await db.from('branch_alerts').update(patch).eq('id',b.id).select().single();if(error)throw error;return json({success:true,alert:data});
   }
   const rows=branchIds.map((branch_id:string)=>({title,body,branch_id,schedule_time:time,schedule_date:b.schedule_date||null,repeat_daily:!!b.repeat_daily,repeat_days:b.repeat_daily?null:repeatDays,created_by:a.user.id}));
   const {data,error}=await db.from('branch_alerts').insert(rows).select();if(error)throw error;return json({success:true,alerts:data});
  }
  if(action==='delete_alert'){
   const {error}=await db.from('branch_alerts').delete().eq('id',b.id);if(error)throw error;return json({success:true});
  }
  if(action==='save_template'){
   const name=String(b.name||'').trim(),items=Array.isArray(b.items)?b.items.map((x:any)=>String(x||'').trim()).filter(Boolean):[];
   if(!name||!items.length)return json({error:'اكتب اسم المجموعة وبندًا واحدًا على الأقل'},400);
   let id=b.id;
   if(id){const {error}=await db.from('branch_checklist_templates').update({name,updated_at:new Date().toISOString()}).eq('id',id);if(error)throw error;const d=await db.from('branch_checklist_template_items').delete().eq('template_id',id);if(d.error)throw d.error;}
   else{const {data,error}=await db.from('branch_checklist_templates').insert({name,created_by:a.user.id}).select('id').single();if(error)throw error;id=data.id;}
   const {error}=await db.from('branch_checklist_template_items').insert(items.map((item_name:string,i:number)=>({template_id:id,item_name,sort_order:i})));if(error)throw error;
   return json({success:true,id});
  }
  if(action==='delete_template'){const {error}=await db.from('branch_checklist_templates').delete().eq('id',b.id);if(error)throw error;return json({success:true});}
  if(action==='send_checklist'){
   const {data:t,error:te}=await db.from('branch_checklist_templates').select('*,branch_checklist_template_items(*)').eq('id',b.template_id).single();if(te||!t)throw te||new Error('المجموعة غير موجودة');
   const branchIds=Array.isArray(b.branch_ids)?b.branch_ids:[];if(!branchIds.length)return json({error:'حدد فرعًا واحدًا على الأقل'},400);
   const sent=[];
   for(const branch_id of branchIds){
    const {data:r,error}=await db.from('branch_checklist_runs').insert({template_id:t.id,template_name:t.name,branch_id,sent_by:a.user.id}).select().single();if(error)throw error;
    const items=(t.branch_checklist_template_items||[]).sort((x:any,y:any)=>x.sort_order-y.sort_order);
    const {error:ie}=await db.from('branch_checklist_run_items').insert(items.map((x:any)=>({run_id:r.id,item_name:x.item_name,sort_order:x.sort_order})));if(ie)throw ie;
    await pushBranch(branch_id,'📋 قائمة متابعة جديدة',t.name,'branch-checklist-'+r.id);
    sent.push(r);
   }
   return json({success:true,sent:sent.length});
  }
  if(action==='employee_home'){
   if(!a.role.branch_id)return json({error:'الحساب غير مربوط بفرع'},403);
   const [alerts,lists]=await Promise.all([
    db.from('branch_alert_runs').select('id,scheduled_for,branch_alerts(title,body)').eq('branch_id',a.role.branch_id).order('scheduled_for',{ascending:false}).limit(30),
    db.from('branch_checklist_runs').select('id,template_name,sent_at,submitted_at,branch_checklist_run_items(id,item_name,sort_order,quantity)').eq('branch_id',a.role.branch_id).order('sent_at',{ascending:false}).limit(30)
   ]);
   if(alerts.error||lists.error)throw alerts.error||lists.error;
   const {data:receipts}=await db.from('branch_alert_receipts').select('run_id').eq('user_id',a.user.id);
   const acked=new Set((receipts||[]).map((x:any)=>x.run_id));
   return json({alerts:(alerts.data||[]).filter((x:any)=>!acked.has(x.id)),lists:lists.data||[],branch_id:a.role.branch_id});
  }
  if(action==='ack_alert'){
   const {data:r,error}=await db.from('branch_alert_runs').select('id,branch_id').eq('id',b.run_id).maybeSingle();
   if(error||!r||r.branch_id!==a.role.branch_id)return json({error:'التنبيه غير متاح لهذا الحساب'},403);
   const {error:ie}=await db.from('branch_alert_receipts').upsert({run_id:r.id,user_id:a.user.id},{onConflict:'run_id,user_id'});if(ie)throw ie;return json({success:true});
  }
  if(action==='submit_checklist'){
   const {data:r,error}=await db.from('branch_checklist_runs').select('id,branch_id,submitted_at').eq('id',b.run_id).maybeSingle();
   if(error||!r||r.branch_id!==a.role.branch_id)return json({error:'القائمة غير متاحة لهذا الحساب'},403);
   if(r.submitted_at)return json({error:'تم إرسال هذه القائمة بالفعل'},409);
   const answers=Array.isArray(b.answers)?b.answers:[];
   for(const ans of answers){
    const quantity=Number(ans.quantity);
    if(!Number.isFinite(quantity)||quantity<0)return json({error:'تأكد من إدخال كمية صحيحة لكل بند'},400);
    const {error:ue}=await db.from('branch_checklist_run_items').update({quantity}).eq('id',ans.id).eq('run_id',r.id);if(ue)throw ue;
   }
   const {error:se}=await db.from('branch_checklist_runs').update({submitted_by:a.user.id,submitted_at:new Date().toISOString()}).eq('id',r.id);if(se)throw se;return json({success:true});
  }
  if(action==='subscribe'){
   const sub=b.subscription||{};const endpoint=String(sub.endpoint||''),p256dh=String(sub.keys?.p256dh||''),auth=String(sub.keys?.auth||'');
   if(!endpoint||!p256dh||!auth||!a.role.branch_id)return json({error:'بيانات الاشتراك ناقصة'},400);
   const previousEndpoint=String(b.previous_endpoint||'');if(previousEndpoint&&previousEndpoint!==endpoint){const {error:de}=await db.from('shop_push_subscriptions').delete().eq('user_id',a.user.id).eq('endpoint',previousEndpoint);if(de)throw de;}const {error}=await db.from('shop_push_subscriptions').upsert({user_id:a.user.id,branch_id:a.role.branch_id,endpoint,p256dh,auth,updated_at:new Date().toISOString()},{onConflict:'user_id,endpoint'});if(error)throw error;return json({success:true});
  }
  if(action==='push_key'){const c=await pushConfig();return json({public_key:c.vapid_public_key});}
  return json({error:'عملية غير معروفة'},400);
 }catch(e){console.error(e);return json({error:e instanceof Error?e.message:'حدث خطأ'},500);}
});