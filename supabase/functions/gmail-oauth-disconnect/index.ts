import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { decryptToken, gmailCorsHeaders } from "../_shared/gmail-oauth.ts";

export async function handleRequest(request: Request): Promise<Response> {
  const cors = gmailCorsHeaders(request);
  const json = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: cors });
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }
  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return json({ error: "Unauthorized" }, 401);
  }
  try {
    const url = Deno.env.get("SUPABASE_URL"),
      anon = Deno.env.get("SUPABASE_ANON_KEY");
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anon || !service) {
      throw new Error("Supabase configuration is incomplete");
    }
    const userClient = createClient(url, anon, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error: authError } = await userClient.auth.getUser();
    if (authError || !data.user) return json({ error: "Unauthorized" }, 401);
    const admin = createClient(url, service, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: account, error } = await admin.from("user_email_accounts")
      .select("id,access_token_enc").eq("user_id", data.user.id).eq(
        "provider",
        "gmail",
      ).maybeSingle();
    if (error) throw error;
    if (account) {
      try {
        const token = await decryptToken(account.access_token_enc);
        await fetch("https://oauth2.googleapis.com/revoke", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token }),
        });
      } catch (revokeError) {
        console.warn("Google token revocation was not confirmed", revokeError);
      }
      const { error: deleteError } = await admin.from("user_email_accounts")
        .delete().eq("id", account.id).eq("user_id", data.user.id);
      if (deleteError) throw deleteError;
    }
    return json({ ok: true });
  } catch (error) {
    console.error("gmail-oauth-disconnect failed", error);
    return json({ error: "Could not disconnect Gmail" }, 500);
  }
}

if (import.meta.main) Deno.serve(handleRequest);
