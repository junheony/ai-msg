// @vitest-environment jsdom
/** 실거래 준비 — 헤드라인 숫자 = 목록(같은 items), 정하실 일은 제목 바로 아래, 한 항목은 한 곳에만, 개발자 글자는 접힌 칸에만. */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { findDevText, ownerText } from '../../../shared/devtext';
import { countItems, countRecon, splitItems, type LrItem, type LrLatencyRow, type LrReconRow, type LrVenue, type LrView } from '../../../shared/live-ready';
import { LiveReadyView, recentChanges, venueState } from './LiveReadyBoard';
import { matchRoute } from '../routes';
import { HUB_SUBS, locateWithHint } from '../NexusNav';

afterEach(cleanup);

const TS = 1_795_600_000;
const NOW = TS * 1000 + 30_000;
const it_ = (id: string, status: LrItem['status'], group = '안전장치', o: Partial<LrItem> = {}): LrItem => ({
  id, group, status, title: `항목 ${id}`, evidence: 'packages/core/live_gate.py:120 def triple_lock', action: status === 'owner' ? `${id} 오너가 할 일` : null, ...o,
});
const ITEMS: LrItem[] = [
  it_('d1', 'done'), it_('d2', 'done', '데이터'), it_('d3', 'done', '이송 경로'), it_('d4', 'done'),
  it_('o1', 'owner', '키·전환', { action: '빗썸 출금 허용 주소를 콘솔에 등록하고 아주 긴 설명이 붙어도 칸 안에서 줄을 바꿔야 한다 — 바이낸스 · OKX · 빗썸 · 업비트 · 바이빗 · 게이트 · 비트겟' }),
  it_('o2', 'owner', '자금·사전입금'), it_('o3', 'owner', '키·전환'),
  it_('r1', 'red', '데이터', { title: 'go_live 준비 점검표 1시간 안 갱신' }),
];
const venue = (ex: string, o: Partial<LrVenue> = {}): LrVenue => ({
  ex, name: ex, ok: true, age_s: 40, first_ok_ts: TS - 3600, n: 1455, dep: 1300, wd: 1290, src: 'public', err: null,
  xcheck_n: 1192, xcheck_dis: 0, polls_24h: 60, ok_24h: 60, changes_24h: 2, recent: [], ...o,
});
const view = (items: LrItem[] = ITEMS, o: Partial<LrView> = {}): LrView => ({
  checklist: { data: { ts: new Date(TS * 1000).toISOString(), commit: 'abc1234', scenario: '빗썸·OKX 스테이블 약 $5K 사전입금 → T2 이송 따리', items }, file_mtime: null, error: null },
  venues: {
    data: {
      ts: TS, backfill: { rows: 68_000, from: TS - 86400 * 70, to: TS },
      venues: [
        venue('바이낸스', { recent: [{ ts: TS - 100, coin: 'GTC', net: 'ETH', field: 'wd', old: '1', new: '0' }] }),
        venue('업비트', { src: 'public', xcheck_n: 398, recent: [{ ts: TS - 50, coin: 'SOL', net: '', field: 'dep', old: '0', new: '1' }] }),
        venue('바이빗', { ok: false, src: null, err: '엔진 스냅샷에 없음', n: 0, dep: 0, wd: 0, age_s: null, xcheck_n: null }),
        venue('OKX', { src: 'engine_keyed', age_s: 900, xcheck_n: null }),
      ],
    },
    file_mtime: null, error: null,
  },
  paper: {
    data: {
      window: '2026-10-21~2026-11-20', before: { n: 7, hits: 0, pnl_usd: -163.21, pct: -2.3 }, after: { n: 7, hits: 2, pnl_usd: -40.5, pct: -0.6 }, live_like: null,
      causes: [{ title: '슬리피지를 두 번 뺌', usd: -60.1, fixed: true }, { title: '진입 베이시스', usd: -30, fixed: false }],
    },
    file_mtime: null, error: null,
  },
  ...o,
});
const num = (el: HTMLElement) => Number(el.textContent!.replace(/[^\d]/g, ''));
const openAll = () => document.querySelectorAll('details').forEach((d) => { d.open = true; });

