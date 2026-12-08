// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ddariCard, hyunsunCard, missedCard, otcCard, watchCard, watchRows } from './nx4Model';
import { NexusFourView } from './NexusFour';

afterEach(cleanup);
const NOW = Date.parse('2026-12-08T21:30:00+09:00');
const s = (ms: number) => (NOW - ms) / 1000;
const watchers = { ok: true, rows: [
  { id: 'otc', label: 'OTC 매도', ageMin: 0, maxAgeMin: 30 },
  { id: 'perp_ignite', label: '퍼프 점화', ageMin: 25919, maxAgeMin: 30 },
  { id: 'team_hot', label: '팀 지갑 이동', ageMin: 33, maxAgeMin: 30 },
  { id: 'peg', label: '페그 이탈', ageMin: 0, maxAgeMin: 30 },
] };
const otc = { ok: true, stale: false, age_s: 30, live: { twin_recent: [{ ts: s(86_400_000), sym: 'SPACE', usd: 443782 }, { ts: s(9 * 86_400_000), sym: 'SPACE', usd: 1 }] } };

describe('NEXUS 다섯 장 판정', () => {
  it('OTC: stale=false · ageMin≤30 이면 정상, 7일 건수와 마지막 감지', () => {
    const c = otcCard(otc, watchRows(watchers), NOW);
    expect(c).toMatchObject({ tone: 'ok', n7d: 1, lastSym: 'SPACE', lastUsd: 443782 });
  });
  it('OTC: stale · 30분 넘음 · 못 읽음은 모두 경보', () => {
    expect(otcCard({ ...otc, stale: true }, watchRows(watchers), NOW).tone).toBe('bad');
    expect(otcCard(otc, watchRows({ rows: [{ id: 'otc', ageMin: 31, maxAgeMin: 30 }] }), NOW).tone).toBe('bad');
    expect(otcCard(null, watchRows(watchers), NOW)).toMatchObject({ tone: 'bad', n7d: null });
  });
  it('따리: gap_stream 끊김이면 0건을 믿지 않는다', () => {
    expect(ddariCard({ age_s: 30, sources: { gap_stream: { ok: true } }, actionable: [] })).toMatchObject({ tone: 'ok', n: 0 });
    expect(ddariCard({ age_s: 300, sources: { gap_stream: { ok: true } }, actionable: [] }).tone).toBe('bad');
    expect(ddariCard({ age_s: 30, sources: { gap_stream: { ok: false } }, actionable: [] }).why).toContain('0건 못 믿음');
    expect(ddariCard({ age_s: 30, sources: { gap_stream: { ok: true } }, actionable: [{ coin: 'A', net_pct: 1 }, { coin: 'B', net_pct: 3 }] }).top).toEqual({ coin: 'B', net: 3 });
  });
  it('놓친 기회: 24h 잡음/놓침, 텔레 알림은 잡음, 가장 큰 놓침을 돈으로', () => {
    const c = missedCard({ ok: true, size_usd: 1000, windows: { '24h': { legacy_caught: 101, legacy_missed: 5 } }, recent_missed: [{ coin: 'APE', peak_net: 39.8 }, { coin: 'X', peak_net: 50, caught: 1 }, { coin: 'Y', peak_net: 2 }] });
    expect(c).toMatchObject({ tone: 'warn', caught: 101, missed: 5, worst: { coin: 'APE', usd: 398 } });
    expect(missedCard({ ok: true, windows: { '24h': { legacy_caught: 3, legacy_missed: 0 } } }).tone).toBe('ok');
    expect(missedCard(null).tone).toBe('bad');
  });
  it('감시기: ageMin>maxAgeMin 만 멈춤', () => {
    const c = watchCard(watchRows(watchers));
    expect(c.total).toBe(4);
    expect(c.stalled.map((r) => r.id)).toEqual(['perp_ignite', 'team_hot']);
    expect(watchCard(null).tone).toBe('bad');
  });
  it('현선갭: 앞 3개, 검증 안 된 선물은 빈 칸, 2분 넘으면 주의, 응답 없으면 경보', () => {
    const h = { ts: s(30_000), rows: [
      { coin: 'APE', trade: { '10000': { entry: 0.18, conv_net: 0.07 }, '5000': { entry: 0.19, conv_net: 0.098 } } },
      { coin: 'RITUAL', trade: {} },
      { coin: 'CVC', trade: { '5000': { entry: null, conv_net: null } } },
      { coin: 'KAVA', trade: { '5000': { entry: 0.68, conv_net: 0.6 } } },
    ] };
    const c = hyunsunCard(h, NOW);
    expect(c.tone).toBe('ok');
    expect(c.rows).toEqual([{ coin: 'APE', entry: 0.19, net: 0.098 }, { coin: 'RITUAL', entry: null, net: null }, { coin: 'CVC', entry: null, net: null }]);
    expect(hyunsunCard({ ...h, ts: s(180_000) }, NOW).tone).toBe('warn');
    expect(hyunsunCard(null, NOW).tone).toBe('bad');
  });
});

