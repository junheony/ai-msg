#!/usr/bin/env python3
"""NEXUS > 지갑·온체인 > 포렌식·대량이동 — /forensic-board.json 한 장을 만든다 (읽기 전용, 2026-11-17).

입력(전부 읽기만):
  ~/jobs/forensic-audit-elsa-ygg-xan-20261117  LEDGER.json(이동·급락 매도자·재검증) · work/px_1h.json · work/probe_space.json
  ~/jobs/space-okx-out-20261117/work           OKX 229 → 0x03ff 내부쌍 · OKX 229 → 0xe92e 출금
  ~/jobs/space-dex-tape-20261117/work          ETH → Wormhole NTT(BSC) 브리지 송금 · 블록→시각 표
  <curated.json>                               사람이 고른 판정·등급·흐름 요약(잡 폴더)
  ~/.local/state/flow_engine.db                라벨 조회만(mode=ro)

  ~/jobs/*forensic*/LEDGER.json · ~/jobs/xan-forensic-*/LEDGER.json · ~/jobs/wallet-0x4e19-*/LEDGER.json
                                               새 포렌식 잡의 원장(감사 LEDGER 와 같은 꼴). 매 실행 때 다시 찾는다(2026-11-18 자동 갱신).
                                               JSON 이 깨졌거나 쓰는 중(20초 안에 바뀜)이면 그 파일만 건너뛰고 로그에 남긴다.

쓰기: --out 경로들(기본 dist/ui/forensic-board.json). 임시 파일 → 검사 → rename 으로 바꾼다.
검사에 걸리면(JSON 깨짐·필수 칸 없음·행 수가 이전 파일의 절반 아래) 이전 파일을 그대로 두고 종료 코드 3.
화면의 헤드라인 숫자는 이 파일의 timeline 에서 화면이 직접 센다(따로 적지 않는다). generated_at = 만든 시각(KST ISO).

  python3 -I scripts/forensic-board-build.py --curated ~/jobs/msg-forensic-board-20261117/curated.json --out dist/ui/forensic-board.json
  (매시: ~/.config/systemd/user/forensic-board-gen.timer)
"""
import argparse, bisect, datetime as dt, glob, json, os, re, sqlite3, sys, time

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


LEDGER_GLOBS = ('*forensic*', 'xan-forensic-*', 'wallet-0x4e19-*')  # ~/jobs 아래 잡 폴더, 그 안의 LEDGER.json
ROW_KEYS = ('section', 'coin', 'kst', 'chain', 'from', 'from_label', 'to', 'to_label', 'amount', 'usd', 'pct_supply', 'type', 'link', 'note')
KST_RE = re.compile(r'^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$')
FRESH_S = 20        # 이보다 최근에 바뀐 원장은 아직 쓰는 중으로 보고 다음 실행에
MIN_KEEP = 0.5      # 새 행 수 < 이전 행 수 × 0.5 면 이전 파일 유지


def log(msg):
    print(f'[forensic-board] {msg}', file=sys.stderr, flush=True)


def load(p):
    with open(p) as f:
        return json.load(f)


def find_ledgers(jobs, skip):
    """~/jobs 아래 포렌식 잡 원장 경로들(이름순, skip 제외). 매 실행 때 새로 찾으므로 나중에 생긴 원장도 다음 실행에 들어간다."""
    seen = set()
    for g in LEDGER_GLOBS:
        for p in glob.glob(os.path.join(jobs, g, 'LEDGER.json')):
            rp = os.path.realpath(p)
            if rp != os.path.realpath(skip):
                seen.add(rp)
    return sorted(seen)


