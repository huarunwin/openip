import contextlib
import datetime as dt
import io
import unittest
import urllib.error
from unittest.mock import patch

from scripts import health, update

NOW = dt.datetime(2026, 12, 14, 12, tzinfo=dt.UTC)
V4, V6 = health.PROBES


def report(ip):
    return {
        "ip": ip,
        "self": False,
        "network": {"asn": health.PROBES[ip]},
        "risk": {"score": 85} if ip == V4 else None,
        "unavailable": None if ip == V4 else "ipv6",
        "versions": {
            name: {"date": "2026-12-14", "version": "ab" * 5, "records": minimum}
            for name, minimum in update.pack.MINIMUM.items()
        },
    }


def run(event, hours, conclusion="success"):
    return {
        "created_at": (NOW - dt.timedelta(hours=hours)).isoformat(),
        "event": event,
        "conclusion": conclusion,
    }


class HealthTests(unittest.TestCase):
    def test_age_boundaries_and_all_five_sources(self):
        for ip in health.PROBES:
            health.validate(report(ip), ip, NOW)
        for name, days in update.MAX_AGE.items():
            with self.subTest(name=name):
                data = report(V4)
                start = NOW.replace(hour=0)
                deadline = start + dt.timedelta(days=days)
                update.check_age(name, "2026-12-14", deadline - dt.timedelta(seconds=1))
                with self.assertRaises(ValueError):
                    update.check_age(name, "2026-12-14", deadline)
                for changes in (
                    {"date": "2020-01-01"},
                    {"date": "2026-12-16"},
                    {"records": 1},
                    {"expired": True},
                    {"version": None},
                ):
                    bad = report(V4)
                    bad["versions"][name].update(changes)
                    with self.assertRaisesRegex(health.Failure, name):
                        health.validate(bad, V4, NOW)
                del data["versions"][name]
                with self.assertRaisesRegex(health.Failure, "incomplete"):
                    health.validate(data, V4, NOW)

    def test_expired_asn_is_reported_before_missing_network(self):
        data = report(V4)
        data["network"] = data["risk"] = None
        data["versions"]["asn"]["expired"] = True
        with self.assertRaisesRegex(health.Failure, "asn snapshot expired"):
            health.validate(data, V4, NOW)

    def test_mismatched_results(self):
        for changes in (
            {"self": True},
            {"ip": V6},
            {"network": None},
            {"network": {"asn": 42}},
            {"risk": None},
            {"risk": {"score": 101}},
        ):
            with self.assertRaises(health.Failure):
                health.validate(dict(report(V4), **changes), V4, NOW)
        with self.assertRaises(health.Failure):
            health.validate(dict(report(V6), risk={"score": 50}), V6, NOW)

    def test_scheduled_success_is_separate_from_manual_runs(self):
        manual = run("workflow_dispatch", 1)
        with contextlib.redirect_stdout(io.StringIO()) as log:
            health.check_history([manual], NOW)
        self.assertIn("Waiting for the first scheduled refresh", log.getvalue())
        health.check_history([run("schedule", 36), run("schedule", 80)], NOW)
        for rows in (
            [],
            [run("workflow_dispatch", 39), manual],
            [run("schedule", 40), manual],
            [run("schedule", 2, "failure")],
            [run("schedule", -1)],
        ):
            with self.assertRaises(health.Failure):
                health.check_history(rows, NOW)

    @patch("scripts.health.time.sleep")
    @patch("scripts.health.check_site")
    def test_outage_and_recovery(self, check, sleep):
        check.side_effect = [TimeoutError(), health.Failure("missing asset"), None]
        health.check_with_retry()
        self.assertEqual(check.call_count, 3)
        self.assertEqual(sleep.call_count, 2)
        check.reset_mock()
        check.side_effect = urllib.error.HTTPError("", 503, "private", {}, None)
        with self.assertRaisesRegex(health.Failure, "^HTTP 503$"):
            health.check_with_retry()
        self.assertEqual(check.call_count, 3)
        check.reset_mock()
        check.side_effect = urllib.error.HTTPError("", 429, "private", {}, None)
        with self.assertRaisesRegex(health.Failure, "^HTTP 429$"):
            health.check_with_retry()
        self.assertEqual(check.call_count, 1)

    def test_unexpected_assets_never_fetched(self):
        with patch(
            "scripts.health.read",
            return_value=(
                "text/html",
                b'<title>OpenIP</title><script src="https://example.org/x.js"></script>',
            ),
        ) as read:
            with self.assertRaisesRegex(health.Failure, "js asset"):
                health.check_site()
            read.assert_called_once_with(update.ENDPOINT)
