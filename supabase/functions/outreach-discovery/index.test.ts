import assert from "node:assert/strict";
import { handleRequest } from "./index.ts";

const env = {
  SUPABASE_URL: "https://db.example.invalid",
  SUPABASE_ANON_KEY: "fixture-anon",
  SUPABASE_SERVICE_ROLE_KEY: "fixture-service",
  SERPER_API_KEY: "fixture-search",
  FRONTEND_URL: "https://agent.example.invalid",
};
const applicantId = "00000000-0000-4000-8000-000000000007";

function test(
  label: string,
  run: (calls: string[]) => Promise<void>,
  { approved = true, remaining = 19, prior = [] }: {
    approved?: boolean;
    remaining?: number;
    prior?: Record<string, string>[];
  } = {},
) {
  Deno.test(label, async () => {
    const keys = Object.keys(env);
    const previous = keys.map((key) => Deno.env.get(key));
    const original = globalThis.fetch;
    const calls: string[] = [];
    try {
      for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
      globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        calls.push(url.pathname);
        if (url.pathname === "/auth/v1/user") {
          assert.equal(
            new Headers(init?.headers).get("authorization"),
            "Bearer fixture-user",
          );
          return Response.json({ id: applicantId, role: "authenticated" });
        }
        if (url.pathname === "/rest/v1/rpc/claim_outreach_discovery") {
          assert.equal(
            new Headers(init?.headers).get("authorization"),
            "Bearer fixture-service",
          );
          assert.deepEqual(JSON.parse(String(init?.body)), {
            p_user_id: applicantId,
          });
          return Response.json(approved ? remaining : -2);
        }
        if (url.pathname === "/rest/v1/job_applications") {
          assert.equal(url.searchParams.get("user_id"), "eq." + applicantId);
          return Response.json(prior);
        }
        assert.equal(url.hostname, "google.serper.dev");
        if (url.pathname === "/maps") {
          assert.equal(JSON.parse(String(init?.body)).q, "Agences web Rabat");
          return Response.json({
            places: [
              {
                title: "Ensemble",
                address: "Rabat",
                type: "Digital agency",
                website: "https://ensemble.example",
              },
              { title: "Other business", website: "https://other.example" },
            ],
          });
        }
        if (url.pathname === "/search") {
          const query = JSON.parse(String(init?.body)).q;
          if (query.includes("inurl:careers")) {
            assert.match(query, /^site:other\.example /);
            return Response.json({
              organic: [
                {
                  link: "https://other.example/fr/recrutement",
                  snippet:
                    "Candidatures à recrutement@other.example ou contact@other.example",
                },
                {
                  link: "https://fake.example/careers",
                  snippet: "hr@other.example",
                },
                {
                  link: "https://other.example/jobs",
                  snippet: "alice@other.example recrutement@different.example",
                },
              ],
            });
          }
          return Response.json({
            organic: query.includes("ensemble.example")
              ? [
                {
                  link: "https://ensemble.example/careers",
                  snippet: "jobs@ensemble.example contact@ensemble.example",
                },
                {
                  link: "https://wrong.example/",
                  snippet: "rh@ensemble.example",
                },
              ]
              : [{
                link: "https://other.example/contact",
                snippet: "contact@other.example",
              }],
          });
        }
        throw new Error("Unexpected request");
      };
      await run(calls);
    } finally {
      globalThis.fetch = original;
      for (const [i, key] of keys.entries()) {
        const value = previous[i];
        if (value === undefined) Deno.env.delete(key);
        else Deno.env.set(key, value);
      }
    }
  });
}

function search(
  auth: string | null = "fixture-user",
  query = "Agences web Rabat",
) {
  return handleRequest(
    new Request("https://edge.example.invalid/outreach-discovery", {
      method: "POST",
      headers: auth ? { Authorization: "Bearer " + auth } : {},
      body: JSON.stringify({ query }),
    }),
  );
}

test("discovery rejects forged or missing caller credentials without calling providers", async (calls) => {
  assert.equal((await search(null)).status, 401);
  assert.equal((await search("fixture-service")).status, 401);
  assert.deepEqual(calls, []);
});

test(
  "discovery checks authorization and API budget before any external search",
  async (calls) => {
    assert.equal((await search()).status, 403);
    assert.deepEqual(calls, [
      "/auth/v1/user",
      "/rest/v1/rpc/claim_outreach_discovery",
    ]);
  },
  { approved: false },
);

test(
  "outreach daily search limit blocks further provider calls",
  async (calls) => {
    const response = await search();
    assert.equal(response.status, 429);
    assert.equal((await response.json()).error, "daily_search_limit");
    assert.deepEqual(calls, [
      "/auth/v1/user",
      "/rest/v1/rpc/claim_outreach_discovery",
    ]);
  },
  { remaining: -1 },
);

test("returns only public recruiting inboxes with their company source pages", async (calls) => {
  const response = await search();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    places_found: 2,
    enrichment_failures: 0,
    company_domains: ["ensemble.example", "other.example"],
    direct_domains_read: [],
    direct_pages_read: 0,
    direct_only_inboxes: 0,
    remaining_searches: 19,
    application_rows: [],
    rows: [{
      name: "Ensemble",
      email: "jobs@ensemble.example",
      website: "https://ensemble.example/",
      location: "Rabat",
      industry: "Digital agency",
      source_url: "https://ensemble.example/careers",
    }, {
      name: "Other business",
      email: "recrutement@other.example",
      website: "https://other.example/",
      location: "",
      industry: "",
      source_url: "https://other.example/fr/recrutement",
    }],
  });
  assert.deepEqual(calls, [
    "/auth/v1/user",
    "/rest/v1/rpc/claim_outreach_discovery",
    "/maps",
    "/search",
    "/search",
    "/search",
    "/rest/v1/job_applications",
  ]);
});

test(
  "excludes saved recipients and previously contacted companies for this caller",
  async () => {
    const response = await search();
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).rows, []);
  },
  {
    prior: [
      { recruiter_email: "JOBS@ENSEMBLE.EXAMPLE", status: "pending_approval" },
      {
        company_name: "Other business SARL",
        recruiter_email: "hr@other.example",
        status: "sent",
      },
    ],
  },
);
