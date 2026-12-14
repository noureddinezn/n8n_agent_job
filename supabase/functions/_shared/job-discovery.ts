export const indexedJobSites = {
  linkedin: ["linkedin.com", "/jobs/view/", /^\/jobs\/view\/[^/]*\d+\/?$/],
  indeed: ["indeed.com", "/viewjob", /^\/(?:viewjob|rc\/clk)$/],
  rekrute: ["rekrute.com", "/offre-emploi", /^\/offre-emploi[^/]+\.html$/i],
  emploi_ma: [
    "emploi.ma",
    "/offre-emploi-maroc/",
    /^\/offre-emploi-maroc\/[^/]+\/?$/,
  ],
  stagiaires_ma: [
    "stagiaires.ma",
    "/stage-emploi-maroc/",
    /^\/stage-emploi-maroc\/\d+-[^/]+\/?$/,
  ],
  anapec: [
    "anapec.org",
    "/offre/",
    /^\/(?:[^/]+\/)*offre\/(?:detail\/)?[^/]+\/?$/i,
  ],
  dreamjob: ["dreamjob.ma", "/emploi/", /^\/emploi\/[a-z0-9][a-z0-9-]+\/?$/i],
  wuzzuf: ["wuzzuf.net", "/jobs/p/", /^\/jobs\/p\/[\w-]+\/?$/i],
  keejob: [
    "keejob.com",
    "/offres-emploi/",
    /^\/offres-emploi\/\d+\/[^/]+\/?$/i,
  ],
  emploitic: [
    "emploitic.com",
    "/entreprises/",
    /^\/entreprises\/[^/]+\/offres-d-emploi\/(?:[^/]+\/)?[^/]+-[a-z0-9]{4,}\/?$/i,
  ],
  bayt: ["bayt.com", "/en/", /^\/en\/[^/]+\/jobs\/[^/]+-\d+\/?$/i],
  gulftalent: ["gulftalent.com", "/jobs/", /^\/[^/]+\/jobs\/[^/]+-\d+\/?$/i],
  free_work: [
    "free-work.com",
    "/fr/tech-it/job-mission/",
    /^\/fr\/tech-it\/job-mission\/(?:[^/]+\/)?[^/]+-\d+\/?$/i,
  ],
  hellowork: [
    "hellowork.com",
    "/fr-fr/emplois/",
    /^\/fr-fr\/emplois\/\d+\.html$/i,
  ],
  wellfound: ["wellfound.com", "/jobs/", /^\/jobs\/\d+-[^/]+\/?$/i],
  careers24: [
    "careers24.com",
    "/jobs/adverts/",
    /^\/jobs\/adverts\/\d+-[^/]+\/?$/i,
  ],
} as const;
export type IndexedJobSite = keyof typeof indexedJobSites;

export function isIndexedJobSite(source: string): source is IndexedJobSite {
  return Object.hasOwn(indexedJobSites, source);
}

export function indeedHost(country: string): string {
  if (country === "gb") return "uk.indeed.com";
  if (
    ["fr", "de", "es", "it", "nl", "be", "pt", "ca", "ie"].includes(country)
  ) {
    return country + ".indeed.com";
  }
  return [
      "ma",
      "ae",
      "sa",
      "qa",
      "kw",
      "eg",
      "za",
      "in",
      "sg",
      "mx",
      "br",
      "jp",
      "au",
    ].includes(country)
    ? country + ".indeed.com"
    : "indeed.com";
}

const directIndeedDomains =
  /^indeed\.(?:fr|de|es|it|nl|be|pt|ca|ie|co\.uk|com\.au)$/;

