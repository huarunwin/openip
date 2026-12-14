import base64
import gzip
import json
import unittest

from scripts.pack import key, packed, paginate


class IndexTests(unittest.TestCase):
    def test_keys(self):
        self.assertEqual(key(packed("8.8.8.8")), "408080808")
        self.assertEqual(key(packed("::1")), "6" + "0" * 31 + "1")

    def test_pages(self):
        rows = [[f"4{i:08x}", f"4{i:08x}", "place"] for i in range(2000)]
        parts = list(paginate("geo", rows))
        self.assertEqual(len(parts), 2)
        for start, _, n, payload in parts:
            data = json.loads(gzip.decompress(base64.b64decode(payload)))
            self.assertEqual(len(data), n)
            self.assertEqual(data[0][0], start)
            self.assertIsNone(data[0][1])
            self.assertIsNotNone(data[-1][1])
        with self.assertRaises(ValueError):
            list(paginate("asn", rows[::-1]))
