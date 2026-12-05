import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const base64UrlEncode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_")
    .replace(/=+$/g, "");
const base64UrlDecode = (value: string) => {
  const binary = atob(
    value.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - value.length % 4) % 4),
  );
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
};

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

async function encryptionKey(): Promise<CryptoKey> {
  const raw = requiredEnv("GMAIL_TOKEN_ENCRYPTION_KEY");
  const bytes = /^[0-9a-f]{64}$/i.test(raw)
    ? Uint8Array.from(raw.match(/.{2}/g)!, (part) => Number.parseInt(part, 16))
    : Uint8Array.from(atob(raw), (part) => part.charCodeAt(0));
  if (bytes.length !== 32) {
    throw new Error("GMAIL_TOKEN_ENCRYPTION_KEY must encode 32 bytes");
  }
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function encryptToken(plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await encryptionKey(),
    encoder.encode(plaintext),
  );
  const packed = new Uint8Array(iv.length + encrypted.byteLength);
  packed.set(iv);
  packed.set(new Uint8Array(encrypted), iv.length);
  return base64UrlEncode(packed);
}

export async function decryptToken(ciphertext: string): Promise<string> {
  const packed = base64UrlDecode(ciphertext);
  if (packed.length < 29) throw new Error("Invalid encrypted token");
  const clear = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: packed.slice(0, 12) },
    await encryptionKey(),
    packed.slice(12),
  );
  return decoder.decode(clear);
}

export interface OAuthStatePayload {
  user_id: string;
  code_verifier: string;
  exp: number;
  frontend_origin?: string;
}

export function gmailFrontendOrigin(origin?: string | null): string | null {
  const configured = Deno.env.get("FRONTEND_URL")?.trim();
  if (!configured) return null;
  try {
    const frontend = new URL(configured);
    if (frontend.protocol !== "http:" && frontend.protocol !== "https:") {
      return null;
    }
    if (!origin || origin === frontend.origin) return frontend.origin;
    if (
      frontend.hostname !== "localhost" && frontend.hostname !== "127.0.0.1"
    ) return null;
    frontend.hostname = frontend.hostname === "localhost"
      ? "127.0.0.1"
      : "localhost";
    return origin === frontend.origin ? origin : null;
  } catch {
    return null;
  }
}

export function gmailCorsHeaders(request: Request): Headers {
  const headers = new Headers({
    "Access-Control-Allow-Headers":
      "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Cache-Control": "no-store",
  });
  const origin = gmailFrontendOrigin(request.headers.get("Origin"));
  if (origin) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}

async function hmacKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(requiredEnv("GMAIL_OAUTH_STATE_SECRET")),
    {
      name: "HMAC",
      hash: "SHA-256",
    },
    false,
    ["sign", "verify"],
  );
}

export async function createOAuthState(
  payload: OAuthStatePayload,
): Promise<string> {
  const encoded = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", await hmacKey(), encoder.encode(encoded)),
  );
  return encoded + "." + base64UrlEncode(signature);
}

export async function verifyOAuthState(
  state: string,
): Promise<OAuthStatePayload> {
  const parts = state.split(".");
  if (parts.length !== 2) throw new Error("Invalid OAuth state");
  const valid = await crypto.subtle.verify(
    "HMAC",
    await hmacKey(),
    base64UrlDecode(parts[1]),
    encoder.encode(parts[0]),
  );
  if (!valid) throw new Error("Invalid OAuth state signature");
  const payload = JSON.parse(
    decoder.decode(base64UrlDecode(parts[0])),
  ) as OAuthStatePayload;
  if (
    !payload.user_id || !payload.code_verifier ||
    !Number.isFinite(payload.exp) || payload.exp <= Date.now()
  ) {
    throw new Error("Expired or incomplete OAuth state");
  }
  return payload;
}

export function generateCodeVerifier(): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(32)));
}

export async function generateCodeChallenge(verifier: string): Promise<string> {
  return base64UrlEncode(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(verifier)),
    ),
  );
}

export const gmailSendScope = "https://www.googleapis.com/auth/gmail.send";
export const gmailSendPermissionMessage =
  "Reconnect Gmail and allow the permission to send email on your behalf.";

export class GmailAuthorizationRequired extends Error {}

export async function refreshGmailAccessToken(
  supabaseAdmin: SupabaseClient,
  accountRow: { id: string; refresh_token_enc: string },
): Promise<string> {
  const refreshToken = await decryptToken(accountRow.refresh_token_enc);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: requiredEnv("GOOGLE_CLIENT_ID"),
      client_secret: requiredEnv("GOOGLE_CLIENT_SECRET"),
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const result = await response.json();
  if (!response.ok || typeof result.access_token !== "string") {
    const revoked = result.error === "invalid_grant";
    const status = revoked ? "revoked" : "error";
    const message = String(
      result.error_description || result.error || "Google token refresh failed",
    ).slice(0, 500);
    await supabaseAdmin.from("user_email_accounts").update({
      status,
      last_error: message,
    })
      .eq("id", accountRow.id);
    if (revoked) throw new GmailAuthorizationRequired(message);
    throw new Error(message);
  }
  const scopes = typeof result.scope === "string"
    ? result.scope.split(/\s+/).filter(Boolean)
    : undefined;
  if (scopes && !scopes.includes(gmailSendScope)) {
    await supabaseAdmin.from("user_email_accounts").update({
      status: "error",
      scopes,
      last_error: gmailSendPermissionMessage,
    }).eq("id", accountRow.id);
    throw new GmailAuthorizationRequired(gmailSendPermissionMessage);
  }
  const expiresAt = new Date(
    Date.now() + Number(result.expires_in || 3600) * 1000,
  ).toISOString();
  const { error } = await supabaseAdmin.from("user_email_accounts").update({
    access_token_enc: await encryptToken(result.access_token),
    status: "connected",
    ...(scopes ? { scopes } : {}),
    token_expires_at: expiresAt,
    last_error: null,
    updated_at: new Date().toISOString(),
  }).eq("id", accountRow.id);
  if (error) throw error;
  return result.access_token;
}