const countries: [string, RegExp][] = [
  [
    "ma",
    /\b(?:morocco|maroc|casablanca|rabat|tangier|tanger|marrakech|agadir|safi|fes)\b|المغرب/,
  ],
  ["tn", /\b(?:tunisia|tunisie|tunis|sfax|sousse)\b|تونس/],
  ["dz", /\b(?:algeria|algerie|alger|algiers|oran)\b|الجزائر/],
  ["eg", /\b(?:egypt|egypte|cairo|caire|alexandria)\b|مصر/],
  ["za", /\b(?:south africa|afrique du sud|johannesburg|cape town)\b/],
  ["ae", /\b(?:uae|emirates|emirats|dubai|abu dhabi)\b|الإمارات|دبي/],
  ["sa", /\b(?:saudi arabia|arabie saoudite|riyadh|riyad|jeddah)\b|السعودية/],
  ["qa", /\b(?:qatar|doha)\b|قطر/],
  ["kw", /\b(?:kuwait|koweit)\b|الكويت/],
  ["fr", /\b(?:france|paris|lyon|lille|nantes|toulouse|bordeaux|marseille)\b/],
  ["be", /\b(?:belgium|belgique|brussels|bruxelles)\b/],
  ["de", /\b(?:germany|allemagne|berlin|munich|hamburg)\b/],
  ["gb", /\b(?:uk|united kingdom|london|royaume uni)\b/],
  ["nl", /\b(?:netherlands|pays bas|amsterdam)\b/],
  ["es", /\b(?:spain|espagne|madrid|barcelona)\b/],
  ["ca", /\b(?:canada|montreal|toronto|vancouver|quebec)\b/],
  ["us", /\b(?:usa|united states|etats unis|new york|san francisco)\b/],
  ["br", /\b(?:brazil|bresil|sao paulo)\b/],
  ["mx", /\b(?:mexico|mexique)\b/],
  ["in", /\b(?:india|inde|bengaluru|bangalore|mumbai)\b/],
  ["sg", /\b(?:singapore|singapour)\b/],
  ["jp", /\b(?:japan|japon|tokyo)\b/],
  ["au", /\b(?:australia|australie|sydney|melbourne)\b/],
];

const regionalBoards: Partial<Record<string, IndexedJobSite[]>> = {
  ma: ["rekrute", "emploi_ma", "stagiaires_ma", "anapec", "dreamjob"],
  tn: ["keejob"],
  dz: ["emploitic"],
  eg: ["wuzzuf"],
  za: ["careers24"],
  ae: ["bayt", "gulftalent"],
  sa: ["bayt", "gulftalent"],
  qa: ["bayt", "gulftalent"],
  kw: ["bayt", "gulftalent"],
  fr: ["free_work", "hellowork"],
  be: ["free_work", "hellowork"],
};

const boardCountry: Partial<Record<IndexedJobSite, string>> = {
  rekrute: "ma",
  emploi_ma: "ma",
  stagiaires_ma: "ma",
  anapec: "ma",
  dreamjob: "ma",
  keejob: "tn",
  emploitic: "dz",
  wuzzuf: "eg",
  careers24: "za",
  bayt: "ae",
  gulftalent: "ae",
  free_work: "fr",
  hellowork: "fr",
  wellfound: "us",
};

export function searchCountries(query: string): string[] {
  const value = query.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[-_]/g, " ");
  return countries.filter(([, pattern]) => pattern.test(value)).map((
    [country],
  ) => country);
}

export function preferredIndexedBoards(
  location: string,
  keywords: string[],
): IndexedJobSite[] {
  const target = searchCountries(location || keywords.join(" "));
  if (target.length) {
    return [
      ...new Set<IndexedJobSite>([
        "linkedin",
        "indeed",
        ...target.flatMap((country) => regionalBoards[country] ?? []),
        "wellfound",
      ]),
    ].slice(0, 8);
  }
  if (
    /\b(?:remote|teletravail|télétravail|worldwide)\b/i.test(
      location + " " + keywords.join(" "),
    )
  ) {
    return ["linkedin", "indeed", "wellfound"];
  }
  return [
    "linkedin",
    "indeed",
    "dreamjob",
    "wuzzuf",
    "bayt",
    "free_work",
    "careers24",
    "wellfound",
  ];
}

export function indexedBoardCountry(
  source: IndexedJobSite,
  countries: string[],
): string {
  if (source === "bayt" || source === "gulftalent") {
    return countries.find((country) =>
      ["ae", "sa", "qa", "kw"].includes(country)
    ) ?? "ae";
  }
  return boardCountry[source] ?? countries[0] ?? "us";
}

export function indexedJobUrl(
  source: IndexedJobSite,
  input: string,
): URL | null {
  try {
    const url = new URL(input);
    const [host, , path] = indexedJobSites[source];
    const hostMatches = url.hostname === host ||
      url.hostname.endsWith("." + host) ||
      (source === "indeed" &&
        directIndeedDomains.test(url.hostname.replace(/^www\./, "")));
    if (
      url.protocol !== "https:" || url.username || url.password || url.port ||
      !hostMatches || !path.test(url.pathname)
    ) return null;
    if (source === "indeed") {
      const jobKey = url.searchParams.get("jk");
      if (!jobKey || !/^[a-z0-9]+$/i.test(jobKey)) return null;
      return new URL("/viewjob?jk=" + jobKey, url.origin);
    }
    url.hash = "";
    url.search = "";
    return url;
  } catch {
    return null;
  }
}
