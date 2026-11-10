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
  - a rate-limit answer (418 / 429 / -1003) stops the run at once: the shared IP must not be pushed into a ban.

  python3 scripts/sr/sr_refresh_hourly.py [--symbols BTC,ETH] [--out DIR] [--sleep 4] [--with-1m] [--budget-min 30] [--dry-run]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

HOME = Path.home()
WRITER_DIR = HOME / "tr_inputs" / "sr_vpvr"
PROD_DIR = HOME / "trading-status" / "snapshot" / "sr"
CACHE_DIR = HOME / ".cache" / "ai-msg" / "sr-cache"
UNIVERSE_FILE = HOME / ".local" / "state" / "ai-msg" / "entry-universe.json"
CURSOR_FILE = HOME / ".local" / "state" / "ai-msg" / "sr-tail-cursor.json"
KST = timezone(timedelta(hours=9))

# Fallback universe only (before MSG has written entry-universe.json): the last production snapshot's symbols plus the
# entry_finder default watchlist. With the file present these get no priority — they are in it like everyone else.
DEFAULT_SYMBOLS = (
    "BTC,ETH,HYPE,FET,ARIA,AIN,AIO,AKE,BABY,BANK,BICO,BILL,BREV,BTW,BULLA,DEXE,ELSA,ENSO,ESPORTS,EVAA,FF,HOME,"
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


def rate_limited(err: BaseException) -> bool:
    msg = f"{type(err).__name__} {err}"
    return any(m in msg for m in RATE_LIMIT_MARKS)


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

    sys.path.insert(0, str(WRITER_DIR))
    import vpvr_sr_mtf as m  # noqa: E402  (the owner's writer; imported, not modified)

    m.chart = lambda *args, **kw: None
    m.contact_sheet = lambda *args, **kw: None
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    m.CACHE = CACHE_DIR
    use_relay(m)

    ordered = rotate(universe, cursor) if rotating else universe
    metas, unresolved = m.resolve(ordered)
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
            if rate_limited(e):
                # the banned symbol is retried next run: it does not count as tried for the cursor
                tried -= 1
                banned = True
                log("rate limited · run stopped")
                break

    if rotating and universe:
        # a tried symbol moves the cursor whether or not it worked: one bad coin must not hold the rotation
        write_cursor((cursor + tried) % len(universe))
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
