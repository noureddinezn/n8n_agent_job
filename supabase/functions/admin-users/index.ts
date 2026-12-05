import {
  createClient,
  type SupabaseClient,
} from "https://esm.sh/@supabase/supabase-js@2";

const accountStatuses = ["pending_approval", "active", "unpaid", "suspended"];
const managedFields = new Map([
  ["role", ["user", "admin"]],
  ["account_status", accountStatuses],
  ["plan", ["free", "pro", "enterprise"]],
]);
const editableFields = new Map([
  ["full_name", 200],
  ["phone", 50],
  ["job_title", 120],
  ["user_description", 4000],
  ["preferred_language", 100],
]);
const publicFields =
  "id,email,full_name,role,account_status,plan,created_at,is_active,agent_activation_pending";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function targetId(value: unknown): string | null {
  return typeof value === "string" && uuid.test(value)
    ? value.toLowerCase()
    : null;
}

async function canManageUsers(
  admin: SupabaseClient,
  caller: { id: string; email?: string; email_confirmed_at?: string },
): Promise<boolean> {
  const { data: profile, error } = await admin.from("profiles")
    .select("role,account_status").eq("id", caller.id).maybeSingle();
  if (error) throw new Error("Profile lookup failed");
  if (profile?.account_status !== "active") return false;
  if (profile.role === "admin") return true;

  const bootstrapEmails = (Deno.env.get("ADMIN_EMAILS") ?? "").split(",").map(
    (email) => email.trim().toLowerCase(),
  );
  const email = caller.email?.trim().toLowerCase();
  if (
    !email || !caller.email_confirmed_at || !bootstrapEmails.includes(email)
  ) return false;

  const { data: existing, error: lookupError } = await admin.from("profiles")
    .select("id").eq("role", "admin").limit(1);
  if (lookupError) throw new Error("Admin bootstrap lookup failed");
  return existing.length === 0;
}

type Json = (body: unknown, status?: number) => Response;

async function listUsers(
  admin: SupabaseClient,
  params: URLSearchParams,
  json: Json,
): Promise<Response> {
  const search = params.get("search")?.trim() ?? "";
  const status = params.get("status");
  const limit = Number(params.get("limit") ?? 50);
  const offset = Number(params.get("offset") ?? 0);
  if (
    search.length > 200 ||
    (status !== null && !accountStatuses.includes(status)) ||
    !Number.isInteger(limit) || limit < 1 || limit > 100 ||
    !Number.isInteger(offset) || offset < 0 || offset > 2_147_483_647 - limit
  ) {
    return json({ ok: false, error: "invalid_filters" }, 400);
  }

  const { data, error } = await admin.rpc("admin_list_users", {
    p_search: search,
    p_status: status,
    p_limit: limit + 1,
    p_offset: offset,
  });
  if (error || !Array.isArray(data)) {
    throw new Error("Admin list lookup failed");
  }
  let summary;
  if (params.get("summary") === "true") {
    const counts = await Promise.all(accountStatuses.map(async (value) => {
      const result = await admin.from("profiles").select("id", {
        count: "exact",
        head: true,
      })
        .eq("account_status", value);
      if (result.error || result.count === null) {
        throw new Error("Admin count lookup failed");
      }
      return [value, result.count] as const;
    }));
    summary = {
      total: counts.reduce((sum, [, count]) => sum + count, 0),
      ...Object.fromEntries(counts),
    };
  }
  return json({
    ok: true,
    users: data.slice(0, limit),
    next_offset: data.length > limit ? offset + limit : null,
    summary,
  });
}

