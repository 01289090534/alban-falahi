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
    "Vary":"Origin", "Access-Control-Allow-Headers":"authorization,content-type",
    "Access-Control-Allow-Methods":"POST,OPTIONS", "Content-Type":"application/json",
    "Cache-Control":"no-store",
  };
  if (origin && (allowedOrigins.has(origin) || /^https:\/\/[a-z0-9-]+\.alban-falahi\.pages\.dev$/.test(origin))) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}
const json=(body:unknown,status=200,origin:string|null=null)=>
  new Response(JSON.stringify(body),{status,headers:cors(origin)});

Deno.serve(async req=>{
  const origin=req.headers.get("Origin");
  if(req.method==="OPTIONS")return new Response("ok",{headers:cors(origin)});
  if(req.method!=="POST")return json({success:false,error:"Method Not Allowed"},405,origin);
  try{
    const authorization=req.headers.get("Authorization")||"";
    if(!authorization.toLowerCase().startsWith("bearer "))return json({success:false,error:"يلزم تسجيل دخول الموظف"},401,origin);
    const token=authorization.slice(7).trim();
    const {data:{user},error:authError}=await db.auth.getUser(token);
    if(authError||!user)return json({success:false,error:"انتهت جلسة الموظف. سجل الدخول مرة أخرى."},401,origin);

    const body=await req.json().catch(()=>({}));
    const branchKey=String(body.branch||"");
    if(!(branchKey in branches))return json({success:false,error:"الفرع غير صحيح"},400,origin);
    const branchId=branches[branchKey as keyof typeof branches];
    const customerId=String(body.customer_id||"");
    const invoiceNumber=String(body.invoice_number||"").trim();
    const invoiceAmount=Number(body.invoice_amount);
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(customerId))
      return json({success:false,error:"بيانات العميل غير صحيحة"},400,origin);
    if(!invoiceNumber||invoiceNumber.length>80||!Number.isFinite(invoiceAmount)||invoiceAmount<=0||invoiceAmount>1000000)
      return json({success:false,error:"راجع رقم الفاتورة وقيمتها"},400,origin);

    const {data:roles,error:roleError}=await db.from("user_roles")
      .select("role,branch_id").eq("user_id",user.id)
      .in("role",["admin","branch_manager","branch_employee"]).limit(10);
    if(roleError)throw roleError;
    const permitted=(roles||[]).some((r:any)=>r.role==="admin"||
      (r.branch_id===branchId&&["branch_manager","branch_employee"].includes(r.role)));
    if(!permitted)return json({success:false,error:"حساب الموظف غير مصرح له بهذا الفرع"},403,origin);

    const {data,error}=await db.rpc("award_counter_sale_points",{
      p_invoice_number:invoiceNumber,p_invoice_amount:invoiceAmount,p_customer_id:customerId,
      p_branch_id:branchId,p_employee_id:user.id
    });
    if(error){
      console.error("counter sale award failed",error.message);
      const message=error.message||"";
      if(message.includes("customer_not_found"))return json({success:false,error:"حساب العميل غير موجود"},404,origin);
      if(message.includes("invoice_amount_below_points_threshold"))return json({success:false,error:"قيمة الفاتورة أقل من الحد المطلوب لإضافة نقطة"},400,origin);
      return json({success:false,error:"تعذر تسجيل الفاتورة. راجع البيانات وحاول مرة أخرى."},400,origin);
    }
    if(data?.duplicate||data?.success===false)
      return json({success:false,duplicate:true,error:"رقم الفاتورة مسجل بالفعل ولا يمكن إضافة نقاطه مرة أخرى."},409,origin);
    return json({success:true,invoice_number:data.invoice_number,invoice_amount:data.invoice_amount,points_awarded:data.points_awarded},200,origin);
  }catch(error){
    console.error("counter sale points failed",error instanceof Error?error.message:"unknown");
    return json({success:false,error:"حدث خطأ أثناء تسجيل الفاتورة."},500,origin);
  }
});
