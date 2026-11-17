#!/usr/bin/env python3
"""NEXUS > 지갑·온체인 > 포렌식·대량이동 — /forensic-board.json 한 장을 만든다 (읽기 전용, 2026-11-17).

입력(전부 읽기만):
  ~/jobs/forensic-audit-elsa-ygg-xan-20261117  LEDGER.json(이동·급락 매도자·재검증) · work/px_1h.json · work/probe_space.json
  ~/jobs/space-okx-out-20261117/work           OKX 229 → 0x03ff 내부쌍 · OKX 229 → 0xe92e 출금
  ~/jobs/space-dex-tape-20261117/work          ETH → Wormhole NTT(BSC) 브리지 송금 · 블록→시각 표
  <curated.json>                               사람이 고른 판정·등급·흐름 요약(잡 폴더)
  ~/.local/state/flow_engine.db                라벨 조회만(mode=ro)

쓰기: --out 경로들(기본 dist/ui/forensic-board.json). 화면의 헤드라인 숫자는 이 파일의 timeline 에서 화면이 직접 센다(따로 적지 않는다).

  python3 -I scripts/forensic-board-build.py --curated ~/jobs/msg-forensic-board-20261117/curated.json --out dist/ui/forensic-board.json
"""
import argparse, bisect, datetime as dt, json, os, sqlite3

HOME = os.path.expanduser('~')
AUDIT = f'{HOME}/jobs/forensic-audit-elsa-ygg-xan-20261117'
OKX = f'{HOME}/jobs/space-okx-out-20261117/work'
TAPE = f'{HOME}/jobs/space-dex-tape-20261117/work'
SOURCES = [
    'forensic-audit-elsa-ygg-xan-20261117', 'space-okx-out-20261117', 'space-dex-tape-20261117',
    'space-alert-source-20261117', 'space-ceffu-dwf-20261117', 'space-bithumb-flow-20261116',
]
KST = dt.timezone(dt.timedelta(hours=9))
SUPPLY = {'ELSA': 1e9, 'YGG': 1e9, 'XAN': 10e9, 'SPACE': 21e9}
TYPE = {'CEX deposit': 'cex_in', 'CEX withdrawal': 'cex_out', 'DEX buy': 'dex_buy', 'DEX sell': 'dex_sell', 'transfer': 'transfer', 'internal': 'internal'}
SCAN = {'ethereum': 'https://etherscan.io', 'base': 'https://basescan.org', 'bsc': 'https://bscscan.com'}
OKX229, E92E = '0x4a4aaa0155237881fbd5c34bfae16e985a7b068d', '0xe92e65049b3c2ca12806e9567b08895118c5a03f'
SAFE57, NTT = '0x57fd714755dbe55798501e1b4b2bcc355c06bf6a', {
    '0x24c7c7783e97387fc72c2a834a0aed7c50aa0a14', '0xc079bfa54f348199ba51b2717595fe24e96f1542', '0xd2d9c936165a85f27a5a7e07afb974d022b89463'}
CRASH_PANEL = ('SPACE', '2026-11-17 08:00')  # 이 시간대 매도자는 SPACE 급락 패널에만 둔다(한 화면 한 번)
BRIDGE_MIN = 1_000_000  # NTT 송금은 1M SPACE 이상만
CARD = {  # 외부 카드가 「출금」으로 오인한 tx (space-okx-out)
    '0xe3af543a2f15352af825521b8c6f91371160aecb1aabdffce0a635c6cef9b023': '카드의 「65.4M 출금」 — OKX 안에서 자리만 바꿈',
}


def load(p):
    with open(p) as f:
        return json.load(f)


def kst(ts):
    return dt.datetime.fromtimestamp(ts, KST).strftime('%Y-%m-%d %H:%M')


def unlabeled(lab):
    return not lab or lab.strip().lower().startswith('unlabeled')


