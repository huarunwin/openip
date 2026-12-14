import datetime as dt
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import pack, update


class CountryTests(unittest.TestCase):
    def test_country_release(self):
        entry = {
            "name": "user-country.csv",
            "digest": "sha256:" + "1" * 64,
            "updated_at": "2026-12-13T16:00:00Z",
        }
        info = {"tag_name": "latest", "assets": [entry]}
        self.assertEqual(update.country_asset(info), ("2026-12-13", "1" * 64))
        for bad in [[], [entry, entry], [dict(entry, digest="bad")]]:
            with self.assertRaises(ValueError):
                update.country_asset(dict(info, assets=bad))

    def test_preloaded_metadata_still_checks_the_fixed_download(self):
        data = b"snapshot"
        today = dt.datetime.now(dt.UTC)
        asset = {
            "name": "user-country.csv",
            "digest": "sha256:" + hashlib.sha256(data).hexdigest(),
            "updated_at": today.isoformat(),
            "browser_download_url": "https://example.org/untrusted.csv",
        }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            release = root / "supplied.json"
            release.write_text(json.dumps({"tag_name": "latest", "assets": [asset]}))
            source = root / "user-country.csv"
            source.write_bytes(data)
            with (
                patch.dict(os.environ, {"SAPICS_RELEASE_JSON": str(release)}),
                patch.object(update, "download", return_value=source) as fetch,
            ):
                self.assertTrue(update.fetch(root, "country"))
                fetch.assert_called_once_with(
                    "https://github.com/sapics/ip-location-db/releases/download/latest/user-country.csv",
                    source,
                )
                self.assertEqual(
                    (root / "country.date").read_text(), today.date().isoformat()
                )
                source.write_bytes(b"altered")
                with self.assertRaisesRegex(ValueError, "SHA-256"):
                    update.fetch(root, "country")

    @patch.dict(os.environ, {"SAPICS_RELEASE_JSON": ""})
    def test_reject_changed_asset(self):
        def download(url, dest):
            if dest.suffix == ".json":
                dest.write_text(
                    json.dumps(
                        {
                            "tag_name": "latest",
                            "assets": [
                                {
                                    "name": "user-country.csv",
                                    "digest": "sha256:"
                                    + hashlib.sha256(b"original").hexdigest(),
                                    "updated_at": "2026-12-13T16:00:00Z",
                                }
                            ],
                        }
                    )
                )
            else:
                dest.write_bytes(b"different")
            return dest

        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(update, "download", download),
            patch.object(update, "check_age"),
        ):
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                update.fetch(Path(tmp), "country")
            self.assertFalse((Path(tmp) / "country.date").exists())

    def test_invalid_or_incomplete_country(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for line in ["1.1.1.1,1.1.1.2,US", "1.1.1.1,::1,US", "1.1.1.1,1.1.1.1,USA"]:
                (root / "user-country.csv").write_text(line)
                with self.assertRaises(ValueError):
                    list(pack.country(root))
