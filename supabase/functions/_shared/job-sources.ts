import { load } from "npm:cheerio@1.0.0";
import {
  indeedHost,
  indexedBoardCountry,
  indexedJobSites,
  indexedJobUrl,
  isIndexedJobSite,
  preferredIndexedBoards,
  searchCountries,
} from "./job-discovery.ts";
import type { IndexedJobSite } from "./job-discovery.ts";

const defaultJobSources = [
  "remoteok",
  "arbeitnow",
  "remotive",
  "adzuna",
] as const;
export const jobSources = [
  ...defaultJobSources,
  "greenhouse",
  "lever",
  "weworkremotely",
  ...Object.keys(indexedJobSites) as IndexedJobSite[],
] as const;
type JobSource = typeof jobSources[number];

export interface NormalizedJob {
  external_id: string;
  source: JobSource;
  title: string;
  company: string;
  location: string;
  url: string;
  description: string;
  posted_at: string | null;
  remote: boolean;
  tags: string[];
  discovery_only?: true;
}

export interface JobSourceOptions {
  keywords?: string[];
  location?: string;
  sources?: JobSource[];
  coverage?: "global";
  limit_per_source?: number;
}

export const maxJobsPerSource = 50;
const sourceTimeoutMs = 8_000;
const indexedSearchTimeoutMs = 16_000;
type Row = Record<string, unknown>;
type SourceStat =
  | { status: "ok"; count: number }
  | { status: "skipped"; count: 0; reason: "missing_credentials" }
  | {
    status: "error";
    count: 0;
    reason: "http_error" | "timeout" | "invalid_response" | "network_error";
    http_status?: number;
  };

class SourceError extends Error {
  constructor(
    readonly reason: "http_error" | "invalid_response",
    readonly status?: number,
  ) {
    super(reason);
  }
}

function asRow(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Row
    : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(str).filter(Boolean) : [];
}

function timestamp(value: unknown): string | null {
  const time = typeof value === "number"
    ? value * 1000
    : Date.parse(str(value));
  const date = new Date(time);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function jobUrl(value: unknown, base?: string): string {
  const raw = str(value);
  if (!raw) return "";
  try {
    const url = new URL(raw, base);
    return (url.protocol === "https:" || url.protocol === "http:") &&
        !url.username && !url.password
      ? url.href
      : "";
  } catch {
    return "";
  }
}

function normalize(row: Row, source: JobSource): NormalizedJob | null {
  if (
    source === "greenhouse" || source === "lever" ||
    source === "weworkremotely" ||
    isIndexedJobSite(source)
  ) {
    const external_id = String(row.id ?? "");
    const title = str(row.title);
    const url = jobUrl(row.url);
    if (!external_id || !title || !url) return null;
    return {
      external_id,
      source,
      title,
      company: str(row.company) || "Employer not listed",
      location: str(row.location),
      url,
      description: str(row.description),
      posted_at: timestamp(row.date),
      remote: row.remote === true,
      tags: [],
      ...(isIndexedJobSite(source) || row.discovery_only === true
        ? { discovery_only: true }
        : {}),
    };
  }
  const fields = {
    remoteok: [
      row.id ?? row.slug,
      row.position,
      row.company,
      row.location,
      row.url,
      row.date ?? row.epoch,
      true,
      row.tags,
    ],
    arbeitnow: [
      row.slug,
      row.title,
      row.company_name,
      row.location,
      row.url,
      row.created_at,
      row.remote === true,
      row.tags,
    ],
    remotive: [
      row.id,
      row.title,
      row.company_name,
      row.candidate_required_location,
      row.url,
      row.publication_date,
      true,
      [...stringList(row.tags), str(row.category)],
    ],
    adzuna: [
      row.id,
      row.title,
      asRow(row.company).display_name,
      asRow(row.location).display_name,
      row.redirect_url,
      row.created,
      /\bremote\b/i.test(
        str(row.title) + " " + str(asRow(row.location).display_name),
      ),
      [str(asRow(row.category).label)],
    ],
  } as const;
  const [id, rawTitle, rawCompany, rawLocation, rawUrl, posted, remote, tags] =
    fields[source];
  const external_id = typeof id === "number" && Number.isFinite(id)
    ? String(id)
    : str(id);
  const title = str(rawTitle);
  const company = str(rawCompany);
  const url = jobUrl(
    rawUrl,
    source === "remoteok" ? "https://remoteok.com" : undefined,
  );
  if (!external_id || !title || !company || !url) return null;

  return {
    external_id,
    source,
    title,
    company,
    url,
    location: str(rawLocation) || (remote ? "Remote" : ""),
    description: str(row.description),
    posted_at: timestamp(posted),
    remote,
    tags: [...new Set(stringList(tags))],
  };
}

async function fetchFeed(
  url: URL,
  signal: AbortSignal,
  init?: RequestInit,
): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    headers: { Accept: "application/json", ...init?.headers },
    signal,
    redirect: "error",
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new SourceError("http_error", response.status);
  }
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new SourceError("invalid_response");
    throw error;
  }
}

