import assert from "node:assert/strict";
import { handleRequest } from "./index.ts";

const adminId = "00000000-0000-4000-8000-000000000001";
const targetId = "00000000-0000-4000-8000-000000000002";
const endpoint = "https://edge.example.invalid/admin-users";
const env = {
  SUPABASE_URL: "https://db.example.invalid",
  SUPABASE_ANON_KEY: "fixture-public-key",
  SUPABASE_SERVICE_ROLE_KEY: "fixture-service-role",
  FRONTEND_URL: "https://app.example.invalid",
  ADMIN_EMAILS: "",
};
const adminToken = "fixture-admin-jwt";
const target = {
  id: targetId,
  full_name: "Example User",
  email: "user@example.invalid",
  role: "user",
  account_status: "unpaid",
  plan: "free",
  created_at: "2026-12-05T10:00:00Z",
};

function test(name: string, run: () => Promise<void>, options: {
  profile?: { role: string; account_status: string };
  mock?: typeof fetch;
  bootstrap?: boolean;
  existingAdmin?: boolean;
} = {}) {
  Deno.test(name, async () => {
    const saved = new Map(
      Object.keys(env).map((key) => [key, Deno.env.get(key)]),
    );
    const originalFetch = globalThis.fetch;
    const unexpected: string[] = [];
    try {
      for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
      if (options.bootstrap) {
        Deno.env.set("ADMIN_EMAILS", " bootstrap@example.invalid ");
      }
      globalThis.fetch = (input, init) => {
        const url = new URL(String(input));
        const headers = new Headers(init?.headers);
        if (url.pathname === "/auth/v1/user") {
          assert.equal(headers.get("apikey"), env.SUPABASE_ANON_KEY);
          if (headers.get("authorization") !== "Bearer " + adminToken) {
            return Promise.resolve(
              Response.json({ message: "Invalid JWT" }, { status: 401 }),
            );
          }
          return Promise.resolve(Response.json({
            id: adminId,
            role: "authenticated",
            email: "bootstrap@example.invalid",
            email_confirmed_at: "2026-12-05T00:00:00Z",
            user_metadata: { role: "admin" },
          }));
        }
        assert.equal(
          headers.get("authorization"),
          "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
        );
        assert.equal(headers.get("apikey"), env.SUPABASE_SERVICE_ROLE_KEY);
        if (init?.method === "GET" && url.pathname === "/rest/v1/profiles") {
          if (url.searchParams.get("id") === "eq." + adminId) {
            return Promise.resolve(
              Response.json([
                options.profile ?? { role: "admin", account_status: "active" },
              ]),
            );
          }
          assert.equal(url.searchParams.get("role"), "eq.admin");
          return Promise.resolve(
            Response.json(options.existingAdmin ? [{ id: targetId }] : []),
          );
        }
        if (options.mock) return options.mock(input, init);
        unexpected.push(url.pathname);
        return Promise.reject(new Error("Unexpected admin operation"));
      };
      await run();
      assert.deepEqual(unexpected, []);
    } finally {
      globalThis.fetch = originalFetch;
      for (const [key, value] of saved) {
        if (value === undefined) Deno.env.delete(key);
        else Deno.env.set(key, value);
      }
    }
  });
}

