"""Read-only checks for the public page, D1 results and the daily refresh."""

import argparse
import datetime as dt
import http.client
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

if __package__:
    from . import update
else:
    import update

PROBES = {"8.8.8.8": 15169, "2606:4700:4700::1111": 13335}


class Failure(Exception):
    """Only fixed messages and validated labels can reach Actions logs."""


def read(url, ip=None):
    headers = {"User-Agent": "OpenIP-Health/1.0"}
    body = None
    if ip is not None:
        headers.update(
            {
                "Content-Type": "application/json",
                "Origin": urllib.parse.urljoin(url, "/").rstrip("/"),
                "X-OpenIP": "lookup",
            }
        )
        body = json.dumps({"ip": ip}).encode()
    request = urllib.request.Request(url, body, headers=headers)
    session = urllib.request.build_opener(update.NoRedirect())
    with session.open(request, timeout=12) as response:
        if response.status != 200:
            raise Failure("unexpected HTTP status")
        if url == update.ENDPOINT:
            if "no-store" not in response.headers.get("Cache-Control", ""):
                raise Failure("missing no-store on /ip")
            if "noindex" not in response.headers.get("X-Robots-Tag", ""):
                raise Failure("missing noindex on /ip")
            if response.headers.get("Set-Cookie"):
                raise Failure("unexpected cookie on /ip")
        data = response.read(1_000_001)
        if not data or len(data) > 1_000_000:
            raise Failure("empty or oversized response")
        return response.headers.get_content_type(), data


def validate(report, ip, now):
    if (
        not isinstance(report, dict)
        or report.get("ip") != ip
        or report.get("self") is not False
    ):
        raise Failure("unexpected lookup")
    versions = report.get("versions")
    if not isinstance(versions, dict) or set(versions) != set(update.ORDER):
        raise Failure("incomplete dataset list")
    for name in update.ORDER:
        try:
            source = versions[name]
            update.check_age(name, source["date"], now)
            if (
                source.get("expired")
                or type(source["records"]) is not int
                or source["records"] < update.pack.MINIMUM[name]
                or not re.fullmatch("[a-f0-9]{10}", source["version"])
            ):
                raise ValueError
        except (KeyError, ValueError, TypeError, AttributeError):
            raise Failure(f"{name} snapshot expired or invalid") from None
    network = report.get("network")
    if not isinstance(network, dict) or network.get("asn") != PROBES[ip]:
        raise Failure("unexpected ASN")
    if ":" in ip:
        if report.get("unavailable") != "ipv6" or report.get("risk") is not None:
            raise Failure("unexpected IPv6 score")
    else:
        risk = report.get("risk")
        if (
            not isinstance(risk, dict)
            or type(risk.get("score")) is not int
            or not 0 <= risk["score"] <= 100
        ):
            raise Failure("missing or invalid IPv4 score")


def check_site():
    mime, html = read(update.ENDPOINT)
    if mime != "text/html" or b"<title>OpenIP" not in html:
        raise Failure("OpenIP page unavailable")
    for ext, types in (
        ("js", {"text/javascript", "application/javascript"}),
        ("css", {"text/css"}),
    ):
        # Only fetch a hashed asset on the fixed same-origin route.
        asset = re.search(
            r'"/ip/assets/(index-[\w-]+\.' + ext + r')"', html.decode("utf-8"), re.ASCII
        )
        if not asset or read(update.ENDPOINT + "/assets/" + asset[1])[0] not in types:
            raise Failure(f"invalid {ext} asset")
    for ip in PROBES:
        mime, data = read(update.ENDPOINT, ip)
        if mime != "application/json":
            raise Failure("lookup did not return JSON")
        validate(json.loads(data), ip, dt.datetime.now(dt.UTC))


def check_history(runs, now):
    # A manual refresh must never reset the age of the last scheduled success.
    scheduled, manual = [], []
    for run in runs:
        if run["conclusion"] != "success":
            continue
        when = dt.datetime.fromisoformat(run["created_at"])
        if run["event"] == "schedule":
            scheduled.append(when)
        elif run["event"] == "workflow_dispatch":
            manual.append(when)
    if not scheduled and not manual:
        raise Failure("no successful dataset refresh")
    last = max(scheduled) if scheduled else min(manual)
    if not dt.timedelta(0) <= now - last <= dt.timedelta(hours=36):
        raise Failure("no successful scheduled refresh within 36 hours")
    if not scheduled:
        print("::warning::Waiting for the first scheduled refresh. Manual run only.")


def check_with_retry():
    for attempt in range(3):
        try:
            check_site()
            return
        except urllib.error.HTTPError as exc:
            exc.close()
            reason = f"HTTP {exc.code}"
            if exc.code < 500:
                break
        except (OSError, http.client.HTTPException, ValueError):
            reason = "network or response error"
        except Failure as exc:
            reason = str(exc)
        if attempt < 2:
            time.sleep(5 * (attempt + 1))
    raise Failure(reason)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--history", type=Path)
    args = parser.parse_args()
    try:
        if args.history:
            check_history(
                json.loads(args.history.read_bytes()), dt.datetime.now(dt.UTC)
            )
            print("Refresh history checked.")
        else:
            check_with_retry()
            print("OpenIP page, JS, CSS, IPv4, IPv6 and five snapshots checked.")
    except Failure as exc:
        print(f"::error title=OpenIP health::{exc}")
        sys.exit(1)
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        print("::error title=OpenIP health::Invalid monitoring input.")
        sys.exit(1)


if __name__ == "__main__":
    main()
