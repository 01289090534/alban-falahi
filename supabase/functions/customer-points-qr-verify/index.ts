import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL")!;
const secrets = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
const serviceKey = secrets.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(url, serviceKey);
const branches = {
  smoha: "b1842f05-c352-4737-abf1-a33ff544d3e5",
  asafra: "ca48bdde-6fb0-4ba6-b279-fbf980cae2df",
} as const;
const allowedOrigins = new Set(["https://alban-falahi.pages.dev"]);
function cors(origin: string | null): HeadersInit {
  const headers: Record<string,string> = {
    "Vary":"Origin",
    "Access-Control-Allow-Headers":"authorization,content-type",
    "Access-Control-Allow-Methods":"POST,OPTIONS",
    "Content-Type":"application/json",
    "Cache-Control":"no-store",
  };
  if (origin && (allowedOrigins.has(origin) || /^https:\/\/[a-z0-9-]+\.alban-falahi\.pages\.dev$/.test(origin))) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}
const json = (body: unknown, status=200, origin: string|null=null) =>
  new Response(JSON.stringify(body), {status, headers:cors(origin)});
async function sha256Hex(value:string):Promise<string>{
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}
Deno.serve(async req=>{
  const origin=req.headers.get("Origin");
  if(req.method==="OPTIONS") return new Response("ok",{headers:cors(origin)});
  if(req.method!=="POST") return json({success:false,error:"Method Not Allowed"},405,origin);
  try{
    const authorization=req.headers.get("Authorization")||"";
    if(!authorization.toLowerCase().startsWith("bearer ")) return json({success:false,error:"يلزم تسجيل دخول الموظف"},401,origin);
    const token=authorization.slice(7).trim();
    const {data:{user},error:authError}=await db.auth.getUser(token);
    if(authError||!user) return json({success:false,error:"انتهت جلسة الموظف. سجل الدخول مرة أخرى."},401,origin);
    const {data:roles,error:roleError}=await db.from("user_roles")
      .select("role,branch_id").eq("user_id",user.id)
      .in("role",["admin","branch_manager","branch_employee"]).limit(10);
    if(roleError) throw roleError;
    const body=await req.json().catch(()=>({}));
    const branchKey=String(body.branch||"");
    if(!(branchKey in branches)) return json({success:false,error:"الفرع غير صحيح"},400,origin);
    const branchId=branches[branchKey as keyof typeof branches];
    const permitted=(roles||[]).some((r:any)=>r.role==="admin" || (r.branch_id===branchId && ["branch_manager","branch_employee"].includes(r.role)));
    if(!permitted) return json({success:false,error:"حساب الموظف غير مصرح له بهذا الفرع"},403,origin);
    const raw=String(body.token||"").trim();
    if(!/^[A-Za-z0-9_-]{40,50}$/.test(raw)) return json({success:false,error:"رمز QR غير صحيح"},400,origin);
    const hash=await sha256Hex(raw);
    // Read the minimal customer display fields before consuming the token.
    // This avoids burning a valid QR if a customer/profile lookup fails.
    const {data:tokenRow,error:lookupError}=await db.from("customer_points_qr_tokens")
      .select("customer_id,expires_at").eq("token_hash",hash)
      .is("consumed_at",null).gt("expires_at",new Date().toISOString()).maybeSingle();
    if(lookupError) throw lookupError;
    if(!tokenRow) return json({success:false,error:"الرمز منتهي أو مستخدم بالفعل أو غير صالح"},409,origin);
    const {data:customer,error:customerError}=await db.from("customers")
      .select("user_id,phone").eq("id",tokenRow.customer_id).maybeSingle();
    if(customerError) throw customerError;
    if(!customer) return json({success:false,error:"حساب العميل غير موجود"},404,origin);
    const {data:profile,error:profileError}=await db.from("profiles")
      .select("full_name").eq("id",customer.user_id).maybeSingle();
    if(profileError) throw profileError;
    const now=new Date().toISOString();
    // Atomic one-time consume: concurrent scans cannot both succeed.
    const {data:consumed,error:consumeError}=await db.from("customer_points_qr_tokens")
      .update({consumed_at:now})
      .eq("token_hash",hash).is("consumed_at",null).gt("expires_at",now)
      .select("customer_id,expires_at").maybeSingle();
    if(consumeError) throw consumeError;
    if(!consumed) return json({success:false,error:"الرمز منتهي أو مستخدم بالفعل أو غير صالح"},409,origin);
    const phone=String(customer.phone||"");
    return json({
      success:true,
      valid:true,
      customer:{id:tokenRow.customer_id,name:profile?.full_name||"عميل ألبان فلاحي",phone_last4:phone.slice(-4)},
      branch:branchKey,
      consumed_at:now,
      message:"تم التحقق من العضوية واستخدام الرمز بنجاح",
    },200,origin);
  }catch(error){
    console.error("customer QR verification failed",error instanceof Error?error.message:"unknown");
    return json({success:false,error:"تعذر التحقق من الرمز. حاول مرة أخرى."},500,origin);
  }
});
