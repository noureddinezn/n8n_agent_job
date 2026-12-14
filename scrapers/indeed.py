"""Adapter for an authorized Indeed Job Search export supplied to the workflow."""

import os
import re
from urllib.parse import parse_qs

from scrapers.feeds import approved_export


def accepts_url(url):
    return (
        url.hostname in {"indeed.com", "www.indeed.com", "ma.indeed.com"}
        and url.path == "/viewjob"
        and any(re.fullmatch(r"[a-z0-9]+", value, re.I) for value in parse_qs(url.query).get("jk", []))
    )


def fetch_jobs():
    return approved_export(os.getenv("INDEED_FEED_FILE"), "indeed", accepts_url)
