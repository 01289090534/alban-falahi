import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const cors = {
  "Access-Control-Allow-Origin": "https://alban-falahi.pages.dev",
  "Vary": "Origin",
  "Access-Control-Allow-Headers": "authorization,content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ success: false, error: "Method Not Allowed" }, 405);

  try {
    const authorization = req.headers.get("Authorization") || "";
    if (!authorization.toLowerCase().startsWith("bearer ")) {
      return json({ success: false, error: "Unauthorized" }, 401);
    }

    // Keep the caller JWT on the RPC request: auth.uid() is required by the SECURITY DEFINER RPC.
    const staffClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error: authError } = await staffClient.auth.getUser();
    if (authError || !user) return json({ success: false, error: "Unauthorized" }, 401);

    const body = await req.json();
    const token = typeof body.qr_token === "string" ? body.qr_token : "";
    const points = body.points;
    const branchId = typeof body.branch_id === "string" ? body.branch_id : "";
    const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key : "";

    if (token.length < 32 || token.length > 256 ||
        !Number.isSafeInteger(points) || points <= 0 ||
        !uuidPattern.test(branchId) || !uuidPattern.test(idempotencyKey)) {
      return json({ success: false, error: "Invalid redemption request" }, 400);
    }

    const { data, error } = await staffClient.rpc("redeem_customer_points_v2", {
      p_token: token,
      p_points: points,
      p_branch_id: branchId,
      p_idempotency_key: idempotencyKey,
    });

    if (error) {
      const message = error.message || "";
      if (/unauthorized/i.test(message)) return json({ success: false, error: "Unauthorized" }, 401);
      if (/not authorized|permission denied/i.test(message)) return json({ success: false, error: "Forbidden" }, 403);
      if (/insufficient points/i.test(message)) return json({ success: false, error: "Insufficient points" }, 409);
      if (/already used|expired|invalid|conflict/i.test(message)) return json({ success: false, error: "QR or redemption request is no longer valid" }, 409);
      return json({ success: false, error: "Redemption could not be completed" }, 500);
    }

    return json(data);
  } catch (_error) {
    return json({ success: false, error: "Invalid request" }, 400);
  }
});