describe('헤드라인 = 목록 (같은 items)', () => {
  it('남은 일 = 오너만 카드 + 빈칸 카드, 준비 끝 = 접힘 안 줄 수', () => {
    render(<LiveReadyView v={view()} now={NOW} />);
    const c = countItems(ITEMS);
    expect(num(screen.getByTestId('lr-headline'))).toBe(c.left);
    expect(screen.getAllByTestId('lr-owner-item')).toHaveLength(c.owner);
    expect(screen.getAllByTestId('lr-red-item')).toHaveLength(c.red);
    expect(screen.getAllByTestId('lr-done-item')).toHaveLength(c.done);
    expect(c.left).toBe(screen.getAllByTestId('lr-owner-item').length + screen.getAllByTestId('lr-red-item').length);
    expect([c.done, c.owner, c.red, c.left]).toEqual([4, 3, 1, 4]);
  });

  it('파일의 counts 는 안 쓴다 — 모두 끝나면 0 이고 빈칸 칸이 없다', () => {
    const done = ITEMS.map((i) => ({ ...i, status: 'done' as const, action: null }));
    render(<LiveReadyView v={view(done)} now={NOW} />);
    expect(num(screen.getByTestId('lr-headline'))).toBe(0);
    expect(screen.queryByTestId('lr-red')).toBeNull();
    expect(screen.queryAllByTestId('lr-owner-item')).toHaveLength(0);
  });

  it('한 항목은 한 곳에만', () => {
    const p = splitItems(ITEMS);
    const ids = [...p.done, ...p.owner, ...p.red].map((i) => i.id);
    expect(new Set(ids).size).toBe(ITEMS.length);
    render(<LiveReadyView v={view()} now={NOW} />);
    openAll();
    const text = screen.getByTestId('lr-board').textContent!;
    for (const i of ITEMS) {
      const shown = ownerText(i.title);
      expect(text.split(shown).length - 1, i.id).toBe(1);
    }
  });
});

describe('순서 · 정하실 일', () => {
  it('정하실 일이 헤드라인 바로 다음 칸', () => {
    render(<LiveReadyView v={view()} now={NOW} />);
    const head = screen.getByTestId('lr-headline').closest('header')!;
    expect(head.nextElementSibling).toBe(screen.getByTestId('lr-decide'));
    expect(within(screen.getByTestId('lr-decide')).getAllByTestId('lr-owner-item')[0]!.textContent).toContain('오너가 할 일');
  });

  it('할 일 명령은 잘라내지 않고 접힌 칸에 원문 그대로, 제목이 카드 머리', () => {
    const cmd = '~/.config/nexus/deposit.env (600) 에 BITHUMB_DEPOSIT_ACCESS_KEY 넣기 → python3 scripts/go_live.py keys-check';
    render(<LiveReadyView v={view([it_('k1', 'owner', '키·전환', { title: '빗썸 입금주소 키', action: cmd })])} now={NOW} />);
    const card = screen.getByTestId('lr-owner-item');
    expect(card.querySelector('h4')!.textContent).toBe('빗썸 입금주소 키');
    const how = card.querySelector<HTMLDetailsElement>('details.lr-how')!;
    expect(how.open).toBe(false);
    expect(how.querySelector('code')!.textContent).toBe(cmd);
  });

  it('점검표가 없으면 지어내지 않는다', () => {
    render(<LiveReadyView v={view([], { checklist: { data: null, file_mtime: null, error: null } })} now={NOW} />);
    expect(screen.getByTestId('lr-headline').textContent).toBe('—');
    expect(screen.queryByTestId('lr-decide')).toBeNull();
    expect(screen.getByTestId('lr-venues')).toBeTruthy();
  });
});

describe('거래소 입출금 상태', () => {
  it('줄 수 = 거래소 수, 못 읽음·늦음 도장', () => {
    const v = view();
    render(<LiveReadyView v={v} now={NOW} />);
    expect(screen.getAllByTestId('lr-venue-row')).toHaveLength(v.venues.data!.venues.length);
    const vs = v.venues.data!.venues;
    expect(vs.map((x) => venueState(x).text)).toEqual(['정상', '정상', '못 읽음', '늦음']);
    expect(screen.getByTestId('lr-venues').textContent).toContain('1,192개 중 0개 다름');
  });

  it('최근 변화는 거래소를 합쳐 최신순', () => {
    const r = recentChanges(view().venues.data!);
    expect(r.map((c) => c.coin)).toEqual(['SOL', 'GTC']);
  });

  it('모의 전·후 숫자', () => {
    render(<LiveReadyView v={view()} now={NOW} />);
    const t = screen.getByTestId('lr-paper').textContent!;
    expect(t).toContain('−$163.21');
    expect(t).toContain('−$40.50');
    expect(t).toContain('고침');
  });
});

