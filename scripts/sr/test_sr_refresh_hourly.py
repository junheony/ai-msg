"""python3 -m unittest scripts/sr/test_sr_refresh_hourly.py — no network: urlopen and the writer are fakes."""
from __future__ import annotations

import io
import json
import sys
import tempfile
import textwrap
import time
import unittest
import urllib.error
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sr_refresh_hourly as sr  # noqa: E402


class Resp:
    def __init__(self, body, weight=None):
        self.body, self.headers = json.dumps(body).encode(), {"X-MBX-USED-WEIGHT-1M": weight} if weight else {}

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self):
        return self.body


def http_error(code, retry_after=None):
    return urllib.error.HTTPError("u", code, "x", {"Retry-After": retry_after} if retry_after else {}, None)


class PoliteGet(unittest.TestCase):
    def test_418_raises_at_once_without_sleeping(self):
        calls, sleeps = [], []

        def opener(req, timeout):
            calls.append(req.full_url)
            raise http_error(418, "1200")

        get = sr.make_polite_get(time.time() + 60, {}, urlopen=opener, sleep=sleeps.append)
        with self.assertRaises(sr.RateLimited) as cm:
            get("https://fapi/exchangeInfo")
        self.assertEqual((cm.exception.code, cm.exception.retry_after_s), (418, 1200))
        self.assertEqual((len(calls), sleeps), (1, []))
        self.assertTrue(sr.rate_limited(cm.exception))

    def test_429_without_retry_after_uses_default(self):
        get = sr.make_polite_get(time.time() + 60, {}, urlopen=lambda r, timeout: (_ for _ in ()).throw(http_error(429)),
                                 sleep=lambda s: None)
        with self.assertRaises(sr.RateLimited) as cm:
            get("https://x/u")
        self.assertEqual(cm.exception.retry_after_s, sr.BAN_DEFAULT_S)

    def test_deadline_stops_before_request(self):
        opener = mock.Mock()
        get = sr.make_polite_get(time.time() - 1, {}, urlopen=opener, sleep=lambda s: None)
        with self.assertRaises(sr.DeadlineReached):
            get("https://x/u")
        opener.assert_not_called()

    def test_high_weight_pauses_to_next_minute(self):
        sleeps = []
        get = sr.make_polite_get(time.time() + 60, {}, urlopen=lambda r, timeout: Resp([1], "1500"), sleep=sleeps.append)
        self.assertEqual(get("https://x/u"), [1])
        self.assertEqual(len(sleeps), 1)
        self.assertTrue(0 < sleeps[0] <= 61)

    def test_network_error_retried_twice_then_raised(self):
        n = []

        def opener(req, timeout):
            n.append(1)
            raise OSError("reset")

        get = sr.make_polite_get(time.time() + 60, {}, urlopen=opener, sleep=lambda s: None)
        with self.assertRaises(OSError):
            get("https://x/u")
        self.assertEqual(len(n), 3)


FAKE_WRITER = textwrap.dedent('''
    import types
    base = types.SimpleNamespace(UA={})
    TFS = [("1h", "1h", 30, 60, 3, 1.0, 60)]
    CACHE = None
    def _get(url):
        raise AssertionError("writer _get must be replaced")
    def resolve(symbols):
        _get("https://fapi.binance.com/fapi/v1/exchangeInfo")
        return {s: {"symbol": s + "USDT"} for s in symbols}, []
    def analyze(meta, use_1m=False):
        _get("https://fapi.binance.com/fapi/v1/klines?symbol=" + meta["symbol"])
        return {}
    def to_ranges(r, a, b, c):
        return []
''')


