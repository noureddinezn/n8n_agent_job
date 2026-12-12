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
];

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

function roleEmails(results: unknown, domain: string) {
  const role =
    /^(?:rh|hr|recrutement|recruitment|recruiting|career[s]?|jobs?|talent|contact|info|accueil|secretariat|hello|bonjour|office|direction)(?:[.+_-]|$)/;
  const emails = new Set<string>();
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
        role.test(mailbox) && (host === domain || host.endsWith("." + domain))
      ) emails.add(email);
    }
  }
  return [...emails].slice(0, 4);
}

export async function handleRequest(req: Request): Promise<Response> {
  const authorization = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (
    !authorization ||
    req.headers.get("Authorization") !== "Bearer " + authorization
  ) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  if (req.method !== "POST") {
    return Response.json({ ok: false, error: "method_not_allowed" }, {
      status: 405,
      headers: { Allow: "POST" },
    });
  }
  const input = await req.json().catch(() => null);
  const query = text(input?.query, 160);
  const limit = input?.limit ?? 20;
  if (!query || !Number.isInteger(limit) || limit < 1 || limit > 20) {
    return Response.json({ ok: false, error: "invalid_request" }, {
      status: 400,
    });
  }
  const key = Deno.env.get("SERPER_API_KEY")?.trim();
  if (!key) {
    return Response.json({
      ok: false,
      error: "not_configured",
      places_found: 0,
      body: [],
    });
  }

  const gl =
    localCountries.find(([, match]) =>
      match.test(query.normalize("NFD").replace(/\p{M}/gu, ""))
    )?.[0] ?? "ma";
  const signal = AbortSignal.timeout(22_000);
  const places: Place[] = [];
  const domains = new Map<string, Place[]>();
  try {
    const result = await search("maps", key, {
      q: query,
      gl,
      hl: "fr",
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
        region: gl === "ma" ? "Morocco" : "Europe",
        emails: [],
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
    return Response.json({
      ok: false,
      error: "maps_unavailable",
      places_found: 0,
      body: [],
    }, { status: 502 });
  }

  const sites = [...domains].slice(0, 12);
  // The provider controls indexing. Fetch only search snippets from the fixed API host.
  for (let i = 0; i < sites.length && !signal.aborted; i += 6) {
    await Promise.allSettled(
      sites.slice(i, i + 6).map(async ([domain, group]) => {
        const result = await search("search", key, {
          q: "site:" + domain + ' ("@' + domain +
            '" OR recrutement OR contact)',
          gl,
          hl: "fr",
          num: 5,
        }, signal);
        const emails = roleEmails(result.organic, domain);
        for (const place of group) place.emails = emails;
      }),
    );
  }
  return Response.json({
    ok: true,
    places_found: places.length,
    body: places.filter((place) => place.emails.length),
  });
}

if (import.meta.main) Deno.serve(handleRequest);