describe('개발자 글자 · 주소·메뉴', () => {
  it('접힌 칸 밖에 개발자 글자가 없다', () => {
    render(<LiveReadyView v={view()} now={NOW} />);
    const hits: string[] = [];
    for (const el of screen.getByTestId('lr-board').querySelectorAll<HTMLElement>('*')) {
      const d = el.closest('details');
      if (d && !d.open && !el.closest('summary')) continue;
      const own = [...el.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent).join(' ');
      for (const h of findDevText(own)) hits.push(`${h.text} ← ${own.slice(0, 60)}`);
    }
    expect(hits).toEqual([]);
  });

  it('장부 대조 헤드라인 = 아래 줄(같은 rows), 어긋난 줄만 펼치고 맞는 줄은 접힘 — 한 줄은 한 곳에만', () => {
    const rows: LrReconRow[] = [
      { venue: 'okx', coin: 'USDT', expected: 5000, exchange: 4800, status: 'short' },
      { venue: 'bithumb', coin: 'KRW', expected: 7_000_000, exchange: 7_000_000, status: 'ok' },
      { venue: 'bithumb', coin: 'B3', expected: 4470.64, exchange: 4470.64, status: 'ok' },
      { venue: 'okx', coin: 'SOL', expected: 1, exchange: null, status: 'unread' },
    ];
    render(<LiveReadyView v={view(ITEMS, { recon: { data: { ts: TS, source: 'sim', mode: 'shadow', rows }, file_mtime: null, error: null } })} now={NOW} />);
    const sec = screen.getByTestId('lr-recon');
    const c = countRecon(rows);
    expect(within(sec).getByTestId('lr-recon-head').textContent).toContain(`맞음 ${c.ok} · 어긋남 ${c.short} · 못 읽음 ${c.unread}`);
    const shown = within(sec).getAllByTestId('lr-recon-row');
    expect(shown).toHaveLength(c.total);
    expect(c.ok + c.short + c.unread).toBe(c.total);
    const keys = shown.map((r) => r.querySelector('th')!.textContent + (r.querySelector('code')!.textContent ?? ''));
    expect(new Set(keys).size).toBe(keys.length);
    const folded = sec.querySelector('details')!;
    expect(within(folded).getAllByTestId('lr-recon-row')).toHaveLength(c.ok);
  });

  it('도착 지연: 경로×망 한 줄씩, 못 잰 체인은 숫자 대신 표시', () => {
    const row = (route: string, net: string, o: Partial<LrLatencyRow> = {}): LrLatencyRow => ({
      route, net, coin: 'USDT', p50: 56, p90: 57, block_s: 3.06, chain_ok: true,
      from: { seen: true, dep: 1, wd: 1 }, to: { seen: true, dep: 0, wd: 1 }, observed_30d: 3,
      safe_p50: null, confirms: 1, expected_s: 3, expected_state: 'ok', ...o,
    });
    const rows = [row('okx→bithumb', 'TRX'), row('okx→bithumb', 'ETH', { p50: 812, p90: 840, block_s: 12.08 }), row('bithumb→okx', 'BSC', { chain_ok: false, p50: null, p90: null, observed_30d: null })];
    render(<LiveReadyView v={view(ITEMS, { latency: { data: { ts: TS, own_arrived: 0, rows }, file_mtime: null, error: null } })} now={NOW} />);
    const trs = within(screen.getByTestId('lr-latency')).getAllByTestId('lr-latency-row');
    expect(trs).toHaveLength(3);
    expect(trs[0]!.textContent).toContain('OKX → 빗썸');
    expect(trs[1]!.textContent).toContain('14분');
    expect(trs[2]!.textContent).toContain('못 잼');
    expect(trs[0]!.textContent).toContain('막힘');
  });

  it('도착 지연: safe p50·공지 확인 수 기준 예상 도착, 받는 곳 미지원이면 이유', () => {
    const base: LrLatencyRow = {
      route: 'okx→bithumb', net: 'ETH', coin: 'USDT', p50: 834, p90: 1132, block_s: 12.04, chain_ok: true,
      from: { seen: true, dep: 1, wd: 1 }, to: { seen: true, dep: 1, wd: 1 }, observed_30d: 0,
      safe_p50: 450, confirms: 33, expected_s: 397, expected_state: 'ok',
    };
    const rows = [base, { ...base, net: 'BASE', p50: 2864, safe_p50: 38, block_s: 0.2, confirms: null, expected_s: null, expected_state: 'net_not_listed' }];
    render(<LiveReadyView v={view(ITEMS, { latency: { data: { ts: TS, own_arrived: 0, rows }, file_mtime: null, error: null } })} now={NOW} />);
    const exp = within(screen.getByTestId('lr-latency')).getAllByTestId('lr-latency-exp');
    expect(exp[0]!.textContent).toBe('7분 (33확인)');
    expect(exp[1]!.textContent).toBe('받는 곳 미지원');
    const trs = within(screen.getByTestId('lr-latency')).getAllByTestId('lr-latency-row');
    expect(trs[1]!.textContent).toContain('38초');
  });

  it('/live-ready 는 허브 화면, 시스템 줄 알약', () => {
    expect(matchRoute('/live-ready')!.route.file).toBe('hub:nexus/live-ready/LiveReadyBoard.tsx');
    const at = locateWithHint('/live-ready', null, undefined);
    expect(at.sec.key).toBe('sys');
    expect(at.sub!.label).toBe('실거래 준비');
    expect(HUB_SUBS.sys!.map((s) => s.href)).toContain('/live-ready');
  });
});
