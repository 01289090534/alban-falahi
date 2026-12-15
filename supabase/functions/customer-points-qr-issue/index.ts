import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const secrets = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
const serviceKey = secrets.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const adminDb = createClient(url, serviceKey);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ success: false, error: "Method Not Allowed" }, 405);

  try {
    const authorization = req.headers.get("Authorization") || "";
    if (!authorization.toLowerCase().startsWith("bearer ")) {
      return json({ success: false, error: "Unauthorized" }, 401);
    }

    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) return json({ success: false, error: "Unauthorized" }, 401);

    // Derive customer identity from the verified JWT; never trust a client-supplied customer_id.
    const { data: customer, error: customerError } = await adminDb
      .from("customers").select("id").eq("user_id", user.id).maybeSingle();
    if (customerError) throw customerError;
    if (!customer) return json({ success: false, error: "Customer account not found" }, 404);

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 90_000).toISOString();
    const random = new Uint8Array(32);
    crypto.getRandomValues(random);
    const rawToken = toBase64Url(random);
    const tokenHash = await sha256Hex(rawToken);

    // A newly issued QR invalidates any older, still-unused QR for this customer.
    const { error: deleteError } = await adminDb
      .from("customer_points_qr_tokens")
      .delete()
      .eq("customer_id", customer.id)
      .is("consumed_at", null);
    if (deleteError) throw deleteError;

    const { error: insertError } = await adminDb
      .from("customer_points_qr_tokens")
      .insert({ customer_id: customer.id, token_hash: tokenHash, expires_at: expiresAt });
    if (insertError) throw insertError;

    // Return the raw token once for QR rendering. Never log it or persist it.
    return json({ success: true, qr_token: rawToken, expires_at: expiresAt, ttl_seconds: 90 });
  } catch (_error) {
    // Avoid leaking database details or secrets to clients.
    return json({ success: false, error: "Unable to issue QR token" }, 500);
  }
});
