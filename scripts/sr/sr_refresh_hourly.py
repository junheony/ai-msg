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
  - if fewer than half the symbols succeed the previous file is left as is (exit 4) so a bad hour never replaces a
    good snapshot with a thin one.

  python3 scripts/sr/sr_refresh_hourly.py [--symbols BTC,ETH] [--out DIR] [--sleep 4] [--no-1m] [--dry-run]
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
KST = timezone(timedelta(hours=9))

# The symbols of the last production snapshot (sr_ranges_vpvr_mtf_20261031b.json: BTC, majors, the room's smallcaps)
# plus the 타점 watchlist entry_finder uses by default (LYN SWARMS TAKE IDOL FLOCK STAR), so #entry finds its zones.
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


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--symbols", default=DEFAULT_SYMBOLS)
    ap.add_argument("--out", default=str(PROD_DIR))
    ap.add_argument("--sleep", type=float, default=4.0, help="seconds between symbols")
    ap.add_argument("--no-1m", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    syms = [s.strip().upper() for s in a.symbols.split(",") if s.strip()]
    out = Path(a.out)
    now = datetime.now(KST)
    tag = now.strftime("%Y%m%d") + "h"
    target = out / f"sr_ranges_vpvr_mtf_{tag}.json"
    log(f"start symbols={len(syms)} out={target} 1m={'off' if a.no_1m else 'on'}")
    if a.dry_run:
        log("dry-run · nothing fetched")
        return 0

    sys.path.insert(0, str(WRITER_DIR))
    import vpvr_sr_mtf as m  # noqa: E402  (the owner's writer; imported, not modified)

    m.chart = lambda *args, **kw: None
    m.contact_sheet = lambda *args, **kw: None
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    m.CACHE = CACHE_DIR

    metas, unresolved = m.resolve(syms)
    log(f"resolved {len(metas)} unresolved {unresolved}")
    now_kst = datetime.now(KST).isoformat()
    now_utc = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")

    ranges, ok, failed = [], [], []
    for i, (raw, meta) in enumerate(metas.items()):
        if i:
            time.sleep(a.sleep)
        t0 = time.time()
        try:
            r = m.analyze(meta, use_1m=not a.no_1m)
            zs = m.to_ranges(r, now_kst, now_utc, tag)
            ranges += zs
            ok.append(meta["symbol"])
            log(f"  {meta['symbol']} ok {len(zs)} zones {time.time() - t0:.0f}s")
        except Exception as e:  # noqa: BLE001
            failed.append(meta["symbol"])
            log(f"  {meta['symbol']} FAIL {type(e).__name__}: {str(e)[:160]}")

    if len(ok) < max(1, len(metas) // 2):
        log(f"only {len(ok)}/{len(metas)} symbols ok · previous snapshot kept, nothing written")
        return 4

    tfs = [t for t in m.TFS if not (a.no_1m and t[0] == "1m")]
    doc = {
        "schema_version": "SRRangesFile_v1",
        "policy": "paper_only; auto MTF VPVR+pivot zones; observe_only_until_absorption; hourly refresh (msg-sr-refresh)",
        "created_at_kst": now_kst,
        "method": {
            "tfs": [{"tf": t[0], "profile_days": t[2], "pivot_days": t[3], "fractal_n": t[4], "weight": t[5]} for t in tfs],
            "tiers": "raw>=4.2:5, >=3.2:4, >=2.2:3, >=1.2:2, else 1; raw=Σ tf_weight*min(1,tf_score)+SMA200",
            "unresolved": unresolved,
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
