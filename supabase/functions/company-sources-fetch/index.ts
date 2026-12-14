import { discoverCompanies } from "../_shared/company-discovery.ts";

function text(value: unknown, limit: number) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

export async function handleRequest(req: Request): Promise<Response> {
  const authorization = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (
    !authorization ||
    req.headers.get("Authorization") !== "Bearer " + authorization
  ) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  if (req.method !== "POST") {
    return Response.json({ ok: false, error: "method_not_allowed" }, {
      status: 405,
      headers: { Allow: "POST" },
    });
  }
  const input = await req.json().catch(() => null);
  const query = text(input?.query, 160);
  const limit = input?.limit ?? 20;
  if (!query || !Number.isInteger(limit) || limit < 1 || limit > 20) {
    return Response.json({ ok: false, error: "invalid_request" }, {
      status: 400,
    });
  }
  const key = Deno.env.get("SERPER_API_KEY")?.trim();
  if (!key) {
    return Response.json({
      ok: false,
      error: "not_configured",
      places_found: 0,
      body: [],
    });
  }

  try {
    return Response.json({
      ok: true,
      ...await discoverCompanies(query, limit, key),
    });
  } catch {
    return Response.json({
      ok: false,
      error: "maps_unavailable",
      places_found: 0,
      body: [],
    }, { status: 502 });
  }
}

if (import.meta.main) Deno.serve(handleRequest);
