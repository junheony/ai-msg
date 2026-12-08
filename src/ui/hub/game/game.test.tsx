// @vitest-environment jsdom
import { readFileSync, readdirSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Gauge, gaugeTone } from './Gauge';
import { RecordCard, wonText } from './RecordCard';
import { Ring } from './Ring';
import { DoneHeatmap, heatCells } from './DoneHeatmap';
import { TodayRings } from './TodayRings';
import { decideRateToday, doneRateToday, oldestWait } from './rates';
import type { HubGame } from '../../../shared/hub-types';

afterEach(cleanup);

describe('고리·게이지는 자료가 없으면 지어내지 않는다', () => {
  it('Ring: value null → 점선 트랙 + "—" + 문구, 호와 눈금 없음', () => {
    const { container } = render(<Ring value={null} goal={90} label="작업 완료" emptyText="오늘 끝난 작업이 아직 없어요" testId="r" />);
    expect(container.querySelector('.gm-ring-track.dashed')).not.toBeNull();
    expect(container.querySelector('.gm-ring-arc')).toBeNull();
    expect(container.querySelector('.gm-ring-tick')).toBeNull();
    expect(screen.getByTestId('r').textContent).toContain('—');
    expect(screen.getByTestId('r').textContent).toContain('오늘 끝난 작업이 아직 없어요');
  });
  it('Ring: 실제 0은 점선 고리와 0건이고, 빈 값의 "—"와 구별된다', () => {
    const { container } = render(<Ring value={0} goal={100} label="오늘 전송 성공" sub="0건" emptyText="못 읽음" testId="z" />);
    expect(container.querySelector('.gm-ring-track.dashed')).not.toBeNull();
    expect(container.querySelector('.gm-ring-arc')).toBeNull();
    expect(container.querySelector('.gm-ring.zero')).not.toBeNull();
    expect(screen.getByTestId('z').textContent).toContain('0건');
    expect(screen.getByTestId('z').textContent).not.toContain('—');
  });
  it('Ring: 값이 있으면 목표 눈금과 숫자', () => {
    const { container } = render(<Ring value={95} goal={90} label="작업 완료" emptyText="x" />);
    expect(container.querySelector('.gm-ring-arc')).not.toBeNull();
    expect(container.querySelector('.gm-ring.met')).not.toBeNull();
  });
  it('Gauge: null → 막대 없이 문구만, 80/95%에서 주의/위험 칩', () => {
    const { container, rerender } = render(<Gauge pct={null} label="한도" valueText="—" emptyText="한도를 읽지 못했어요" />);
    expect(container.querySelector('[role="meter"]')).toBeNull();
    expect(container.textContent).toContain('한도를 읽지 못했어요');
    rerender(<Gauge pct={85} label="한도" valueText="85%" />);
    expect(container.querySelector('.gm-chip')?.textContent).toBe('주의');
    expect(gaugeTone(96)).toBe('bad');
    expect(gaugeTone(10)).toBe('calm');
  });
  it('히트맵: 12주×7일, 세지 않은 날은 null(외곽선), 미래는 숨김', () => {
    const cols = heatCells({ '2026-12-07': 5 }, '2026-12-08');
    expect(cols).toHaveLength(12);
    expect(cols.every((c) => c.length === 7)).toBe(true);
    const flat = cols.flat();
    expect(flat.find((c) => c.day === '2026-12-07')?.n).toBe(5);
    expect(flat.find((c) => c.day === '2026-12-01')?.n).toBeNull();
    expect(flat.find((c) => c.day === '2026-12-09')?.future).toBe(true);
  });
  it('기록 카드: 표본 부족이면 숫자 없이 이유, 손실은 부호 있는 숫자', () => {
    render(<RecordCard records={{ quantBest: null, quantWorst: null, quantNote: '표본 부족' }} today="2026-12-08" />);
    expect(screen.getByTestId('record-empty').textContent).toContain('표본 부족');
    expect(wonText(-1_200_000)).toBe('−120만 원');
    expect(wonText(1840000)).toBe('+184만 원');
  });
  it('가장 오래 기다린 일은 실제 시각에서만', () => {
    const now = Date.parse('2026-12-08T03:00:00Z');
    expect(oldestWait([], now)).toBeNull();
    expect(oldestWait([{ createdAt: '2026-12-08T02:00:00Z', title: 'a' }, { createdAt: '2026-12-08T01:00:00Z', title: 'b' }], now)).toEqual({ ms: 7_200_000, title: 'b' });
  });
});