function call(
  method: string,
  query = "",
  body?: unknown,
  token: string | null = adminToken,
) {
  return handleRequest(
    new Request(endpoint + query, {
      method,
      headers: token ? { Authorization: "Bearer " + token } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

test("CORS preflight and missing or invalid user JWT", async () => {
  const preflight = await call("OPTIONS", "", undefined, null);
  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("Access-Control-Allow-Origin"),
    env.FRONTEND_URL,
  );
  for (
    const token of [
      null,
      "invalid",
      env.SUPABASE_SERVICE_ROLE_KEY,
      env.SUPABASE_ANON_KEY,
    ]
  ) {
    assert.equal((await call("GET", "", undefined, token)).status, 401);
  }
});

test("allows both local Vite hosts on the configured port", async () => {
  Deno.env.set("FRONTEND_URL", "http://localhost:5173");
  for (const origin of ["http://localhost:5173", "http://127.0.0.1:5173"]) {
    const response = await handleRequest(
      new Request(endpoint, {
        method: "OPTIONS",
        headers: { Origin: origin },
      }),
    );
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
    assert.equal(response.headers.get("Vary"), "Origin");
  }
  const response = await handleRequest(
    new Request(endpoint, {
      method: "OPTIONS",
      headers: { Origin: "http://127.0.0.1:5174" },
    }),
  );
  assert.equal(
    response.headers.get("Access-Control-Allow-Origin"),
    "http://localhost:5173",
  );
});

test("does not allow local origins for a production frontend", async () => {
  const response = await handleRequest(
    new Request(endpoint, {
      method: "OPTIONS",
      headers: { Origin: "http://127.0.0.1:5173" },
    }),
  );
  assert.equal(
    response.headers.get("Access-Control-Allow-Origin"),
    env.FRONTEND_URL,
  );
});

test(
  "denies non-admin callers even if user metadata claims admin",
  async () => {
    const response = await call("GET");
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, "forbidden_admin_only");
  },
  { profile: { role: "user", account_status: "active" } },
);

test("denies suspended administrators", async () => {
  assert.equal((await call("GET")).status, 403);
}, { profile: { role: "admin", account_status: "suspended" } });

test("lists users with search, status, and a pagination offset", async () => {
  const response = await call(
    "GET",
    "?search=example&status=unpaid&limit=1&offset=10&summary=true",
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    users: [{ ...target, gmail_connected: true, applications_count: 3 }],
    next_offset: 11,
    summary: {
      total: 13,
      pending_approval: 3,
      active: 7,
      unpaid: 2,
      suspended: 1,
    },
  });
}, {
  mock: (input, init) => {
    if (init?.method === "HEAD") {
      const url = new URL(String(input));
      const counts = {
        "eq.pending_approval": 3,
        "eq.active": 7,
        "eq.unpaid": 2,
        "eq.suspended": 1,
      };
      const status = url.searchParams.get(
        "account_status",
      ) as keyof typeof counts;
      assert.equal(url.pathname, "/rest/v1/profiles");
      assert.ok(counts[status]);
      return Promise.resolve(
        new Response(null, {
          headers: { "Content-Range": "0-0/" + counts[status] },
        }),
      );
    }
    assert.equal(
      String(input),
      env.SUPABASE_URL + "/rest/v1/rpc/admin_list_users",
    );
    assert.deepEqual(JSON.parse(String(init?.body)), {
      p_search: "example",
      p_status: "unpaid",
      p_limit: 2,
      p_offset: 10,
    });
    return Promise.resolve(
      Response.json([{
        ...target,
        gmail_connected: true,
        applications_count: 3,
      }, { id: "another" }]),
    );
  },
});

test(
  "permits a verified bootstrap email before the first admin is created",
  async () => {
    assert.equal((await call("GET")).status, 200);
  },
  {
    bootstrap: true,
    profile: { role: "user", account_status: "active" },
    mock: () => Promise.resolve(Response.json([])),
  },
);

test(
  "bootstrap allowlist cannot restore admin access after an admin exists",
  async () => {
    assert.equal((await call("GET")).status, 403);
  },
  {
    bootstrap: true,
    existingAdmin: true,
    profile: { role: "user", account_status: "active" },
  },
);

test(
  "can mark a target unpaid and then suspend the unpaid account",
  async () => {
    for (const status of ["unpaid", "suspended"]) {
      const response = await call("PATCH", "", {
        id: targetId,
        account_status: status,
        plan: "pro",
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).user.account_status, status);
    }
  },
  {
    mock: (input, init) => {
      const url = new URL(String(input));
      assert.equal(init?.method, "PATCH");
      assert.equal(url.pathname, "/rest/v1/profiles");
      assert.equal(url.searchParams.get("id"), "eq." + targetId);
      const changes = JSON.parse(String(init?.body));
      assert.deepEqual(Object.keys(changes), ["account_status", "plan"]);
      return Promise.resolve(Response.json([{ ...target, ...changes }]));
    },
  },
);

test("blocks self-demotion, self-suspension, and unsafe profile fields", async () => {
  for (
    const changes of [{ role: "user" }, { account_status: "suspended" }, {
      account_status: "unpaid",
    }]
  ) {
    const response = await call("PATCH", "", { user_id: adminId, ...changes });
    assert.equal(response.status, 400);
    assert.equal(
      (await response.json()).error,
      "cannot_restrict_own_admin_account",
    );
  }
  const unsafe = await call("PATCH", "", {
    user_id: targetId,
    email: "changed@example.invalid",
  });
  assert.equal(unsafe.status, 400);
  assert.equal((await unsafe.json()).error, "invalid_profile_field");
});

test(
  "hard-deletes a target through the Auth Admin API and blocks self-deletion",
  async () => {
    const blocked = await call("DELETE", "?user_id=" + adminId);
    assert.equal(blocked.status, 400);
    assert.equal(
      (await blocked.json()).error,
      "cannot_delete_own_admin_account",
    );
    const response = await call("DELETE", "", { id: targetId });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, user_id: targetId });
  },
  {
    mock: (input, init) => {
      assert.equal(
        String(input),
        env.SUPABASE_URL + "/auth/v1/admin/users/" + targetId,
      );
      if (init?.method === "GET") {
        return Promise.resolve(Response.json({ id: targetId }));
      }
      assert.equal(init?.method, "DELETE");
      assert.deepEqual(JSON.parse(String(init?.body)), {
        should_soft_delete: false,
      });
      return Promise.resolve(Response.json({ id: targetId }));
    },
  },
);
