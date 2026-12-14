"""Shared validation for approved job feeds and the internal n8n API."""

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit


MAX_FEED_BYTES = 2_000_000
EMAIL = re.compile(r"[\w.+-]+@[\w.-]+\.[a-z]{2,}", re.I)


def text(value):
    return value.strip() if isinstance(value, str) else ""


def date(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value)
        return parsed.replace(tzinfo=parsed.tzinfo or timezone.utc).isoformat()
    except ValueError:
        return None


def job(source, row):
    url = text(row.get("url"))
    title = text(row.get("title"))
    external_id = text(row.get("external_id"))
    try:
        parsed = urlsplit(url)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
            return None
    except ValueError:
        return None
    if not title or not external_id:
        return None
    return {
        "source": source,
        "external_id": external_id,
        "title": title,
        "company": text(row.get("company")) or "Employer not listed",
        "location": text(row.get("location")),
        "url": url,
        "description": EMAIL.sub("", text(row.get("description")))[:3000],
        "posted_at": date(row.get("posted_at")),
        "remote": row.get("remote") is True,
        "tags": [],
        "discovery_only": True,
    }


def approved_export(path, source, accepts_url):
    """Read a local JSON export obtained through the provider's authorized channel."""
    if not path:
        return None
    with Path(path).open("rb") as file:
        raw = file.read(MAX_FEED_BYTES + 1)
    if len(raw) > MAX_FEED_BYTES:
        raise ValueError("feed_too_large")
    rows = json.loads(raw)
    if not isinstance(rows, list):
        raise ValueError("expected_job_array")
    now = datetime.now(timezone.utc)
    jobs = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        valid_through = date(row.get("valid_through"))
        if valid_through and datetime.fromisoformat(valid_through) <= now:
            continue
        result = job(source, row)
        if result and accepts_url(urlsplit(result["url"])):
            jobs.append(result)
    return jobs