describe('NEXUS 화면', () => {
  it('모의 거래만(PAPER ONLY), 다섯 장, 멈춘 감시기 이름만, 빈 칸은 글자 없이', () => {
    render(<NexusFourView now={NOW} raw={{ otc, watchers, ddari: { age_s: 30, sources: { gap_stream: { ok: true } }, actionable: [] }, missed: { ok: true, windows: { '24h': { legacy_caught: 1, legacy_missed: 0 } } }, hyunsun: { ts: s(10_000), rows: [{ coin: 'RITUAL', trade: {} }] } }} />);
    expect(screen.getByTestId('nx4-line').textContent).toContain('모의 거래만');
    for (const id of ['nx4-otc', 'nx4-ddari', 'nx4-missed', 'nx4-watch', 'nx4-hyunsun']) expect(screen.getByTestId(id)).toBeTruthy();
    expect(screen.getByTestId('nx4-watch').textContent).toContain('4개 중 2개 멈춤');
    expect(screen.getByTestId('nx4-watch').textContent).toContain('퍼프 점화 · 팀 지갑 이동');
    const cells = [...screen.getByTestId('nx4-hyunsun').querySelectorAll('tbody td')].map((td) => td.textContent);
    expect(cells).toEqual(['', '']);
    expect(document.body.textContent).not.toMatch(/anatomy|racehorse|gapmatrix|실행 중/);
  });
  it('OTC 를 못 읽으면 맨 위가 빨간 경보', () => {
    render(<NexusFourView now={NOW} raw={{ watchers }} />);
    expect(screen.getByTestId('nx4-otc').dataset.tone).toBe('bad');
    expect(screen.getByTestId('nx4-line').textContent).toContain('곳에 확인할 문제');
  });
  it('경보는 문장 + 왜 자동이 아닌지 + 라벨 달린 행동 하나 (낱말만 금지)', () => {
    render(<NexusFourView now={NOW} raw={{ otc: { ...otc, stale: true }, watchers, ddari: { age_s: 500, sources: { gap_stream: { ok: false } }, actionable: [] }, missed: { ok: true, windows: { '24h': { legacy_caught: 1, legacy_missed: 0 } } }, hyunsun: null }} />);
    const boxes = screen.getAllByTestId('nx4-alert');
    expect(boxes.length).toBe(4);
    for (const b of boxes) {
      expect(b.querySelectorAll('.nx4-alert-t').length).toBe(1);
      expect(b.querySelector('.nx4-alert-t')!.textContent!.length).toBeGreaterThan(20);
      expect(b.querySelector('.nx4-alert-w')!.textContent).toMatch(/읽기 전용|OK/);
      const acts = b.querySelectorAll('.nx4-act');
      expect(acts.length).toBe(1);
      expect(acts[0]!.textContent!.length).toBeGreaterThan(3);
    }
    expect(screen.getByTestId('nx4-watch').textContent).toContain('퍼프 점화(18일째)');
    expect(document.body.textContent).not.toMatch(/자료 끊김|감시 멈춤|응답 없음$/);
  });
});
