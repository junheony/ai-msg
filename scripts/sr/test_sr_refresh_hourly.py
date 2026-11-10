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
            "CACHE_DIR": self.tmp / "cache", "CURSOR_FILE": self.tmp / "cursor.json"}.items()]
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


if __name__ == "__main__":
    unittest.main()
