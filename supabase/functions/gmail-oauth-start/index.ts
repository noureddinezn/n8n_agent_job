import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  createOAuthState,
  generateCodeChallenge,
  generateCodeVerifier,
  gmailCorsHeaders,
} from "../_shared/gmail-oauth.ts";

export async function handleRequest(request: Request): Promise<Response> {
  const corsHeaders = gmailCorsHeaders(request);
  const json = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: corsHeaders });
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return json({ error: "Unauthorized" }, 401);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
    const redirectUri = Deno.env.get("GOOGLE_REDIRECT_URI");
    if (!supabaseUrl || !anonKey || !clientId || !redirectUri) {
      throw new Error("OAuth configuration is incomplete");
    }

    const supabase = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return json({ error: "Unauthorized" }, 401);

    const verifier = generateCodeVerifier();
    const state = await createOAuthState({
      user_id: data.user.id,
      code_verifier: verifier,
      exp: Date.now() + 10 * 60 * 1000,
      frontend_origin: corsHeaders.get("Access-Control-Allow-Origin") ??
        undefined,
    });
    const challenge = await generateCodeChallenge(verifier);
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      access_type: "offline",
      prompt: "consent",
      scope: [
        "https://www.googleapis.com/auth/gmail.send",
        "https://www.googleapis.com/auth/userinfo.email",
      ].join(" "),
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    return json({
      url: "https://accounts.google.com/o/oauth2/v2/auth?" + params.toString(),
    });
  } catch (error) {
    console.error("gmail-oauth-start failed", error);
    return json({ error: "Could not start Gmail authorization" }, 500);
  }
}

if (import.meta.main) Deno.serve(handleRequest);
