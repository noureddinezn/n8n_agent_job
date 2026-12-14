import assert from "node:assert/strict";
import {
  createOAuthState,
  decryptToken,
  encryptToken,
  generateCodeChallenge,
  generateCodeVerifier,
  gmailSendScope,
  verifyOAuthState,
} from "../_shared/gmail-oauth.ts";

const userId = "3428e19c-0cf1-4979-84e9-8dfc6a324926";
const from = "sender@example.invalid";
const serviceKey = "fixture-service-role-key";
const data = {
  user_id: userId,
  to: "recipient@example.invalid",
  subject: "Candidature à Rabat",
  text: "Bonjour, je suis intéressé.",
};
const env = {
  SUPABASE_URL: "https://supabase.example.invalid",
  SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  SUPABASE_ANON_KEY: "fixture-anon-key",
  FRONTEND_URL: "https://app.example.invalid",
  GOOGLE_CLIENT_ID: "fixture-client",
  GOOGLE_CLIENT_SECRET: "fixture-client-secret",
  GOOGLE_REDIRECT_URI: "https://edge.example.invalid/gmail-oauth-callback",
  GMAIL_TOKEN_ENCRYPTION_KEY: "12".repeat(32),
  GMAIL_OAUTH_STATE_SECRET: "fixture-state-secret",
};

function test(
  name: string,
  run: () => Promise<void> | void,
  mock?: typeof fetch,
) {
  Deno.test(name, async () => {
    const previous = Object.keys(env).map((key) =>
      [key, Deno.env.get(key)] as const
    );
    const realFetch = globalThis.fetch;
    try {
      for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
      globalThis.fetch = mock ??
        ((input) => Promise.reject(new Error("Unexpected fetch: " + input)));
      await run();
    } finally {
      globalThis.fetch = realFetch;
      for (const [key, value] of previous) {
        if (value === undefined) Deno.env.delete(key);
        else Deno.env.set(key, value);
      }
    }
  });
}

const send = async (
  body: unknown,
  authorization: string | null = "Bearer " + serviceKey,
) => {
  const { handleRequest } = await import("./index.ts");
  return handleRequest(
    new Request("https://edge.example.invalid/gmail-send", {
      method: "POST",
      headers: authorization === null ? {} : { Authorization: authorization },
      body: JSON.stringify(body),
    }),
  );
};
const statePayload = () => ({
  user_id: userId,
  code_verifier: generateCodeVerifier(),
  exp: Date.now() + 60_000,
});
const tamper = (value: string) =>
  (value[0] === "A" ? "B" : "A") + value.slice(1);
const decode = (value: string) =>
  Uint8Array.from(
    atob(value.replaceAll("-", "+").replaceAll("_", "/")),
    (character) => character.charCodeAt(0),
  );

test("AES-GCM round-trips UTF-8 and uses random IVs", async () => {
  const first = await encryptToken("jeton-é");
  const second = await encryptToken("jeton-é");
  assert.notDeepEqual(decode(first).slice(0, 12), decode(second).slice(0, 12));
  assert.equal(await decryptToken(first), "jeton-é");
  assert.equal(await decryptToken(second), "jeton-é");
});
test("AES-GCM rejects tampering and a different key", async () => {
  const token = await encryptToken("fixture");
  await assert.rejects(decryptToken(tamper(token)));
  Deno.env.set("GMAIL_TOKEN_ENCRYPTION_KEY", "34".repeat(32));
  await assert.rejects(decryptToken(token));
});
test("signed state round-trips and rejects tampered or expired state", async () => {
  const payload = statePayload();
  const signed = await createOAuthState(payload);
  assert.deepEqual(await verifyOAuthState(signed), payload);
  await assert.rejects(verifyOAuthState(tamper(signed)));
  await assert.rejects(
    verifyOAuthState(
      await createOAuthState({ ...payload, exp: Date.now() - 1000 }),
    ),
  );
});
test("PKCE generates base64url verifier and S256 challenge", async () => {
  const verifier = generateCodeVerifier();
  assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.match(await generateCodeChallenge(verifier), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(
    await generateCodeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
    "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  );
});
test("gmail-send requires the service-role bearer header", async () => {
  assert.equal((await send(data, null)).status, 401);
  assert.equal((await send(data, "Bearer untrusted")).status, 401);
});
test("gmail-send rejects invalid payload", async () => {
  assert.equal(
    (await send({ ...data, subject: "injected\r\nBcc: bad@example.invalid" }))
      .status,
    400,
  );
});
for (const account of [null, { status: "revoked" }]) {
  test(
    "gmail-send returns gmail_not_connected for " +
      (account?.status ?? "missing") + " account",
    async () => {
      const response = await send(data);
      assert.equal(response.status, 409);
      assert.equal((await response.json()).code, "gmail_not_connected");
    },
    (input) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, "/rest/v1/user_email_accounts");
      assert.equal(url.searchParams.get("user_id"), "eq." + userId);
      return Promise.resolve(Response.json(account ? [account] : []));
    },
  );
}

