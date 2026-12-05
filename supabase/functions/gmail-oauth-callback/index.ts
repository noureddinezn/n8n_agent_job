import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  encryptToken,
  gmailFrontendOrigin,
  gmailSendPermissionMessage,
  gmailSendScope,
  verifyOAuthState,
} from "../_shared/gmail-oauth.ts";

function redirect(status: string, origin?: string, reason?: string): Response {
  const base = gmailFrontendOrigin(origin) ?? gmailFrontendOrigin();
  if (!base) {
    return new Response("Gmail authorization is unavailable.", { status: 500 });
  }
  const url = new URL("/dashboard", base);
  url.searchParams.set("gmail", status);
  if (reason) url.searchParams.set("reason", reason.slice(0, 180));
  return Response.redirect(url, 302);
}

export async function handleRequest(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const oauthError = params.get("error");
  let origin: string | undefined;
  try {
    const code = params.get("code");
    const state = params.get("state");
    if (!state) throw new Error("Missing OAuth state");
    const payload = await verifyOAuthState(state);
    origin = payload.frontend_origin;
    if (oauthError) {
      return redirect(
        "error",
        origin,
        "Google authorization was cancelled or denied.",
      );
    }
    if (!code) throw new Error("Missing OAuth code");
    const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
    const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");
    const redirectUri = Deno.env.get("GOOGLE_REDIRECT_URI");
    if (!clientId || !clientSecret || !redirectUri) {
      throw new Error("Google OAuth configuration is incomplete");
    }
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: payload.code_verifier,
      }),
    });
    const tokens = await tokenResponse.json();
    if (
      !tokenResponse.ok || typeof tokens.access_token !== "string"
    ) {
      throw new Error(
        String(
          tokens.error_description || tokens.error ||
            "Google did not return required tokens",
        ),
      );
    }
    const scopes = String(tokens.scope ?? "").split(/\s+/).filter(Boolean);
    if (!scopes.includes(gmailSendScope)) {
      return redirect("error", origin, gmailSendPermissionMessage);
    }
    if (typeof tokens.refresh_token !== "string") {
      throw new Error("Google did not return a refresh token");
    }
    const userInfoResponse = await fetch(
      "https://www.googleapis.com/oauth2/v2/userinfo",
      {
        headers: { Authorization: "Bearer " + tokens.access_token },
      },
    );
    const userInfo = await userInfoResponse.json();
    if (!userInfoResponse.ok || typeof userInfo.email !== "string") {
      throw new Error("Could not fetch the Gmail address");
    }
    const supabaseUrl = Deno.env.get("SUPABASE_URL"),
      serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) {
      throw new Error("Supabase service configuration is incomplete");
    }
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await admin.from("user_email_accounts").upsert({
      user_id: payload.user_id,
      provider: "gmail",
      email_address: userInfo.email.toLowerCase(),
      status: "connected",
      scopes,
      access_token_enc: await encryptToken(tokens.access_token),
      refresh_token_enc: await encryptToken(tokens.refresh_token),
      token_expires_at: new Date(
        Date.now() + Number(tokens.expires_in || 3600) * 1000,
      ).toISOString(),
      last_error: null,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id,provider,email_address" });
    if (error) throw error;
    return redirect("connected", origin);
  } catch (error) {
    console.error("gmail-oauth-callback failed", error);
    return redirect(
      "error",
      origin,
      "Could not connect Gmail. Please try again.",
    );
  }
}

if (import.meta.main) Deno.serve(handleRequest);
