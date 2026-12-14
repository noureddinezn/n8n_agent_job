import { isIPv4 } from "node:net";
import { load } from "npm:cheerio@1.0.0";
import robotsParser from "npm:robots-parser@3.0.1";

const parseRobots = robotsParser as unknown as (url: string, text: string) => {
  isAllowed(url: string, agent: string): boolean | undefined;
  getCrawlDelay(agent: string): number | undefined;
};
const bot = "JobAgentBot";
const maxBytes = 512 * 1024;
const emailPattern = /[a-z0-9][a-z0-9._%+-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const hiring =
  /^(rh|hr|recrutement|recruitment|recruiting|careers?|jobs?|talent|candidatures?|hiring)([.+_-]|$)/i;
const application =
  /(?:postuler|postulez|send|email|submit|envoy(?:er|ez)|adress(?:er|ez)|transmett(?:re|ez)|rejoindre|candidature|apply|أرسل|التقديم)/iu;
const applicant =
  /(?:candidatur|résumé|\bCV\b|application|apply|postul|السيرة الذاتية)/iu;
const careerPage =
  /(?:career|carri[eè]res?|offres?|recrut|jobs?|emploi|nous-rejoindre|vacanc|join-us|talents|karriere|وظائف|توظيف)/iu;
const careerLabel =
  /\b(?:careers?|carri[eè]res?|recrutement|emplois?|jobs?|join us|nous rejoindre|vacancies|karriere)\b|وظائف|التوظيف/iu;
const applyLabel =
  /\b(?:apply(?: now| here)?|postuler|candidater|candidature spontanée|submit your application|bewerben)\b|قدّم|التقديم/iu;

export type CareerContact = {
  email: string;
  source_url: string;
  application_evidence?: string;
};
export type CareerSiteResult = {
  contacts: CareerContact[];
  application_url: string | null;
  pages_read: number;
};

function siteHost(host: string) {
  return host.toLowerCase().replace(/^www\./, "");
}

export function careerPageUrl(
  candidate: string,
  officialSite: string,
): URL | null {
  const url = officialPageUrl(candidate, officialSite);
  try {
    return url && careerPage.test(decodeURIComponent(url.pathname))
      ? url
      : null;
  } catch {
    return null;
  }
}

function officialPageUrl(candidate: string, officialSite: string): URL | null {
  try {
    const url = new URL(candidate);
    const site = new URL(officialSite);
    if (
      url.protocol !== "https:" || url.username || url.password || url.port ||
      url.href.length > 800 ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname) ||
      siteHost(url.hostname) !== siteHost(site.hostname) ||
      /\.(?:example|invalid|local|localhost|internal|test)$/i.test(
        url.hostname,
      )
    ) return null;
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

export function publicIpv4(address: string): boolean {
  if (!isIPv4(address)) return false;
  const [a, b, c] = address.split(".").map(Number);
  return a > 0 && a < 224 && a !== 10 && a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113);
}

export function extractCareerContacts(
  html: string,
  page: URL,
): CareerContact[] {
  const $ = load(html);
  $("header,footer,nav,script,style,noscript,template,[hidden]").remove();
  const addresses = new Map<string, string>();

  function add(email: string, context: string) {
    const [name, host] = email.toLowerCase().split("@");
    const domain = siteHost(page.hostname);
    if (host !== domain && !host?.endsWith("." + domain)) return;
    if (
      !application.test(context) ||
      (!hiring.test(name) && !applicant.test(context))
    ) return;
    if (!addresses.has(email.toLowerCase())) {
      addresses.set(
        email.toLowerCase(),
        context.replace(/\s+/g, " ").trim().slice(0, 220),
      );
    }
  }

  $("a[href^='mailto:' i]").each((_, anchor) => {
    const link = $(anchor);
    const href = link.attr("href") ?? "";
    try {
      const address = decodeURIComponent(href.slice(7).split("?")[0]);
      const context = link.text().trim() + " " +
        link.parent().text().trim().slice(0, 220);
      for (const match of address.matchAll(emailPattern)) {
        add(match[0], context);
      }
    } catch {
      // A malformed mailto href is not usable evidence.
    }
  });
  $("p,li,td").each((_, element) => {
    const line = $(element).text().trim();
    if (line.length > 500) return;
    for (const match of line.matchAll(emailPattern)) {
      const context = line.slice(
        Math.max(0, match.index - 110),
        match.index + match[0].length + 60,
      );
      add(match[0], context);
    }
  });
  return [...addresses].slice(0, 4).map(([email, application_evidence]) => ({
    email,
    source_url: page.href,
    application_evidence,
  }));
}

export function findCareerLinks(html: string, homepage: URL): string[] {
  const $ = load(html);
  const candidates = new Map<string, number>();
  $("a[href]").each((_, anchor) => {
    const link = $(anchor);
    const label = [link.text(), link.attr("aria-label"), link.attr("title")]
      .join(" ");
    const href = link.attr("href")?.trim();
    if (!href || href.startsWith("#")) return;
    try {
      const url = officialPageUrl(new URL(href, homepage).href, homepage.href);
      if (!url || url.href === homepage.href || url.pathname === "/") return;
      if (careerLabel.test(label)) candidates.set(url.href, 2);
      else if (
        careerPageUrl(url.href, homepage.href) && !candidates.has(url.href)
      ) {
        candidates.set(url.href, 1);
      }
    } catch { /* Ignore malformed links. */ }
  });
  return [...candidates].sort(([, a], [, b]) => b - a).slice(0, 3)
    .map(([url]) => url);
}

const hostedApplicationSites = new Set([
  "apply.workable.com",
  "boards.greenhouse.io",
  "job-boards.greenhouse.io",
  "jobs.ashbyhq.com",
  "jobs.lever.co",
  "jobs.eu.lever.co",
  "jobs.smartrecruiters.com",
]);

function findApplicationLink(html: string, page: URL): string | null {
  const $ = load(html);
  $("header,footer,nav,script,style,template,[hidden]").remove();
  for (const anchor of $("a[href]").toArray()) {
    const link = $(anchor);
    if (!applyLabel.test([link.text(), link.attr("aria-label")].join(" "))) {
      continue;
    }
    const href = link.attr("href")?.trim();
    if (!href || href.startsWith("#")) continue;
    try {
      const url = new URL(href, page);
      if (
        officialPageUrl(url.href, page.href) ||
        (url.protocol === "https:" && !url.username && !url.password &&
          !url.port &&
          hostedApplicationSites.has(url.hostname) && url.pathname !== "/")
      ) return url.href;
    } catch { /* Ignore malformed links. */ }
  }
  for (const form of $("form").toArray()) {
    const element = $(form);
    const label = element.find("button,label,input[type=submit]").toArray()
      .map((field) => [$(field).text(), $(field).attr("value")].join(" ")).join(
        " ",
      );
    if (applyLabel.test(label) && element.find("input[type=file]").length) {
      return page.href;
    }
  }
  return null;
}

type PublicResponse = {
  status: number;
  type: string;
  body: string;
  location?: string;
};

async function fetchPinned(
  url: URL,
  address: string,
  signal: AbortSignal,
): Promise<PublicResponse> {
  signal.throwIfAborted();
  let connection: Deno.Conn | undefined;
  let abort!: () => void;
  const interrupted = new Promise<never>((_, reject) => {
    abort = () => {
      reject(signal.reason);
      try {
        connection?.close();
      } catch { /* A TLS upgrade can consume the socket. */ }
    };
    signal.addEventListener("abort", abort, { once: true });
  });
  function own<T extends Deno.Conn>(opened: T): T {
    if (signal.aborted) {
      opened.close();
      signal.throwIfAborted();
    }
    connection = opened;
    return opened;
  }

  try {
    // Establish TCP to the validated address, then perform TLS using the original hostname.
    const tcp = await Promise.race([
      Deno.connect({ hostname: address, port: 443 }).then(own),
      interrupted,
    ]);
    const tls = await Promise.race([
      Deno.startTls(tcp, {
        hostname: url.hostname,
        alpnProtocols: ["http/1.1"],
      }).then(own),
      interrupted,
    ]);
    const outgoing = new TextEncoder().encode(
      "GET " + url.pathname + url.search + " HTTP/1.0\r\n" +
        "Host: " + url.hostname + "\r\nUser-Agent: " + bot +
        "\r\nAccept: text/html, text/plain\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n",
    );
    for (let sent = 0; sent < outgoing.length;) {
      const n = await Promise.race([
        tls.write(outgoing.subarray(sent)),
        interrupted,
      ]);
      if (n === 0) throw new Error("Empty TLS write");
      sent += n;
    }
    const maxHeaders = 16 * 1024;
    const buffer = new Uint8Array(maxHeaders + maxBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const n = await Promise.race([
        tls.read(buffer.subarray(length)),
        interrupted,
      ]);
      if (n === null) break;
      length += n;
    }
    const decoder = new TextDecoder();
    const headerEnd = buffer.subarray(0, Math.min(length, maxHeaders))
      .findIndex((value, i) =>
        value === 13 && buffer[i + 1] === 10 && buffer[i + 2] === 13 &&
        buffer[i + 3] === 10
      );
    if (headerEnd < 0 || length - headerEnd - 4 > maxBytes) {
      throw new Error("Invalid HTTP response size");
    }
    const head = decoder.decode(buffer.subarray(0, headerEnd));
    const [statusLine, ...fields] = head.split("\r\n");
    const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(statusLine)?.[1]);
    if (!status) throw new Error("Invalid HTTP status");
    const headers = new Headers();
    for (const field of fields) {
      const colon = field.indexOf(":");
      if (colon > 0) {
        headers.append(field.slice(0, colon), field.slice(colon + 1).trim());
      }
    }
    if (status !== 200) {
      return {
        status,
        type: "",
        body: "",
        location: headers.get("location") ?? undefined,
      };
    }
    if (
      headers.has("transfer-encoding") ||
      (headers.has("content-encoding") &&
        headers.get("content-encoding") !== "identity")
    ) {
      throw new Error("Unsupported HTTP response encoding");
    }
    return {
      status,
      type: headers.get("content-type") ?? "",
      body: decoder.decode(buffer.subarray(headerEnd + 4, length)),
    };
  } finally {
    signal.removeEventListener("abort", abort);
    try {
      connection?.close();
    } catch { /* Already closed on timeout. */ }
  }
}

