import assert from "node:assert/strict";
import { handleRequest } from "./index.ts";

const token = "fixture-service-role";
const keys = [
  "SUPABASE_SERVICE_ROLE_KEY",
  "ADZUNA_APP_ID",
  "ADZUNA_APP_KEY",
  "SERPER_API_KEY",
];
const remoteOk = { legal: "source metadata" };
const a = {
  id: "r1",
  position: "Backend Engineer",
  company: "Example Co",
  location: "Europe",
  url: "https://remoteok.com/remote-jobs/example",
  tags: ["TypeScript"],
  date: "2026-12-01T00:00:00Z",
  description: "Build APIs",
};
const b = {
  slug: "a1",
  title: "Web Developer",
  company_name: "Studio",
  location: "Berlin",
  url: "https://www.arbeitnow.com/jobs/studio",
  created_at: 1796083200,
  remote: false,
  tags: ["frontend"],
  description: "Build sites",
};
const c = {
  id: 3,
  title: "QA Engineer",
  company_name: "Quality Lab",
  candidate_required_location: "Worldwide",
  url: "https://remotive.com/remote-jobs/example",
  publication_date: "2026-12-02T00:00:00Z",
  description: "Test products",
  category: "QA",
};

function test(
  name: string,
  run: () => Promise<void>,
  mock?: typeof fetch,
  adzuna?: Record<string, string>,
) {
  Deno.test(name, async () => {
    const oldEnv = keys.map((key) => [key, Deno.env.get(key)] as const);
    const realFetch = globalThis.fetch;
    try {
      for (const key of keys) Deno.env.delete(key);
      Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", token);
      for (const [key, value] of Object.entries(adzuna ?? {})) {
        Deno.env.set(key, value);
      }
      let unexpectedFetches = 0;
      globalThis.fetch = mock ?? (() => {
        unexpectedFetches++;
        return Promise.reject(new Error("Unexpected fetch"));
      });
      await run();
      assert.equal(unexpectedFetches, 0);
    } finally {
      globalThis.fetch = realFetch;
      for (const [key, value] of oldEnv) {
        if (value === undefined) Deno.env.delete(key);
        else Deno.env.set(key, value);
      }
    }
  });
}