describe('금지 항목 (가짜 XP·색종이·소리)', () => {
  const dir = 'src/ui/hub/';
  const files = ['Glance.tsx', 'controls/TabNext.tsx', 'HudParts.tsx', 'hud.ts', ...readdirSync(`${dir}game`).filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\./.test(f)).map((f) => `game/${f}`)];
  it('XP 문자열 0', () => {
    // comments may name what was removed; rendered strings and code may not
    const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
    for (const f of files) expect(code(readFileSync(dir + f, 'utf8')), f).not.toMatch(/\bXP\b|\+10 XP/);
  });
  it('색종이·소리 없음', () => {
    for (const f of files.filter((x) => x.startsWith('game/'))) expect(readFileSync(dir + f, 'utf8'), f).not.toMatch(/confetti|new Audio|AudioContext|\.play\(/i);
  });
  it('새 CSS는 회색 계열 hex 없이 토큰만', () => {
    const css = readFileSync('src/ui/hub/game/game.css', 'utf8');
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(gray|grey|silver)\b/i);
  });
});

describe('없는 값은 0이나 — 가 아니라 null', () => {
  it('doneRateToday: doneByDay 없으면 ended를 0으로 쓰지 않는다', () => {
    expect(doneRateToday(undefined, '2026-12-08')).toEqual({ pct: null, done: null, ended: null });
    expect(doneRateToday({ doneByDay: {}, endedByDay: {} } as HubGame, '2026-12-08')).toEqual({ pct: null, done: null, ended: null });
    expect(doneRateToday({ doneByDay: { '2026-12-08': 0 }, endedByDay: { '2026-12-08': 0 } } as unknown as HubGame, '2026-12-08')).toEqual({ pct: 0, done: 0, ended: 0 });
    expect(doneRateToday({ doneByDay: { '2026-12-08': 2 }, endedByDay: { '2026-12-08': 4 } } as unknown as HubGame, '2026-12-08')).toEqual({ pct: 50, done: 2, ended: 4 });
  });
  it('decideRateToday: 목록이 없으면 n도 null, 오늘 0건은 n=0', () => {
    expect(decideRateToday(null, Date.parse('2026-12-08T03:00:00+09:00'))).toEqual({ pct: null, n: null, fast: null });
    expect(decideRateToday([], Date.parse('2026-12-08T03:00:00+09:00'))).toEqual({ pct: null, n: 0, fast: 0 });
  });
  it('TodayRings: null 고리는 숨기고, 값 있는 고리 하나면 그걸 크게', () => {
    const game = { today: { minScore: 72 }, doneByDay: {}, endedByDay: {}, last14: [], last7: [], streak: 1, best: 1, since: '2026-12-08' } as unknown as HubGame;
    const { container } = render(<TodayRings game={game} decided={null} now={Date.parse('2026-12-08T03:00:00+09:00')} />);
    expect(container.querySelector('[data-testid="ring-done"]')).toBeNull();
    expect(container.querySelector('[data-testid="ring-decide"]')).toBeNull();
    expect(screen.getByTestId('ring-health').getAttribute('aria-label')).toContain('72점');
    expect(container.querySelector('[data-testid="today-rings"]')?.getAttribute('data-n')).toBe('1');
    expect(screen.queryByText('0건')).toBeNull();
  });
  it('TodayRings: 실제 ended=0만 0건', () => {
    const game = { doneByDay: { '2026-12-08': 0 }, endedByDay: { '2026-12-08': 0 }, today: { minScore: null } } as unknown as HubGame;
    render(<TodayRings game={game} decided={[]} now={Date.parse('2026-12-08T03:00:00+09:00')} />);
    expect(screen.getByTestId('ring-done').textContent).toContain('0건');
    expect(screen.getByTestId('ring-done').textContent).not.toContain('—');
  });
  it('히트맵: 기록된 날이 없으면 그리지 않는다', () => {
    const { container } = render(<DoneHeatmap doneByDay={{}} today="2026-12-08" />);
    expect(container.querySelector('[data-testid="done-heatmap"]')).toBeNull();
  });
});

describe('고리 숫자 올라감은 한 숫자만 (OPS 12/08 21:07 「퍼센트 올라가는거 왜 이래」)', () => {
  it('애니메이션 중간에도 정수 한 개 + 단위, 줄바꿈 없음', () => {
    // the effect stamps t0 = 20; the first frame stamp (4) is earlier, as real rAF stamps can be
    const now = 20;
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    try {
      render(<Ring value={73} goal={100} label="가동 프린터" sub="8 / 11대" emptyText="x" size={56} testId="op" />);
      for (const t of [4, 37, 113, 291, 450, 640, 899, 920]) {
        act(() => { const f = frames.splice(0); f.forEach((cb) => cb(t)); });
        const v = screen.getByTestId('op').querySelector('.gm-ring-v')!.textContent!;
        expect(v).toMatch(/^\d{1,3}%$/);
      }
      expect(screen.getByTestId('op').querySelector('.gm-ring-v')!.textContent).toBe('73%');
    } finally { vi.unstubAllGlobals(); vi.restoreAllMocks(); }
  });
  it('고리 숫자 칸은 줄바꿈하지 않는다 (game.css)', () => {
    const css = readFileSync('src/ui/hub/game/game.css', 'utf8');
    expect(css).toMatch(/\.gm-ring-v \{[^}]*white-space: nowrap/);
  });
});
