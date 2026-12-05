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
} as const;
export type IndexedJobSite = keyof typeof indexedJobSites;

export function isIndexedJobSite(source: string): source is IndexedJobSite {
  return Object.hasOwn(indexedJobSites, source);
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
        /^(?:www\.)?indeed\.(?:fr|de|es|it|nl|be|pt|co\.uk)$/.test(
          url.hostname,
        ));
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
