import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import QRCode from "npm:qrcode@1.5.4";

const url = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const secrets = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
const serviceKey = secrets.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const adminDb = createClient(url, serviceKey);
const allowedOrigins = new Set([
  "https://alban-falahi.pages.dev",
  "https://02a3292d.alban-falahi.pages.dev",
]);
function corsHeaders(origin: string | null): HeadersInit {
  const headers: Record<string, string> = {
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization,content-type",
    "Access-Control-Allow-Methods": "POST,OPTIONS",
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  };
  if (origin && allowedOrigins.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}
const json = (body: unknown, status = 200, origin: string | null = null) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders(origin) });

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
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });
  if (req.method !== "POST") return json({ success: false, error: "Method Not Allowed" }, 405, origin);

  try {
    const authorization = req.headers.get("Authorization") || "";
    if (!authorization.toLowerCase().startsWith("bearer ")) {
      return json({ success: false, error: "Unauthorized" }, 401, origin);
    }

    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) return json({ success: false, error: "Unauthorized" }, 401, origin);

    // Derive customer identity from the verified JWT; never trust a client-supplied customer_id.
    const { data: customer, error: customerError } = await adminDb
      .from("customers").select("id").eq("user_id", user.id).maybeSingle();
    if (customerError) throw customerError;
    if (!customer) return json({ success: false, error: "Customer account not found" }, 404, origin);

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 90_000).toISOString();
    const random = new Uint8Array(32);
    crypto.getRandomValues(random);
    const rawToken = toBase64Url(random);
    const tokenHash = await sha256Hex(rawToken);

    // The service-role-only RPC serializes issuance and invalidates the prior unused token atomically.
    const { error: issueError } = await adminDb.rpc("issue_customer_points_qr_token_v2", {
      p_customer_id: customer.id,
      p_token_hash: tokenHash,
      p_expires_at: expiresAt,
    });
    if (issueError) throw issueError;

    // Render QR inside the Edge Function. The raw token is not sent to a third-party QR service.
    const qrDataUrl = await QRCode.toDataURL(rawToken, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 240,
      type: "image/png",
    });
    // Return only the QR image; never log or persist the raw token.
    return json({ success: true, qr_data_url: qrDataUrl, expires_at: expiresAt, ttl_seconds: 90 }, 200, origin);
  } catch (_error) {
    // Avoid leaking database details or secrets to clients.
    return json({ success: false, error: "Unable to issue QR token" }, 500, origin);
  }
});