async function publicAddresses(
  hostname: string,
  signal: AbortSignal,
): Promise<string[]> {
  const endpoint = new URL("https://dns.google/resolve");
  endpoint.searchParams.set("name", hostname);
  endpoint.searchParams.set("type", "A");
  const response = await fetch(endpoint, { signal, redirect: "error" });
  if (!response.ok) return [];
  const result = await response.json();
  if (result.Status !== 0 || !Array.isArray(result.Answer)) return [];
  return result.Answer.filter((answer: { type: number }) => answer.type === 1)
    .map((answer: { data: string }) => answer.data);
}

async function readOfficialHtml(
  candidate: URL,
  officialSite: string,
  parentSignal: AbortSignal,
): Promise<{ url: URL; html: string } | null> {
  let page = candidate;
  const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(5_000)]);
  try {
    for (let hop = 0; hop < 2 && !signal.aborted; hop++) {
      const addresses = await publicAddresses(page.hostname, signal);
      if (
        !addresses.length || addresses.some((address) => !publicIpv4(address))
      ) {
        return null;
      }
      const address = addresses[0];
      const robotsUrl = new URL("/robots.txt", page);
      const robots = await fetchPinned(robotsUrl, address, signal);
      if (robots.status !== 404 && robots.status !== 410) {
        if (robots.status !== 200 || !/^text\/plain\b/i.test(robots.type)) {
          return null;
        }
        const rules = parseRobots(robotsUrl.href, robots.body);
        if (!rules.isAllowed(page.href, bot) || rules.getCrawlDelay(bot)) {
          return null;
        }
      }
      const response = await fetchPinned(page, address, signal);
      if (
        response.status === 200 &&
        /^(?:text\/html|application\/xhtml\+xml)\b/i.test(response.type)
      ) {
        return { url: page, html: response.body };
      }
      if (
        response.status < 300 || response.status >= 400 || !response.location
      ) return null;
      const next = officialPageUrl(
        new URL(response.location, page).href,
        officialSite,
      );
      if (!next || next.href === page.href) return null;
      page = next;
    }
  } catch {
    // The site could not be read within the crawl budget.
  }
  return null;
}

