import { createProviderPacing, providerRetryAfter } from "./llm-pacing.ts";

export interface GenerationOptions {
  system?: string;
  prompt: string;
  temperature?: number;
  max_tokens?: number;
  response_format?: "text" | "json";
  response_schema?: "job_match";
  timeout_ms?: number;
}

const defaultProviderTimeoutMs = 55_000;
export const generationBudgetMs = 80_000;

function providerTimeout(options: GenerationOptions): number {
  const configured = Number(Deno.env.get("LLM_PROVIDER_TIMEOUT_MS"));
  return options.timeout_ms ??
    (Number.isSafeInteger(configured) && configured > 0
      ? configured
      : defaultProviderTimeoutMs);
}

const providers = [
  { id: "gemini", defaultModel: "gemini-2.5-flash" },
  {
    id: "openrouter",
    defaultModel: "google/gemini-2.0-flash-001",
    url: "https://openrouter.ai/api/v1/chat/completions",
  },
  {
    id: "nvidia",
    defaultModel: "meta/llama-3.1-70b-instruct",
    url: "https://integrate.api.nvidia.com/v1/chat/completions",
  },
  {
    id: "openai",
    defaultModel: "gpt-4o-mini",
    url: "https://api.openai.com/v1/chat/completions",
  },
] as const;

const jobMatchSchema = {
  type: "object",
  additionalProperties: false,
  required: ["match_score", "match_reason", "cover_letter", "recruiter_email"],
  properties: {
    match_score: { type: "integer", minimum: 0, maximum: 100 },
    match_reason: { type: "string" },
    cover_letter: { type: "string" },
    recruiter_email: { type: ["string", "null"] },
  },
};

type Provider = typeof providers[number];
type Failure =
  | "http_error"
  | "timeout"
  | "network_error"
  | "empty_content"
  | "invalid_response"
  | "invalid_json"
  | "invalid_job_match"
  | "truncated_output"
  | "rate_limited"
  | "pacing_unavailable";
type Usage = {
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
};
type Attempt = {
  provider: Provider["id"];
  status?: number;
  usage?: Usage;
  retry_after_seconds?: number;
} & ({ ok: true } | { ok: false; error: Failure });

type GenerationResult =
  | {
    ok: true;
    provider: Provider["id"];
    model: string;
    content: string;
    attempts: Attempt[];
    usage?: Usage;
  }
  | {
    ok: false;
    error:
      | "all_providers_failed"
      | "providers_rate_limited"
      | "pacing_unavailable";
    attempts: Attempt[];
    retry_after_seconds?: number;
  };

function buildRequest(
  provider: Provider,
  model: string,
  options: GenerationOptions,
) {
  const json = options.response_format === "json";
  const jobMatch = options.response_schema === "job_match";
  if (provider.id === "gemini") {
    return {
      url: "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(model) + ":generateContent",
      body: {
        contents: [{ role: "user", parts: [{ text: options.prompt }] }],
        systemInstruction: options.system
          ? { parts: [{ text: options.system }] }
          : undefined,
        generationConfig: {
          temperature: options.temperature,
          maxOutputTokens: options.max_tokens,
          responseMimeType: json ? "application/json" : undefined,
          responseJsonSchema: jobMatch ? jobMatchSchema : undefined,
        },
      },
    };
  }

  const system = [
    options.system,
    json ? "Return a valid JSON object." : undefined,
    jobMatch
      ? "Required fields: integer match_score from 0 to 100, nonempty strings match_reason and cover_letter, and recruiter_email as a string or null."
      : undefined,
  ].filter(Boolean).join("\n");
  return {
    url: provider.url,
    body: {
      model,
      messages: [
        ...(system ? [{ role: "system", content: system }] : []),
        { role: "user", content: options.prompt },
      ],
      temperature: options.temperature,
      max_tokens: provider.id === "openai" ? undefined : options.max_tokens,
      max_completion_tokens: provider.id === "openai"
        ? options.max_tokens
        : undefined,
      response_format: jobMatch && provider.id === "openai"
        ? {
          type: "json_schema",
          json_schema: {
            name: "job_match",
            strict: true,
            schema: jobMatchSchema,
          },
        }
        : json
        ? { type: "json_object" }
        : undefined,
    },
  };
}