const steps: string[] = [];
test(
  "gmail-send asks for reauthorization without sending when the saved grant lacks Gmail permissions",
  async () => {
    const response = await send(data);
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error, "gmail_authorization_required");
  },
  (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/rest/v1/user_email_accounts");
    if (init?.method === "GET") {
      return Promise.resolve(
        Response.json([{
          id: "account",
          status: "connected",
          scopes: ["openid"],
        }]),
      );
    }
    assert.equal(init?.method, "PATCH");
    assert.equal(JSON.parse(String(init.body)).status, "error");
    return Promise.resolve(new Response(null, { status: 204 }));
  },
);

test(
  "a Gmail scope rejection releases the send for reauthorization",
  async () => {
    const response = await send(data);
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error, "gmail_authorization_required");
  },
  async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === "gmail.googleapis.com") {
      return Response.json({
        error: { details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }] },
      }, { status: 403 });
    }
    assert.equal(url.pathname, "/rest/v1/user_email_accounts");
    if (init?.method === "GET") {
      return Response.json([{
        id: "account",
        status: "connected",
        email_address: from,
        scopes: [gmailSendScope],
        access_token_enc: await encryptToken("fixture-access"),
        token_expires_at: new Date(Date.now() + 600_000).toISOString(),
      }]);
    }
    assert.equal(init?.method, "PATCH");
    assert.equal(JSON.parse(String(init.body)).status, "error");
    return new Response(null, { status: 204 });
  },
);

test(
  "gmail-send refreshes expired access and sends a UTF-8 MIME message",
  async () => {
    const response = await send(data);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true,
      id: "message-1",
      threadId: "thread-1",
      from,
    });
    assert.deepEqual(steps, ["lookup", "refresh", "persist", "send"]);
  },
  async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === env.SUPABASE_URL && init?.method === "GET") {
      steps.push("lookup");
      assert.equal(url.searchParams.get("user_id"), "eq." + userId);
      return Response.json([{
        id: "account-1",
        user_id: userId,
        email_address: from,
        status: "connected",
        scopes: [gmailSendScope],
        token_expires_at: "2000-01-01T00:00:00Z",
        refresh_token_enc: await encryptToken("old-refresh"),
      }]);
    }
    if (url.href === "https://oauth2.googleapis.com/token") {
      steps.push("refresh");
      const params = new URLSearchParams(String(init?.body));
      assert.equal(params.get("refresh_token"), "old-refresh");
      assert.equal(params.get("grant_type"), "refresh_token");
      return Response.json({ access_token: "new-access", expires_in: 3600 });
    }
    if (url.origin === env.SUPABASE_URL && init?.method === "PATCH") {
      steps.push("persist");
      const patch = JSON.parse(String(init.body));
      assert.equal(await decryptToken(patch.access_token_enc), "new-access");
      assert.equal(patch.status, "connected");
      assert.equal(patch.last_error, null);
      assert.ok(Date.parse(patch.token_expires_at) > Date.now());
      return new Response(null, { status: 204 });
    }
    assert.equal(
      url.href,
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    );
    steps.push("send");
    assert.equal(init?.method, "POST");
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      "Bearer new-access",
    );
    const { raw } = JSON.parse(String(init?.body));
    assert.match(raw, /^[A-Za-z0-9_-]+$/);
    const [headers, content] = new TextDecoder().decode(decode(raw)).split(
      "\r\n\r\n",
    );
    assert.ok(headers.includes("To: " + data.to));
    assert.ok(headers.includes("Content-Type: text/plain; charset=UTF-8"));
    assert.ok(headers.includes("Content-Transfer-Encoding: base64"));
    const encodedSubject = headers.match(/Subject: =\?UTF-8\?B\?([^?]+)\?=/)
      ?.[1];
    assert.ok(encodedSubject);
    assert.equal(
      new TextDecoder().decode(decode(encodedSubject)),
      data.subject,
    );
    assert.equal(new TextDecoder().decode(decode(content.trim())), data.text);
    return Response.json({ id: "message-1", threadId: "thread-1" });
  },
);
test("gmail-oauth-start responds to CORS preflight and rejects missing JWT", async () => {
  const { handleRequest } = await import("../gmail-oauth-start/index.ts");
  const url = "https://edge.example.invalid/gmail-oauth-start";
  const options = await handleRequest(new Request(url, { method: "OPTIONS" }));
  assert.equal(options.status, 200);
  assert.equal(
    options.headers.get("Access-Control-Allow-Origin"),
    env.FRONTEND_URL,
  );
  assert.equal(
    (await handleRequest(new Request(url, { method: "POST" }))).status,
    401,
  );
});
test("gmail-oauth-callback rejects tampered state before making a request", async () => {
  const { handleRequest } = await import("../gmail-oauth-callback/index.ts");
  const callback = new URL("https://edge.example.invalid/gmail-oauth-callback");
  callback.searchParams.set("code", "fixture-code");
  callback.searchParams.set(
    "state",
    tamper(await createOAuthState(statePayload())),
  );
  const result = await handleRequest(new Request(callback));
  assert.equal(result.status, 302);
  const redirect = new URL(result.headers.get("Location")!);
  assert.equal(
    redirect.origin + redirect.pathname,
    env.FRONTEND_URL + "/dashboard",
  );
  assert.equal(redirect.searchParams.get("gmail"), "error");
  assert.ok(redirect.searchParams.get("reason"));
});

