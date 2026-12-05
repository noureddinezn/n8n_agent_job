import assert from "node:assert/strict";
import { handleRequest } from "./index.ts";

const serviceKey = "fixture-service-role";
const providerKeys = ["GEMINI", "OPENROUTER", "NVIDIA", "OPENAI"];
const envNames = [
  "SUPABASE_SERVICE_ROLE_KEY",
  "LLM_PROVIDER_TIMEOUT_MS",
  ...providerKeys.flatMap((name) => [name + "_API_KEY", name + "_MODEL"]),
];
const prompt = { prompt: "Draft a short introduction." };
let clockMs = 0;

function test(
  name: string,
  env: Record<string, string>,
  run: () => Promise<void>,
  mock?: typeof fetch,
) {
  Deno.test(name, async () => {
    const original = new Map(envNames.map((key) => [key, Deno.env.get(key)]));
    const originalFetch = globalThis.fetch;
    try {
      for (const key of envNames) Deno.env.delete(key);
      Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", serviceKey);
      for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
      let unexpectedCalls = 0;
      globalThis.fetch = mock ?? (() => {
        unexpectedCalls++;
        return Promise.reject(new Error("Unexpected provider call"));
      });
      await run();
      assert.equal(unexpectedCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
      for (const [key, value] of original) {
        if (value === undefined) Deno.env.delete(key);
        else Deno.env.set(key, value);
      }
    }
  });
}

function post(
  body: unknown,
  authorization: string | null = "Bearer " + serviceKey,
  raw = false,
) {
  return handleRequest(
    new Request("https://fixture.example.invalid/llm-generate", {
      method: "POST",
      headers: authorization === null ? {} : { Authorization: authorization },
      body: raw ? String(body) : JSON.stringify(body),
    }),
  );
}

const chat = (content: string) =>
  Response.json({ choices: [{ message: { content } }] });

test(
  "uses 55 seconds per provider and caps fallbacks at the overall deadline",
  {
    GEMINI_API_KEY: "gemini",
    OPENROUTER_API_KEY: "router",
    NVIDIA_API_KEY: "unreached",
  },
  async () => {
    clockMs = 0;
    const originalNow = performance.now;
    const originalWarn = console.warn;
    const failures: Record<string, unknown>[] = [];
    try {
      performance.now = () => clockMs;
      console.warn = (label, details) => {
        if (label === "llm-router provider failed") failures.push(details);
      };
      const response = await post(prompt);
      assert.equal(response.status, 502);
      assert.deepEqual(
        failures.map(({ provider, timeoutMs }) => [provider, timeoutMs]),
        [
          ["gemini", 55_000],
          ["openrouter", 25_000],
        ],
      );
      const result = await response.json();
      assert.deepEqual(
        result.attempts.map(({ provider }: { provider: string }) => provider),
        ["gemini", "openrouter"],
      );
    } finally {
      performance.now = originalNow;
      console.warn = originalWarn;
    }
  },
  (url) => {
    clockMs += String(url).includes("googleapis.com") ? 55_000 : 25_000;
    return Promise.resolve(new Response("fixture", { status: 503 }));
  },
);

test("honors the timeout setting and gives the request override precedence", {
  OPENROUTER_API_KEY: "router",
  LLM_PROVIDER_TIMEOUT_MS: "32000",
}, async () => {
  const originalWarn = console.warn;
  const timeouts: number[] = [];
  try {
    console.warn = (label, details) => {
      if (label === "llm-router provider failed") {
        timeouts.push(details.timeoutMs);
      }
    };
    assert.equal((await post(prompt)).status, 502);
    assert.equal((await post({ ...prompt, timeout_ms: 5_000 })).status, 502);
    assert.deepEqual(timeouts, [32_000, 5_000]);
  } finally {
    console.warn = originalWarn;
  }
}, () => Promise.resolve(new Response(null, { status: 503 })));
const gemini = (text: string) =>
  Response.json({
    candidates: [{
      content: { parts: [{ text: "hidden", thought: true }, { text }] },
    }],
  });

test("rejects missing or invalid authorization", {}, async () => {
  assert.equal((await post(prompt, null)).status, 401);
  assert.equal((await post(prompt, "Bearer incorrect")).status, 401);
  Deno.env.delete("SUPABASE_SERVICE_ROLE_KEY");
  assert.equal((await post(prompt)).status, 401);
});

test("rejects invalid JSON and generation options", {}, async () => {
  for (
    const payload of [
      null,
      [],
      {},
      { prompt: " " },
      { ...prompt, system: 12 },
      { ...prompt, response_format: "xml" },
      { ...prompt, timeout_ms: 0 },
      { ...prompt, max_tokens: 1.5 },
      { ...prompt, temperature: -1 },
    ]
  ) {
    assert.equal((await post(payload)).status, 400);
  }
  assert.equal((await post("{invalid", undefined, true)).status, 400);
});

test("uses Gemini first and maps native JSON generation options", {
  GEMINI_API_KEY: "gemini-fixture",
  OPENROUTER_API_KEY: "unused",
  GEMINI_MODEL: "gemini-override",
}, async () => {
  const response = await post({
    ...prompt,
    system: "Write briefly.",
    response_format: "json",
    temperature: 0,
    max_tokens: 99,
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    provider: "gemini",
    model: "gemini-override",
    content: '{"intro":"hi"}',
    attempts: [{ provider: "gemini", ok: true, status: 200 }],
  });
}, (url, init) => {
  assert.equal(
    String(url),
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-override:generateContent",
  );
  assert.equal(
    new Headers(init?.headers).get("x-goog-api-key"),
    "gemini-fixture",
  );
  assert.deepEqual(JSON.parse(String(init?.body)), {
    contents: [{ role: "user", parts: [{ text: prompt.prompt }] }],
    systemInstruction: { parts: [{ text: "Write briefly." }] },
    generationConfig: {
      temperature: 0,
      maxOutputTokens: 99,
      responseMimeType: "application/json",
    },
  });
  return Promise.resolve(gemini('{"intro":"hi"}'));
});

test("falls back from Gemini 429 and OpenRouter 503 to NVIDIA", {
  GEMINI_API_KEY: "gemini",
  OPENROUTER_API_KEY: "router",
  NVIDIA_API_KEY: "nvidia",
  OPENAI_API_KEY: "unused",
}, async () => {
  const response = await post(prompt);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    provider: "nvidia",
    model: "meta/llama-3.1-70b-instruct",
    content: "Draft",
    attempts: [
      { provider: "gemini", ok: false, status: 429, error: "http_error" },
      { provider: "openrouter", ok: false, status: 503, error: "http_error" },
      { provider: "nvidia", ok: true, status: 200 },
    ],
  });
}, (url, init) => {
  const host = new URL(String(url)).hostname;
  if (host === "generativelanguage.googleapis.com") {
    assert.match(String(url), /gemini-2\.5-flash:generateContent$/);
    return Promise.resolve(new Response(null, { status: 429 }));
  }
  if (host === "openrouter.ai") {
    assert.equal(
      JSON.parse(String(init?.body)).model,
      "google/gemini-2.0-flash-001",
    );
    return Promise.resolve(new Response(null, { status: 503 }));
  }
  assert.equal(
    String(url),
    "https://integrate.api.nvidia.com/v1/chat/completions",
  );
  assert.equal(
    new Headers(init?.headers).get("Authorization"),
    "Bearer nvidia",
  );
  return Promise.resolve(chat("Draft"));
});

