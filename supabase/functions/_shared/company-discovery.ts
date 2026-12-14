import type { CareerContact, CareerSiteResult } from "./career-page.ts";

const localCountries: [string, RegExp][] = [
  [
    "ma",
    /\b(maroc|morocco|casablanca|rabat|tanger|marrakech|agadir|oujda|fes|meknes|safi|kenitra|tetouan)\b/i,
  ],
  [
    "fr",
    /\b(france|paris|lyon|marseille|toulouse|lille|bordeaux|nantes|strasbourg)\b/i,
  ],
  ["be", /\b(belgique|belgium|bruxelles|brussels|liege)\b/i],
  ["de", /\b(allemagne|germany|berlin|munich|hamburg|frankfurt)\b/i],
  ["es", /\b(espagne|spain|madrid|barcelone|barcelona)\b/i],
  ["nl", /\b(pays-bas|netherlands|amsterdam|rotterdam)\b/i],
  ["tn", /\b(tunisie|tunisia|tunis|sfax|sousse)\b|تونس/i],
  ["dz", /\b(algerie|algeria|alger|algiers|oran)\b|الجزائر/i],
  ["eg", /\b(egypte|egypt|cairo|caire|alexandria)\b|مصر|القاهرة/i],
  ["ae", /\b(uae|emirats|emirates|dubai|abu dhabi|sharjah)\b|دبي|الإمارات/i],
  ["sa", /\b(saudi|saoudite|riyadh|riyad|jeddah|dammam)\b|السعودية|الرياض/i],
  ["qa", /\b(qatar|doha)\b|قطر|الدوحة/i],
  ["bh", /\b(bahrain|bahrein|manama)\b|البحرين|المنامة/i],
  ["kw", /\b(kuwait|koweit)\b|الكويت/i],
  ["om", /\b(oman|muscat)\b|سلطنة عمان|مسقط/i],
];

const europe = new Set(["fr", "be", "de", "es", "nl"]);
const gulf = new Set(["ae", "sa", "qa", "bh", "kw", "om"]);
const searchConcurrency = 6;
const maxGeneralDomains = 12;
const maxRecruitingDomains = 20;
const maxCareerFallbacks = 8;

type Row = Record<string, unknown>;
type Place = {
  title: string;
  address: string;
  categoryName: string;
  website: string;
  url: string;
  placeId: string;
  region: string;
  emails: string[];
  contact_evidence: CareerContact[];
  application_url: string | null;
};

function text(value: unknown, limit: number) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function website(value: unknown): URL | null {
  try {
    const url = new URL(text(value, 1_000));
    return ["https:", "http:"].includes(url.protocol) && !url.username &&
        !url.password && !url.port &&
        /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname)
      ? url
      : null;
  } catch {
    return null;
  }
}

