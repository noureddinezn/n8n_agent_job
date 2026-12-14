import assert from "node:assert/strict";
import {
  indeedHost,
  indexedJobUrl,
  preferredIndexedBoards,
} from "../_shared/job-discovery.ts";
import { handleRequest } from "./index.ts";

const token = "fixture-service-role";
const keys = [
  "SUPABASE_SERVICE_ROLE_KEY",
  "JOB_SOURCES_INTERNAL_TOKEN",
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
  "accepts the configured workflow token while rejecting an unrelated token",
  async () => {
    const request = { sources: ["indeed"] };
    assert.equal((await post(request, "Bearer workflow-fixture")).status, 200);
    assert.equal((await post(request, "Bearer unrelated")).status, 401);
  },
  undefined,
  { JOB_SOURCES_INTERNAL_TOKEN: "workflow-fixture" },
);

Deno.test("routes worldwide searches to relevant regional boards", () => {
  assert.ok(
    preferredIndexedBoards("Casablanca", ["developer"]).includes("dreamjob"),
  );
  assert.ok(preferredIndexedBoards("Tunis", ["software"]).includes("keejob"));
  assert.ok(
    preferredIndexedBoards("São Paulo", ["frontend"]).includes("indeed"),
  );
  assert.ok(
    preferredIndexedBoards("", ["React developer Dubai"]).includes("bayt"),
  );
  assert.ok(preferredIndexedBoards("Paris", ["backend"]).includes("hellowork"));
  assert.ok(
    preferredIndexedBoards("Johannesburg", ["Java"]).includes("careers24"),
  );
  assert.deepEqual(preferredIndexedBoards("Remote", []), [
    "linkedin",
    "indeed",
    "wellfound",
  ]);
  assert.equal(indeedHost("in"), "in.indeed.com");
  assert.equal(indeedHost("br"), "br.indeed.com");
  assert.equal(indeedHost("au"), "au.indeed.com");
  assert.equal(
    indexedJobUrl(
      "free_work",
      "https://www.free-work.com/fr/tech-it/job-mission/java-developer/developpeur-java-1374",
    )?.pathname,
    "/fr/tech-it/job-mission/java-developer/developpeur-java-1374",
  );
  assert.equal(
    indexedJobUrl(
      "emploitic",
      "https://emploitic.com/offres-d-emploi/q-web-developpeur",
    ),
    null,
  );
});

test(
  "global coverage selects Egyptian boards and suppresses emails from search previews",
  async () => {
    const response = await post({
      coverage: "global",
      location: "Cairo",
      keywords: ["Java"],
    });
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.ok(data.source_stats.wuzzuf);
    assert.ok(!data.source_stats.dreamjob);
    const job = data.jobs.find((row: { source: string }) =>
      row.source === "wuzzuf"
    );
    assert.equal(job.discovery_only, true);
    assert.ok(!job.description.includes("@"));
  },
  (input, init) => {
    const url = new URL(String(input));
    if (url.hostname !== "google.serper.dev") {
      return Promise.resolve(
        new Response("", { status: 503 }),
      );
    }
    const { q, gl } = JSON.parse(String(init?.body));
    if (!q.includes("site:wuzzuf.net/jobs/p/")) {
      return Promise.resolve(
        Response.json({ organic: [] }),
      );
    }
    assert.equal(gl, "eg");
    return Promise.resolve(Response.json({
      organic: [
        {
          title: "Java Developer",
          link: "https://wuzzuf.net/jobs/p/abc-Java-Cairo",
          snippet: "Send a CV to team@example.com",
        },
        { title: "Category", link: "https://wuzzuf.net/jobs/egypt" },
      ],
    }));
  },
  { SERPER_API_KEY: "fixture-search" },
);

