"""Adapter for a ReKrute partner export supplied to the workflow."""

import os
import re

from scrapers.feeds import approved_export


def accepts_url(url):
    return url.hostname in {"rekrute.com", "www.rekrute.com", "dimension.rekrute.com"} and bool(
        re.fullmatch(r"/(?:fr/|en/)?offre-emploi[^/]+\.html", url.path, re.I)
    )


def fetch_jobs():
    return approved_export(os.getenv("REKRUTE_FEED_FILE"), "rekrute", accepts_url)
