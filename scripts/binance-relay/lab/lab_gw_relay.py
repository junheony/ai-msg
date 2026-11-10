#!/usr/bin/env python3
"""Run the lab gateway (default: ~/cblabx-lab/positions_v1/lab_gw_pos_v2.py) with its public fapi calls sent through
MSG's egress relay (http://127.0.0.1:9329: AWS / Mac mini first, linux last) instead of this machine's IP.

Only GETs to https://fapi.binance.com/{fapi,futures/data}/... on the relay's public allowlist and without a signature,
timestamp or api key are rewritten; everything else (coach API, signed calls, other hosts) goes out untouched.
If the relay is not listening the call goes direct (as before). A 429 from the relay (every host limited) is passed up:
the lab backs off like it does on a Binance 429, and nothing is retried from this IP.

Env: MSG_FAPI_RELAY (default http://127.0.0.1:9329), LAB_GW (the gateway script to run).
The lab files are not modified; this only wraps them (staged 2026-11-10, install needs the owner's approval).
"""
from __future__ import annotations

import os
import runpy
import sys
import urllib.error
import urllib.parse
import urllib.request

RELAY = os.environ.get("MSG_FAPI_RELAY", "http://127.0.0.1:9329").rstrip("/")
GW = os.path.expanduser(os.environ.get("LAB_GW", "~/cblabx-lab/positions_v1/lab_gw_pos_v2.py"))
PUBLIC = {
    "/fapi/v1/klines", "/fapi/v1/continuousKlines", "/fapi/v1/markPriceKlines", "/fapi/v1/exchangeInfo", "/fapi/v1/time", "/fapi/v1/ping",
    "/fapi/v1/ticker/price", "/fapi/v2/ticker/price", "/fapi/v1/ticker/24hr", "/fapi/v1/ticker/bookTicker", "/fapi/v1/premiumIndex",
    "/fapi/v1/fundingRate", "/fapi/v1/fundingInfo", "/fapi/v1/openInterest", "/fapi/v1/depth", "/fapi/v1/aggTrades",
    "/futures/data/openInterestHist", "/futures/data/takerlongshortRatio", "/futures/data/globalLongShortAccountRatio", "/futures/data/topLongShortPositionRatio",
}
SIGNED = {"signature", "timestamp", "recvwindow", "apikey"}


def relayed(url: str) -> str | None:
    """The relay URL for a public fapi GET, None for anything else."""
    if not RELAY.startswith(("http://127.0.0.1:", "http://localhost:")):
        return None
    u = urllib.parse.urlsplit(url)
    if u.scheme != "https" or u.hostname != "fapi.binance.com" or u.path not in PUBLIC:
        return None
    if any(k.lower() in SIGNED for k, _ in urllib.parse.parse_qsl(u.query, keep_blank_values=True)):
        return None
    return f"{RELAY}{u.path}{'?' + u.query if u.query else ''}"


_urlopen = urllib.request.urlopen


def urlopen(req, *args, **kw):
    is_req = isinstance(req, urllib.request.Request)
    url = req.full_url if is_req else str(req)
    method = req.get_method() if is_req else ("POST" if kw.get("data") or (len(args) > 0 and args[0]) else "GET")
    to = relayed(url) if method == "GET" else None
    if to is None:
        return _urlopen(req, *args, **kw)
    headers = dict(req.header_items()) if is_req else {}
    try:
        return _urlopen(urllib.request.Request(to, headers=headers, method="GET"), *args, **kw)
    except urllib.error.HTTPError:
        raise  # the relay answered (a Binance status or 429 "every host limited"): no retry from this IP
    except (urllib.error.URLError, ConnectionError, TimeoutError):
        return _urlopen(req, *args, **kw)  # relay down: direct, as before


urllib.request.urlopen = urlopen

if __name__ == "__main__":
    sys.argv = [GW, *sys.argv[1:]]
    sys.path.insert(0, os.path.dirname(GW))
    runpy.run_path(GW, run_name="__main__")
