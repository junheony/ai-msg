// @vitest-environment jsdom
/** KOL 레이더(허브판) — 열 이름 한국어 · 코인별 표 5칸 · 내부 라벨(auto·kol_flow·ethereum) 안 보임 (★예시★ 고정 응답) */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import KolNative from './KolNative';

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
    expect(heads).toEqual(['코인', '큐레이션', '자동', '사람', '금액']);
    const row = document.querySelector('table.kn-coins tbody tr')!;
    expect(row.querySelector('.kn-coin .v2-dim')!.textContent).not.toBe('');
    expect(row.textContent).not.toMatch(/\(\d+건\)/);
    expect(row.querySelector('td[title]')!.getAttribute('title')).toContain('4건');
    const t = document.body.textContent || '';
    expect(t).not.toMatch(/\bauto\b|kol_flow|kol-research|ethereum|\(new\)/);
    expect(t).toContain('이더리움');
    expect(t).toContain('금액 자료 없음');
  });
});
