"""Normalize IP data to independently verifiable, compressed D1 pages. Python 3.12+."""

from __future__ import annotations

import argparse
import base64
import csv
import gzip
import hashlib
import io
import json
import re
import socket
import sqlite3
from collections import defaultdict
from email.utils import parsedate_to_datetime
from pathlib import Path

RIRS = ("afrinic", "apnic", "arin", "lacnic", "ripencc")
MINIMUM = {
    "geo": 4_000_000,
    "asn": 350_000,
    "reg": 200_000,
    "risk": 10_000,
    "country": 400_000,
}


def packed(ip):
    return socket.inet_pton(socket.AF_INET6 if ":" in ip else socket.AF_INET, ip)


def key(ip):
    return ("4" if len(ip) == 4 else "6") + ip.hex()


def geo(root):
    with gzip.open(root / "city.csv.gz", "rt", encoding="utf8", newline="") as f:
        for start, end, _, cc, region, city, lat, lon in csv.reader(f):
            yield [
                key(packed(start)),
                key(packed(end)),
                cc,
                region,
                city,
                float(lat),
                float(lon),
            ]


def asn(root):
    names = {
        int(a["asn"]): a["metadata"].get("description")
        for a in json.loads((root / "as.json").read_bytes())
        if a.get("metadata")
    }
    if len(names) < 50000:
        raise ValueError("incomplete AS metadata")
    db = sqlite3.connect(
        (root / "openasn.sqlite").resolve().as_uri() + "?mode=ro", uri=True
    )
    try:
        for table in ("v4", "v6"):
            for a, b, num, org, kind, role, dc, vpn, cdn in db.execute(
                f"SELECT start,end,asn,as_org,core_verdict,network_role,datacenter_range,vpn_range,cdn FROM {table} ORDER BY start"
            ):
                if table == "v4":
                    a, b = a.to_bytes(4, "big"), b.to_bytes(4, "big")
                yield [
                    key(a),
                    key(b),
                    num,
                    (org or names.get(num) or "")[:180],
                    kind,
                    role,
                    dc,
                    vpn,
                    cdn,
                ]
    finally:
        db.close()


def registry(root):
    ranges = []
    for name in RIRS:
        n = 0
        lines = (root / (name + ".txt")).read_text().splitlines()
        header = next(line.split("|") for line in lines if line.startswith("2"))
        size = sum(
            line.startswith(name + "|") and not line.endswith("|summary")
            for line in lines
        )
        if header[1] != name or size != int(header[3]):
            raise ValueError("incomplete file for " + name)
        for line in lines:
            row = line.split("|")
            if (
                len(row) < 7
                or row[2] not in ("ipv4", "ipv6")
                or row[6] not in ("allocated", "assigned")
            ):
                continue
            rir, cc, v, ip, length = row[:5]
            if rir != name or not re.fullmatch("[A-Z]{2}", cc):
                continue
            addr = packed(ip)
            span = int(length) if v == "ipv4" else 1 << (128 - int(length))
            end = (int.from_bytes(addr, "big") + span - 1).to_bytes(len(addr), "big")
            ranges.append([key(addr), key(end), cc, rir])
            n += 1
        if n < 2500:
            raise ValueError("incomplete registry " + name)
    # Drop ambiguous overlaps during transfers; never infer the holder from the ASN.
    previous = None
    for row in sorted(ranges):
        if previous and row[0] <= previous[1]:
            previous = [previous[0], max(row[1], previous[1]), None, None]
        else:
            if previous and previous[2]:
                yield previous
            previous = row
    if previous and previous[2]:
        yield previous


def country(root):
    counts = {4: 0, 16: 0}
    with (root / "user-country.csv").open(newline="") as f:
        for start, end, code in csv.reader(f):
            a, b = packed(start), packed(end)
            if len(a) != len(b) or not re.fullmatch("[A-Z]{2}", code):
                raise ValueError("invalid country interval")
            counts[len(a)] += 1
            yield [key(a), key(b), code]
    if min(counts.values()) < 150_000:
        raise ValueError("missing IPv4 or IPv6 country data")


def risk(root):
    # IPv4 /24 buckets preserve the exact per-address list counts.
    buckets = defaultdict(dict)
    with (root / "ipsum.txt").open() as f:
        for line in f:
            if not line.strip() or line.startswith("#"):
                continue
            text, count = line.split()
            addr = packed(text)
            if len(addr) != 4:
                raise ValueError("review coverage before ingesting IPv6 risk data")
            last = str(addr[3])
            if int(count) < 1 or last in buckets[addr[:3]]:
                raise ValueError("invalid IPsum record")
            buckets[addr[:3]][last] = int(count)
    for addr, entries in sorted(buckets.items()):
        yield [key(addr + b"\0"), key(addr + b"\xff"), entries]