test(
  "Gmail callback explains when send permission was declined without saving the account",
  async () => {
    const { handleRequest } = await import("../gmail-oauth-callback/index.ts");
    const callback = new URL(
      "https://edge.example.invalid/gmail-oauth-callback",
    );
    callback.searchParams.set("state", await createOAuthState(statePayload()));
    callback.searchParams.set("code", "fixture-code");
    const response = await handleRequest(new Request(callback));
    const redirect = new URL(response.headers.get("location")!);
    assert.equal(response.status, 302);
    assert.equal(redirect.searchParams.get("gmail"), "error");
    assert.match(
      redirect.searchParams.get("reason")!,
      /send email on your behalf/,
    );
  },
  (input) => {
    assert.equal(String(input), "https://oauth2.googleapis.com/token");
    return Promise.resolve(
      Response.json({ access_token: "fixture", scope: "openid" }),
    );
  },
);

test(
  "Gmail authorization returns to the local origin that started it",
  async () => {
    Deno.env.set("FRONTEND_URL", "http://localhost:5173");
    const { handleRequest: start } = await import(
      "../gmail-oauth-start/index.ts"
    );
    const { handleRequest: callback } = await import(
      "../gmail-oauth-callback/index.ts"
    );
    const { handleRequest: disconnect } = await import(
      "../gmail-oauth-disconnect/index.ts"
    );
    const origin = "http://127.0.0.1:5173";
    const request = new Request(
      "https://edge.example.invalid/gmail-oauth-start",
      {
        method: "POST",
        headers: { Origin: origin, Authorization: "Bearer fixture-user-jwt" },
      },
    );
    const response = await start(request);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
    const google = new URL((await response.json()).url);
    assert.equal(google.origin, "https://accounts.google.com");
    assert.equal(google.searchParams.get("code_challenge_method"), "S256");
    const url = new URL("https://edge.example.invalid/gmail-oauth-callback");
    url.searchParams.set("state", google.searchParams.get("state")!);
    url.searchParams.set("error", "access_denied");
    const denied = await callback(new Request(url));
    assert.equal(denied.status, 302);
    const redirected = new URL(denied.headers.get("Location")!);
    assert.equal(
      redirected.origin + redirected.pathname,
      origin + "/dashboard",
    );
    assert.equal(redirected.searchParams.get("gmail"), "error");
    const preflight = await disconnect(
      new Request("https://edge.example.invalid/gmail-oauth-disconnect", {
        method: "OPTIONS",
        headers: { Origin: origin },
      }),
    );
    assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), origin);
  },
  (input, init) => {
    assert.equal(new URL(String(input)).pathname, "/auth/v1/user");
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      "Bearer fixture-user-jwt",
    );
    return Promise.resolve(
      Response.json({ id: userId, role: "authenticated" }),
    );
  },
);