test("reads We Work Remotely RSS and retains its attribution URL", async () => {
  const data = await (await post({
    location: "remote",
    sources: ["weworkremotely"],
    keywords: ["React"],
  })).json();
  assert.equal(data.total, 1);
  assert.equal(data.jobs[0].source, "weworkremotely");
  assert.equal(data.jobs[0].company, "Acme");
  assert.equal(data.jobs[0].title, "React Engineer");
  assert.equal(
    data.jobs[0].url,
    "https://weworkremotely.com/remote-jobs/acme-react",
  );
}, (input) => {
  assert.equal(String(input), "https://weworkremotely.com/remote-jobs.rss");
  return Promise.resolve(
    new Response(`<rss><channel>
    <item>
      <title>Acme: React Engineer</title>
      <link>https://weworkremotely.com/remote-jobs/acme-react</link>
      <description><![CDATA[<p>Build React apps.</p>]]></description>
    </item>
    <item><title>Fake: React Engineer</title><link>https://other.example/remote-jobs/fake</link></item>
  </channel></rss>`),
  );
});

test(
  "reads Dreamjob without credentials and keeps only unique matching jobs",
  async () => {
    const data = await (await post({
      coverage: "global",
      location: "Fès, Maroc",
      sources: ["dreamjob"],
      keywords: ["Java Developer"],
    })).json();
    assert.deepEqual(data.source_stats.dreamjob, { status: "ok", count: 1 });
    assert.equal(data.jobs[0].external_id, "/emploi/java-fes/");
    assert.equal(data.jobs[0].url, "https://www.dreamjob.ma/emploi/java-fes/");
    assert.equal(data.jobs[0].discovery_only, true);
    assert.equal(data.jobs[0].posted_at, "2026-12-13T15:00:01.000Z");
    assert.ok(!data.jobs[0].description.includes("@"));
  },
  (input) => {
    assert.equal(String(input), "https://www.dreamjob.ma/feed/");
    const entry = (title: string, url: string) =>
      `<item><title>${title}</title>
    <link>${url}</link><pubDate>Sun, 13 Dec 2026 15:00:01 +0000</pubDate>
    <description><![CDATA[<p>Contact test@example.com</p>]]></description></item>`;
    return Promise.resolve(
      new Response(`<rss><channel>
    ${
        entry(
          "Java à Fès",
          "https://www.dreamjob.ma/emploi/java-fes/?utm_source=rss",
        )
      }
    ${entry("Java à Fès", "https://dreamjob.ma/emploi/java-fes")}
    ${entry("Java à Rabat", "https://www.dreamjob.ma/emploi/java-rabat/")}
    ${entry("Comptable à Fès", "https://www.dreamjob.ma/emploi/comptable-fes/")}
    ${
        entry(
          "Concours Java à Fès",
          "https://www.dreamjob.ma/emploi-public/concours/",
        )
      }
    ${entry("Java à Fès", "https://example.net/emploi/java-fes/")}
  </channel></rss>`),
    );
  },
);

test(
  "global coverage matches a technology across different job titles",
  async () => {
    const data = await (await post({
      coverage: "global",
      sources: ["remotive"],
      keywords: ["Java developer"],
    })).json();
    assert.equal(data.total, 1);
    assert.equal(data.jobs[0].title, "Backend Engineer");
  },
  (input) => {
    assert.equal(String(input), "https://remotive.com/api/remote-jobs");
    return Promise.resolve(Response.json({
      jobs: [
        {
          ...c,
          title: "Backend Engineer",
          description: "Build web services with Java.",
        },
        {
          ...c,
          id: 4,
          url: c.url + "2",
          title: "Frontend Developer",
          description: "Build sites with JavaScript.",
        },
      ],
    }));
  },
);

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

test(
  "reads Moroccan employer boards and keeps their jobs discovery-only",
  async () => {
    const data = await (await post({
      sources: ["lever"],
      location: "Casablanca, Maroc",
    })).json();
    assert.deepEqual(data.jobs.map((job: { company: string }) => job.company), [
      "Theodo",
      "Yassir",
    ]);
    assert.equal(data.jobs[0].posted_at, "2026-12-01T00:00:00.000Z");
    assert.ok(
      data.jobs.every((job: { discovery_only: boolean; description: string }) =>
        job.discovery_only && !job.description.includes("@")
      ),
    );
  },
  (input) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "api.lever.co");
    const board = url.pathname.split("/").at(-1);
    if (board === "contentsquare") return Promise.resolve(Response.json([]));
    assert.ok(board === "theodo" || board === "Yassir");
    return Promise.resolve(Response.json([{
      id: board,
      text: "Software Engineer",
      categories: { location: "Casablanca" },
      hostedUrl: "https://jobs.lever.co/" + board + "/engineer",
      descriptionPlain: "Build APIs. Contact test@example.net",
      createdAt: Date.parse("2026-12-01T00:00:00Z"),
    }, {
      id: "spontaneous",
      text: "Candidature spontanée",
      categories: { location: "Casablanca" },
      hostedUrl: "https://jobs.lever.co/" + board + "/spontaneous",
    }, {
      id: "other",
      text: "Data Engineer",
      categories: { location: "Algiers" },
      hostedUrl: "https://jobs.lever.co/" + board + "/other",
    }]));
  },
);

