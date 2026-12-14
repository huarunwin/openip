import hashlib
import json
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
