import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import update


class TestUpdate(unittest.TestCase):
    def test_csv_only(self):
        html = (
            "<dt>Number of records</dt>\n<dd>8,000,111</dd>"
            '<dt>SHA1SUM</dt>\n<dd class="small">' + "a" * 40 + "</dd>"
            '<a href="https://download.db-ip.com/free/dbip-city-lite-2026-12.csv.gz">CSV</a>'
            '<dt>SHA1SUM</dt><dd class="small">' + "b" * 40 + "</dd>"
        )
        url, date, digest, count = update.city_info(html)
        self.assertEqual((date, digest, count), ("2026-12-01", "a" * 40, 8000111))
        self.assertTrue(url.endswith(".csv.gz"))
        with self.assertRaises(ValueError):
            update.city_info(html.replace("download.db-ip.com", "invalid.test"))

    def test_stale_source(self):
        with self.assertRaises(ValueError):
            update.check_age("risk", "2020-01-01")

    def test_incremental(self):
        rows = [[str(k), "digest", 1, "page"] for k in range(27)]
        previous = {
            "1": "digest",
            "2": "old",
            **{str(k): "removed" for k in range(32, 99)},
        }
        published = dt.datetime.now(dt.UTC).date().isoformat()
        meta = {
            "family": "risk",
            "version": "b" * 64,
            "records": 27,
            "blocks": 27,
            "published": published,
        }
        written, deleted = [], []

        def post(msg):
            if msg["mode"] == "begin":
                return {"previous": previous}
            if msg["mode"] == "write":
                written.extend(msg["pages"])
                deleted.extend(msg["remove"])
                size = len(msg["pages"]) + len(msg["remove"])
                self.assertLessEqual(size, 32)
                return {"accepted": size}
            self.assertEqual(msg["mode"], "finish")
            return {"current": True}

        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(update, "post", post),
            patch.object(update, "status", return_value={"risk": meta}),
        ):
            root = Path(tmp)
            (root / "risk.json").write_text(json.dumps(meta))
            (root / "risk.jsonl").write_text(
                "".join(json.dumps(row) + "\n" for row in rows)
            )
            update.publish(root, "risk")
        self.assertEqual(written, rows[:1] + rows[2:])
        self.assertEqual(deleted, [str(k) for k in range(32, 99)])

    def test_no_redirects(self):
        self.assertIsNone(
            update.NoRedirect().redirect_request(
                None, None, 307, "", {}, "https://example.org"
            )
        )