async function updateUser(
  admin: SupabaseClient,
  callerId: string,
  req: Request,
  json: Json,
): Promise<Response> {
  const body = record(await req.json().catch(() => null));
  const id = targetId(body?.id ?? body?.user_id);
  if (!id || !body) return json({ ok: false, error: "invalid_user_id" }, 400);
  const changes: Record<string, string | null> = {};
  for (const [field, value] of Object.entries(body)) {
    if (field === "id" || field === "user_id") continue;
    const allowed = managedFields.get(field);
    const maxLength = editableFields.get(field);
    if (allowed && typeof value === "string" && allowed.includes(value)) {
      changes[field] = value;
    } else if (
      maxLength !== undefined && (value === null ||
        (typeof value === "string" && value.trim().length <= maxLength &&
          !value.includes("\0")))
    ) {
      changes[field] = typeof value === "string" ? value.trim() || null : null;
    } else {
      return json({ ok: false, error: "invalid_profile_field" }, 400);
    }
  }
  if (!Object.keys(changes).length) {
    return json({ ok: false, error: "no_profile_changes" }, 400);
  }
  if (
    id === callerId && (changes.role === "user" ||
      (changes.account_status !== undefined &&
        changes.account_status !== "active"))
  ) {
    return json({ ok: false, error: "cannot_restrict_own_admin_account" }, 400);
  }

  const { data, error } = await admin.from("profiles").update(changes).eq(
    "id",
    id,
  ).select(publicFields);
  if (error) throw new Error("Admin profile update failed");
  if (!data.length) return json({ ok: false, error: "user_not_found" }, 404);
  return json({ ok: true, user: data[0] });
}

async function deleteUser(
  admin: SupabaseClient,
  callerId: string,
  req: Request,
  params: URLSearchParams,
  json: Json,
): Promise<Response> {
  const body = record(await req.json().catch(() => null));
  const supplied = params.get("user_id") ?? body?.id ?? body?.user_id;
  const id = targetId(supplied);
  if (!id) return json({ ok: false, error: "invalid_user_id" }, 400);
  if (id === callerId) {
    return json({ ok: false, error: "cannot_delete_own_admin_account" }, 400);
  }

  const { error } = await admin.auth.admin.deleteUser(id, false);
  if (error?.status === 404) {
    return json({ ok: false, error: "user_not_found" }, 404);
  }
  if (error) return json({ ok: false, error: "user_delete_failed" }, 502);
  return json({ ok: true, user_id: id });
}

function allowedOrigin(requestOrigin: string | null): string {
  const configured = Deno.env.get("FRONTEND_URL")?.trim();
  if (!configured) return "*";
  try {
    const frontend = new URL(configured);
    if (
      frontend.hostname === "localhost" || frontend.hostname === "127.0.0.1"
    ) {
      const alternate = new URL(frontend.origin);
      alternate.hostname = frontend.hostname === "localhost"
        ? "127.0.0.1"
        : "localhost";
      if (requestOrigin === alternate.origin) return alternate.origin;
    }
    return frontend.origin;
  } catch {
    return configured;
  }
}

export async function handleRequest(req: Request): Promise<Response> {
  const headers = {
    "Access-Control-Allow-Origin": allowedOrigin(req.headers.get("Origin")),
    "Vary": "Origin",
    "Access-Control-Allow-Headers":
      "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "GET, PATCH, DELETE, OPTIONS",
    "Cache-Control": "no-store",
  };
  const json: Json = (body, status = 200) =>
    Response.json(body, { headers, status });
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }
  if (!["GET", "PATCH", "DELETE"].includes(req.method)) {
    return json({ ok: false, error: "method_not_allowed" }, 405);
  }

  const token = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return json({ ok: false, error: "unauthorized" }, 401);
  const url = Deno.env.get("SUPABASE_URL");
  const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !publicKey || !serviceKey) {
    return json({ ok: false, error: "admin_unavailable" }, 500);
  }
  if (token === publicKey || token === serviceKey) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }

  try {
    const options = {
      auth: { persistSession: false, autoRefreshToken: false },
    };
    const client = createClient(url, publicKey, options);
    const { data, error } = await client.auth.getUser(token);
    const caller = data.user;
    if (
      error || !caller?.id || caller.role !== "authenticated" ||
      caller.is_anonymous
    ) {
      return json({ ok: false, error: "unauthorized" }, 401);
    }
    const admin = createClient(url, serviceKey, options);
    if (!await canManageUsers(admin, caller)) {
      return json({ ok: false, error: "forbidden_admin_only" }, 403);
    }

    const params = new URL(req.url).searchParams;
    if (req.method === "GET") return await listUsers(admin, params, json);
    if (req.method === "PATCH") {
      return await updateUser(admin, caller.id.toLowerCase(), req, json);
    }
    return await deleteUser(admin, caller.id.toLowerCase(), req, params, json);
  } catch {
    return json({ ok: false, error: "admin_request_failed" }, 502);
  }
}

if (import.meta.main) Deno.serve(handleRequest);
