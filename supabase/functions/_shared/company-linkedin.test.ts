import assert from "node:assert/strict";
import { findLinkedInCompany } from "./company-linkedin.ts";

Deno.test("matches LinkedIn company pages by name and website and rejects ambiguity", async () => {
  const original = globalThis.fetch;
  let maps = [{ title: "Studio Web SARL", website: "https://studio-web.ma" }];
  const good = {
    title: "Studio Web | LinkedIn",
    link: "https://ma.linkedin.com/company/studio-web/?trk=search",
    snippet: "Website: www.studio-web.ma.",
  };
  let organic = [
    good,
    {
      ...good,
      link: "https://www.linkedin.com/company/studio-web-other/",
      snippet: "Website: studio-web.ma.example.com",
    },
    { ...good, link: "https://www.linkedin.com/in/studio-web/" },
    { ...good, link: "https://linkedin.com.example.com/company/studio-web/" },
  ];
  globalThis.fetch = (input) =>
    Promise.resolve(Response.json(
      new URL(String(input)).pathname === "/maps"
        ? { places: maps }
        : { organic },
    ));
  try {
    assert.equal(
      await findLinkedInCompany("Studio Web", null, "test"),
      "https://www.linkedin.com/company/studio-web/",
    );
    organic = [good, {
      ...good,
      link: "https://www.linkedin.com/company/another-studio/",
    }];
    assert.equal(
      await findLinkedInCompany("Studio Web", "https://studio-web.ma", "test"),
      null,
    );
    maps = [...maps, {
      title: "Studio Web",
      website: "https://other.example.com",
    }];
    organic = [good];
    assert.equal(await findLinkedInCompany("Studio Web", null, "test"), null);
  } finally {
    globalThis.fetch = original;
  }
});
