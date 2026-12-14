import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scrapers import dreamjob, server


class JobSourcesTest(unittest.TestCase):
    def test_dreamjob_keeps_only_listing_urls(self):
        rss = b"""<rss><channel>
          <item><title>Stage Java Casablanca</title>
            <link>https://dreamjob.ma/emploi/stage-java/?ref=rss</link>
            <description>Send to example@example.com</description>
            <pubDate>Mon, 14 Dec 2026 07:00:00 +0000</pubDate>
          </item>
          <item><title>Concours Java</title><link>https://www.dreamjob.ma/emploi-public/concours/</link>
            <pubDate>Mon, 14 Dec 2026 07:00:00 +0000</pubDate></item>
        </channel></rss>"""
        rows = dreamjob.parse_feed(rss)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["url"], "https://www.dreamjob.ma/emploi/stage-java/")
        self.assertNotIn("@", rows[0]["description"])
        self.assertTrue(rows[0]["discovery_only"])

    def test_partner_exports_are_optional_and_validate_domains(self):
        with tempfile.TemporaryDirectory() as root:
            rekrute_file = Path(root) / "rekrute.json"
            rekrute_file.write_text(json.dumps([
                {"external_id": "1", "title": "Java Dev", "location": "Rabat",
                 "url": "https://www.rekrute.com/offre-emploi-java-1.html"},
                {"external_id": "2", "title": "Java lookalike", "location": "Rabat",
                 "url": "https://rekrute.com.example.net/offre-emploi-java-2.html"},
                {"external_id": "3", "title": "Expired Java", "location": "Rabat",
                 "url": "https://www.rekrute.com/offre-emploi-java-3.html",
                 "valid_through": "2020-01-01"},
            ]), encoding="utf-8")
            with patch.dict(os.environ, {"REKRUTE_FEED_FILE": str(rekrute_file), "INDEED_FEED_FILE": ""}):
                with patch.object(server, "current_dreamjob", return_value=[]):
                    result = server.search({"keywords": ["Java"], "location": "Rabat"})
        self.assertEqual([row["external_id"] for row in result["jobs"]], ["1"])
        self.assertEqual(result["source_stats"]["indeed"]["reason"], "missing_approved_feed")

    def test_indeed_approved_export_and_duplicate_removal(self):
        with tempfile.TemporaryDirectory() as root:
            indeed_file = Path(root) / "indeed.json"
            row = {"external_id": "abc", "title": "Stage Java", "location": "Casablanca",
                   "url": "https://ma.indeed.com/viewjob?jk=abc"}
            indeed_file.write_text(json.dumps([row, row]), encoding="utf-8")
            with patch.dict(os.environ, {"REKRUTE_FEED_FILE": "", "INDEED_FEED_FILE": str(indeed_file)}):
                with patch.object(server, "current_dreamjob", return_value=[]):
                    result = server.search({"keywords": ["Java"], "location": "Casablanca"})
        self.assertEqual(len(result["jobs"]), 1)
        self.assertEqual(result["jobs"][0]["source"], "indeed")
        self.assertTrue(result["jobs"][0]["discovery_only"])
