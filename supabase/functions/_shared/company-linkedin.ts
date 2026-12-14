type Result = {
  title?: unknown;
  website?: unknown;
  link?: unknown;
  snippet?: unknown;
};

function companyKey(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(/ (?:gmbh|sarl|sas|ltd|limited|inc|llc|ag|corp|plc|bv|sa)$/u, "");
}

function domain(value: unknown) {
  try {
    const url = new URL(String(value));
    const host = url.hostname.replace(/^www\./, "");
    return ["https:", "http:"].includes(url.protocol) && !url.username &&
        !url.password && !url.port &&
        /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) &&
        !/(^|\.)(linkedin\.com|facebook\.com|instagram\.com|google\.com)$/.test(
          host,
        )
      ? host
      : "";
  } catch {
    return "";
  }
}

function companyPage(value: unknown) {
  try {
    const url = new URL(String(value));
    const slug = /^\/company\/([a-z0-9][a-z0-9-]*)\/?$/i.exec(url.pathname)
      ?.[1];
    return url.protocol === "https:" && !url.username && !url.password &&
        !url.port &&
        /^(?:www\.|[a-z]{2}\.)?linkedin\.com$/i.test(url.hostname) && slug
      ? "https://www.linkedin.com/company/" + slug.toLowerCase() + "/"
      : "";
  } catch {
    return "";
  }
}

export async function findLinkedInCompany(
  name: string,
  website: unknown,
  key: string,
) {
  const signal = AbortSignal.timeout(10_000);
  const company = companyKey(name);
  if (!company) return null;
  const exact = (title: unknown) =>
    typeof title === "string" && companyKey(title) === company;
  const quoted = (value: string) => '"' + value.replace(/["\\]/g, "") + '"';
  async function search(endpoint: "maps" | "search", q: string) {
    const response = await fetch("https://google.serper.dev/" + endpoint, {
      method: "POST",
      headers: { "X-API-KEY": key, "Content-Type": "application/json" },
      body: JSON.stringify({ q, num: 8 }),
      redirect: "error",
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("linkedin_lookup_unavailable");
    }
    return await response.json();
  }

  let officialDomain = domain(website);
  if (!officialDomain) {
    const { places } = await search("maps", quoted(name));
    const exactPlaces: Result[] = Array.isArray(places)
      ? places.filter((row) => row && exact(row.title))
      : [];
    const domains = new Set(exactPlaces.map((row) => domain(row.website)));
    if (domains.size !== 1 || domains.has("")) return null;
    officialDomain = [...domains][0];
  }
  const { organic } = await search(
    "search",
    "site:linkedin.com/company/ " + quoted(name) + " " + quoted(officialDomain),
  );
  const matches = new Set<string>();
  for (const row of Array.isArray(organic) ? organic as Result[] : []) {
    if (!row || typeof row.title !== "string") continue;
    const title = row.title.replace(/\s*(?:[|–-]\s*)?LinkedIn\s*$/i, "");
    const url = companyPage(row.link);
    const snippet = typeof row.snippet === "string" ? row.snippet : "";
    const mentions =
      snippet.toLowerCase().match(/[a-z0-9-]+(?:\.[a-z0-9-]+)+/g) ?? [];
    if (
      url && exact(title) &&
      mentions.some((value) =>
        value === officialDomain || value === "www." + officialDomain
      )
    ) {
      matches.add(url);
    }
  }
  return matches.size === 1 ? [...matches][0] : null;
}
