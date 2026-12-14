"""Prepare source snapshots without credentials, then push only changed pages to OpenIP."""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import hashlib
import http.client
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

if __package__:
    from . import pack
else:
    import pack

ENDPOINT = "https://huarun.win/ip"
OPENASN = "https://github.com/openasn/openasn/releases/download/latest/"
ORDER = ("risk", "reg", "asn", "geo", "country")
MAX_AGE = json.loads(
    (Path(__file__).resolve().parents[1] / "shared/max-age-days.json").read_text()
)


def download(url, dest):
    # Preserve a previous file on failed downloads. Never forward credentials to curl.
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        out = Path(tmp) / "snapshot"
        subprocess.run(
            [
                "curl",
                "-q",
                "-fsSL",
                "--proto",
                "=https",
                "--retry",
                "3",
                "--connect-timeout",
                "25",
                "--max-time",
                "240",
                "--max-filesize",
                "268435456",
                "--output",
                str(out),
                url,
            ],
            check=True,
            env={
                k: v
                for k, v in os.environ.items()
                if k in ("PATH", "HOME", "TMPDIR", "SSL_CERT_FILE", "HTTPS_PROXY")
            },
        )
        out.replace(dest)
    return dest


def city_info(html):
    link = re.search(
        r"https://download\.db-ip\.com/free/dbip-city-lite-(20\d\d-\d\d)\.csv\.gz", html
    )
    if not link:
        raise ValueError("missing DB-IP CSV link")
    before = html[: link.start()]
    digests = re.findall(r"SHA1SUM</dt>\s*<dd[^>]*>([0-9a-f]{40})</dd>", before)
    counts = re.findall(r"Number of records</dt>\s*<dd[^>]*>([\d,]+)</dd>", before)
    if not digests or not counts:
        raise ValueError("missing DB-IP checksum or record count")
    return link[0], link[1] + "-01", digests[-1], int(counts[-1].replace(",", ""))


def check_age(name, text, now=None):
    date = dt.date.fromisoformat(text)
    start = dt.datetime.combine(date, dt.time(), dt.UTC)
    age = (now or dt.datetime.now(dt.UTC)) - start
    if text != date.isoformat() or not dt.timedelta(days=-1) <= age < dt.timedelta(
        days=MAX_AGE[name]
    ):
        raise ValueError(f"{name} publication date out of bounds")


def country_asset(release):
    matches = [a for a in release["assets"] if a["name"] == "user-country.csv"]
    if len(matches) != 1 or release.get("tag_name") != "latest":
        raise ValueError("missing sapics country release")
    entry = matches[0]
    digest = entry.get("digest", "")
    if not re.fullmatch("sha256:[0-9a-f]{64}", digest):
        raise ValueError("invalid sapics SHA-256")
    date = dt.datetime.fromisoformat(entry["updated_at"]).astimezone(dt.UTC).date()
    return date.isoformat(), digest[7:]


def fetch(root, name, since=None):
    if name == "country":
        # Strictly fixed URLs. A release rollover between the two requests fails closed.
        # Actions supplies only the metadata file, never a token or a download URL.
        metadata = os.environ.get("SAPICS_RELEASE_JSON")
        release = (
            Path(metadata)
            if metadata
            else download(
                "https://api.github.com/repos/sapics/ip-location-db/releases/tags/latest",
                root / "release.json",
            )
        )
        date, sha = country_asset(json.loads(release.read_bytes()))
        check_age(name, date)
        csv = download(
            "https://github.com/sapics/ip-location-db/releases/download/latest/user-country.csv",
            root / "user-country.csv",
        )
        with csv.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != sha:
                raise ValueError("sapics SHA-256 mismatch")
        (root / "country.date").write_text(date)
    elif name == "risk":
        download(
            "https://raw.githubusercontent.com/stamparm/ipsum/master/ipsum.txt",
            root / "ipsum.txt",
        )
    elif name == "reg":
        for rir in pack.RIRS:
            base = (
                "https://ftp.ripe.net/pub/stats"
                if rir == "ripencc"
                else "https://ftp.apnic.net/stats"
            )
            download(
                f"{base}/{rir}/delegated-{rir}-extended-latest", root / (rir + ".txt")
            )
    elif name == "asn":
        manifest = json.loads(
            download(OPENASN + "manifest.json", root / "manifest.json").read_bytes()
        )
        asset = next(f for f in manifest["files"] if f["name"] == "openasn.sqlite.gz")
        path = download(OPENASN + "openasn.sqlite.gz", root / "openasn.sqlite.gz")
        with path.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != asset["sha256"]:
                raise ValueError("OpenASN SHA-256 mismatch")
        if asset["export"]["schema_version"] != 1:
            raise ValueError("unknown OpenASN schema")
        with gzip.open(path, "rb") as src, (root / "openasn.sqlite").open("wb") as out:
            shutil.copyfileobj(src, out)
        download(
            "https://raw.githubusercontent.com/ipverse/as-metadata/master/as.json",
            root / "as.json",
        )
    else:
        if since and since == dt.datetime.now(dt.UTC).date().replace(day=1).isoformat():
            return False
        html = download(
            "https://db-ip.com/db/download/ip-to-city-lite", root / "city.html"
        ).read_text()
        url, date, digest, count = city_info(html)
        check_age(name, date)
        if since and date == since:
            return False
        path = download(url, root / "city.csv.gz")
        with gzip.open(path, "rb") as f:
            if hashlib.file_digest(f, "sha1").hexdigest() != digest:
                raise ValueError("DB-IP SHA-1 mismatch")
        (root / "city.date").write_text(date)
        (root / "city.count").write_text(str(count))
    check_age(name, pack.published(root, name))
    return True