def read_ledger(p, now=None):
    """원장 하나를 읽는다. 쓰는 중·깨짐·꼴이 다름이면 (None, 이유). 성한 행만 돌려준다(빠진 행 수는 이유에)."""
    now = time.time() if now is None else now
    try:
        if now - os.path.getmtime(p) < FRESH_S:
            return None, f'{FRESH_S}초 안에 바뀜(쓰는 중으로 봄)'
        L = load(p)
    except (OSError, ValueError) as e:
        return None, f'읽기 실패: {type(e).__name__}: {str(e)[:120]}'
    if not isinstance(L, dict) or not isinstance(L.get('rows'), list):
        return None, 'rows 배열 없음'
    good = [x for x in L['rows'] if isinstance(x, dict) and all(k in x for k in ROW_KEYS) and KST_RE.match(str(x['kst']))
            and isinstance(x['amount'], (int, float)) and isinstance(x['usd'], (int, float))]
    bad = len(L['rows']) - len(good)
    L['rows'] = good
    return L, (f'꼴이 다른 행 {bad}건 뺌' if bad else '')


def tx_key(link, rec):
    """중복 판정 열쇠: (tx 해시, 로그 번호|None). 주소 링크(tx 아님)는 None."""
    h = rec.get('tx') or rec.get('tx_hash') or (link.rsplit('/', 1)[-1] if '/tx/' in link else None)
    if not h:
        return None
    li = next((rec[k] for k in ('log_index', 'logIndex', 'log_idx') if rec.get(k) not in (None, '')), None)
    return str(h).lower(), (None if li is None else str(li))


class Seen:
    """같은 이동은 한 번만. 로그 번호가 없는 행은 그 tx 전체를 차지한다(감사 원장은 로그 번호가 없다)."""
    def __init__(self):
        self.m = {}

    def add(self, key):
        if key is None:
            return True
        h, li = key
        got = self.m.setdefault(h, set())
        if None in got or li in got or (li is None and got):
            return False
        got.add(li)
        return True


def validate(out, prev_rows):
    """쓸 파일 검사. 문제가 있으면 이유 문자열, 없으면 ''."""
    try:
        b = json.loads(json.dumps(out, ensure_ascii=False))
    except (TypeError, ValueError) as e:
        return f'JSON 직렬화 실패: {e}'
    for k in ('ver', 'generated_at', 'generated_kst', 'window', 'headline', 'coins', 'verify', 'timeline'):
        if k not in b:
            return f'필수 칸 없음: {k}'
    n = len(b['timeline'])
    if not n:
        return '타임라인 0행'
    if prev_rows and n < prev_rows * MIN_KEEP:
        return f'행 수 급감 {prev_rows} → {n} (절반 아래)'
    return ''


def prev_count(p):
    try:
        t = load(p).get('timeline')
        return len(t) if isinstance(t, list) else 0
    except (OSError, ValueError, AttributeError):
        return 0


