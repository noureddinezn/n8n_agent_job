import assert from "node:assert/strict";
import {
  careerPageUrl,
  extractCareerContacts,
  findCareerLinks,
  publicIpv4,
  readCareerSite,
} from "./career-page.ts";

Deno.test("reads explicit application contacts without accepting footer or external addresses", () => {
  const page = new URL("https://www.firm.example/recrutement");
  const results = extractCareerContacts(
    `
    <header><a href="mailto:rh@firm.example">Candidature</a></header>
    <p>Envoyez votre CV à <a href="mailto:info%40firm.example?subject=CV">Postuler</a>.</p>
    <p>Send your application to jobs@hiring.firm.example.</p>
    <p>Send your application to jobs@other.example.</p>
    <p>Support and billing: commercial@firm.example</p>
    <footer><p>Envoyez votre CV à contact@firm.example.</p></footer>
  `,
    page,
  );
  assert.deepEqual(results.map(({ email }) => email), [
    "info@firm.example",
    "jobs@hiring.firm.example",
  ]);
  assert.ok(results.every((contact) => contact.source_url === page.href));
  assert.match(results[0].application_evidence ?? "", /Envoyez votre CV/);
});

Deno.test("finds official recruitment links even when their paths are opaque", () => {
  const homepage = new URL("https://www.firm.com/");
  assert.deepEqual(
    findCareerLinks(
      `
    <a href="/jobs">More details</a>
    <a href="/fr/qui-sommes-nous/equipe#vacancies">Nous rejoindre</a>
    <a href="https://firm.com/ar/opportunities" aria-label="وظائف"></a>
    <a href="https://unrelated.com/careers">Careers</a>
    <a href="/contact">Contact</a>
  `,
      homepage,
    ),
    [
      "https://www.firm.com/fr/qui-sommes-nous/equipe",
      "https://firm.com/ar/opportunities",
      "https://www.firm.com/jobs",
    ],
  );
});

Deno.test("reads the official homepage link before a guessed address", async () => {
  const visited: string[] = [];
  const result = await readCareerSite(
    "https://firm.com",
    ["https://firm.com/careers"],
    new AbortController().signal,
    (url) => {
      visited.push(url.pathname);
      return Promise.resolve({
        url,
        html: url.pathname === "/"
          ? '<a href="/fr/equipe">Nous rejoindre</a>'
          : "<p>Envoyez votre CV à contact@firm.com.</p>",
      });
    },
  );
  assert.deepEqual(visited, ["/", "/fr/equipe"]);
  assert.equal(result.pages_read, 1);
  assert.equal(result.contacts[0].email, "contact@firm.com");
  assert.equal(result.contacts[0].source_url, "https://firm.com/fr/equipe");
});

Deno.test("returns an application link when a career page directs to an official form", async () => {
  const result = await readCareerSite(
    "https://firm.com/",
    ["https://firm.com/recrutement"],
    new AbortController().signal,
    (url) =>
      Promise.resolve(
        url.pathname === "/" ? null : {
          url,
          html: `<a href="https://lookalike.com/firm">Apply now</a>
        <a href="https://jobs.lever.co/firm/role/apply">Apply now</a>`,
        },
      ),
  );
  assert.equal(result.pages_read, 1);
  assert.deepEqual(result.contacts, []);
  assert.equal(result.application_url, "https://jobs.lever.co/firm/role/apply");
});

Deno.test("restricts direct reads to HTTPS careers paths on the company's own host", () => {
  for (
    const url of [
      "http://example.com/careers",
      "https://example.com:6000/careers",
      "https://fake.example.net/careers",
      "https://user@example.com/careers",
      "https://example.com/marketing",
      "https://127.0.0.1/careers",
      "https://example.test/careers",
    ]
  ) assert.equal(careerPageUrl(url, "https://example.com"), null, url);
  assert.equal(
    careerPageUrl("https://www.example.com/careers#jobs", "https://example.com")
      ?.href,
    "https://www.example.com/careers",
  );
});

Deno.test("rejects nonpublic destination addresses before connecting", () => {
  for (
    const address of [
      "0.0.0.0",
      "127.0.0.1",
      "10.1.1.1",
      "100.64.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "192.168.2.1",
      "198.18.0.2",
      "203.0.113.1",
      "239.1.1.1",
      "255.255.255.255",
      "::ffff:127.0.0.1",
    ]
  ) assert.equal(publicIpv4(address), false, address);
  assert.equal(publicIpv4("93.184.216.34"), true);
});