def prepare(root, name, since, seed):
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        work = Path(tmp)
        if not fetch(work, name, since):
            print(name, "already current for this release", flush=True)
            return
        pack.build(work, name, seed)
        if name == "asn":
            files = json.loads((work / "manifest.json").read_text())["files"]
            count = next(
                f["records"] for f in files if f["name"] == "openasn.sqlite.gz"
            )
            if json.loads((work / "asn.json").read_text())["records"] != count:
                raise ValueError("OpenASN row count mismatch")
        for extension in (["sql"] if seed else []) + ["jsonl", "json"]:
            path = work / f"{name}.{extension}"
            path.replace(root / path.name)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def post(message):
    key = os.environ["OPENIP_SYNC_KEY"]
    if not re.fullmatch("[0-9a-f]{64}", key):
        raise ValueError("missing or invalid OPENIP_SYNC_KEY")
    raw = pack.compact(message).encode()
    if len(raw) > 1_800_000:
        raise ValueError("sync payload too large")
    request = urllib.request.Request(
        ENDPOINT,
        raw,
        headers={
            "Authorization": "Bearer " + key,
            "Content-Type": "application/vnd.openip.sync+json",
            "User-Agent": "OpenIP-Snapshot/1.0",
        },
    )
    session = urllib.request.build_opener(NoRedirect())
    for attempt in range(5):
        try:
            with session.open(request, timeout=65) as response:
                if (
                    response.status != 200
                    or response.headers.get_content_type() != "application/json"
                ):
                    raise ValueError("unexpected sync response")
                result = json.load(response)
                if "error" in result:
                    raise RuntimeError("snapshot rejected")
                return result
        except urllib.error.HTTPError as exc:
            if exc.code not in (429, 500, 502, 503, 504, 520, 522, 524) or attempt == 4:
                raise RuntimeError(
                    f"{message['mode']} failed with HTTP {exc.code}"
                ) from None
        except (
            urllib.error.URLError,
            TimeoutError,
            http.client.HTTPException,
            ConnectionError,
        ):
            if attempt == 4:
                raise RuntimeError("sync request failed after retries") from None
        time.sleep(2**attempt)


def status():
    result = {row["family"]: row for row in post({"mode": "status"})["datasets"]}
    if set(result) not in (set(ORDER), set(ORDER) - {"country"}):
        raise ValueError(
            "expected geo, asn, reg, risk and optionally country on the server"
        )
    return result


def publish(root, name):
    meta = json.loads((root / (name + ".json")).read_text())
    if (
        set(meta) != {"family", "published", "version", "records", "blocks"}
        or meta["family"] != name
    ):
        raise ValueError("invalid manifest")
    check_age(name, meta["published"])
    snapshot = post(dict(meta, mode="begin"))
    if snapshot.get("current"):
        print(name, meta["published"], "unchanged", flush=True)
        return
    previous = snapshot["previous"]
    batch = []
    sent = 0

    def write(pages, remove):
        answer = post(dict(meta, mode="write", pages=pages, remove=remove))
        if not answer.get("current") and answer.get("accepted") != len(pages) + len(
            remove
        ):
            raise RuntimeError("incomplete write")

    with (root / (name + ".jsonl")).open() as stream:
        for line in stream:
            row = json.loads(line)
            if previous.pop(row[0], None) == row[1]:
                continue
            batch.append(row)
            sent += 1
            if len(batch) == 12:
                write(batch, [])
                batch = []
                if sent % 300 == 0:
                    print(name, "uploaded", sent, "pages", flush=True)
    if batch:
        write(batch, [])
    obsolete = list(previous)
    for i in range(0, len(obsolete), 32):
        write([], obsolete[i : i + 32])
    if not post(dict(meta, mode="finish")).get("current"):
        raise RuntimeError("failed to promote snapshot")
    if status()[name] != meta:
        raise RuntimeError("published manifest mismatch")
    print(
        name,
        meta["published"],
        "published",
        sent,
        "pages, deleted",
        len(obsolete),
        flush=True,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["status", "prepare", "publish"])
    parser.add_argument("--dir", type=Path, default=Path("data/snapshots"))
    parser.add_argument("--geo-since", type=dt.date.fromisoformat)
    parser.add_argument(
        "--seed", action="store_true", help="also generate SQL for a new empty database"
    )
    opts = parser.parse_args()
    if opts.command == "status":
        current = status()
        for name, row in current.items():
            print(name, row["published"], row["records"], row["version"][:10])
        if "GITHUB_OUTPUT" in os.environ:
            date = dt.date.fromisoformat(current["geo"]["published"])
            with open(os.environ["GITHUB_OUTPUT"], "a") as out:
                print(f"geo={date}", file=out)
        return
    if opts.command == "prepare":
        opts.dir.mkdir(exist_ok=True, parents=True)
        if any(opts.dir.iterdir()):
            parser.error("prepare requires a fresh output directory")
    elif not any((opts.dir / (n + ".json")).exists() for n in ORDER):
        parser.error("no prepared datasets")
    failures = []
    for name in ORDER:
        try:
            if opts.command == "prepare":
                prepare(
                    opts.dir,
                    name,
                    str(opts.geo_since) if opts.geo_since else None,
                    opts.seed,
                )
            elif (opts.dir / (name + ".json")).exists():
                publish(opts.dir, name)
        except Exception as e:  # noqa: BLE001 - keep other sources independent and fail the overall job.
            print(name, "failed:", str(e)[:300], flush=True)
            failures.append(name)
    if failures:
        raise SystemExit("Failed sources: " + ", ".join(failures))


if __name__ == "__main__":
    main()