function readContent(provider: Provider["id"], response: unknown): string {
  if (provider === "gemini") {
    const data = response as {
      candidates?: {
        content?: { parts?: { text?: unknown; thought?: boolean }[] };
      }[];
    } | null;
    const parts = data?.candidates?.[0]?.content?.parts;
    return Array.isArray(parts)
      ? parts.flatMap((part) =>
        typeof part?.text === "string" && !part.thought ? [part.text] : []
      ).join("")
      : "";
  }
  const data = response as
    | { choices?: { message?: { content?: unknown } }[] }
    | null;
  const content = data?.choices?.[0]?.message?.content;
  return typeof content === "string" ? content : "";
}

type ProviderResponse = {
  candidates?: { finishReason?: string }[];
  choices?: { finish_reason?: string }[];
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
};

function readUsage(response: ProviderResponse | null): Usage | undefined {
  const entries = [
    [
      "input_tokens",
      response?.usageMetadata?.promptTokenCount ??
        response?.usage?.prompt_tokens,
    ],
    [
      "output_tokens",
      response?.usageMetadata?.candidatesTokenCount ??
        response?.usage?.completion_tokens,
    ],
    [
      "total_tokens",
      response?.usageMetadata?.totalTokenCount ?? response?.usage?.total_tokens,
    ],
  ] as const;
  const reported = entries.filter(([, count]) =>
    typeof count === "number" && Number.isSafeInteger(count) && count >= 0
  );
  return reported.length ? Object.fromEntries(reported) : undefined;
}

function normalizeJobMatch(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { match_score, match_reason, cover_letter, recruiter_email } =
    value as Record<string, unknown>;
  const score = typeof match_score === "string" &&
      /^\d{1,3}(?:\.\d+)?$/.test(match_score.trim())
    ? Number(match_score)
    : match_score;
  const reason = match_reason ??
    (value as Record<string, unknown>).match_reasoning;
  if (
    typeof score !== "number" || !Number.isFinite(score) || score < 0 ||
    score > 100 ||
    typeof reason !== "string" || !reason.trim() ||
    typeof cover_letter !== "string" || !cover_letter.trim() ||
    (recruiter_email != null && typeof recruiter_email !== "string")
  ) return;
  return JSON.stringify({
    match_score: Math.floor(score),
    match_reason: reason.trim(),
    cover_letter: cover_letter.trim(),
    recruiter_email: recruiter_email?.trim() || null,
  });
}