class Labels:
    def __init__(self):
        try:
            self.c = sqlite3.connect(f'file:{HOME}/.local/state/flow_engine.db?mode=ro', uri=True)
        except sqlite3.Error:
            self.c = None

    def __call__(self, a):
        if not self.c:
            return 'unlabeled'
        try:
            r = self.c.execute('select name from label where addr=? order by prio limit 1', (a.lower(),)).fetchone()
        except sqlite3.Error:
            return 'unlabeled'
        return r[0] if r and r[0] else 'unlabeled'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--curated', required=True)
    ap.add_argument('--out', action='append', default=[])
    a = ap.parse_args()
    outs = a.out or ['dist/ui/forensic-board.json']

    cur = load(a.curated)
    L = load(f'{AUDIT}/LEDGER.json')
    px = load(f'{AUDIT}/work/px_1h.json')
    probe = load(f'{AUDIT}/work/probe_space.json')
    lab = Labels()

    pxk = {c: sorted(int(t) for t in v) for c, v in px.items()}

    def price(coin, ts):
        ks = pxk[coin]
        i = max(0, bisect.bisect_right(ks, ts) - 1)
        return px[coin][str(ks[i])][3]

    blk = load(f'{TAPE}/blkts.json')['eth']

    def eth_ts(b):  # 블록 → 시각: 표 안은 선형 보간, 밖은 12초/블록
        xs = [x for x, _ in blk]
        i = bisect.bisect_right(xs, b) - 1
        i = min(max(i, 0), len(blk) - 2)
        (b0, t0), (b1, t1) = blk[i], blk[i + 1]
        return t0 + (b - b0) * (t1 - t0) / (b1 - b0) if b0 <= b <= b1 else t0 + (b - b0) * 12

    rows = []
    txs = set()  # 같은 tx 는 한 번만(감사 원장이 먼저)

    def add(**r):
        h = r['link'].rsplit('/', 1)[-1] if r['link_kind'] == 'tx' else None
        if h and h in txs:
            return
        if h:
            txs.add(h)
        r.setdefault('note', '')
        r['from'] = r.pop('frm')
        r['from_unl'] = unlabeled(r['from_label'])
        r['to_unl'] = unlabeled(r['to_label'])
        r['id'] = f"r{len(rows):03d}"
        rows.append(r)

    # 1) 감사 원장 — 대형 이동 전부 + 급락 시간대 매도자(SPACE 08시는 패널로)
    for x in L['rows']:
        if x['section'] == 'move' or (x['section'] == 'crash_seller' and (x['coin'], x['kst']) != CRASH_PANEL):
            crash = x['section'] == 'crash_seller'
            add(coin=x['coin'], kst=x['kst'], chain=x['chain'], type=TYPE[x['type']],
                frm=x['from'], from_label=x['from_label'], to=x['to'], to_label=('DEX 풀' if crash else x['to_label']),
                amount=x['amount'], usd=x['usd'], pct_supply=(x['pct_supply'] if x['pct_supply'] != '' else None),
                link=x['link'], link_kind=('address' if '/address/' in x['link'] else 'tx'),
                note=(f"시간봉 합계 · {x['note']}" if crash else CARD.get(x['link'].rsplit('/', 1)[-1], x['note'])), src='forensic-audit LEDGER')

    # 2) SPACE: OKX 229 → 0xe92e (오늘 OKX 밖으로 나간 출금). 229 → 0x03ff 내부 쌍은 원장에 이미 있다(위 CARD 메모만)
    logs7 = load(f'{OKX}/logs_7d.json')['logs'] + load(f'{OKX}/logs_recent.json')
    seen = set()
    for l in logs7:
        f, t = '0x' + l['topics'][1][-40:], '0x' + l['topics'][2][-40:]
        h = l['transactionHash']
        if f != OKX229 or t != E92E or h in seen:
            continue
        b = int(l['blockNumber'], 16)
        ts = eth_ts(b)
        if ts < 1794841200:  # 11-17 00:00 KST 이후만 (이번 화면이 다루는 날)
            continue
        seen.add(h)
        amt = int(l['data'], 16) / 1e18
        add(coin='SPACE', kst=kst(ts), chain='ethereum', type='cex_out',
            frm=f, from_label='OKX 229 핫월렛', to=t, to_label='팀 연계 MM #a03f',
            amount=round(amt, 2), usd=round(amt * price('SPACE', ts)), pct_supply=round(amt / SUPPLY['SPACE'] * 100, 4),
            link=f'{SCAN["ethereum"]}/tx/{h}', link_kind='tx', note='', src='space-okx-out')

    # 3) SPACE: ETH → Wormhole NTT → BSC (CEX 출금분이 BSC DEX 매도로 가는 길)
    for frm, to, amt, b, h in load(f'{TAPE}/ntt_eth.json')['eth_in']:
        if amt < BRIDGE_MIN or to not in NTT:
            continue
        ts = eth_ts(b)
        add(coin='SPACE', kst=kst(ts), chain='ethereum', type='bridge',
            frm=frm, from_label=lab(frm), to=to, to_label='Wormhole NTT (ETH → BSC)',
            amount=round(amt, 2), usd=round(amt * price('SPACE', ts)), pct_supply=round(amt / SUPPLY['SPACE'] * 100, 4),
            link=f'{SCAN["ethereum"]}/tx/{h}', link_kind='tx', note='', src='space-dex-tape')

    # 4) SPACE: 급락 전후 두 지갑의 단건 tx — 0x57fd(2-of-3 Safe) 1.5M 넘는 매도 + 두 지갑의 최대 매수·매도
    WHO = {'57fd': (SAFE57, '2-of-3 Safe · 7일 매수 6,995 / 매도 4,141건'),
           'f975': ('0xf975e7e240c59146e67971e2aa5497f0f22441ff', '매집 FLAG · 최고 누적 순매수 $113K(11-17 04:20)')}
    for k, (addr, why) in WHO.items():
        p = probe[k]
        picks = [('dex_sell', x) for x in p['sells_ge_1_5M']] + [('dex_sell', p['max_sell']), ('dex_buy', p['max_buy'])]
        for typ, (when, m, h) in picks:
            ts = dt.datetime.strptime(f'2026-{when}', '%Y-%m-%d %H:%M').replace(tzinfo=KST).timestamp()
            pool = ('DEX 풀', '')
            add(coin='SPACE', kst=f'2026-{when}', chain='bsc', type=typ,
                frm=(addr if typ == 'dex_sell' else pool[1]), from_label=('unlabeled' if typ == 'dex_sell' else pool[0]),
                to=(pool[1] if typ == 'dex_sell' else addr), to_label=(pool[0] if typ == 'dex_sell' else 'unlabeled'),
                amount=round(m * 1e6, 2), usd=round(m * 1e6 * price('SPACE', ts)), pct_supply=round(m * 1e6 / SUPPLY['SPACE'] * 100, 4),
                link=f'{SCAN["bsc"]}/tx/{h}', link_kind='tx', note=f'{"최대 매수" if typ == "dex_buy" else "최대·대형 매도"} · {why}', src='forensic-audit probe')

    rows.sort(key=lambda r: r['kst'], reverse=True)
    for i, r in enumerate(rows):
        r['id'] = f'r{i:03d}'

    # 재검증 21건(감사) → 코인별 확인·반박·미확인
    verify = {}
    for v in L['verify']:
        verify.setdefault(v['coin'], {'confirmed': [], 'contradicted': [], 'unverified': []})[v['verdict']].append(
            {'claim': v['claim'], 'src': v['src'], 'addr': v.get('addr') or ''})

    # 가격 7일 (시간봉 종가)
    spark = {}
    for c, ks in pxk.items():
        last = ks[-168:]
        cl = [px[c][str(k)][3] for k in last]
        spark[c] = {'t0': last[0], 'step': 3600, 'close': cl, 'chg': round((cl[-1] / cl[0] - 1) * 100, 1)}

    sp = cur['coins'][-1]
    sellers = [
        {'addr': x['from'], 'label': x['from_label'], 'amount': x['amount'], 'usd': x['usd'], 'note': x['note'], 'link': x['link']}
        for x in L['rows'] if x['section'] == 'crash_seller' and (x['coin'], x['kst']) == CRASH_PANEL
    ]
    assert sp['sym'] == 'SPACE' and sellers, 'SPACE 급락 매도자 없음'
    sp['crash']['sellers'] = sellers

    out = {
        'ver': 'forensic-board-1',
        'generated_kst': kst(dt.datetime.now(KST).timestamp()),
        'window': [kst(t) for t in L['meta']['window_unix']],
        'audit_kst': L['meta']['generated_kst'],
        'sources': SOURCES,
        'headline': cur['headline'],
        'decisions': cur['decisions'],
        'coins': cur['coins'],
        'verify': verify,
        'spark': spark,
        'misses': cur['misses'],
        'common_gaps': cur['common_gaps'] + [f"원장 밖: {x}" for x in L['meta']['not_covered'] if not x.startswith('YGG')],  # YGG 빈 곳은 YGG 카드에
        'timeline': rows,
    }
    for o in outs:
        tmp = o + '.tmp'
        with open(tmp, 'w') as f:
            json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
        os.replace(tmp, o)
        print(f'wrote {o} rows={len(rows)} bytes={os.path.getsize(o)}')


if __name__ == '__main__':
    main()
