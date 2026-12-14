import assert from "node:assert/strict";
import { handleRequest } from "./index.ts";

Deno.test("searches businesses without requiring a job listing and accepts only company role addresses", async () => {
  const fetchOriginal = globalThis.fetch;
  const envKeys = ["SUPABASE_SERVICE_ROLE_KEY", "SERPER_API_KEY"];
  const envOriginal = envKeys.map((key) => Deno.env.get(key));
  Deno.env.set(envKeys[0], "fixture-service");
  Deno.env.set(envKeys[1], "fixture-serper");
  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.hostname, "google.serper.dev");
      const request = JSON.parse(String(init?.body));
      if (url.pathname === "/maps") {
        assert.equal(request.q, "Clinique Casablanca");
        return Response.json({
          places: [
            {
              title: "Sample Clinic",
              address: "Casablanca",
              website: "https://sample.example",
              cid: "123",
            },
            { title: "No website", address: "Casablanca" },
          ],
        });
      }
      return Response.json({
        organic: [
          {
            link: "https://sample.example/contact",
            snippet:
              "rh@sample.example alice@sample.example info@other.example",
          },
          { link: "https://other.example/", snippet: "jobs@sample.example" },
        ],
      });
    };
    const request = (authorized: boolean) =>
      new Request("https://fixture.invalid", {
        method: "POST",
        headers: authorized ? { Authorization: "Bearer fixture-service" } : {},
        body: JSON.stringify({ query: "Clinique Casablanca" }),
      });
    assert.equal((await handleRequest(request(false))).status, 401);
    const result = await (await handleRequest(request(true))).json();
    assert.equal(result.places_found, 2);
    assert.equal(result.body.length, 1);
    assert.deepEqual(result.body[0].emails, ["rh@sample.example"]);
    assert.equal(result.body[0].region, "Morocco");
  } finally {
    globalThis.fetch = fetchOriginal;
    envKeys.forEach((key, i) => {
      if (envOriginal[i] === undefined) Deno.env.delete(key);
      else Deno.env.set(key, envOriginal[i]);
    });
  }
});