async function search(
  endpoint: "maps" | "search",
  key: string,
  payload: Row,
  signal: AbortSignal,
): Promise<Row> {
  const response = await fetch("https://google.serper.dev/" + endpoint, {
    method: "POST",
    headers: { "X-API-KEY": key, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    redirect: "error",
    signal,
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new Error("provider_http_" + response.status);
  }
  return await response.json() as Row;
}

function roleEmails(results: unknown, domain: string, hiringOnly: boolean) {
  const role =
    /^(?:rh|hr|recrutement|recruitment|recruiting|career[s]?|jobs?|talent|contact|info|accueil|secretariat|hello|bonjour|office|direction)(?:[.+_-]|$)/;
  const hiring =
    /^(?:rh|hr|recrutement|recruitment|recruiting|careers?|jobs?|talent|candidatures?|hiring)(?:[.+_-]|$)/;
  const matches = new Map<string, { email: string; source_url: string }>();
  for (const result of Array.isArray(results) ? results : []) {
    const link = website(result?.link);
    if (
      !link ||
      (link.hostname !== domain && !link.hostname.endsWith("." + domain))
    ) continue;
    const snippet = text(result.snippet, 1_200).toLowerCase();
    for (
      const [email] of snippet.matchAll(
        /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g,
      )
    ) {
      const [mailbox, host] = email.split("@");
      if (
        (hiringOnly ? hiring : role).test(mailbox) &&
        (host === domain || host.endsWith("." + domain))
      ) matches.set(email, { email, source_url: link.href });
    }
  }
  return [...matches.values()].slice(0, 4);
}

export async function discoverCompanies(
  query: string,
  limit: number,
  key: string,
  hiringOnly = false,
  readSite?: (
    officialSite: string,
    fallbackCandidates: string[],
    signal: AbortSignal,
  ) => Promise<CareerSiteResult>,
) {
  const gl =
    localCountries.find(([, match]) =>
      match.test(query.normalize("NFD").replace(/\p{M}/gu, ""))
    )?.[0] ?? "ma";
  const queryLanguage = gulf.has(gl) ? "en" : "fr";
  const region = gl === "ma"
    ? "Morocco"
    : europe.has(gl)
    ? "Europe"
    : gulf.has(gl)
    ? "Asia"
    : "Global";
  const searchDeadline = AbortSignal.timeout(35_000);
  const signal = AbortSignal.any([searchDeadline, AbortSignal.timeout(22_000)]);
  const places: Place[] = [];
  const domains = new Map<string, Place[]>();
  try {
    const result = await search("maps", key, {
      q: query,
      gl,
      hl: queryLanguage,
      num: limit,
    }, signal);
    if (!Array.isArray(result.places)) {
      throw new Error("invalid_provider_response");
    }
    for (const row of result.places.slice(0, limit)) {
      const site = website(row?.website);
      const title = text(row?.title, 200);
      const placeId = text(row?.placeId, 200) || text(row?.cid, 200);
      if (!title) continue;
      const place: Place = {
        title,
        address: text(row.address, 240),
        categoryName: text(row.type ?? row.category, 200),
        website: site?.href ?? "",
        url: row.cid && /^\d+$/.test(String(row.cid))
          ? "https://maps.google.com/?cid=" + String(row.cid)
          : site?.href ?? "",
        placeId,
        region,
        emails: [],
        contact_evidence: [],
        application_url: null,
      };
      places.push(place);
      if (site) {
        const domain = site.hostname.replace(/^www\./, "");
        const group = domains.get(domain) ?? [];
        group.push(place);
        domains.set(domain, group);
      }
    }
  } catch {
    throw new Error("maps_unavailable");
  }

  const sites = [...domains].slice(
    0,
    hiringOnly ? maxRecruitingDomains : maxGeneralDomains,
  );
  let enrichmentFailures = 0;
  const noRecruitingAddress: typeof sites = [];
  const careerUrls = new Map<string, string>();

  // Query the search provider only. Official site URLs are evidence, not fetch targets.
  async function enrich(entries: typeof sites, careersOnly: boolean) {
    for (let i = 0; i < entries.length; i += searchConcurrency) {
      if (signal.aborted) {
        enrichmentFailures += entries.length - i;
        break;
      }
      const results = await Promise.allSettled(
        entries.slice(i, i + searchConcurrency).map(async (entry) => {
          const [domain, group] = entry;
          const scope = careersOnly
            ? '(inurl:careers OR inurl:jobs OR inurl:recrutement OR inurl:emploi OR "candidature spontanée" OR "التوظيف")'
            : '("@' + domain + '" OR recrutement OR careers OR contact)';
          const result = await search("search", key, {
            q: "site:" + domain + " " + scope,
            gl,
            hl: queryLanguage,
            num: 5,
          }, signal);
          const matches = roleEmails(result.organic, domain, hiringOnly);
          if (
            readSite && Array.isArray(result.organic) && !careerUrls.has(domain)
          ) {
            for (const item of result.organic) {
              const url = website(item?.link);
              if (
                url && url.hostname.replace(/^www\./, "") === domain &&
                /career|carri[eè]res?|offres?|recrut|jobs?|emploi|nous-rejoindre|vacanc|join-us|talents|karriere/i
                  .test(url.pathname)
              ) {
                careerUrls.set(domain, url.href);
                break;
              }
            }
          }
          for (const place of group) {
            place.contact_evidence = matches;
            place.emails = matches.map(({ email }) => email);
          }
          return matches.length ? null : entry;
        }),
      );
      for (const result of results) {
        if (result.status === "rejected") enrichmentFailures++;
        else if (result.value && !careersOnly) {
          noRecruitingAddress.push(result.value);
        }
      }
    }
  }

  await enrich(sites, false);
  if (hiringOnly) {
    await enrich(noRecruitingAddress.slice(0, maxCareerFallbacks), true);
  }
  const directDomainsRead = new Set<string>();
  const indexedEmails = new Set(places.flatMap((place) => place.emails));
  if (readSite && !searchDeadline.aborted) {
    const candidates = sites.slice().sort(([a], [b]) =>
      Number(careerUrls.has(b)) - Number(careerUrls.has(a))
    )
      .slice(0, 10);
    for (
      let i = 0;
      i < candidates.length && !searchDeadline.aborted;
      i += searchConcurrency
    ) {
      await Promise.all(
        candidates.slice(i, i + searchConcurrency).map(
          async ([domain, group]) => {
            const site = new URL(group[0].website);
            site.protocol = "https:";
            const paths = queryLanguage === "fr"
              ? ["/recrutement", "/carrieres", "/careers"]
              : ["/careers", "/jobs"];
            const indexedPage = careerUrls.get(domain);
            const fallback = paths.map((path) => new URL(path, site).href);
            if (indexedPage) fallback.unshift(indexedPage);
            const { contacts, pages_read, application_url } = await readSite(
              site.href,
              fallback,
              searchDeadline,
            );
            if (pages_read) directDomainsRead.add(domain);
            for (const place of group) {
              place.application_url = application_url;
              const combined = new Map(
                [...place.contact_evidence, ...contacts].map((
                  contact,
                ) => [contact.email, contact]),
              );
              const primary = new Set(contacts.map(({ email }) => email));
              place.contact_evidence = [...combined.values()].sort((a, b) =>
                Number(primary.has(b.email)) - Number(primary.has(a.email))
              ).slice(0, 4);
              place.emails = place.contact_evidence.map(({ email }) => email);
            }
          },
        ),
      );
    }
  }
  const directOnlyInboxes = new Set(
    places.flatMap((place) => place.emails).filter((email) =>
      !indexedEmails.has(email)
    ),
  ).size;
  return {
    enrichment_failures: enrichmentFailures,
    company_domains: [...domains.keys()],
    direct_domains_read: [...directDomainsRead],
    direct_pages_read: directDomainsRead.size,
    direct_only_inboxes: directOnlyInboxes,
    places_found: places.length,
    body: places.filter((place) => place.emails.length),
    application_places: places.filter((place) => place.application_url),
  };
}