def compact(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def compress(rows, dense):
    # Omit a range end only if it exactly precedes the following start in this page.
    if dense:
        rows = [
            (
                [r[0], None, *r[2:]]
                if i + 1 < len(rows) and int(r[1], 16) + 1 == int(rows[i + 1][0], 16)
                else r
            )
            for i, r in enumerate(rows)
        ]
    raw = compact(rows).encode()
    payload = base64.b64encode(gzip.compress(raw, compresslevel=5, mtime=0)).decode()
    if len(payload) > 56000 or len(raw) > 420000:
        mid = len(rows) // 2
        if not mid:
            raise ValueError("oversized row")
        # A page cut must keep the last interval bounded.
        if rows[mid - 1][1] is None:
            rows[mid - 1][1] = format(int(rows[mid][0], 16) - 1, "x")
        yield from compress(rows[:mid], False)
        yield from compress(rows[mid:], False)
        return
    yield [rows[0][0], hashlib.sha256(payload.encode()).hexdigest(), len(rows), payload]


def paginate(source, rows):
    page = []
    last = ""
    for r in rows:
        if r[0] <= last or r[0] > r[1] or len(r[0]) != len(r[1]) or r[0][0] != r[1][0]:
            raise ValueError(
                f"{source}: overlapping or disordered range near {r[0]} after {last}"
            )
        # Prefix boundaries limit churn on daily range updates.
        bits = 1 if source == "geo" else (3 if r[0][0] == "4" else 5)
        if page and (len(page) >= 1400 or r[0][:bits] != page[0][0][:bits]):
            yield from compress(page, source == "geo")
            page = []
        page.append(r)
        last = r[1]
    if page:
        yield from compress(page, source == "geo")


def published(root, source):
    if source == "country":
        date = (root / "country.date").read_text().strip()
    elif source == "asn":
        date = json.loads((root / "manifest.json").read_text())["build_id"][:10]
    elif source == "risk":
        raw = re.search(r"Last update: (.+)", (root / "ipsum.txt").read_text()[:1024])[
            1
        ]
        date = parsedate_to_datetime(raw).date().isoformat()
    elif source == "reg":
        dates = []
        for n in RIRS:
            header = next(
                l
                for l in (root / (n + ".txt")).read_text().splitlines()
                if l.startswith("2")
            )
            d = header.split("|")[5]
            dates.append(f"{d[:4]}-{d[4:6]}-{d[6:8]}")
        date = min(dates)
    else:
        date = (root / "city.date").read_text().strip()
    if not re.fullmatch(r"20\d\d-\d\d-\d\d", date):
        raise ValueError(date)
    return date


def build(root, source, sql=False):
    date = published(root, source)
    rows = {"geo": geo, "asn": asn, "reg": registry, "risk": risk, "country": country}[
        source
    ](root)
    digest = hashlib.sha256()
    total = blocks = 0
    path = root / (source + ".jsonl")
    candidate = path.with_suffix(".part")
    with (
        candidate.open("w") as out,
        (root / (source + ".sql")).open("w") if sql else io.StringIO() as seed,
    ):
        for start, h, n, payload in paginate(source, rows):
            digest.update(f"{start}:{h}:{n}\n".encode())
            total += n
            blocks += 1
            out.write(compact([start, h, n, payload]) + "\n")
            if sql:
                seed.write(
                    f"INSERT INTO pages VALUES('{source}',0,'{start}','{h}',{n},'{payload}');\n"
                )
        if total < MINIMUM[source]:
            raise ValueError("missing records: " + source)
        version = digest.hexdigest()
        if sql:
            seed.write(
                f"INSERT INTO datasets VALUES('{source}',0,'{version}','{date}',{total},{blocks},NULL);\n"
            )
    meta = {
        "family": source,
        "published": date,
        "records": total,
        "blocks": blocks,
        "version": version,
    }
    if (
        source == "geo"
        and (root / "city.count").exists()
        and total != int((root / "city.count").read_text())
    ):
        raise ValueError("city row count changed")
    candidate.replace(path)
    (root / (source + ".json")).write_text(compact(meta))
    print(meta, "packed bytes", path.stat().st_size, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("sources", nargs="+", choices=list(MINIMUM))
    parser.add_argument("--dir", type=Path, default=Path("data"))
    parser.add_argument("--seed", action="store_true")
    opts = parser.parse_args()
    for name in opts.sources:
        build(opts.dir, name, opts.seed)
