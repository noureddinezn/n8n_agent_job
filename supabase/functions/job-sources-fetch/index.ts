import {
  fetchJobSources,
  type JobSourceOptions,
  jobSources,
  maxJobsPerSource,
} from "../_shared/job-sources.ts";

function parseOptions(value: unknown): JobSourceOptions | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { keywords, location, sources, coverage, limit_per_source } =
    value as Record<
      string,
      unknown
    >;
  if (
    keywords !== undefined &&
    (!Array.isArray(keywords) ||
      !keywords.every((key) => typeof key === "string"))
  ) return null;
  if (location !== undefined && typeof location !== "string") return null;
  if (coverage !== undefined && coverage !== "global") return null;
  if (
    sources !== undefined &&
    (!Array.isArray(sources) ||
      !sources.every((source) => jobSources.includes(source)))
  ) return null;
  if (
    limit_per_source !== undefined &&
    (typeof limit_per_source !== "number" ||
      !Number.isInteger(limit_per_source) ||
      limit_per_source < 1 || limit_per_source > maxJobsPerSource)
  ) return null;
  return { keywords, location, sources, coverage, limit_per_source };
}

export async function handleRequest(req: Request): Promise<Response> {
  const authorization = req.headers.get("Authorization");
  const serviceKeys = [
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    Deno.env.get("JOB_SOURCES_INTERNAL_TOKEN"),
  ];
  if (!serviceKeys.some((key) => key && authorization === "Bearer " + key)) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  if (req.method !== "POST") {
    return Response.json({ ok: false, error: "method_not_allowed" }, {
      status: 405,
      headers: { Allow: "POST" },
    });
  }

  let options: JobSourceOptions | null;
  try {
    const body = await req.text();
    options = parseOptions(body.trim() ? JSON.parse(body) : {});
  } catch {
    options = null;
  }
  if (!options) {
    return Response.json({ ok: false, error: "invalid_request" }, {
      status: 400,
    });
  }
  return Response.json(await fetchJobSources(options));
}

if (import.meta.main) Deno.serve(handleRequest);
