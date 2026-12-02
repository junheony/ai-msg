#!/usr/bin/env python3
"""Hourly SR refresh for the trading room (owner-approved schedule, 2026-11-10).

Runs the room's own SR writer (~/tr_inputs/sr_vpvr/vpvr_sr_mtf.py: public Binance klines, no keys, no orders) one
symbol at a time and publishes an SRRangesFile_v1 snapshot into the room's production SR dir
(~/trading-status/snapshot/sr/). The :8830 exporter serves the newest `sr_ranges_*.json` there by mtime, and MSG's
`/api/hub/sr` reads :8830, so the hub sees the new zones within a minute — no restart of anything.

  - writer: imported as a module; its matplotlib chart / contact sheet are stubbed (no packages installed);
  - one file per KST day (`sr_ranges_vpvr_mtf_<YYYYMMDD>h.json`), replaced atomically each hour; older files are
    never deleted (the 10/31 snapshots stay);
  - sequential, `--sleep` seconds between symbols, kline cache in ~/.cache/ai-msg/sr-cache (not the writer's dir);
  - if fewer than half the symbols tried succeed the previous file is left as is (exit 4) so a bad hour never replaces a
    good snapshot with a thin one;
  - universe: the whole 타점 universe (크라임 감시 ∩ Binance perps plus the base list, written by MSG to
    ~/.local/state/ai-msg/entry-universe.json; the list below only when that file is missing), every symbol equal — one
    rotation from a saved cursor, same timeframes for all (owner t182u, 2026-11-10: no core list first) — until
    `--budget-min` (a full pass of ~330 symbols does not fit one hour; the next run carries on where this one stopped).
    A symbol not refreshed this hour keeps its zones, with their own older `created_at`, from the newest previous file,
    so the file covers everything scanned so far and MSG can show each symbol's age;
  - a rate-limit answer (418 / 429 / -1003) stops the run at once: the shared IP must not be pushed into a ban. The
    writer's own `_get` sleeps through 418/429 and retries (6 tries, 30s+ each, Retry-After honoured — a 418 ban can
    say minutes), which kept the IP banned and hung the run past its 40-minute unit timeout (11-10: 12 timeouts, and
    binance-fut-listing / drive-strength on the same IP failing with 418). So `polite_get` replaces it here: no retry
    on 418/429, the ban end goes to ~/.local/state/ai-msg/sr-ban-until.json and later runs skip until then (exit 0 —
    backing off is the job working, not failing); the X-MBX-USED-WEIGHT-1M header is kept under half the 2400 limit;
    and no request starts after budget + 5 min, so the run always ends inside TimeoutStartSec.
  - the shared IP budget with NEXUS (~/.local/state/binance-ip-budget/, same files and rules as MSG's
    src/server/hub/ipBudget.ts): a call that goes direct from this IP (no relay) reads cooldown.json / usage.json /
    shares.json under the same flock, waits for the next minute past 1800 and its share, writes the header it saw to
    usage.json and a 418 / 429 to cooldown.json. Through the relay the server's pool does all of that.

  python3 scripts/sr/sr_refresh_hourly.py [--symbols BTC,ETH] [--out DIR] [--sleep 4] [--with-1m] [--budget-min 30] [--dry-run]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

HOME = Path.home()
WRITER_DIR = HOME / "tr_inputs" / "sr_vpvr"
PROD_DIR = HOME / "trading-status" / "snapshot" / "sr"
CACHE_DIR = HOME / ".cache" / "ai-msg" / "sr-cache"
UNIVERSE_FILE = HOME / ".local" / "state" / "ai-msg" / "entry-universe.json"
CURSOR_FILE = HOME / ".local" / "state" / "ai-msg" / "sr-tail-cursor.json"
BAN_FILE = HOME / ".local" / "state" / "ai-msg" / "sr-ban-until.json"
WEIGHT_SOFT_CAP = 1200  # of Binance's 2400/min per IP: leave the other half to the other jobs on this IP
BAN_DEFAULT_S = 600  # a 418/429 without Retry-After: stay away this long
BUDGET_DIR = HOME / ".local" / "state" / "binance-ip-budget"  # shared with NEXUS (MSG: src/server/hub/ipBudget.ts)
IP_CAP_1M = 1800
IP_HARD_1M = 2160  # no one passes this, share or not (NEXUS's HARD, 90% of 2400; ipBudget.ts IP_HARD_1M)
BOT_ID = "ai-msg"
DEFAULT_SHARE = 300  # MSG's share when NEXUS's shares.json is missing
DIRECT_FAPI = "https://fapi.binance.com/"
DEADLINE_GRACE_S = 300  # budget + this: no new request (unit TimeoutStartSec is 40 min, budget 30)
KST = timezone(timedelta(hours=9))

# Fallback universe only (before MSG has written entry-universe.json): the last production snapshot's symbols plus the
# entry_finder default watchlist. With the file present these get no priority — they are in it like everyone else.
DEFAULT_SYMBOLS = (
    "BTC,ETH,SOL,XRP,DOGE,BNB,LINK,AVAX,HYPE,FET,ARIA,AIN,AIO,AKE,BABY,BANK,BICO,BILL,BREV,BTW,BULLA,DEXE,ELSA,ENSO,ESPORTS,EVAA,FF,HOME,"
    "KGEN,LAB,MASK,NAORIS,PROM,RIVER,SIREN,SPACE,TAC,TRIA,TRUST,UB,VELVET,XAN,YGG,"
    "LYN,SWARMS,TAKE,IDOL,FLOCK,STAR"
)


def log(msg: str) -> None:
    print(f"{datetime.now(KST).strftime('%Y-%m-%d %H:%M:%S')} {msg}", flush=True)


def conv(o):
    import numpy as np
    if isinstance(o, dict):
        return {k: conv(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [conv(v) for v in o]
    if isinstance(o, np.floating):
        return float(o)
    if isinstance(o, np.integer):
        return int(o)
    if isinstance(o, np.ndarray):
        return o.tolist()
    return o


def load_universe(fallback: list[str], universe: Path = UNIVERSE_FILE) -> list[str]:
    """MSG's 타점 universe, de-duplicated and sorted (no symbol ahead of another); `fallback` when it is missing or empty."""
    try:
        syms = json.loads(universe.read_text(encoding="utf-8"))["symbols"]
    except (OSError, ValueError, KeyError, TypeError):
        syms = []
    out = sorted({str(x).upper() for x in syms if str(x).strip()})
    return out or sorted(set(fallback))