function post(body?: unknown, auth: string | null = "Bearer " + token) {
  return handleRequest(
    new Request("https://example.invalid/job-sources-fetch", {
      method: "POST",
      headers: auth === null ? {} : { Authorization: auth },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

test("skips indexed sites without a search key", async () => {
  const data = await (await post({ sources: ["linkedin", "indeed"] })).json();
  assert.equal(data.total, 0);
  assert.equal(data.source_stats.indeed.reason, "missing_credentials");
});

test(
  "accepts verified listing URL shapes and strips contact email from search snippets",
  async () => {
    const data = await (await post({
      sources: ["linkedin"],
      keywords: ["Java developer"],
    })).json();
    assert.equal(data.total, 1);
    assert.equal(data.jobs[0].source, "linkedin");
    assert.equal(
      data.jobs[0].url,
      "https://www.linkedin.com/jobs/view/java-123456",
    );
    assert.ok(!data.jobs[0].description.includes("@"));
  },
  async (input, init) => {
    assert.equal(String(input), "https://google.serper.dev/search");
    assert.equal(
      new Headers(init?.headers).get("X-API-KEY"),
      "fixture-search-key",
    );
    return Response.json({
      organic: [
        {
          title: "Java developer",
          link: "https://www.linkedin.com/jobs/view/java-123456?trk=search",
          snippet: "Java. Email test@example.com",
        },
        { title: "Job results", link: "https://www.linkedin.com/jobs/search/" },
        {
          title: "Lookalike domain",
          link: "https://linkedin.com.example.org/jobs/view/java-123456",
        },
      ],
    });
  },
  { SERPER_API_KEY: "fixture-search-key" },
);

test(
  "loads employer jobs from the ATS APIs with board failure isolation",
  async () => {
    const data = await (await post({
      sources: ["greenhouse", "lever"],
      location: "Paris",
    })).json();
    assert.deepEqual(
      data.jobs.map((
        { company, location }: { company: string; location: string },
      ) => [company, location]),
      [
        ["Datadog", "Paris"],
        ["Contentsquare", "Paris"],
      ],
    );
  },
  async (input) => {
    const url = new URL(String(input));
    if (url.pathname.includes("canonical")) {
      return new Response(null, {
        status: 500,
      });
    }
    if (url.pathname.includes("datadog")) {
      return Response.json({
        jobs: [{
          id: 1,
          title: "Engineer",
          location: { name: "Paris" },
          absolute_url: "https://careers.example/job",
        }],
      });
    }
    return Response.json([{
      id: "lever1",
      text: "Developer",
      categories: { location: "Paris" },
      hostedUrl: "https://jobs.example/job",
    }]);
  },
);

test("rejects missing and invalid authorization before fetching", async () => {
  assert.equal((await post({}, null)).status, 401);
  assert.equal((await post({}, "Bearer invalid")).status, 401);
});

test("rejects invalid source names and limits", async () => {
  assert.equal((await post({ sources: ["unknown"] })).status, 400);
  assert.equal((await post({ limit_per_source: 51 })).status, 400);
});

const calls: string[] = [];
test(
  "aggregates all three public sources in parallel with an empty request body",
  async () => {
    const response = await post();
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.total, 3);
    assert.deepEqual(data.jobs[0], {
      external_id: "r1",
      source: "remoteok",
      title: a.position,
      company: a.company,
      location: a.location,
      url: a.url,
      description: a.description,
      posted_at: "2026-12-01T00:00:00.000Z",
      remote: true,
      tags: ["TypeScript"],
    });
    assert.deepEqual(
      data.jobs.map((
        item: { source: string; remote: boolean },
      ) => [item.source, item.remote]),
      [["remoteok", true], ["arbeitnow", false], ["remotive", true]],
    );
    assert.deepEqual(data.source_stats, {
      remoteok: { status: "ok", count: 1 },
      arbeitnow: { status: "ok", count: 1 },
      remotive: { status: "ok", count: 1 },
      adzuna: { status: "skipped", count: 0, reason: "missing_credentials" },
    });
  },
  async (input, init) => {
    const url = new URL(String(input));
    calls.push(url.hostname);
    assert.ok(init?.signal);
    await Promise.resolve();
    assert.equal(calls.length, 3);
    if (url.href === "https://remoteok.com/api") {
      return Response.json([
        remoteOk,
        a,
      ]);
    }
    if (
      url.href === "https://www.arbeitnow.com/api/job-board-api"
    ) return Response.json({ data: [b] });
    assert.equal(url.href, "https://remotive.com/api/remote-jobs");
    return Response.json({ jobs: [c] });
  },
);

test(
  "a Remote OK 500 leaves Arbeitnow and Remotive results available",
  async () => {
    const response = await post();
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.total, 2);
    assert.deepEqual(data.source_stats.remoteok, {
      status: "error",
      count: 0,
      reason: "http_error",
      http_status: 500,
    });
    assert.deepEqual(data.jobs.map((item: { source: string }) => item.source), [
      "arbeitnow",
      "remotive",
    ]);
  },
  (input) => {
    const host = new URL(String(input)).hostname;
    return Promise.resolve(
      host === "remoteok.com"
        ? new Response("provider failure", { status: 500 })
        : host === "www.arbeitnow.com"
        ? Response.json({ data: [b] })
        : Response.json({ jobs: [c] }),
    );
  },
);

test(
  "filters keywords case-insensitively and deduplicates by URL or company and title",
  async () => {
    const response = await post({
      keywords: ["tYpEsCrIpT"],
      limit_per_source: 1,
    });
    const data = await response.json();
    assert.equal(data.total, 2);
    assert.deepEqual(
      data.jobs.map((item: { external_id: string }) => item.external_id),
      ["r1", "4"],
    );
    assert.equal(data.source_stats.arbeitnow.count, 0);
  },
  (input) => {
    const url = new URL(String(input));
    if (url.hostname === "remoteok.com") {
      return Promise.resolve(
        Response.json([remoteOk, a]),
      );
    }
    if (url.hostname === "www.arbeitnow.com") {
      return Promise.resolve(Response.json({
        data: [
          {
            ...b,
            slug: "url-duplicate",
            tags: ["typescript"],
            url: a.url + "/?utm_source=feed#details",
          },
          {
            ...b,
            slug: "company-title-duplicate",
            company_name: "EXAMPLE Co ",
            title: " Backend   Engineer ",
            description: "TypeScript",
          },
        ],
      }));
    }
    assert.equal(url.searchParams.get("search"), "tYpEsCrIpT");
    return Promise.resolve(Response.json({
      jobs: [
        c,
        {
          ...c,
          id: 4,
          title: "Integration Engineer",
          description: "Uses TypeScript",
        },
        {
          ...c,
          id: 5,
          title: "Other Engineer",
          url: c.url + "2",
          description: "TypeScript",
        },
      ],
    }));
  },
);

test(
  "skips Adzuna when only the key is configured",
  async () => {
    const response = await post({ sources: ["adzuna"] });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true,
      total: 0,
      jobs: [],
      source_stats: {
        adzuna: { status: "skipped", count: 0, reason: "missing_credentials" },
      },
    });
  },
  undefined,
  { ADZUNA_APP_KEY: "fixture-key" },
);

test("uses configured Adzuna credentials and filters location", async () => {
  const response = await post({ sources: ["adzuna"], location: "London" });
  const data = await response.json();
  assert.equal(data.total, 1);
  assert.equal(data.jobs[0].company, "Studio");
  assert.equal(data.jobs[0].location, "London, UK");
  assert.equal(data.jobs[0].external_id, "gb-1");
}, (input) => {
  const url = new URL(String(input));
  assert.equal(
    url.origin + url.pathname,
    "https://api.adzuna.com/v1/api/jobs/gb/search/1",
  );
  assert.equal(url.searchParams.get("app_id"), "fixture-id");
  assert.equal(url.searchParams.get("app_key"), "fixture-key");
  assert.equal(url.searchParams.get("where"), "London");
  const job = {
    id: "gb-1",
    title: "Developer",
    company: { display_name: "Studio" },
    location: { display_name: "London, UK" },
    redirect_url: "https://example.invalid/jobs/1",
  };
  return Promise.resolve(
    Response.json({
      results: [job, {
        ...job,
        id: "gb-2",
        location: { display_name: "York" },
      }],
    }),
  );
}, { ADZUNA_APP_ID: "fixture-id", ADZUNA_APP_KEY: "fixture-key" });
