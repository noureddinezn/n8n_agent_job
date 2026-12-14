"""Authenticated job-source endpoint for n8n's dedicated Docker network."""

import hmac
import json
import os
import re
import threading
import time
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from xml.etree.ElementTree import ParseError

from scrapers import dreamjob, indeed, rekrute


DREAMJOB_LOCK = threading.Lock()
GENERIC_TERMS = {
    "emploi", "developer", "developpeur", "engineer", "ingenieur", "full",
    "stack", "software", "stage", "junior", "senior", "maroc", "morocco",
}


def tokens(value):
    normalized = "".join(
        ch for ch in unicodedata.normalize("NFKD", value.casefold())
        if not unicodedata.combining(ch)
    )
    return set(re.findall(r"[^\W_]+[+#]*", normalized))


def current_dreamjob():
    with DREAMJOB_LOCK:
        return dreamjob.fetch_jobs(int(time.time() // 300))


def search(body):
    if not isinstance(body, dict):
        raise ValueError("expected_object")
    keywords = body.get("keywords", [])
    location = body.get("location", "")
    limit = body.get("limit_per_source", 10)
    if (
        not isinstance(keywords, list)
        or len(keywords) > 12
        or not all(isinstance(value, str) and len(value) <= 250 for value in keywords)
        or not isinstance(location, str)
        or len(location) > 200
        or type(limit) is not int
        or not 1 <= limit <= 50
    ):
        raise ValueError("invalid_query")
    query = tokens(" ".join(keywords))
    terms = (query - GENERIC_TERMS) or (query - {"maroc", "morocco"})
    requested = tokens(location) - {"maroc", "morocco", "ma"}
    jobs, stats, seen = [], {}, set()
    for source, adapter in {
        "dreamjob": current_dreamjob,
        "rekrute": rekrute.fetch_jobs,
        "indeed": indeed.fetch_jobs,
    }.items():
        try:
            rows = adapter()
        except (OSError, ValueError, ParseError):
            stats[source] = {"status": "error", "count": 0, "reason": "source_unavailable"}
            continue
        if rows is None:
            stats[source] = {"status": "skipped", "count": 0, "reason": "missing_approved_feed"}
            continue
        count = 0
        for item in rows:
            if count == limit:
                break
            location_matches = item["remote"] if requested == {"remote"} else (
                requested <= tokens(item["location"])
            )
            searchable = tokens(item["title"] + " " + item["description"])
            if not location_matches or (terms and not terms.intersection(searchable)):
                continue
            ident = (source, item["external_id"])
            if ident in seen:
                continue
            seen.add(ident)
            jobs.append(item)
            count += 1
        stats[source] = {"status": "ok", "count": count}
    return {"ok": True, "jobs": jobs, "source_stats": stats}


class Handler(BaseHTTPRequestHandler):
    def write_json(self, data, status=200):
        raw = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self):
        received = self.headers.get("Authorization", "").encode()
        if not hmac.compare_digest(received, self.server.authorization):
            self.write_json({"ok": False, "error": "unauthorized"}, 401)
            return
        if self.path != "/jobs":
            self.write_json({"ok": False, "error": "not_found"}, 404)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 8192:
                raise ValueError("invalid_request_size")
            data = search(json.loads(self.rfile.read(size)))
        except ValueError:
            self.write_json({"ok": False, "error": "invalid_request"}, 400)
            return
        self.write_json(data)


def serve():
    token = os.environ.get("JOB_SCRAPER_TOKEN", "")
    if not re.fullmatch(r"[a-zA-Z0-9_-]{32,}", token):
        raise SystemExit("JOB_SCRAPER_TOKEN must be a random token of at least 32 characters")
    address = os.environ.get("JOB_SCRAPER_HOST", "127.0.0.1")
    with ThreadingHTTPServer((address, 8090), Handler) as server:
        server.authorization = ("Bearer " + token).encode()
        server.serve_forever()


if __name__ == "__main__":
    serve()
