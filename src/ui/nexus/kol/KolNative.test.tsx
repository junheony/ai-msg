// @vitest-environment jsdom
/** KOL 레이더(허브판) — 열 이름 한국어 · 코인별 표 5칸 · 내부 라벨(auto·kol_flow·ethereum) 안 보임 (★예시★ 고정 응답) */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import KolNative, { groupFeed, personKo } from './KolNative';

const NOW = Math.floor(Date.now() / 1000);
const KOL = {
  ok: true, auto_share: 0.31, auto_share_out: 0.2,
  tiers: { curated: { n: 3, persons: 2, to_ex: 2, to_kr: 1 }, auto: { n: 1, persons: 1, to_ex: 0, to_kr: 0 }, excluded: { n: 0 } },
  registry: { auto_addr: 10, auto_confirmed: 2, relabeled_excluded: 3 },
  source: { mtime_age_s: 120, rows: 40, truncated: false },
  feed: [
    { tx: '0x1', ts: NOW - 60, tier: 'curated', person: 'PORTO1', dir: 'in', venue: 'upbit', kr: true, token: 'PROM', chain: 'ethereum', usd: 3024 },
    { tx: '0x2', ts: NOW - 90, tier: 'curated', person: 'X', dir: 'out', venue: null, cp: '0xabc', token: 'ZORA', chain: 'base', usd: null },
  ],
  entities: [{ person: 'PORTO1', wallet_n: 2, observed_wallet_n: 1, status: '관찰', last_event_ts: NOW - 60 }],
  coins: [{ sym: 'PIEVERSE', venues: ['upbit', 'bithumb'], kr_dep_cur: 10, kr_dep_auto: 0, persons: 5, usd_known: 63000, usd_n: 4 }],
  persons: [{ person: 'PORTO1', n_cur: 3, n_auto: 0, out_kr: 1, top_tokens: ['PROM', 'BICO'] }],
};
beforeEach(() => {
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(KOL), { status: 200, headers: { 'content-type': 'application/json' } })) as any;
});
afterEach(() => cleanup());

describe('KOL 레이더(허브판)', () => {
  it('코인별 표: 한국어 열 5칸, 거래소는 코인 아래 줄, 건수는 툴팁 · 영어 내부 라벨 없음', async () => {
    render(<KolNative />);
    await screen.findByText('PIEVERSE');
    const heads = Array.from(document.querySelectorAll('table.kn-coins thead th')).map((t) => t.textContent);
    expect(heads).toEqual(['코인', '선별 건수', '자동 건수', '사람 수', '금액']);
    const row = document.querySelector('table.kn-coins tbody tr')!;
    expect(row.querySelector('.kn-coin .v2-dim')!.textContent).not.toBe('');
    expect(row.textContent).not.toMatch(/\(\d+건\)/);
    expect(row.querySelector('td[title]')!.getAttribute('title')).toContain('4건');
    const t = document.body.textContent || '';
    expect(t).not.toMatch(/\bauto\b|kol_flow|kol-research|ethereum|\(new\)/);
    expect(t).toContain('이더리움');
    expect(document.querySelector('.kn-dash')!.getAttribute('title')).toBe('금액 자료 없음'); // 금액 없는 줄은 흐린 줄표
  });
});

describe('KOL 레이더 다듬기(12/07)', () => {
  it('같은 분·같은 건당 금액 이동은 한 줄로: x4 · 합계, 큐레이션 꼬리표는 없고 자동 편입만 붙는다', async () => {
    const T = NOW - 30;
    const mk = (i: number, extra: Record<string, unknown> = {}) => ({ tx: '0xa' + i, ts: T, tier: 'curated', person: '콩이러브', dir: 'in', venue: 'upbit', kr: true, token: 'FLOCK', chain: 'ethereum', usd: 4748.9 + i * 0.1, ...extra });
    const feed = [mk(0), mk(1), mk(2), mk(3), { tx: '0xb', ts: T, tier: 'auto', person: 'PORTO1', dir: 'out', venue: 'gate', kr: false, token: 'WLFI', chain: 'ethereum', usd: 7920 }];
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ ...KOL, feed }), { status: 200, headers: { 'content-type': 'application/json' } })) as any;
    render(<KolNative />);
    await screen.findAllByText('FLOCK');
    const rows = Array.from(document.querySelectorAll('.kn-r'));
    expect(rows.length).toBe(1); // 큐레이션 탭만 켜져 있다 → 자동 편입 줄은 숨김, 큐레이션 4건은 1줄
    expect(rows[0]!.querySelector('.kn-grp')!.textContent).toContain('x4 · 합계 $19.0K');
    expect(rows[0]!.querySelector('.kn-dir')!.textContent).toBe('받음');
    expect(rows[0]!.className).toContain('kr'); // 국내 거래소 줄은 강조
    expect(rows[0]!.querySelector('.v2-tier')).toBeNull(); // 큐레이션 꼬리표 없음
    expect((rows[0]!.querySelector('.kn-coinlink') as HTMLAnchorElement).getAttribute('href')).toContain('sym=FLOCK');
  });
  it('내부 라벨은 읽을 수 있는 이름으로', () => {
    expect(personKo('xlsx-kol-likely 0x5300…b1f8')).toBe('미확인 KOL 0x…b1f8');
    expect(personKo('콩이러브')).toBe('콩이러브');
    expect(personKo('따리고수 #4 ID100만개좌 (INSIDER)')).toBe('따리고수 #4 ID100만개좌 (INSIDER)');
    const g = groupFeed([{ ts: 1, person: 'a', dir: 'out', venue: 'x', token: 'T', chain: 'e', tier: 'auto', usd: null }, { ts: 1, person: 'a', dir: 'out', venue: 'x', token: 'T', chain: 'e', tier: 'auto', usd: null }]);
    expect(g.length).toBe(1); expect(g[0]!.n).toBe(2); expect(g[0]!.sum).toBeNull();
  });
});
