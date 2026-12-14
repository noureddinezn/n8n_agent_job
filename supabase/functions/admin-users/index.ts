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
  const users = data.slice(0, limit);
  if (users.length && params.get("stats") === "true") {
    const { data: stats, error } = await admin.rpc("admin_user_stats", {
      p_ids: users.map(({ id }) => id),
    });
    if (error) throw new Error("Admin user stats unavailable");
    for (const user of users) Object.assign(user, stats?.[user.id]);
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
    users,
    next_offset: data.length > limit ? offset + limit : null,
    summary,
  });
}

function quotaFields(body: Record<string, unknown>) {
  const changes: Record<string, number> = {};
  for (const field of ["admin_email_cap", "daily_search_limit"]) {
    if (!Object.hasOwn(body, field)) continue;
    const value = body[field];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 50) return null;
    changes[field] = value;
  }
  return changes;
}

async function createUser(admin: SupabaseClient, req: Request, json: Json): Promise<Response> {
  const body = record(await req.json().catch(() => null));
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const name = typeof body?.full_name === "string" ? body.full_name.trim() : "";
  const password = body?.password;
  const quotas = body && quotaFields(body);
  if (!quotas || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
    !name || name.length > 200 || name.includes("\0") ||
    typeof password !== "string" || password.length < 12 || password.length > 72) {
    return json({ ok: false, error: "invalid_new_user" }, 400);
  }
  const { data, error } = await admin.auth.admin.createUser({
    email, password, email_confirm: body?.verified_email === true, user_metadata: { full_name: name },
  });
  if (error || !data.user) {
    return json({ ok: false, error: error?.code === "email_exists" ? "user_already_exists" : "user_create_failed" }, 422);
  }
  const id = data.user.id;
  const result = await admin.from("profiles").upsert({
    id, email, full_name: name, account_status: "pending_approval", ...quotas,
  }).select(publicFields).single();
  if (result.error) {
    const rollback = await admin.auth.admin.deleteUser(id, false);
    console.error("Admin create profile failed", result.error.code, rollback.error?.code ?? "rolled_back");
    return json({ ok: false, error: rollback.error ? "user_setup_incomplete" : "user_create_failed" }, 502);
  }
  return json({ ok: true, user: result.data }, 201);
}

async function getDetails(admin: SupabaseClient, supplied: string, json: Json): Promise<Response> {
  const id = targetId(supplied);
  if (!id) return json({ ok: false, error: "invalid_user_id" }, 400);
  const { data, error } = await admin.rpc("admin_user_details", { p_id: id });
  if (error) throw new Error("Admin user details unavailable");
  return data ? json({ ok: true, details: data }) : json({ ok: false, error: "user_not_found" }, 404);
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
  const quotas = quotaFields(body);
  if (!quotas) return json({ ok: false, error: "invalid_profile_field" }, 400);
  const changes: Record<string, string | number | null> = { ...quotas };
  for (const [field, value] of Object.entries(body)) {
    if (field === "id" || field === "user_id" || Object.hasOwn(quotas, field)) continue;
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

  // Legacy callers can still delete accounts without an uploaded CV or avatar.
  if (body?.remove_uploads === true) {
    const { data: target, error: lookupError } = await admin.from("profiles").select("id").eq("id", id).maybeSingle();
    if (lookupError) return json({ ok: false, error: "user_delete_failed" }, 502);
    if (!target) return json({ ok: false, error: "user_not_found" }, 404);
    const uploads = [["candidate-cvs", `${id}/cv.pdf`], ["profile-avatars", `${id}/avatar`]];
    const removed = await Promise.all(uploads.map(([bucket, path]) => admin.storage.from(bucket).remove([path])));
    if (removed.some(({ error }) => error)) return json({ ok: false, error: "user_upload_delete_failed" }, 502);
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
    if (frontend.protocol === "https:" && ["reachstack.store", "www.reachstack.store"].includes(frontend.hostname) &&
      (requestOrigin === "https://reachstack.store" || requestOrigin === "https://www.reachstack.store")) return requestOrigin;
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
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Cache-Control": "no-store",
  };
  const json: Json = (body, status = 200) =>
    Response.json(body, { headers, status });
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }
  if (!["GET", "POST", "PATCH", "DELETE"].includes(req.method)) {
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
    if (req.method === "GET") {
      const id = params.get("user_id");
      return id === null ? await listUsers(admin, params, json) : await getDetails(admin, id, json);
    }
    if (req.method === "POST") return await createUser(admin, req, json);
    if (req.method === "PATCH") {
      return await updateUser(admin, caller.id.toLowerCase(), req, json);
    }
    return await deleteUser(admin, caller.id.toLowerCase(), req, params, json);
  } catch {
    return json({ ok: false, error: "admin_request_failed" }, 502);
  }
}

if (import.meta.main) Deno.serve(handleRequest);