function getRows(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new SourceError("invalid_response");
  return value;
}

async function readRss(url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    headers: { Accept: "application/rss+xml, application/xml" },
    signal,
    redirect: "error",
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new SourceError("http_error", response.status);
  }
  const xml = await response.text();
  if (xml.length > 2_000_000) throw new SourceError("invalid_response");
  const $ = load(xml, { xml: true });
  if (!$("rss > channel").length) throw new SourceError("invalid_response");
  return $;
}

const dreamjobCities =
  /\b(?:casablanca|rabat|tanger|tangier|marrakech|marrakesh|agadir|safi|f[eèé]s|m[eé]kn[eè]s|k[eé]nitra|oujda|t[eé]touan|mohammedia|bouskoura|berrechid|nouaceur|settat|el jadida|sal[eé]|skhirat|temara|t[eé]mara|dakhla|la[aâ]youne)\b/giu;

const stagiairesSitemap = "https://www.stagiaires.ma/offre-sitemap.xml";
const techJobSlug =
  /(?:^|-)(?:java|javascript|typescript|react|angular|python|informatique|developpeur|developer|software|cloud|devops|data|cybersecurite|cybersecurity|full-stack|fullstack|front-end|back-end|ux-ui|intelligence-artificielle)(?:-|$)/i;
const stagiairesCacheMs = 15 * 60_000;
let stagiairesSnapshot: { until: number; jobs: Promise<Row[]> } | undefined;

function stagiairesIdentity(
  title: string,
  company: string,
  city: string,
): string {
  const employer = new Set(keywordTokens(company));
  const role = keywordTokens(
    title.toLowerCase().replace(/\b(?:intelligence artificielle|ai)\b/g, "ia"),
  )
    .filter((token) =>
      token.length > 1 && !employer.has(token) &&
      !["de", "du", "en", "et", "la", "le", "pour", "un", "une"].includes(token)
    );
  return JSON.stringify([[...employer].sort(), role, keywordTokens(city)]);
}

