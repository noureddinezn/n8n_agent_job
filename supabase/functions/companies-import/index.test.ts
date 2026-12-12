import assert from "node:assert/strict";
import { handleRequest } from "./index.ts";

const env = {
  SUPABASE_URL: "https://db.example.invalid",
  SUPABASE_ANON_KEY: "fixture-public-key",
  SUPABASE_SERVICE_ROLE_KEY: "fixture-service-role",
  FRONTEND_URL: "https://app.example.invalid",
};
const userToken = "fixture-user-jwt";

function test(name: string, run: () => Promise<void>, write?: typeof fetch) {
  Deno.test(name, async () => {
    const oldEnv = Object.keys(env).map((key) =>
      [key, Deno.env.get(key)] as const
    );
    const originalFetch = globalThis.fetch;
    const unexpected: string[] = [];
    try {
      for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
      globalThis.fetch = (input, init) => {
        const url = new URL(String(input));
        const headers = new Headers(init?.headers);
        if (url.href === env.SUPABASE_URL + "/auth/v1/user") {
          assert.equal(headers.get("apikey"), env.SUPABASE_ANON_KEY);
          if (headers.get("authorization") !== "Bearer " + userToken) {
            return Promise.resolve(
              Response.json({ message: "Invalid JWT" }, { status: 401 }),
            );
          }
          return Promise.resolve(
            Response.json({ id: "fixture-user", role: "authenticated" }),
          );
        }
        if (write) return write(input, init);
        unexpected.push(url.href);
        return Promise.reject(new Error("Unexpected outbound call"));
      };
      await run();
      assert.deepEqual(unexpected, []);
    } finally {
      globalThis.fetch = originalFetch;
      for (const [key, value] of oldEnv) {
        if (value === undefined) Deno.env.delete(key);
        else Deno.env.set(key, value);
      }
    }
  });
}

const endpoint = "https://edge.example.invalid/companies-import";
function post(body: unknown, token: string | null = userToken, raw = false) {
  return handleRequest(
    new Request(endpoint, {
      method: "POST",
      headers: token ? { Authorization: "Bearer " + token } : {},
      body: raw ? String(body) : JSON.stringify(body),
    }),
  );
}

test("returns CORS preflight without authenticating or writing", async () => {
  const response = await handleRequest(
    new Request(endpoint, { method: "OPTIONS" }),
  );
  assert.equal(response.status, 204);
  assert.equal(
    response.headers.get("Access-Control-Allow-Origin"),
    env.FRONTEND_URL,
  );
  assert.match(
    response.headers.get("Access-Control-Allow-Headers") ?? "",
    /authorization/,
  );
});

test("rejects missing, invalid, and service-role bearer tokens", async () => {
  for (
    const token of [
      null,
      "invalid",
      env.SUPABASE_SERVICE_ROLE_KEY,
      env.SUPABASE_ANON_KEY,
    ]
  ) {
    const response = await post({ rows: [{}] }, token);
    assert.equal(response.status, 401);
  }
});

test("rejects empty, oversized, and malformed requests", async () => {
  assert.equal((await post({ rows: [] })).status, 400);
  assert.equal(
    (await post({ rows: Array.from({ length: 501 }, () => ({})) })).status,
    400,
  );
  assert.equal((await post("{", userToken, true)).status, 400);
});

test(
  "normalizes, skips duplicates, and reports row errors and actual insert count",
  async () => {
    const response = await post({
      rows: [
        {
          name: " Studio ",
          email: " HELLO@Example.invalid ",
          website: " example.invalid/careers ",
          city: " Rabat ",
          country: " Morocco ",
          industry: " Software ",
          notes: "Private import note",
          source: "untrusted",
        },
        { name: "Email duplicate", email: "hello@example.invalid" },
        { name: "STUDIO", email: "jobs@example.invalid", city: "rabat" },
        { name: " ", email: "missing@example.invalid" },
        { name: "Bad email", email: "invalid@" },
        { name: "No email", city: "Rabat" },
        {
          name: "Bad link",
          email: "link@example.invalid",
          website: "javascript:alert(1)",
        },
        { name: "Existing", email: "existing@example.invalid" },
      ],
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual({
      ...result,
      errors: result.errors.map((item: { row: number }) => item.row),
    }, {
      ok: true,
      received: 8,
      imported: 1,
      skipped: 7,
      errors: [4, 5, 6, 7],
    });
    assert.match(result.errors[1].reason, /Email format/);
    assert.match(result.errors[2].reason, /Email is required/);
  },
  (input, init) => {
    assert.equal(
      String(input),
      env.SUPABASE_URL + "/rest/v1/rpc/import_companies",
    );
    assert.equal(init?.method, "POST");
    const headers = new Headers(init?.headers);
    assert.equal(
      headers.get("authorization"),
      "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
    );
    assert.equal(headers.get("apikey"), env.SUPABASE_SERVICE_ROLE_KEY);
    assert.deepEqual(JSON.parse(String(init?.body)), {
      p_rows: [
        {
          name: "Studio",
          email: "hello@example.invalid",
          website: "https://example.invalid/careers",
          city: "Rabat",
          location: "Rabat, Morocco",
          industry: "Software",
        },
        {
          name: "Existing",
          email: "existing@example.invalid",
          website: null,
          city: null,
          location: null,
          industry: null,
        },
      ],
    });
    return Promise.resolve(Response.json(1));
  },
);

test("reports invalid rows without calling the import RPC", async () => {
  const response = await post({
    rows: [null, { name: "Example", email: 123 }],
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.imported, 0);
  assert.equal(result.skipped, 2);
  assert.deepEqual(result.errors.map((item: { row: number }) => item.row), [
    1,
    2,
  ]);
});

test(
  "does not expose database errors",
  async () => {
    const response = await post({
      rows: [{ name: "Example", email: "hr@example.invalid" }],
    });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "import_failed",
    });
  },
  () =>
    Promise.resolve(
      Response.json({ message: "sensitive database details" }, { status: 500 }),
    ),
);
