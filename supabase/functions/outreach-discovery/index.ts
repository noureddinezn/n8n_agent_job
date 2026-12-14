import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { readCareerSite } from "../_shared/career-page.ts";
import { discoverCompanies } from "../_shared/company-discovery.ts";
import { findLinkedInCompany } from "../_shared/company-linkedin.ts";
import { gmailCorsHeaders } from "../_shared/gmail-oauth.ts";

const contacted = new Set(["sent", "applied", "replied"]);

function normalizedCompany(name: string) {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(
      / (?:gmbh|sarl|sas|ltd|limited|inc|llc|ag|corp|corporation|plc|bv|sa)$/u,
      "",
    );
}
function normalizedWebsite(value: string | null) {
  try {
    return new URL(value ?? "").hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

const clientOptions = {
  auth: { persistSession: false, autoRefreshToken: false },
};

export async function handleRequest(req: Request): Promise<Response> {
  const cors = gmailCorsHeaders(req);
  const json = (result: unknown, status = 200) =>
    Response.json(result, { status, headers: cors });
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: cors, status: 204 });
  }
  if (req.method !== "POST") {
    cors.set("Allow", "POST, OPTIONS");
    return json({ error: "method_not_allowed" }, 405);
  }
  const token = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return json({ error: "unauthorized" }, 401);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const searchKey = Deno.env.get("SERPER_API_KEY")?.trim();
  if (!url || !anonKey || !serviceKey || !searchKey) {
    return json({ error: "discovery_unavailable" }, 503);
  }
  if (token === anonKey || token === serviceKey) {
    return json({ error: "unauthorized" }, 401);
  }

  try {
    const auth = createClient(url, anonKey, clientOptions);
    const { data, error: authError } = await auth.auth.getUser(token);
    if (
      authError || data.user?.role !== "authenticated" || data.user.is_anonymous
    ) {
      return json({ error: "unauthorized" }, 401);
    }
    const input = await req.json().catch(() => null);
    const query = typeof input?.query === "string" ? input.query.trim() : "";
    if (!query || query.length > 160 || /[\u0000-\u001f\u007f]/.test(query)) {
      return json({ error: "invalid_query" }, 400);
    }

    const admin = createClient(url, serviceKey, clientOptions);
    const { data: remaining, error } = await admin.rpc(
      "claim_outreach_discovery",
      {
        p_user_id: data.user.id,
      },
    );
    if (error || !Number.isInteger(remaining)) {
      return json({ error: "discovery_unavailable" }, 503);
    }
    if (remaining === -2) return json({ error: "account_not_approved" }, 403);
    if (remaining === -1) return json({ error: "daily_search_limit" }, 429);

    if (input?.action === "linkedin_company") {
      return json({
        linkedin_url: await findLinkedInCompany(
          query,
          input.website,
          searchKey,
        ),
      });
    }

    const searched = await discoverCompanies(
      query,
      20,
      searchKey,
      true,
      readCareerSite,
    );
    const excludedEmails = new Set<string>();
    const excludedCompanies = new Set<string>();
    const excludedSites = new Set<string>();
    if (searched.body.length || searched.application_places.length) {
      const pageSize = 500;
      for (let offset = 0;; offset += pageSize) {
        const { data: prior, error: historyError } = await admin
          .from("job_applications")
          .select("recruiter_email,company_name,company_website,status")
          .eq("user_id", data.user.id)
          .order("id")
          .range(offset, offset + pageSize - 1);
        if (historyError || !prior) {
          return json({ error: "discovery_unavailable" }, 503);
        }
        for (const row of prior) {
          if (row.recruiter_email) {
            excludedEmails.add(row.recruiter_email.trim().toLowerCase());
          }
          if (!contacted.has(row.status)) continue;
          const name = normalizedCompany(row.company_name ?? "");
          const host = normalizedWebsite(row.company_website);
          if (name) excludedCompanies.add(name);
          if (host) excludedSites.add(host);
        }
        if (prior.length < pageSize) break;
      }
    }
    const result = searched;
    const usedCompanies = new Set<string>();
    const usedSites = new Set<string>();
    return json({
      places_found: result.places_found,
      enrichment_failures: result.enrichment_failures,
      company_domains: result.company_domains,
      direct_domains_read: result.direct_domains_read,
      direct_pages_read: result.direct_pages_read,
      direct_only_inboxes: result.direct_only_inboxes,
      remaining_searches: remaining,
      rows: result.body.flatMap((place) => {
        const name = normalizedCompany(place.title);
        const host = normalizedWebsite(place.website);
        if (
          excludedCompanies.has(name) || excludedSites.has(host) ||
          usedCompanies.has(name) || usedSites.has(host)
        ) return [];
        const contact = place.contact_evidence.find(({ email }) =>
          !excludedEmails.has(email)
        );
        if (contact) {
          excludedEmails.add(contact.email);
          if (name) usedCompanies.add(name);
          if (host) usedSites.add(host);
        }
        return contact
          ? [{
            name: place.title,
            email: contact.email,
            website: place.website,
            location: place.address,
            industry: place.categoryName,
            source_url: contact.source_url,
            ...(contact.application_evidence
              ? { application_evidence: contact.application_evidence }
              : {}),
          }]
          : [];
      }),
      application_rows: result.application_places.flatMap((place) => {
        const name = normalizedCompany(place.title);
        const host = normalizedWebsite(place.website);
        if (
          excludedCompanies.has(name) || excludedSites.has(host) ||
          usedCompanies.has(name) || usedSites.has(host)
        ) return [];
        if (name) usedCompanies.add(name);
        if (host) usedSites.add(host);
        return [{
          name: place.title,
          website: place.website,
          location: place.address,
          application_url: place.application_url,
        }];
      }),
    });
  } catch {
    return json({ error: "discovery_unavailable" }, 502);
  }
}

if (import.meta.main) Deno.serve(handleRequest);