test("skips missing and blank keys and uses OpenAI", {
  GEMINI_API_KEY: "  ",
  OPENAI_API_KEY: "openai-fixture",
}, async () => {
  const response = await post({
    ...prompt,
    max_tokens: 50,
    response_format: "json",
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.provider, "openai");
  assert.deepEqual(result.attempts, [{
    provider: "openai",
    ok: true,
    status: 200,
  }]);
}, (url, init) => {
  assert.equal(String(url), "https://api.openai.com/v1/chat/completions");
  const body = JSON.parse(String(init?.body));
  assert.equal(body.model, "gpt-4o-mini");
  assert.equal(body.max_completion_tokens, 50);
  assert.deepEqual(body.response_format, { type: "json_object" });
  assert.match(body.messages[0].content, /JSON/);
  return Promise.resolve(chat('{"answer":"ok"}'));
});

test(
  "returns sanitized 502 diagnostics when all configured providers fail",
  {
    GEMINI_API_KEY: "private-fixture-key",
    OPENAI_API_KEY: "another-private-key",
  },
  async () => {
    const response = await post(prompt);
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "all_providers_failed",
      attempts: [
        { provider: "gemini", ok: false, status: 500, error: "http_error" },
        { provider: "openai", ok: false, error: "network_error" },
      ],
    });
  },
  (url) =>
    String(url).includes("googleapis.com")
      ? Promise.resolve(new Response("private-fixture-key", { status: 500 }))
      : Promise.reject(new Error("another-private-key")),
);

test(
  "returns 502 with no attempts when no providers are configured",
  {},
  async () => {
    const response = await post(prompt);
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "all_providers_failed",
      attempts: [],
    });
  },
);

test("falls back after a timeout, empty content, and invalid JSON", {
  GEMINI_API_KEY: "gemini",
  OPENROUTER_API_KEY: "router",
  NVIDIA_API_KEY: "nvidia",
  OPENAI_API_KEY: "openai",
}, async () => {
  const response = await post({
    ...prompt,
    timeout_ms: 30,
    response_format: "json",
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.provider, "openai");
  assert.deepEqual(
    result.attempts.map((attempt: { error?: string }) => attempt.error),
    [
      "timeout",
      "empty_content",
      "invalid_json",
      undefined,
    ],
  );
}, (url, init) => {
  const host = new URL(String(url)).hostname;
  if (host === "generativelanguage.googleapis.com") {
    return new Promise((_resolve, reject) =>
      init?.signal?.addEventListener(
        "abort",
        () => reject(init.signal?.reason),
        { once: true },
      )
    );
  }
  return Promise.resolve(
    chat(
      host === "openrouter.ai"
        ? "   "
        : host === "integrate.api.nvidia.com"
        ? "bad JSON"
        : "{}",
    ),
  );
});