test(
  "finds Artefact Morocco career jobs without keeping contact data",
  async () => {
    const data = await (await post({
      sources: ["greenhouse"],
      location: "Casablanca, Maroc",
      coverage: "global",
      keywords: ["AI Engineer"],
    })).json();
    assert.equal(data.total, 1);
    assert.equal(data.jobs[0].company, "Artefact");
    assert.equal(data.jobs[0].discovery_only, true);
    assert.equal(data.jobs[0].description, "Build AI applications.");
  },
  (input) => {
    if (!String(input).includes("/artefact/")) {
      return Promise.resolve(Response.json({ jobs: [] }));
    }
    return Promise.resolve(Response.json({
      jobs: ["Casablanca", "Paris"].map((name) => ({
        id: name,
        title: "AI Engineer",
        location: { name },
        absolute_url: "https://job-boards.greenhouse.io/artefact/jobs/" + name,
        content: "&lt;p&gt;Build AI applications. info@example.net&lt;/p&gt;",
      })),
    }));
  },
);

test("rejects invalid source names and limits", async () => {
  assert.equal((await post({ sources: ["unknown"] })).status, 400);
  assert.equal((await post({ limit_per_source: 51 })).status, 400);
});

test(
  "reads Stagiaires without paid search and skips expired or duplicate jobs",
  async () => {
    const options = {
      sources: ["stagiaires_ma"],
      location: "Casablanca, Maroc",
    };
    const data = await (await post(options)).json();
    assert.deepEqual(data.source_stats.stagiaires_ma, {
      status: "ok",
      count: 1,
    });
    assert.equal(
      data.jobs[0].external_id,
      "/stage-emploi-maroc/8001-java-engineer",
    );
    assert.equal(data.jobs[0].discovery_only, true);
    assert.equal(data.jobs[0].description, "INTERN");
    const cached = await (await post(options)).json();
    assert.equal(cached.total, 1);
  },
  (input) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "www.stagiaires.ma");
    if (url.pathname === "/offre-sitemap.xml") {
      return Promise.resolve(
        new Response(`<urlset>
      <url><loc>https://www.stagiaires.ma/stage-emploi-maroc/8001-java-engineer</loc></url>
      <url><loc>https://www.stagiaires.ma/stage-emploi-maroc/8002-python-engineer</loc></url>
      <url><loc>https://fake.stagiaires.ma/stage-emploi-maroc/8003-devops</loc></url>
      <url><loc>https://www.stagiaires.ma/stage-emploi-maroc/8004-comptable</loc></url>
      <url><loc>https://www.stagiaires.ma/stage-emploi-maroc/8005-java-full-stack</loc></url>
    </urlset>`),
      );
    }
    assert.ok(/800[125]/.test(url.pathname));
    const expiry = !url.pathname.includes("8002")
      ? new Date(Date.now() + 86_400_000).toISOString()
      : "2020-01-01T00:00:00Z";
    return Promise.resolve(
      new Response(`<script type="application/ld+json">${
        JSON.stringify({
          "@type": "JobPosting",
          title: url.pathname.includes("8005")
            ? "Stage Data et IA"
            : "Stage en Data et Intelligence Artificielle",
          hiringOrganization: {
            name: url.pathname.includes("8005")
              ? "Team (Fixture)"
              : "Fixture Team",
          },
          jobLocation: { address: { addressLocality: "Casablanca" } },
          datePosted: new Date().toISOString(),
          validThrough: expiry,
          description: "Please email example@example.net",
          employmentType: "INTERN",
        })
      }</script>`),
    );
  },
);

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