RATE_LIMIT_MARKS = ("418", "429", "-1003", "Too many requests", "banned")


class RateLimited(RuntimeError):
    """Binance answered 418/429: stop, do not retry."""

    def __init__(self, code: int, retry_after_s: int):
        super().__init__(f"HTTP {code} rate limited, retry after {retry_after_s}s")
        self.code = code
        self.retry_after_s = retry_after_s


class DeadlineReached(RuntimeError):
    """No new request after budget + grace: the run must end inside the unit timeout."""


def rate_limited(err: BaseException) -> bool:
    if isinstance(err, RateLimited):
        return True
    msg = f"{type(err).__name__} {err}"
    return any(m in msg for m in RATE_LIMIT_MARKS)


def read_ban_until(path: Path | None = None) -> float:
    try:
        return float(json.loads((path or BAN_FILE).read_text(encoding="utf-8"))["until"])
    except (OSError, ValueError, KeyError, TypeError):
        return 0.0


def write_ban_until(until: float, code: int, path: Path | None = None) -> None:
    path = path or BAN_FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"until": until, "code": code,
                                "until_kst": datetime.fromtimestamp(until, KST).isoformat(timespec="seconds")}),
                    encoding="utf-8")


def _to_s(v) -> float:
    """Seconds from a field that may be seconds (this script's float) or ms (the shared files)."""
    try:
        n = float(v)
    except (TypeError, ValueError):
        return 0.0
    return 0.0 if n <= 0 else n / 1000 if n >= 1e11 else n


def _read_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _write_atomic(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(obj), encoding="utf-8")
    os.replace(tmp, path)