export async function readCareerPage(
  candidate: string,
  officialSite: string,
  signal: AbortSignal,
): Promise<CareerContact[] | null> {
  const page = careerPageUrl(candidate, officialSite);
  const result = page && await readOfficialHtml(page, officialSite, signal);
  return result ? extractCareerContacts(result.html, result.url) : null;
}

export async function readCareerSite(
  officialSite: string,
  fallbackCandidates: string[],
  parentSignal: AbortSignal,
  readHtml = readOfficialHtml,
): Promise<CareerSiteResult> {
  const result: CareerSiteResult = {
    contacts: [],
    application_url: null,
    pages_read: 0,
  };
  const site = officialPageUrl(officialSite, officialSite);
  if (!site || parentSignal.aborted) return result;
  const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(10_000)]);
  const homepage = await readHtml(new URL("/", site), site.href, signal);
  const candidates = new Set([
    ...(homepage ? findCareerLinks(homepage.html, homepage.url) : []),
    ...fallbackCandidates.flatMap((url) =>
      careerPageUrl(url, site.href)?.href ?? []
    ),
  ]);
  for (const candidate of [...candidates].slice(0, 3)) {
    if (signal.aborted) break;
    const page = await readHtml(new URL(candidate), site.href, signal);
    if (!page) continue;
    result.pages_read++;
    result.contacts = extractCareerContacts(page.html, page.url);
    result.application_url ??= findApplicationLink(page.html, page.url);
    if (result.contacts.length) break;
  }
  return result;
}
