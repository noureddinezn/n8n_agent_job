import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  decryptToken,
  GmailAuthorizationRequired,
  gmailSendPermissionMessage,
  gmailSendScope,
  refreshGmailAccessToken,
} from "../_shared/gmail-oauth.ts";

const encoder = new TextEncoder();
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error("Missing " + name);
  return value;
}
function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function encodeHeader(value: string): string {
  return /[^\x20-\x7e]/.test(value) ? "=?UTF-8?B?" + btoa(unescape(encodeURIComponent(value))) + "?=" : value;
}
function encodeBody(value: string): string {
  return btoa(unescape(encodeURIComponent(value))).match(/.{1,76}/g)?.join("\r\n") ?? "";
}
function mimeMessage(input: { from: string; to: string; subject: string; text: string; html?: string }): string {
  const boundary = "alt_" + crypto.randomUUID().replaceAll("-", "");
  const headers = [
    "From: " + input.from,
    "To: " + input.to.replace(/[\r\n]/g, ""),
    "Date: " + new Date().toUTCString().replace(/GMT$/, "+0000"),
    "Subject: " + encodeHeader(input.subject.replace(/[\r\n]/g, " ")),
    "MIME-Version: 1.0",
    input.html ? 'Content-Type: multipart/alternative; boundary="' + boundary + '"' : "Content-Type: text/plain; charset=UTF-8",
  ];
  if (!input.html) headers.push("Content-Transfer-Encoding: base64");
  const body = input.html
    ? "--" + boundary + "\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + encodeBody(input.text) +
      "\r\n--" + boundary + "\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + encodeBody(input.html) +
      "\r\n--" + boundary + "--"
    : encodeBody(input.text);
  return base64Url(encoder.encode(headers.join("\r\n") + "\r\n\r\n" + body));
}

export async function handleRequest(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!serviceKey || request.headers.get("Authorization") !== "Bearer " + serviceKey) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }
  try {
    const body = await request.json();
    const { user_id, to, subject, text, html } = body ?? {};
    if (typeof user_id !== "string" || typeof to !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) ||
      typeof subject !== "string" || !subject.trim() || /[\r\n]/.test(subject) ||
      typeof text !== "string" || !text.trim() || (html !== undefined && typeof html !== "string")) {
      return json({ ok: false, error: "invalid_request" }, 400);
    }
    const admin = createClient(required("SUPABASE_URL"), serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: account, error: lookupError } = await admin.from("user_email_accounts")
      .select("id,user_id,email_address,status,scopes,access_token_enc,refresh_token_enc,token_expires_at")
      .eq("user_id", user_id).eq("provider", "gmail").maybeSingle();
    if (lookupError) throw lookupError;
    if (!account || account.status !== "connected") {
      return json({ ok: false, error: "gmail_not_connected", code: "gmail_not_connected" }, 409);
    }
    if (!account.scopes?.includes(gmailSendScope)) {
      const { error } = await admin.from("user_email_accounts").update({
        status: "error", last_error: gmailSendPermissionMessage,
      }).eq("id", account.id);
      if (error) throw error;
      return json({ ok: false, error: "gmail_authorization_required", message: gmailSendPermissionMessage }, 409);
    }
    const expiresAt = account.token_expires_at ? Date.parse(account.token_expires_at) : 0;
    const accessToken = expiresAt <= Date.now() + 120_000
      ? await refreshGmailAccessToken(admin, account)
      : await decryptToken(account.access_token_enc);
    const raw = mimeMessage({ from: account.email_address.replace(/[\r\n]/g, ""), to, subject, text, html });
    const sent = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST", headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    });
    const result = await sent.json();
    if (!sent.ok) {
      const missingScope = sent.status === 403 &&
        /ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficientPermissions|insufficient authentication scopes/i.test(JSON.stringify(result));
      const revoked = sent.status === 401 || (sent.status === 403 && /invalid|revoked|expired|credential/i.test(JSON.stringify(result)));
      const status = revoked && !missingScope ? (sent.status === 401 ? "expired" : "revoked") : "error";
      const message = missingScope ? gmailSendPermissionMessage : String(result.error?.message || "Gmail API request failed").slice(0, 500);
      await admin.from("user_email_accounts").update({ status, last_error: message, updated_at: new Date().toISOString() }).eq("id", account.id);
      const reauthorize = missingScope || revoked;
      return json({ ok: false, error: reauthorize ? "gmail_authorization_required" : "gmail_send_failed", status: sent.status, message }, reauthorize ? 409 : sent.status);
    }
    return json({ ok: true, id: result.id, threadId: result.threadId, from: account.email_address });
  } catch (error) {
    if (error instanceof GmailAuthorizationRequired) {
      return json({ ok: false, error: "gmail_authorization_required", message: error.message }, 409);
    }
    console.error("gmail-send failed", error);
    return json({ ok: false, error: error instanceof Error ? error.message : "internal_error" }, 500);
  }
}

if (import.meta.main) Deno.serve(handleRequest);
