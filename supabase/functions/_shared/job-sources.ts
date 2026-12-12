import {
  indexedJobSites,
  indexedJobUrl,
  isIndexedJobSite,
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
}

export interface JobSourceOptions {
  keywords?: string[];
  location?: string;
  sources?: JobSource[];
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
    source === "greenhouse" || source === "lever" || isIndexedJobSite(source)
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

const adapters = {
  async greenhouse({ signal }: AdapterInput) {
    return await companyBoards(
      [
        [
          "Canonical",
          "https://boards-api.greenhouse.io/v1/boards/canonical/jobs?content=true",
        ],
        [
          "Datadog",
          "https://boards-api.greenhouse.io/v1/boards/datadog/jobs?content=true",
        ],
      ],
      signal,
      (row, company) => {
        const location = str(asRow(row.location).name);
        return {
          id: row.id,
          title: row.title,
          company,
          location,
          url: row.absolute_url,
          description: row.content,
          remote: /\bremote\b/i.test(location),
        };
      },
      "jobs",
    );
  },
  async lever({ signal }: AdapterInput) {
    return await companyBoards(
      [
        [
          "Contentsquare",
          "https://api.lever.co/v0/postings/contentsquare?mode=json",
        ],
      ],
      signal,
      (row, company) => ({
        id: row.id,
        title: row.text,
        company,
        location: asRow(row.categories).location,
        url: row.hostedUrl,
        description: row.descriptionPlain ?? row.description,
        remote: row.workplaceType === "remote",
      }),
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
  const localBoard = ["rekrute", "emploi_ma", "stagiaires_ma", "anapec"]
    .includes(source);
  const site = source === "indeed"
    ? "(site:indeed.com/viewjob OR site:fr.indeed.com/viewjob OR site:de.indeed.com/viewjob OR site:es.indeed.com/viewjob OR site:be.indeed.com/viewjob OR site:ma.indeed.com/viewjob)"
    : "site:" + host + path;
  const terms = keywords.slice(0, 3).map((value) =>
    value.slice(0, 100).replace(/["\\]/g, "")
  );
  const q = [
    site,
    terms.length > 1 ? "(" + terms.join(" OR ") + ")" : terms[0],
    location.slice(0, 100),
    "emploi OR stage OR job",
  ].filter(Boolean).join(" ");
  const results = getRows(
    asRow(
      await fetchFeed(new URL("https://google.serper.dev/search"), signal, {
        method: "POST",
        headers: { "X-API-KEY": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          q,
          gl: localBoard ? "ma" : "fr",
          hl: "fr",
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
  const location = str(options.location);
  const locationKey = normalizedText(location);
  const limit = options.limit_per_source ?? 25;
  const sources = [...new Set(options.sources ?? defaultJobSources)];
  const searchKey = Deno.env.get("SERPER_API_KEY")?.trim() ?? "";
  const adzunaCredentials = {
    id: Deno.env.get("ADZUNA_APP_ID")?.trim() ?? "",
    key: Deno.env.get("ADZUNA_APP_KEY")?.trim() ?? "",
  };
  const source_stats: Partial<Record<JobSource, SourceStat>> = {};
  const enabled = sources.flatMap((source) => {
    if (isIndexedJobSite(source) && !searchKey) {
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
        isIndexedJobSite(source) ? indexedSearchTimeoutMs : sourceTimeoutMs,
      ),
    }];
  });

  const results = await Promise.allSettled(
    enabled.map(({ source, signal }) => {
      const input = { signal, keywords, location, limit, adzunaCredentials };
      return isIndexedJobSite(source)
        ? searchIndexedListings(source, input, searchKey)
        : adapters[source](input);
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
      if (
        !isIndexedJobSite(source) && (
          locationKey === "remote"
            ? !job.remote
            : locationKey && !normalizedText(job.location).includes(locationKey)
        )
      ) continue;
      const searchable = normalizedText(
        [job.title, job.description, ...job.tags].join(" "),
      );
      if (
        !isIndexedJobSite(source) && normalizedKeywords.length &&
        !normalizedKeywords.some((keyword) => searchable.includes(keyword))
      ) continue;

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
