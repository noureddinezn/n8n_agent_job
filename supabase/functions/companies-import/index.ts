import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const maxRows = 500;
const fields = {
  name: 500,
  email: 254,
  website: 2048,
  city: 200,
  country: 200,
  industry: 200,
  notes: 4000,
} as const;

interface CompanyInsert {
  name: string;
  email: string;
  website: string | null;
  city: string | null;
  location: string | null;
  industry: string | null;
}

function normalizeWebsite(value: string): string | null {
  if (!value) return null;
  if (/\s|\\/.test(value)) {
    throw new Error("Website must be a valid HTTP or HTTPS URL.");
  }
  const input = /^https?:\/\//i.test(value) ? value : "https://" + value;
  try {
    const url = new URL(input);
    if (!url.hostname.includes(".") || url.username || url.password) {
      throw new Error();
    }
    return url.href;
  } catch {
    throw new Error("Website must be a valid HTTP or HTTPS URL.");
  }
}

function normalizeRow(value: unknown): CompanyInsert {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Row must be an object.");
  }
  const row = value as Record<string, unknown>;
  function read(field: keyof typeof fields): string {
    const raw = row[field];
    if (raw == null) return "";
    if (typeof raw !== "string") throw new Error(field + " must be text.");
    const trimmed = raw.trim();
    if (trimmed.length > fields[field] || trimmed.includes("\0")) {
      throw new Error(
        field + " contains invalid characters or exceeds " + fields[field] +
          " characters.",
      );
    }
    return trimmed;
  }

  const name = read("name");
  if (!name) throw new Error("Company name is required.");
  const email = read("email").toLowerCase();
  if (!email) {
    throw new Error("Email is required by the shared companies table.");
  }
  if (
    !/^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/
      .test(email) ||
    email.split("@")[0].length > 64 || /(^\.|\.\.|\.@)/.test(email)
  ) {
    throw new Error("Email format is invalid.");
  }
  const city = read("city");
  const country = read("country");
  // Uploaded notes are outside the shared companies schema.
  read("notes");

  return {
    name,
    email,
    website: normalizeWebsite(read("website")),
    city: city || null,
    location: [city, country].filter(Boolean).join(", ") || null,
    industry: read("industry") || null,
  };
}

export async function handleRequest(req: Request): Promise<Response> {
  const headers = {
    "Access-Control-Allow-Origin": Deno.env.get("FRONTEND_URL")?.trim() || "*",
    "Access-Control-Allow-Headers":
      "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
  };
  const json = (body: unknown, status = 200) =>
    Response.json(body, { status, headers });
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }
  if (req.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405);
  }

  const match = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i);
  if (!match) return json({ ok: false, error: "unauthorized" }, 401);
  const token = match[1];
  const url = Deno.env.get("SUPABASE_URL");
  const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !publicKey || !serviceKey) {
    return json({ ok: false, error: "import_unavailable" }, 500);
  }
  if (token === publicKey || token === serviceKey) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }

  const clientOptions = {
    auth: { persistSession: false, autoRefreshToken: false },
  };
  try {
    const client = createClient(url, publicKey, clientOptions);
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user?.id || data.user.role !== "authenticated") {
      return json({ ok: false, error: "unauthorized" }, 401);
    }
  } catch {
    return json({ ok: false, error: "unauthorized" }, 401);
  }

  const body = await req.json().catch(() => null);
  const rows: unknown = body?.rows;
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > maxRows) {
    return json({
      ok: false,
      error: "invalid_rows",
      message: "Send between 1 and 500 company rows.",
    }, 400);
  }

  const companies: CompanyInsert[] = [];
  const errors: { row: number; reason: string }[] = [];
  const emails = new Set<string>();
  const namesAndCities = new Set<string>();

  for (const [index, value] of rows.entries()) {
    try {
      const company = normalizeRow(value);
      const nameAndCity = JSON.stringify(
        [company.name, company.city].map((part) =>
          part?.normalize("NFKC").toLowerCase().replace(/\s+/g, " ")
        ),
      );
      if (
        emails.has(company.email) ||
        (company.city && namesAndCities.has(nameAndCity))
      ) continue;
      emails.add(company.email);
      if (company.city) namesAndCities.add(nameAndCity);
      companies.push(company);
    } catch (error) {
      errors.push({
        row: index + 1,
        reason: error instanceof Error ? error.message : "Invalid company row.",
      });
    }
  }

  let imported = 0;
  if (companies.length > 0) {
    try {
      const admin = createClient(url, serviceKey, clientOptions);
      const { data, error } = await admin.rpc("import_companies", {
        p_rows: companies,
      });
      if (
        error || !Number.isInteger(data) || data < 0 || data > companies.length
      ) {
        return json({ ok: false, error: "import_failed" }, 502);
      }
      imported = data;
    } catch {
      return json({ ok: false, error: "import_failed" }, 502);
    }
  }
  return json({
    ok: true,
    received: rows.length,
    imported,
    skipped: rows.length - imported,
    errors,
  });
}

if (import.meta.main) Deno.serve(handleRequest);
