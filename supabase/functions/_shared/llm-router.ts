export interface GenerationOptions {
  system?: string;
  prompt: string;
  temperature?: number;
  max_tokens?: number;
  response_format?: "text" | "json";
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

type Provider = typeof providers[number];
type Failure =
  | "http_error"
  | "timeout"
  | "network_error"
  | "empty_content"
  | "invalid_response"
  | "invalid_json";
type Attempt = {
  provider: Provider["id"];
  status?: number;
} & ({ ok: true } | { ok: false; error: Failure });

type GenerationResult =
  | {
    ok: true;
    provider: Provider["id"];
    model: string;
    content: string;
    attempts: Attempt[];
  }
  | { ok: false; error: "all_providers_failed"; attempts: Attempt[] };

function buildRequest(
  provider: Provider,
  model: string,
  options: GenerationOptions,
) {
  const json = options.response_format === "json";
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
        },
      },
    };
  }

  const system = [
    options.system,
    json ? "Return a valid JSON object." : undefined,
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
      response_format: json ? { type: "json_object" } : undefined,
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

export async function generateWithFallback(
  options: GenerationOptions,
  deadline = performance.now() + generationBudgetMs,
): Promise<GenerationResult> {
  const attempts: Attempt[] = [];
  const configuredTimeoutMs = providerTimeout(options);
  for (const provider of providers) {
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
    const timeoutMs = Math.min(configuredTimeoutMs, remaining);
    function fail(error: Failure, status?: number) {
      const failure = { ...attempt, ok: false as const, status, error };
      attempts.push(failure);
      // Provider error bodies can contain request or credential details.
      console.warn("llm-router provider failed", {
        ...failure,
        elapsedMs: Math.round(performance.now() - start),
        timeoutMs,
      });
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
      const content = readContent(provider.id, data);
      if (!content.trim()) {
        fail("empty_content", status);
        continue;
      }
      if (options.response_format === "json") {
        try {
          JSON.parse(content);
        } catch {
          fail("invalid_json", status);
          continue;
        }
      }
      attempts.push({ ...attempt, ok: true, status });
      return { ok: true, provider: provider.id, model, content, attempts };
    } catch {
      fail(controller.signal.aborted ? "timeout" : "network_error");
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, error: "all_providers_failed", attempts };
}