async function fetchStagiairesPage(url: URL | string, signal: AbortSignal) {
  const response = await fetch(url, {
    signal,
    redirect: "error",
    headers: { "User-Agent": "ReachStackJobDiscovery/1.0" },
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new SourceError("http_error", response.status);
  }
  const body = await response.text();
  if (body.length > 2_000_000) throw new SourceError("invalid_response");
  return body;
}

async function collectStagiairesJobs(): Promise<Row[]> {
  const signal = AbortSignal.timeout(indexedSearchTimeoutMs - 1_000);
  const sitemap = load(await fetchStagiairesPage(stagiairesSitemap, signal), {
    xml: true,
  });
  if (!sitemap("urlset").length) throw new SourceError("invalid_response");
  const urls = new Map<string, URL>();
  for (const entry of sitemap("urlset > url > loc").toArray()) {
    const url = indexedJobUrl("stagiaires_ma", sitemap(entry).text().trim());
    const id = url?.pathname.match(/^\/stage-emploi-maroc\/(\d+)-/)?.[1];
    if (
      !url || !id ||
      !["www.stagiaires.ma", "stagiaires.ma"].includes(url.hostname) ||
      !techJobSlug.test(url.pathname.split("/").at(-1) ?? "")
    ) continue;
    url.hostname = "www.stagiaires.ma";
    urls.set(id, url);
    if (urls.size === 8) break;
  }
  const jobs: Row[] = [];
  const identities = new Set<string>();
  for (const url of urls.values()) {
    await new Promise((resolve) => setTimeout(resolve, 1_050));
    if (signal.aborted) break;
    let page;
    try {
      page = load(await fetchStagiairesPage(url, signal));
    } catch (error) {
      // A deleted advert can disappear between the sitemap and the listing.
      if (
        error instanceof SourceError && [404, 410].includes(error.status ?? 0)
      ) continue;
      if (signal.aborted && jobs.length) break;
      throw error;
    }
    for (const el of page('script[type="application/ld+json"]').toArray()) {
      let posting: Row;
      try {
        posting = asRow(JSON.parse(page(el).text()));
      } catch {
        continue;
      }
      if (posting["@type"] !== "JobPosting") continue;
      const expiry = timestamp(posting.validThrough);
      const date = timestamp(posting.datePosted);
      const title = str(posting.title);
      const company = str(asRow(posting.hiringOrganization).name);
      const city = str(
        asRow(asRow(posting.jobLocation).address).addressLocality,
      );
      const identity = stagiairesIdentity(title, company, city);
      if (
        !title || !company || !date || !expiry ||
        Date.parse(expiry) <= Date.now() || identities.has(identity)
      ) break;
      identities.add(identity);
      jobs.push({
        id: url.pathname,
        title,
        company,
        location: city ? city + ", Morocco" : "Morocco",
        url: url.href,
        date,
        // Keep listing discovery to metadata and point candidates to the original.
        description: Array.isArray(posting.employmentType)
          ? stringList(posting.employmentType).join(" ")
          : str(posting.employmentType),
      });
      break;
    }
  }
  return jobs;
}

const adapters = {
  async stagiaires_ma() {
    if (!stagiairesSnapshot || stagiairesSnapshot.until <= Date.now()) {
      const snapshot = {
        until: Date.now() + stagiairesCacheMs,
        jobs: collectStagiairesJobs(),
      };
      stagiairesSnapshot = snapshot;
      snapshot.jobs.catch(() => {
        if (stagiairesSnapshot === snapshot) stagiairesSnapshot = undefined;
      });
    }
    return await stagiairesSnapshot.jobs;
  },
  async dreamjob({ signal }: AdapterInput) {
    const $ = await readRss("https://www.dreamjob.ma/feed/", signal);
    return $("channel > item").toArray().flatMap((item) => {
      const entry = $(item);
      const url = indexedJobUrl(
        "dreamjob",
        entry.children("link").text().trim(),
      );
      const title = entry.children("title").text().trim();
      const date = timestamp(entry.children("pubDate").text());
      if (!url || !title || !date) return [];
      url.hostname = "www.dreamjob.ma";
      url.pathname = url.pathname.replace(/\/?$/, "/");
      const description = load(entry.children("description").text(), {}, false)
        .text().replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "").trim().slice(
          0,
          3000,
        );
      return [{
        id: url.pathname,
        title,
        url: url.href,
        date,
        location: [...new Set(title.match(dreamjobCities) ?? []), "Morocco"]
          .join(", "),
        description,
      }];
    });
  },
  async weworkremotely({ signal }: AdapterInput) {
    const $ = await readRss(
      "https://weworkremotely.com/remote-jobs.rss",
      signal,
    );
    return $("channel > item").toArray().flatMap((item) => {
      const feed = $(item);
      const title = feed.children("title").text().trim();
      const url = jobUrl(feed.children("link").text());
      if (
        !url ||
        !/^https:\/\/(?:www\.)?weworkremotely\.com\/remote-jobs\//i.test(url)
      ) return [];
      const [company, ...jobTitle] = title.split(": ");
      const location = feed.children("region").text().trim();
      return [{
        id: new URL(url).pathname.replace(/\/$/, ""),
        title: jobTitle.length ? jobTitle.join(": ") : title,
        company: jobTitle.length ? company : "",
        url,
        location: location || "Remote",
        date: feed.children("pubDate").text(),
        description: feed.children("description").text(),
        remote: true,
      }];
    });
  },
  async greenhouse({ signal, location, keywords }: AdapterInput) {
    const countries = searchCountries(location || keywords.join(" "));
    const boards: [string, string][] = [
      [
        "Canonical",
        "https://boards-api.greenhouse.io/v1/boards/canonical/jobs?content=true",
      ],
      [
        "Datadog",
        "https://boards-api.greenhouse.io/v1/boards/datadog/jobs?content=true",
      ],
    ];
    if (
      !countries.length ||
      countries.some((country) => ["ma", "fr"].includes(country))
    ) {
      boards.push([
        "Artefact",
        "https://boards-api.greenhouse.io/v1/boards/artefact/jobs?content=true",
      ]);
    }
    return await companyBoards(
      boards,
      signal,
      (row, company) => {
        const location = str(asRow(row.location).name);
        const discoveryOnly = company === "Artefact";
        return {
          id: row.id,
          title: row.title,
          company,
          location,
          url: row.absolute_url,
          description: discoveryOnly
            ? load(load(str(row.content), {}, false).text(), {}, false).text()
              .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "")
            : row.content,
          date: row.first_published,
          remote: /\bremote\b/i.test(location),
          discovery_only: discoveryOnly,
        };
      },
      "jobs",
    );
  },
  async lever({ signal, location, keywords }: AdapterInput) {
    const countries = searchCountries(location || keywords.join(" "));
    const boards: [string, string][] = [
      [
        "Contentsquare",
        "https://api.lever.co/v0/postings/contentsquare?mode=json",
      ],
    ];
    if (!countries.length || countries.includes("ma")) {
      boards.push([
        "Theodo",
        "https://api.lever.co/v0/postings/theodo?mode=json",
      ]);
    }
    if (
      !countries.length ||
      countries.some((country) => ["ma", "dz", "za"].includes(country))
    ) {
      boards.push([
        "Yassir",
        "https://api.lever.co/v0/postings/Yassir?mode=json",
      ]);
    }
    return await companyBoards(
      boards,
      signal,
      (row, company) => {
        const categories = asRow(row.categories);
        const discoveryOnly = company !== "Contentsquare";
        const title = str(row.text);
        const description = row.descriptionPlain ?? row.description;
        return {
          id: row.id,
          title: discoveryOnly && /^candidature spontan[ée]e/i.test(title)
            ? ""
            : title,
          company,
          location: discoveryOnly
            ? [
              ...new Set(
                [
                  str(categories.location),
                  ...stringList(categories.allLocations),
                ].filter(Boolean),
              ),
            ].join(" / ")
            : categories.location,
          url: row.hostedUrl,
          description: discoveryOnly
            ? str(description).replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "")
            : description,
          date: typeof row.createdAt === "number"
            ? row.createdAt / 1000
            : undefined,
          remote: row.workplaceType === "remote",
          discovery_only: discoveryOnly,
        };
      },
    );
  },
  async remoteok({ signal }: AdapterInput) {
    return getRows(await fetchFeed(new URL("https://remoteok.com/api"), signal))
      .slice(1);
  },
  async arbeitnow({ signal }: AdapterInput) {
    return getRows(
      asRow(
        await fetchFeed(
          new URL("https://www.arbeitnow.com/api/job-board-api"),
          signal,
        ),
      ).data,
    );
  },
  async remotive({ signal, keywords }: AdapterInput) {
    const url = new URL("https://remotive.com/api/remote-jobs");
    if (keywords.length === 1) url.searchParams.set("search", keywords[0]);
    return getRows(asRow(await fetchFeed(url, signal)).jobs);
  },
  async adzuna(
    { signal, keywords, location, limit, adzunaCredentials }: AdapterInput,
  ) {
    const url = new URL("https://api.adzuna.com/v1/api/jobs/gb/search/1");
    url.searchParams.set("app_id", adzunaCredentials.id);
    url.searchParams.set("app_key", adzunaCredentials.key);
    url.searchParams.set("results_per_page", String(limit));
    if (keywords.length === 1) url.searchParams.set("what", keywords[0]);
    if (location && location.toLowerCase() !== "remote") {
      url.searchParams.set("where", location);
    }
    return getRows(asRow(await fetchFeed(url, signal)).results);
  },
};