def weight_of(url: str) -> int:
    """Binance's request weight for the public fapi paths the writer uses (the same table as binancePool.weightOf)."""
    import urllib.parse
    u = urllib.parse.urlsplit(url)
    q = urllib.parse.parse_qs(u.query)
    if u.path.endswith("klines"):
        n = int((q.get("limit") or ["500"])[0])
        return 1 if n < 100 else 2 if n < 500 else 5 if n <= 1000 else 10
    if u.path == "/fapi/v1/ticker/24hr":
        return 1 if "symbol" in q else 40
    if u.path in ("/fapi/v1/exchangeInfo", "/fapi/v1/time", "/fapi/v1/ping", "/fapi/v1/openInterest",
                  "/fapi/v1/fundingRate", "/fapi/v1/fundingInfo") or u.path.startswith("/futures/data/"):
        return 1
    return 5


class IpBudget:
    """This IP's shared minute with NEXUS (the files of src/server/hub/ipBudget.ts). Only for calls that go direct."""

    def __init__(self, folder: Path, *, clock=time.time, lock_wait_s: float = 2.0, legacy: Path | None = None):
        self.dir, self.clock, self.lock_wait_s, self.legacy = Path(folder), clock, lock_wait_s, legacy
        self.sent: list[tuple[float, int]] = []  # this run's own direct sends: (at s, weight)

    @contextmanager
    def locked(self):
        """flock on <dir>/lock (the same kernel lock as MSG's `flock` child); not taken in time → the same rule unlocked."""
        import fcntl
        fd = None
        try:
            self.dir.mkdir(parents=True, exist_ok=True, mode=0o700)
            fd = os.open(self.dir / "lock", os.O_CREAT | os.O_RDWR, 0o600)
            end = time.monotonic() + self.lock_wait_s
            while True:
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    if time.monotonic() > end:
                        os.close(fd)
                        fd = None
                        break
                    time.sleep(0.05)
        except OSError:
            fd = None
        try:
            yield fd is not None
        finally:
            if fd is not None:
                fcntl.flock(fd, fcntl.LOCK_UN)
                os.close(fd)

    def cooldown_until(self) -> float:
        c = _read_json(self.dir / "cooldown.json")
        legacy = _read_json(self.legacy or BAN_FILE)
        return max(_to_s(c.get("until")) if isinstance(c, dict) else 0.0,
                   _to_s(legacy.get("until")) if isinstance(legacy, dict) else 0.0)

    def before(self, weight: int) -> tuple[str | None, float]:
        """(None, 0) = go now (counted as this run's, and written to usage.json as a reservation every process sees);
        ("cooldown", until) or ("minute", next minute) = not now. The same rule as ipBudget.ts (교차 리뷰 2026-11-16):
        the cooldown again under the lock, the hard IP_HARD_1M for everyone, the 1800 / share rule, MSG's weight across
        its processes from NEXUS's ledger.json."""
        now = self.clock()
        until = self.cooldown_until()
        if until > now:
            return "cooldown", until
        with self.locked() as held:
            until = self.cooldown_until()
            now = self.clock()
            if until > now:
                return "cooldown", until
            minute = int(now // 60)
            self.sent = [(t, w) for t, w in self.sent if int(t // 60) == minute]
            mine = sum(w for _, w in self.sent)
            led = _read_json(self.dir / "ledger.json")
            try:
                if isinstance(led, dict) and int(led.get("minute")) == minute and isinstance(led.get("own"), dict):
                    mine = max(mine, float(led["own"].get(BOT_ID, 0)))
            except (TypeError, ValueError):
                pass
            u = _read_json(self.dir / "usage.json")
            ts = _to_s(u.get("ts")) if isinstance(u, dict) else 0.0
            try:
                used = float(u["used_1m"]) if isinstance(u, dict) else None
            except (KeyError, TypeError, ValueError):
                used = None
            s = _read_json(self.dir / "shares.json")
            try:
                share = float(s[BOT_ID]) if isinstance(s, dict) and BOT_ID in s else DEFAULT_SHARE
            except (TypeError, ValueError):
                share = DEFAULT_SHARE
            if used is not None and ts > 0 and int(ts // 60) == minute:
                hdr = u.get("hdr", used)
                if u.get("est") is not True:  # a bare header: this run's sends after it are not in it yet
                    used += sum(w for t, w in self.sent if t > ts)
            else:
                used, ts, hdr = float(sum(w for _, w in self.sent)), minute * 60.0, 0  # no usage this minute: this run's own
            if used + weight > IP_HARD_1M:
                return "minute", (minute + 1) * 60
            if used + weight > IP_CAP_1M and mine + weight > share:
                return "minute", (minute + 1) * 60
            self.sent.append((now, weight))
            if held and weight > 0:
                try:
                    _write_atomic(self.dir / "usage.json", {"used_1m": int(used + weight), "ts": int(ts * 1000), "wt": int(now * 1000),
                                                            "by": BOT_ID, "est": True, "hdr": hdr})
                except OSError:
                    pass
            return None, 0.0

    def after(self, used_weight: int | None, sent_at: float | None = None) -> None:
        """The header to usage.json — not when the call was sent in an earlier minute (that minute's header), and never
        lower than what this minute already holds (a late, smaller answer)."""
        if used_weight is None:
            return
        with self.locked():
            now = self.clock()
            if sent_at is not None and int(sent_at // 60) != int(now // 60):
                return
            prev = _read_json(self.dir / "usage.json")
            try:
                if isinstance(prev, dict) and int(_to_s(prev.get("ts")) // 60) == int(now // 60) and float(prev["used_1m"]) >= used_weight:
                    return
            except (KeyError, TypeError, ValueError):
                pass
            try:
                _write_atomic(self.dir / "usage.json", {"used_1m": used_weight, "ts": int(now * 1000), "wt": int(now * 1000),
                                                        "by": BOT_ID, "est": False, "hdr": used_weight})
            except OSError:
                pass

    def limited(self, code: int, until: float) -> None:
        """A 418 / 429 on this IP: everyone cools down until `until` (an existing longer cooldown is kept)."""
        with self.locked():
            prev = _read_json(self.dir / "cooldown.json")
            if isinstance(prev, dict) and _to_s(prev.get("until")) >= until:
                return
            try:
                _write_atomic(self.dir / "cooldown.json", {"until": int(until * 1000), "reason": f"{BOT_ID} sr-refresh HTTP {code}"})
            except OSError:
                pass


def make_polite_get(deadline: float, ua: dict, *, urlopen=None, sleep=time.sleep, clock=time.time, budget: IpBudget | None = None):
    """A fail-fast replacement for the writer's `_get`: raises RateLimited on 418/429 (never sleeps through a ban),
    DeadlineReached after `deadline`, pauses to the next minute when the IP's used weight passes WEIGHT_SOFT_CAP,
    and retries plain network errors twice with a short delay. With `budget`, a call straight to fapi.binance.com
    (not the relay) also keeps the shared IP budget: a shared cooldown stops it like a 418 / 429, the 1800 / share rule
    waits for the next minute, the header goes to usage.json and a 418 / 429 to cooldown.json."""
    import urllib.error
    import urllib.request
    opener = urlopen or urllib.request.urlopen

    def polite_get(url: str):
        delay = 2.0
        direct = budget is not None and url.startswith(DIRECT_FAPI)
        for attempt in range(3):
            if clock() > deadline:
                raise DeadlineReached(f"deadline passed before {url.split('?')[0]}")
            while direct:
                kind, until = budget.before(weight_of(url))
                if kind is None:
                    break
                if kind == "cooldown":
                    raise RateLimited(429, max(1, int(until - clock()) + 1))
                if until > deadline:
                    raise DeadlineReached(f"IP budget full until the next minute, past the deadline ({url.split('?')[0]})")
                sleep(max(0.0, until - clock()))
            try:
                req = urllib.request.Request(url, headers=ua)
                sent_at = clock()
                with opener(req, timeout=20) as r:
                    w = r.headers.get("X-MBX-USED-WEIGHT-1M")
                    body = r.read()
                if direct and w:
                    budget.after(int(w), sent_at)
                if w and int(w) > WEIGHT_SOFT_CAP:
                    sleep(61 - (clock() % 60))
                return json.loads(body.decode())
            except urllib.error.HTTPError as e:
                if e.code in (418, 429):
                    try:
                        ra = int((e.headers or {}).get("Retry-After") or BAN_DEFAULT_S)
                    except (TypeError, ValueError):
                        ra = BAN_DEFAULT_S
                    if direct:
                        budget.limited(e.code, clock() + ra)
                    raise RateLimited(e.code, ra) from None
                if e.code == 400 or attempt == 2:
                    raise
            except (DeadlineReached, RateLimited):
                raise
            except Exception:  # noqa: BLE001
                if attempt == 2:
                    raise
            sleep(delay)
            delay *= 2
        raise RuntimeError(f"fetch failed: {url}")

    return polite_get


def rotate(tail: list[str], cursor: int) -> list[str]:
    if not tail:
        return []
    c = cursor % len(tail)
    return tail[c:] + tail[:c]


def read_cursor(path: Path = CURSOR_FILE) -> int:
    try:
        return int(json.loads(path.read_text(encoding="utf-8"))["cursor"])
    except (OSError, ValueError, KeyError, TypeError):
        return 0


def write_cursor(cursor: int, path: Path = CURSOR_FILE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"cursor": cursor}), encoding="utf-8")


def retained_ranges(out: Path, refreshed: set[str], keep: set[str]) -> list[dict]:
    """Zones of symbols not refreshed this hour, from the newest previous hourly file."""
    files = sorted(out.glob("sr_ranges_vpvr_mtf_*h.json"), key=lambda f: f.stat().st_mtime, reverse=True)
    if not files:
        return []
    try:
        old = json.loads(files[0].read_text(encoding="utf-8")).get("ranges", [])
    except (OSError, ValueError):
        return []
    return [r for r in old if r.get("symbol") not in refreshed and r.get("symbol") in keep]


def use_relay(m) -> None:
    """MSG_FAPI_RELAY=http://127.0.0.1:9329 sends the writer's public fapi calls through MSG's egress pool (AWS / Mac mini
    first, linux last) instead of this machine's IP. The relay is checked once; if it does not answer the writer stays direct."""
    relay = os.environ.get("MSG_FAPI_RELAY", "").strip().rstrip("/")
    if not relay:
        return
    if not relay.startswith(("http://127.0.0.1:", "http://localhost:")):
        log(f"MSG_FAPI_RELAY ignored (loopback only): {relay}")
        return
    try:
        import urllib.request
        with urllib.request.urlopen(f"{relay}/health", timeout=3) as r:
            r.read()
    except Exception as e:  # noqa: BLE001
        log(f"relay {relay} not answering ({type(e).__name__}) · direct")
        return
    m.FAPI = f"{relay}/fapi/v1"
    log(f"fapi via relay {relay}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--symbols", default=None, help="exact list; no tail rotation")
    ap.add_argument("--out", default=str(PROD_DIR))
    ap.add_argument("--sleep", type=float, default=4.0, help="seconds between symbols")
    ap.add_argument("--with-1m", action="store_true", help="add the 1m timeframe for every symbol (slower)")
    ap.add_argument("--no-1m", action="store_true", help="kept for old unit files; 1m is off by default")
    ap.add_argument("--budget-min", type=float, default=30.0, help="stop starting symbols after this many minutes")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    fallback = [s.strip().upper() for s in DEFAULT_SYMBOLS.split(",") if s.strip()]
    exact = [s.strip().upper() for s in a.symbols.split(",") if s.strip()] if a.symbols else None
    universe = exact or load_universe(fallback)
    rotating = exact is None
    cursor = read_cursor() % len(universe) if rotating and universe else 0
    use_1m = a.with_1m and not a.no_1m
    started = time.time()
    out = Path(a.out)
    now = datetime.now(KST)
    tag = now.strftime("%Y%m%d") + "h"
    target = out / f"sr_ranges_vpvr_mtf_{tag}.json"
    log(f"start universe={len(universe)} rotating={rotating} cursor={cursor} budget={a.budget_min:.0f}m out={target} 1m={'all' if use_1m else 'off'}")
    if a.dry_run:
        log("dry-run · nothing fetched")
        return 0
    budget_dir = os.environ.get("MSG_IP_BUDGET_DIR", "").strip()
    budget = None if budget_dir == "off" else IpBudget(Path(budget_dir) if budget_dir else BUDGET_DIR)
    ban_until = max(read_ban_until(), budget.cooldown_until() if budget else 0.0)
    if ban_until > time.time():
        log(f"rate-limit backoff until {datetime.fromtimestamp(ban_until, KST).strftime('%H:%M:%S')} · skipped, nothing fetched")
        return 0

    sys.path.insert(0, str(WRITER_DIR))
    import vpvr_sr_mtf as m  # noqa: E402  (the owner's writer; imported, not modified)

    m.chart = lambda *args, **kw: None
    m.contact_sheet = lambda *args, **kw: None
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    m.CACHE = CACHE_DIR
    m._get = make_polite_get(started + a.budget_min * 60 + DEADLINE_GRACE_S, m.base.UA, budget=budget)
    use_relay(m)

    ordered = rotate(universe, cursor) if rotating else universe
    try:
        metas, unresolved = m.resolve(ordered)
    except (RateLimited, DeadlineReached) as e:
        if isinstance(e, RateLimited):
            write_ban_until(time.time() + e.retry_after_s, e.code)
        log(f"resolve stopped · {e} · nothing fetched, previous snapshot kept")
        return 0
    log(f"resolved {len(metas)} unresolved {unresolved}")
    now_kst = datetime.now(KST).isoformat()
    now_utc = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")

    ranges, ok, failed = [], [], []
    tried = 0
    banned = False
    for i, (raw, meta) in enumerate(metas.items()):
        if time.time() - started > a.budget_min * 60:
            log(f"budget reached · stopped after {tried}/{len(metas)}")
            break
        if i:
            time.sleep(a.sleep)
        t0 = time.time()
        tried += 1
        try:
            r = m.analyze(meta, use_1m=use_1m)
            zs = m.to_ranges(r, now_kst, now_utc, tag)
            ranges += zs
            ok.append(meta["symbol"])
            log(f"  {meta['symbol']} ok {len(zs)} zones {time.time() - t0:.0f}s")
        except Exception as e:  # noqa: BLE001
            failed.append(meta["symbol"])
            log(f"  {meta['symbol']} FAIL {type(e).__name__}: {str(e)[:160]}")
            if rate_limited(e) or isinstance(e, DeadlineReached):
                # the stopped symbol is retried next run: it does not count as tried for the cursor
                tried -= 1
                failed.pop()
                if isinstance(e, DeadlineReached):
                    log("deadline reached · run stopped")
                    break
                banned = True
                if isinstance(e, RateLimited):
                    write_ban_until(time.time() + e.retry_after_s, e.code)
                log("rate limited · run stopped")
                break

    if rotating and universe:
        # a tried symbol moves the cursor whether or not it worked: one bad coin must not hold the rotation
        write_cursor((cursor + tried) % len(universe))
    if not ok and not tried:
        log("stopped before any symbol · previous snapshot kept, nothing written")
        return 0
    if not ok or len(ok) < max(1, (tried + banned) // 2):
        log(f"only {len(ok)}/{tried} symbols ok · previous snapshot kept, nothing written")
        return 4

    kept = retained_ranges(out, set(ok), {m_["symbol"] for m_ in metas.values()})
    ranges += kept

    tfs = [t for t in m.TFS if use_1m or t[0] != "1m"]
    doc = {
        "schema_version": "SRRangesFile_v1",
        "policy": "paper_only; auto MTF VPVR+pivot zones; observe_only_until_absorption; hourly refresh (msg-sr-refresh)",
        "created_at_kst": now_kst,
        "method": {
            "tfs": [{"tf": t[0], "profile_days": t[2], "pivot_days": t[3], "fractal_n": t[4], "weight": t[5]} for t in tfs],
            "tiers": "raw>=4.2:5, >=3.2:4, >=2.2:3, >=1.2:2, else 1; raw=Σ tf_weight*min(1,tf_score)+SMA200",
            "unresolved": unresolved,
            "rotation": {"total": len(universe), "refreshed": len(ok), "tried": tried, "cursor_was": cursor, "retained_ranges": len(kept), "rate_limited": banned},
            "failed": failed,
            "charts": False,
        },
        "ranges": conv(ranges),
    }
    out.mkdir(parents=True, exist_ok=True)
    # The tmp name does not match the exporter's `sr_ranges_*.json` glob, so a half-written file is never served.
    tmp = out / f".tmp-sr-refresh-{os.getpid()}.json.part"
    tmp.write_text(json.dumps(doc, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, target)
    log(f"wrote {target.name} ranges={len(ranges)} symbols={len(ok)} failed={failed}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
