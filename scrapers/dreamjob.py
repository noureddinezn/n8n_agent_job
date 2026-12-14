"""Read Dreamjob's public RSS feed without credentials."""

import re
from email.utils import parsedate_to_datetime
from functools import lru_cache
from html import unescape
from urllib.parse import urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree

from scrapers.feeds import MAX_FEED_BYTES, job, text


FEED_URL = "https://www.dreamjob.ma/feed/"
CREDENTIAL_FREE_HOSTS = {"dreamjob.ma", "www.dreamjob.ma"}
CITIES = re.compile(
    r"\b(?:Casablanca|Rabat|Tanger|Marrakech|Agadir|Safi|F[eèé]s|M[eé]kn[eè]s|"
    r"K[eé]nitra|Oujda|T[eé]touan|Mohammedia|Bouskoura|Berrechid|Nouaceur|Settat|"
    r"El Jadida|Sal[eé]|Temara|Dakhla|La[aâ]youne)\b",
    re.I,
)


def parse_feed(raw):
    root = ElementTree.fromstring(raw)
    if root.tag != "rss" or root.find("channel") is None:
        raise ValueError("invalid_rss")
    jobs = []
    for item in root.findall("./channel/item"):
        try:
            link = urlsplit(text(item.findtext("link")))
            posted = parsedate_to_datetime(item.findtext("pubDate") or "")
        except (TypeError, ValueError):
            continue
        if (
            link.netloc not in {"www.dreamjob.ma", "dreamjob.ma"}
            or link.scheme != "https"
            or not re.fullmatch(r"/emploi/[a-z0-9][a-z0-9-]+/?", link.path, re.I)
        ):
            continue
        title = text(item.findtext("title"))
        path = link.path.rstrip("/") + "/"
        cities = ", ".join(dict.fromkeys(CITIES.findall(title)))
        normalized = job(
            "dreamjob",
            {
                "external_id": path,
                "title": title,
                "url": urlunsplit(("https", "www.dreamjob.ma", path, "", "")),
                "location": f"{cities}, Morocco" if cities else "Morocco",
                "description": re.sub(r"<[^>]*>", " ", unescape(item.findtext("description") or "")),
                "posted_at": posted.isoformat(),
            },
        )
        if normalized:
            jobs.append(normalized)
    return jobs


@lru_cache(maxsize=2)
def fetch_jobs(snapshot):
    """Share a feed snapshot across workflow queries in the same time bucket."""
    request = Request(FEED_URL, headers={"User-Agent": "ReachStackFeedReader/1.0"})
    with build_opener(FeedRedirects).open(request, timeout=8) as response:
        raw = response.read(MAX_FEED_BYTES + 1)
    if len(raw) > MAX_FEED_BYTES:
        raise ValueError("feed_too_large")
    return parse_feed(raw)


class FeedRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urlsplit(newurl)
        if target.scheme != "https" or target.netloc not in CREDENTIAL_FREE_HOSTS:
            raise ValueError("unexpected_feed_host")
        return super().redirect_request(req, fp, code, msg, headers, newurl)