def write_out(out, o):
    """임시 파일에 쓰고 다시 읽어 검사한 뒤 rename. 실패하면 이전 파일을 두고 False."""
    why = validate(out, prev_count(o))
    tmp = f'{o}.tmp-{os.getpid()}'
    if not why:
        try:
            with open(tmp, 'w') as f:
                json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
                f.flush()
                os.fsync(f.fileno())
            if len(load(tmp)['timeline']) != len(out['timeline']):
                why = '다시 읽은 행 수가 다름'
        except (OSError, ValueError) as e:
            why = f'임시 파일 실패: {e}'
    if why:
        try:
            os.remove(tmp)
        except OSError:
            pass
        log(f'이전 파일 유지 {o}: {why}')
        return False
    os.chmod(tmp, 0o664)
    os.replace(tmp, o)
    print(f'wrote {o} rows={len(out["timeline"])} bytes={os.path.getsize(o)} generated_at={out["generated_at"]}')
    return True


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
    ap.add_argument('--jobs', default=f'{HOME}/jobs', help='포렌식 잡 원장을 찾을 폴더')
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
    dedup = Seen()  # 같은 tx(+로그 번호) 는 한 번만(감사 원장이 먼저)

    def add(rec=None, **r):
        if not dedup.add(tx_key(r['link'], rec or {}) if r['link_kind'] == 'tx' else None):
            return False
        r.setdefault('note', '')
        r['from'] = r.pop('frm')
        r['from_unl'] = unlabeled(r['from_label'])
        r['to_unl'] = unlabeled(r['to_label'])
        r['id'] = f"r{len(rows):03d}"
        rows.append(r)
        return True

    def ledger(L, src, since=''):
        """원장 → 타임라인: 대형 이동 전부 + 급락 시간대 매도자(SPACE 08시는 패널로). since 보다 이른 행·모르는 유형은 뺀다."""
        n = skip = 0
        for x in L['rows']:
            if not (x['section'] == 'move' or (x['section'] == 'crash_seller' and (x['coin'], x['kst']) != CRASH_PANEL)):
                continue
            if x['kst'] < since or x['type'] not in TYPE:
                skip += 1
                continue
            crash = x['section'] == 'crash_seller'
            pct = x['pct_supply']
            n += add(rec=x, coin=x['coin'], kst=x['kst'], chain=x['chain'], type=TYPE[x['type']],
                     frm=x['from'], from_label=x['from_label'], to=x['to'], to_label=('DEX 풀' if crash else x['to_label']),
                     amount=x['amount'], usd=x['usd'], pct_supply=(pct if isinstance(pct, (int, float)) else None),
                     link=x['link'], link_kind=('address' if '/address/' in x['link'] else 'tx'),
                     note=(f"시간봉 합계 · {x['note']}" if crash else CARD.get(x['link'].rsplit('/', 1)[-1], x['note'])), src=src)
        return n, skip

    # 1) 감사 원장
    ledger(L, 'forensic-audit LEDGER')
    win0 = kst(L['meta']['window_unix'][0])

    # 1b) 새 포렌식 잡 원장(있으면) — 창 시작 이후 행만, 감사 원장과 같은 tx 는 빼고
    extra_src = []
    found = find_ledgers(a.jobs, f'{AUDIT}/LEDGER.json')
    log(f'감사 원장 외 새 원장 {len(found)}개 찾음' + (f": {', '.join(found)}" if found else ' (xan-forensic-*·wallet-0x4e19-*·*forensic* 아래 LEDGER.json 없음)'))
    for p in found:
        X, why = read_ledger(p)
        job = os.path.basename(os.path.dirname(p))
        if X is None:
            log(f'원장 건너뜀 {p}: {why}')
            continue
        n, skip = ledger(X, f'{job} LEDGER', since=win0)
        log(f'원장 {p}: 넣음 {n}행 · 창 밖/모르는 유형 {skip}행 · 나머지는 중복' + (f' · {why}' if why else ''))
        extra_src.append(job)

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

    now = dt.datetime.now(KST).replace(microsecond=0)
    window = [kst(t) for t in L['meta']['window_unix']]
    window[1] = max([window[1]] + [r['kst'] for r in rows])  # 새 원장이 창 끝보다 늦은 이동을 가져오면 창도 늘린다
    out = {
        'ver': 'forensic-board-1',
        'generated_at': now.isoformat(),
        'generated_kst': now.strftime('%Y-%m-%d %H:%M'),
        'window': window,
        'audit_kst': L['meta']['generated_kst'],
        'sources': SOURCES + [j for j in extra_src if j not in SOURCES],
        'headline': cur['headline'],
        'decisions': cur['decisions'],
        'coins': cur['coins'],
        'verify': verify,
        'spark': spark,
        'misses': cur['misses'],
        'common_gaps': cur['common_gaps'] + [f"원장 밖: {x}" for x in L['meta']['not_covered'] if not x.startswith('YGG')],  # YGG 빈 곳은 YGG 카드에
        'timeline': rows,
    }
    ok = [write_out(out, o) for o in outs]
    if not all(ok):
        sys.exit(3)


if __name__ == '__main__':
    main()