async function companyBoards(
  boards: [string, string][],
  signal: AbortSignal,
  normalizeBoardRow: (row: Row, company: string) => Row,
  listKey?: string,
) {
  const results = await Promise.allSettled(
    boards.map(async ([company, url]) => {
      const data = await fetchFeed(new URL(url), signal);
      return getRows(listKey ? asRow(data)[listKey] : data)
        .map((row) => normalizeBoardRow(asRow(row), company));
    }),
  );
  const successful = results.filter((result) => result.status === "fulfilled");
  const first = results[0];
  if (!successful.length && first?.status === "rejected") throw first.reason;
  return successful.flatMap((result) => result.value);
}

async function searchIndexedListings(
  source: IndexedJobSite,
  { signal, keywords, location, limit }: AdapterInput,
  key: string,
) {
  const [host, path] = indexedJobSites[source];
  const countries = searchCountries(location || keywords.join(" "));
  const country = indexedBoardCountry(source, countries);
  const indeedDomains = [...new Set([indeedHost(country), "indeed.com"])];
  const site = source === "indeed"
    ? "(" + indeedDomains.map((domain) =>
      "site:" + domain + "/viewjob"
    ).join(" OR ") + ")"
    : "site:" + host + path;
  const terms = keywords.slice(0, 3).map((value) =>
    value.slice(0, 100).replace(/["\\]/g, "")
  );
  const q = [
    site,
    terms.length > 1 ? "(" + terms.join(" OR ") + ")" : terms[0],
    location.slice(0, 100),
  ].filter(Boolean).join(" ");
  const results = getRows(
    asRow(
      await fetchFeed(new URL("https://google.serper.dev/search"), signal, {
        method: "POST",
        headers: { "X-API-KEY": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          q,
          gl: country,
          hl: ["ma", "tn", "dz", "fr", "be"].includes(country) ? "fr" : "en",
          num: Math.min(limit * 2, 20),
          tbs: "qdr:m",
        }),
      }),
    ).organic ?? [],
  );
  return results.flatMap((value) => {
    const row = asRow(value);
    const url = indexedJobUrl(source, str(row.link));
    return url
      ? [{
        id: url.pathname + url.search,
        url: url.href,
        title: row.title,
        description: str(row.snippet).replace(
          /[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,
          "",
        ),
      }]
      : [];
  });
}

interface AdapterInput {
  signal: AbortSignal;
  keywords: string[];
  location: string;
  limit: number;
  adzunaCredentials: { id: string; key: string };
}

function normalizedText(value: string): string {
  return value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
}

function keywordTokens(value: string): string[] {
  return value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "")
    .match(/[\p{L}\p{N}][\p{L}\p{N}+#]*/gu) ?? [];
}

const genericKeywords = new Set([
  "avec",
  "back",
  "backend",
  "boot",
  "de",
  "developer",
  "developpeur",
  "emploi",
  "engineer",
  "for",
  "front",
  "frontend",
  "full",
  "ingenieur",
  "job",
  "jobs",
  "js",
  "junior",
  "remote",
  "senior",
  "software",
  "stack",
  "stage",
  "teletravail",
  "web",
  "with",
]);

function normalizedUrl(value: string): string {
  const url = new URL(value);
  const params = [...url.searchParams.keys()];
  for (const key of params) {
    if (/^utm_|^(gclid|fbclid|msclkid)$/i.test(key)) {
      url.searchParams.delete(key);
    }
  }
  url.searchParams.sort();
  const host = url.host.replace(/^www\./, "");
  return host + url.pathname.replace(/\/+$/, "") + url.search;
}

export async function fetchJobSources(options: JobSourceOptions = {}) {
  const keywords = stringList(options.keywords);
  const normalizedKeywords = keywords.map(normalizedText);
  const globalTerms = options.coverage === "global"
    ? new Set(
      keywordTokens(keywords.join(" ")).filter((term) =>
        term.length >= 2 && !genericKeywords.has(term) &&
        !searchCountries(term).length
      ),
    )
    : new Set<string>();
  const location = str(options.location);
  const locationKey = normalizedText(location);
  const requestedCountries = searchCountries(location);
  const moroccoRequested = requestedCountries.includes("ma");
  const moroccoLocality = keywordTokens(location).filter((term) =>
    !["maroc", "morocco", "ma", "المغرب"].includes(term)
  );
  const limit = options.limit_per_source ?? 25;
  const sources = [
    ...new Set(
      options.sources ?? (options.coverage === "global"
        ? [
          ...defaultJobSources,
          "greenhouse",
          "lever",
          "weworkremotely",
          ...preferredIndexedBoards(location, keywords),
        ] as JobSource[]
        : defaultJobSources),
    ),
  ];
  const searchKey = Deno.env.get("SERPER_API_KEY")?.trim() ?? "";
  const adzunaCredentials = {
    id: Deno.env.get("ADZUNA_APP_ID")?.trim() ?? "",
    key: Deno.env.get("ADZUNA_APP_KEY")?.trim() ?? "",
  };
  const source_stats: Partial<Record<JobSource, SourceStat>> = {};
  const enabled = sources.flatMap((source) => {
    if (
      source !== "dreamjob" && source !== "stagiaires_ma" &&
      isIndexedJobSite(source) && !searchKey
    ) {
      source_stats[source] = {
        status: "skipped",
        count: 0,
        reason: "missing_credentials",
      };
      return [];
    }
    if (
      source === "adzuna" && (!adzunaCredentials.id || !adzunaCredentials.key)
    ) {
      source_stats.adzuna = {
        status: "skipped",
        count: 0,
        reason: "missing_credentials",
      };
      return [];
    }
    return [{
      source,
      signal: AbortSignal.timeout(
        isIndexedJobSite(source) || source === "weworkremotely"
          ? indexedSearchTimeoutMs
          : sourceTimeoutMs,
      ),
    }];
  });

  const results = await Promise.allSettled(
    enabled.map(({ source, signal }) => {
      const input = { signal, keywords, location, limit, adzunaCredentials };
      if (source === "dreamjob") return adapters.dreamjob(input);
      if (source === "stagiaires_ma") return adapters.stagiaires_ma();
      return isIndexedJobSite(source)
        ? searchIndexedListings(source, input, searchKey)
        : adapters[source](
          source === "remotive" && globalTerms.size
            ? { ...input, keywords: [] }
            : input,
        );
    }),
  );
  const jobs: NormalizedJob[] = [];
  const urls = new Set<string>();
  const companyTitles = new Set<string>();

  for (const [index, result] of results.entries()) {
    const { source, signal } = enabled[index];
    if (result.status === "rejected") {
      const error: unknown = result.reason;
      source_stats[source] = error instanceof SourceError
        ? {
          status: "error",
          count: 0,
          reason: error.reason,
          http_status: error.status,
        }
        : {
          status: "error",
          count: 0,
          reason: signal.aborted ? "timeout" : "network_error",
        };
      continue;
    }

    let count = 0;
    for (const row of result.value) {
      if (count >= limit) break;
      const job = normalize(asRow(row), source);
      if (!job) continue;
      const moroccoCareerSearch = moroccoRequested && job.discovery_only &&
        (source === "lever" || source === "greenhouse");
      if (
        (source === "dreamjob" || source === "stagiaires_ma" ||
          moroccoCareerSearch) && locationKey
      ) {
        const locationTokens = new Set(keywordTokens(job.location));
        if (
          moroccoCareerSearch && !searchCountries(job.location).includes("ma")
        ) continue;
        if (!moroccoLocality.every((term) => locationTokens.has(term))) {
          continue;
        }
      }
      if (
        !isIndexedJobSite(source) && (
          locationKey === "remote"
            ? !job.remote
            : locationKey && !moroccoCareerSearch &&
              !normalizedText(job.location).includes(locationKey)
        )
      ) continue;
      const searchable = normalizedText(
        [job.title, job.description, ...job.tags].join(" "),
      );
      if (
        (source === "dreamjob" || source === "stagiaires_ma" ||
          !isIndexedJobSite(source)) &&
        normalizedKeywords.length
      ) {
        const matches = globalTerms.size
          ? keywordTokens(searchable).some((term) => globalTerms.has(term))
          : normalizedKeywords.some((keyword) => searchable.includes(keyword));
        if (!matches) continue;
      }

      const url = normalizedUrl(job.url);
      const identity = JSON.stringify([
        normalizedText(job.company),
        normalizedText(job.title),
      ]);
      if (
        urls.has(url) ||
        (!isIndexedJobSite(source) && companyTitles.has(identity))
      ) continue;
      urls.add(url);
      if (!isIndexedJobSite(source)) companyTitles.add(identity);
      jobs.push(job);
      count++;
    }
    source_stats[source] = { status: "ok", count };
  }

  return { ok: true as const, total: jobs.length, jobs, source_stats };
}
