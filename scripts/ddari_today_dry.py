#!/usr/bin/env python3
import json, sqlite3, sys
from pathlib import Path
ds = float(sys.argv[1]) if len(sys.argv) > 1 else 0.0
ST = Path.home() / '.local/state'
realized = 0.0
u_parts = []
# 원장(net_usd)은 그대로 읽는다. 정산이 안 판 현물(unsold_qty)을 0원으로 친 판은 숏 청산가로 시가 평가한 값을 따로 낸다.
marks = []
db = ST / 'listing_hedged.db'
if db.exists():
    c = sqlite3.connect(f'file:{db}?mode=ro', uri=True)
    c.row_factory = sqlite3.Row
    for r in c.execute('SELECT ex,sym,state,outcome,net_usd,notice_ts,created_ts,data FROM plays WHERE coalesce(notice_ts,created_ts)>=?', (ds,)):
        if r['state'] == 'SETTLED' and r['net_usd'] is not None:
            realized += float(r['net_usd'])
            try:
                d = json.loads(r['data'] or '{}')
                left = float(d.get('unsold_qty') or 0)
                px = float((d.get('settle') or {}).get('perp_close') or 0)
            except (ValueError, TypeError, AttributeError):
                left, px = 0.0, 0.0
            if left > 0 and px > 0:
                marks.append({'ex': r['ex'], 'sym': r['sym'], 'unsold_qty': round(left, 4), 'mark_usd': round(left * px, 2), 'ledger_net': round(float(r['net_usd']), 2)})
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
mark = sum(m['mark_usd'] for m in marks)
adjusted = realized + mark
label = '실현 $%+.1f' % adjusted + (' (시가 보정)' if marks else '')
if u_parts:
    ent = sum(x['entry_usd'] or 0 for x in u_parts)
    label += ' · 미실현 진행 %d건(진입 $%.0f, 마크 전)' % (len(u_parts), ent)
else:
    label += ' · 미실현 $0.0'
note = ' · '.join('%s %s 안 판 %.1f개를 원장이 0원으로 침(시가 $%.0f)' % (m['ex'], m['sym'], m['unsold_qty'], m['mark_usd']) for m in marks)
print(json.dumps({'realized': round(adjusted, 2), 'ledger_realized': round(realized, 2), 'marks': marks, 'note': note or None,
                  'unrealized': None, 'n_open': len(u_parts), 'label': label, 'total': round(adjusted, 2), 'open': u_parts}, ensure_ascii=False))
