import {
  generateWithFallback,
  generationBudgetMs,
  type GenerationOptions,
} from "../_shared/llm-router.ts";

function parseOptions(value: unknown): GenerationOptions | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const {
    prompt,
    system,
    temperature,
    max_tokens,
    response_format,
    response_schema,
    timeout_ms,
  } = value as Record<string, unknown>;
  if (typeof prompt !== "string" || !prompt.trim()) return null;
  if (system !== undefined && typeof system !== "string") return null;
  if (
    temperature !== undefined &&
    (typeof temperature !== "number" || !Number.isFinite(temperature) ||
      temperature < 0 || temperature > 2)
  ) return null;
  if (
    max_tokens !== undefined &&
    (typeof max_tokens !== "number" || !Number.isSafeInteger(max_tokens) ||
      max_tokens < 1)
  ) return null;
  if (
    response_format !== undefined && response_format !== "text" &&
    response_format !== "json"
  ) return null;
  if (
    response_schema !== undefined &&
    (response_schema !== "job_match" || response_format !== "json")
  ) return null;
  if (
    timeout_ms !== undefined &&
    (typeof timeout_ms !== "number" || !Number.isInteger(timeout_ms) ||
      timeout_ms < 1 || timeout_ms > 2_147_483_647)
  ) return null;

  return {
    prompt,
    system,
    temperature,
    max_tokens,
    response_format,
    response_schema,
    timeout_ms,
  };
}

export async function handleRequest(req: Request): Promise<Response> {
  const deadline = performance.now() + generationBudgetMs;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!key || req.headers.get("Authorization") !== "Bearer " + key) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  if (req.method !== "POST") {
    return Response.json({ ok: false, error: "method_not_allowed" }, {
      status: 405,
      headers: { Allow: "POST" },
    });
  }

  const options = parseOptions(await req.json().catch(() => null));
  if (!options) {
    return Response.json({ ok: false, error: "invalid_request" }, {
      status: 400,
    });
  }
  const result = await generateWithFallback(options, deadline);
  if (!result.ok && result.retry_after_seconds !== undefined) {
    return Response.json(result, {
      status: result.error === "pacing_unavailable" ? 503 : 429,
      headers: { "Retry-After": String(result.retry_after_seconds) },
    });
  }
  return Response.json(result, { status: result.ok ? 200 : 502 });
}

if (import.meta.main) Deno.serve(handleRequest);
