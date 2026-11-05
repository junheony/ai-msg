#!/usr/bin/env python3
import json, sqlite3, sys
from pathlib import Path
ds = float(sys.argv[1]) if len(sys.argv) > 1 else 0.0
ST = Path.home() / '.local/state'
realized = 0.0
u_parts = []
db = ST / 'listing_hedged.db'
if db.exists():
    c = sqlite3.connect(f'file:{db}?mode=ro', uri=True)
    c.row_factory = sqlite3.Row
    for r in c.execute('SELECT sym,state,outcome,net_usd,notice_ts,created_ts FROM plays WHERE coalesce(notice_ts,created_ts)>=?', (ds,)):
        if r['state'] == 'SETTLED' and r['net_usd'] is not None:
            realized += float(r['net_usd'])
        elif r['state'] not in ('SETTLED', 'NO_TRADE', 'HALT'):
            u_parts.append({'src': 'hedged', 'sym': r['sym'], 'state': r['state'], 'entry_usd': None})
    c.close()
db = ST / 'listing_ddari_engine.db'
if db.exists():
    c = sqlite3.connect(f'file:{db}?mode=ro', uri=True)
    c.row_factory = sqlite3.Row
    for r in c.execute('SELECT key,src,sym,state,outcome,entry_usd,net_usd,buy_px,notice_ts,created_ts FROM plays WHERE coalesce(notice_ts,created_ts)>=? AND src=?', (ds, 'listing')):
        if r['net_usd'] is not None and r['outcome'] not in (None, 'NO_TRADE') and r['state'] in ('DONE', 'SETTLED', 'EXIT'):
            realized += float(r['net_usd'])
        elif r['entry_usd'] and r['state'] in ('TRANSFER', 'ENTERED', 'HOLD', 'WAIT_DEPOSIT', 'ARRIVED', 'SELLING'):
            u_parts.append({'src': 'listing', 'sym': r['sym'], 'state': r['state'], 'entry_usd': float(r['entry_usd']), 'buy_px': r['buy_px']})
    c.close()
label = '실현 $%+.1f' % realized
if u_parts:
    ent = sum(x['entry_usd'] or 0 for x in u_parts)
    label += ' · 미실현 진행 %d건(진입 $%.0f, 마크 전)' % (len(u_parts), ent)
else:
    label += ' · 미실현 $0.0'
print(json.dumps({'realized': round(realized, 2), 'unrealized': None, 'n_open': len(u_parts), 'label': label, 'total': round(realized, 2), 'open': u_parts}, ensure_ascii=False))