export async function generateWithFallback(
  options: GenerationOptions,
  deadline = performance.now() + generationBudgetMs,
): Promise<GenerationResult> {
  const attempts: Attempt[] = [];
  const pacing = createProviderPacing();
  const configuredTimeoutMs = providerTimeout(options);
  const primary = providers.find(({ id }) =>
    id === Deno.env.get("LLM_PRIMARY_PROVIDER")
  );
  const chain = primary
    ? [primary, ...providers.filter((provider) => provider !== primary)]
    : providers;
  for (const provider of chain) {
    const prefix = provider.id.toUpperCase();
    const key = Deno.env.get(prefix + "_API_KEY")?.trim();
    if (!key) continue;
    const model = Deno.env.get(prefix + "_MODEL")?.trim() ||
      provider.defaultModel;
    const attempt = { provider: provider.id };
    const start = performance.now();
    const remaining = Math.floor(deadline - start);
    if (remaining < 1) {
      console.warn("llm-router deadline exhausted", {
        nextProvider: provider.id,
      });
      break;
    }
    let timeoutMs = Math.min(configuredTimeoutMs, remaining);
    const fail = (
      error: Failure,
      status?: number,
      usage?: Usage,
      retryAfter?: number,
    ) => {
      const failure = {
        ...attempt,
        ok: false as const,
        status,
        error,
        usage,
        retry_after_seconds: retryAfter,
      };
      attempts.push(failure);
      // Provider error bodies can contain request or credential details.
      console.warn("llm-router provider failed", {
        ...failure,
        model,
        elapsedMs: Math.round(performance.now() - start),
        timeoutMs,
      });
    };
    if (pacing) {
      try {
        const wait = await pacing.claim(provider.id, deadline);
        if (wait > 0) {
          fail("rate_limited", undefined, undefined, wait);
          continue;
        }
      } catch {
        fail("pacing_unavailable", undefined, undefined, 5);
        continue;
      }
      timeoutMs = Math.min(
        configuredTimeoutMs,
        Math.floor(deadline - performance.now()),
      );
      if (timeoutMs < 1) break;
    }
    const { url, body } = buildRequest(provider, model, options);
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      timeoutMs,
    );
    try {
      const headers = new Headers({ "Content-Type": "application/json" });
      if (provider.id === "gemini") headers.set("x-goog-api-key", key);
      else headers.set("Authorization", "Bearer " + key);
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
        redirect: "error",
      });
      const status = response.status;
      if (!response.ok) {
        if (status === 429 && pacing) {
          const retryAfter = providerRetryAfter(
            response.headers.get("Retry-After"),
          );
          try {
            await pacing.cooldown(provider.id, retryAfter, deadline);
            fail("rate_limited", status, undefined, retryAfter);
          } catch {
            fail("pacing_unavailable", status, undefined, retryAfter);
          }
          void response.body?.cancel().catch(() => {});
          continue;
        }
        fail("http_error", status);
        void response.body?.cancel().catch(() => {});
        continue;
      }

      let data: unknown;
      try {
        data = await response.json();
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        fail("invalid_response", status);
        continue;
      }
      const payload = data as ProviderResponse | null;
      const usage = readUsage(payload);
      const finishReason = payload?.candidates?.[0]?.finishReason ??
        payload?.choices?.[0]?.finish_reason;
      if (
        options.response_schema === "job_match" &&
        (finishReason === "MAX_TOKENS" || finishReason === "length")
      ) {
        fail("truncated_output", status, usage);
        continue;
      }
      let content = readContent(provider.id, data);
      if (!content.trim()) {
        fail("empty_content", status, usage);
        continue;
      }
      if (options.response_format === "json") {
        let parsed: unknown;
        try {
          const fence = options.response_schema === "job_match"
            ? content.trim().match(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i)
            : null;
          parsed = JSON.parse(fence?.[1] ?? content);
        } catch {
          fail("invalid_json", status, usage);
          continue;
        }
        if (options.response_schema === "job_match") {
          const normalized = normalizeJobMatch(parsed);
          if (!normalized) {
            fail("invalid_job_match", status, usage);
            continue;
          }
          content = normalized;
        }
      }
      attempts.push({ ...attempt, ok: true, status, usage });
      return {
        ok: true,
        provider: provider.id,
        model,
        content,
        attempts,
        usage,
      };
    } catch {
      fail(controller.signal.aborted ? "timeout" : "network_error");
    } finally {
      clearTimeout(timer);
    }
  }
  const retryAfter = Math.min(
    ...attempts.flatMap(({ retry_after_seconds }) =>
      retry_after_seconds === undefined ? [] : [retry_after_seconds]
    ),
  );
  if (Number.isFinite(retryAfter)) {
    return {
      ok: false,
      error: attempts.some((attempt) =>
          !attempt.ok && attempt.error === "rate_limited"
        )
        ? "providers_rate_limited"
        : "pacing_unavailable",
      attempts,
      retry_after_seconds: retryAfter,
    };
  }
  return { ok: false, error: "all_providers_failed", attempts };
}