class MainRun(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        (self.tmp / "writer").mkdir()
        (self.tmp / "writer" / "vpvr_sr_mtf.py").write_text(FAKE_WRITER)
        sys.modules.pop("vpvr_sr_mtf", None)
        self.patches = [mock.patch.object(sr, k, v) for k, v in {
            "WRITER_DIR": self.tmp / "writer", "BAN_FILE": self.tmp / "ban.json",
            "CACHE_DIR": self.tmp / "cache", "CURSOR_FILE": self.tmp / "cursor.json", "BUDGET_DIR": self.tmp / "budget"}.items()]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        sys.modules.pop("vpvr_sr_mtf", None)
        if str(self.tmp / "writer") in sys.path:
            sys.path.remove(str(self.tmp / "writer"))

    def run_main(self, opener):
        argv = ["x", "--symbols", "BTC,ETH", "--out", str(self.tmp / "out"), "--sleep", "0"]
        buf = io.StringIO()
        with mock.patch.object(sys, "argv", argv), mock.patch("urllib.request.urlopen", opener), redirect_stdout(buf):
            code = sr.main()
        return code, buf.getvalue()

    def test_418_in_resolve_exits_0_fast_and_writes_ban(self):
        t0 = time.time()
        code, out = self.run_main(lambda r, timeout: (_ for _ in ()).throw(http_error(418, "900")))
        self.assertEqual(code, 0)
        self.assertLess(time.time() - t0, 5)
        self.assertIn("resolve stopped", out)
        self.assertGreater(sr.read_ban_until(), time.time() + 800)
        self.assertFalse((self.tmp / "out").exists())

    def test_ban_file_skips_next_run_without_any_request(self):
        sr.write_ban_until(time.time() + 300, 418)
        opener = mock.Mock()
        code, out = self.run_main(opener)
        self.assertEqual(code, 0)
        self.assertIn("skipped, nothing fetched", out)
        opener.assert_not_called()

    def test_418_mid_run_keeps_done_symbols_and_writes(self):
        calls = []

        def opener(req, timeout):
            calls.append(req.full_url)
            if "ETH" in req.full_url:
                raise http_error(429, "120")
            return Resp({"ok": 1})

        code, out = self.run_main(opener)
        self.assertEqual(code, 0)
        self.assertIn("rate limited · run stopped", out)
        self.assertIn("wrote sr_ranges_vpvr_mtf_", out)
        self.assertEqual(len(calls), 3)  # exchangeInfo, BTC, ETH — no retry of ETH
        doc = json.loads(next((self.tmp / "out").glob("sr_ranges_*.json")).read_text())
        self.assertTrue(doc["method"]["rotation"]["rate_limited"])
        self.assertEqual(doc["method"]["failed"], [])


class SharedIpBudget(unittest.TestCase):
    """The NEXUS-shared files (~/.local/state/binance-ip-budget/), in a temp folder."""
    K = "https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=1h&limit=1000"  # weight 5

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.t = [1_800_000_000.0 + 10]  # 10 s into a minute
        self.legacy = self.tmp / "sr-ban-until.json"
        self.b = sr.IpBudget(self.tmp / "budget", clock=lambda: self.t[0], legacy=self.legacy)

    def sleep(self, s):
        self.sleeps.append(s)
        self.t[0] += s

    def get(self, opener):
        self.sleeps = []
        return sr.make_polite_get(self.t[0] + 3600, {}, urlopen=opener, sleep=self.sleep, clock=lambda: self.t[0], budget=self.b)

    def write(self, name, obj):
        (self.tmp / "budget").mkdir(exist_ok=True)
        (self.tmp / "budget" / name).write_text(json.dumps(obj))

    def read(self, name):
        return json.loads((self.tmp / "budget" / name).read_text())

    def test_cross_review_reservation_hard_cap_and_out_of_order(self):
        """교차 리뷰 2026-11-16 (Fable·astra 둘 다): the reservation is written for every process and counted once;
        the hard 2160 holds inside the share; a late smaller header or one from the last minute does not lower usage."""
        now_ms = int(self.t[0] * 1000)
        self.write("usage.json", {"used_1m": 1700, "ts": now_ms - 1000, "by": "nexus"})
        self.write("shares.json", {"ai-msg": 0})
        self.assertEqual(self.b.before(60), (None, 0.0))
        u = self.read("usage.json")
        self.assertEqual((u["used_1m"], u["est"], u["ts"], u["hdr"]), (1760, True, now_ms - 1000, 1700))
        self.assertEqual(self.b.before(40), (None, 0.0))  # 1760 + 40 = 1800: the 60 is not counted twice
        self.assertEqual(self.b.before(1)[0], "minute")
        self.write("usage.json", {"used_1m": 2150, "ts": now_ms, "by": "nexus"})
        self.write("shares.json", {"ai-msg": 300})
        fresh = sr.IpBudget(self.tmp / "budget", clock=lambda: self.t[0], legacy=self.legacy)
        self.assertEqual(fresh.before(10), (None, 0.0))
        self.assertEqual(fresh.before(1)[0], "minute")  # 2161 > 2160 though own 11 ≤ 300
        self.b.after(2100, sent_at=self.t[0] - 1)  # sent earlier, came back late and smaller than 2160
        self.assertEqual(self.read("usage.json")["used_1m"], 2160)
        self.t[0] = (int(self.t[0] // 60) + 1) * 60 + 0.5
        self.b.after(50, sent_at=self.t[0] - 0.7)  # sent at :59.8 of the last minute
        self.assertEqual(self.read("usage.json")["used_1m"], 2160)

    def test_cross_review_cooldown_read_again_under_the_lock(self):
        b, calls = self.b, []
        real = b.cooldown_until
        def cd():
            calls.append(1)
            if len(calls) == 2:  # written by someone while we waited for the lock
                self.write("cooldown.json", {"until": int((self.t[0] + 30) * 1000), "reason": "nexus 429"})
            return real()
        b.cooldown_until = cd
        self.assertEqual(b.before(5), ("cooldown", self.t[0] + 30))

    def test_no_shared_files_behaves_as_before_and_records_the_header(self):
        get = self.get(lambda r, timeout: Resp([1], "40"))
        self.assertEqual(get(self.K), [1])
        self.assertEqual(self.sleeps, [])
        self.assertEqual(self.read("usage.json"), {"used_1m": 40, "ts": int(self.t[0] * 1000), "wt": int(self.t[0] * 1000),
                                                   "by": "ai-msg", "est": False, "hdr": 40})
        self.assertFalse((self.tmp / "budget" / "cooldown.json").exists())
        self.assertFalse((self.tmp / "budget" / "shares.json").exists())  # NEXUS's file: never written here

    def test_over_1800_and_over_share_waits_for_the_next_minute(self):
        self.write("usage.json", {"used_1m": 1798, "ts": self.t[0] * 1000, "by": "nexus"})
        self.write("shares.json", {"nexus": 1200, "ai-msg": 0, "reserve": 600})
        calls = []
        get = self.get(lambda r, timeout: calls.append(self.t[0]) or Resp([1], "6"))
        self.assertEqual(get(self.K), [1])
        self.assertEqual(self.sleeps, [50.0])  # 10 s in → to the next minute
        self.assertEqual(calls, [1_800_000_060.0])

    def test_over_1800_within_own_share_goes_now(self):
        self.write("usage.json", {"used_1m": 1798, "ts": self.t[0] * 1000, "by": "nexus"})  # no shares.json → 300
        get = self.get(lambda r, timeout: Resp([1], "900"))  # (over 1200 the old soft-cap pause would also run)
        self.assertEqual(get(self.K), [1])
        self.assertEqual(self.sleeps, [])

    def test_usage_from_an_older_minute_does_not_hold_back(self):
        self.write("usage.json", {"used_1m": 2300, "ts": (self.t[0] - 60) * 1000, "by": "nexus"})
        self.write("shares.json", {"ai-msg": 0})
        self.assertEqual(self.b.before(5), (None, 0.0))

    def test_429_writes_the_shared_cooldown_and_never_shortens_it(self):
        get = self.get(lambda r, timeout: (_ for _ in ()).throw(http_error(429, "120")))
        with self.assertRaises(sr.RateLimited):
            get(self.K)
        c = self.read("cooldown.json")
        self.assertEqual(c["until"], int((self.t[0] + 120) * 1000))
        self.assertIn("429", c["reason"])
        self.write("cooldown.json", {"until": (self.t[0] + 900) * 1000, "reason": "nexus HTTP 418"})
        self.b.limited(418, self.t[0] + 60)
        self.assertEqual(self.read("cooldown.json")["reason"], "nexus HTTP 418")

    def test_418_from_the_relay_is_not_written_as_this_ips_cooldown(self):
        get = self.get(lambda r, timeout: (_ for _ in ()).throw(http_error(418, "60")))
        with self.assertRaises(sr.RateLimited):
            get("http://127.0.0.1:9329/fapi/v1/klines?symbol=BTCUSDT")
        self.assertFalse((self.tmp / "budget").exists())

    def test_shared_cooldown_or_legacy_ban_stops_before_any_request(self):
        opener = mock.Mock()
        self.write("cooldown.json", {"until": (self.t[0] + 30) * 1000, "reason": "nexus HTTP 429"})
        with self.assertRaises(sr.RateLimited) as cm:
            self.get(opener)(self.K)
        self.assertLessEqual(cm.exception.retry_after_s, 31)
        (self.tmp / "budget" / "cooldown.json").unlink()
        self.legacy.write_text(json.dumps({"until": self.t[0] + 300, "code": 418}))  # the old file, seconds
        self.assertEqual(self.b.cooldown_until(), self.t[0] + 300)
        with self.assertRaises(sr.RateLimited):
            self.get(opener)(self.K)
        opener.assert_not_called()

    def test_held_lock_is_waited_for_then_the_same_rule_runs_unlocked(self):
        import fcntl
        import os
        b = sr.IpBudget(self.tmp / "budget", clock=lambda: self.t[0], legacy=self.legacy, lock_wait_s=0.2)
        (self.tmp / "budget").mkdir()
        fd = os.open(self.tmp / "budget" / "lock", os.O_CREAT | os.O_RDWR)
        fcntl.flock(fd, fcntl.LOCK_EX)  # another bot holds it
        try:
            t0 = time.monotonic()
            self.assertEqual(b.before(5), (None, 0.0))
            self.assertGreaterEqual(time.monotonic() - t0, 0.2)
        finally:
            fcntl.flock(fd, fcntl.LOCK_UN)
            os.close(fd)

    def test_weight_table(self):
        self.assertEqual([sr.weight_of(u) for u in (self.K, "https://fapi.binance.com/fapi/v1/klines?limit=99",
                          "https://fapi.binance.com/fapi/v1/exchangeInfo", "https://fapi.binance.com/fapi/v1/ticker/24hr")],
                         [5, 1, 1, 40])

    def test_main_reads_the_shared_cooldown_too(self):
        run = MainRun("test_ban_file_skips_next_run_without_any_request")
        run.setUp()
        try:
            budget = run.tmp / "budget"
            budget.mkdir()
            (budget / "cooldown.json").write_text(json.dumps({"until": (time.time() + 300) * 1000, "reason": "nexus HTTP 429"}))
            opener = mock.Mock()
            code, out = run.run_main(opener)
            self.assertEqual(code, 0)
            self.assertIn("skipped, nothing fetched", out)
            opener.assert_not_called()
        finally:
            run.tearDown()


class TestDefaultSymbolsAlts(unittest.TestCase):
    """DEFAULT_SYMBOLS stays in lockstep with entryPlan.ts SR_BASE and includes the 2026-12-02 majors."""

    ALTS = ("SOL", "XRP", "DOGE", "BNB", "LINK", "AVAX")

    def test_default_symbols_include_majors(self):
        have = {s.strip().upper() for s in sr.DEFAULT_SYMBOLS.split(",") if s.strip()}
        for s in self.ALTS:
            self.assertIn(s, have)

    def test_matches_entry_plan_sr_base(self):
        src = Path(__file__).resolve().parents[2] / "src" / "server" / "hub" / "entryPlan.ts"
        text = src.read_text(encoding="utf-8")
        start = text.find("export const SR_BASE = '")
        self.assertGreater(start, 0)
        start = text.find("'", start)
        end = text.find("'.split(',')", start)
        listed = {s.strip() for s in text[start + 1:end].split(",") if s.strip()}
        have = {s.strip().upper() for s in sr.DEFAULT_SYMBOLS.split(",") if s.strip()}
        self.assertEqual(have, listed)


if __name__ == "__main__":
    unittest.main()
