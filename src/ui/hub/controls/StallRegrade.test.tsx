// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { CtlProvider } from './context';
import { StallRegrade, stallRegradeLine } from './StallRegrade';
import type { CardActRecord, ControlsState, RunItem } from './types';

const LONG = '검증 미달 — 수리 뒤 다시 채점도 60점 — 요약에 확정된 사실과 추정을 나눠 쓴 점은 좋지만 원인 한 문장은 언팩 불일치까지만 말하고 왜 tg 원소가 3개를 넘는지는 확인하지 못했다';
const stall = (o: object = {}) => ({ root: 'jobs:a', run: 'jobs:a2', reason: LONG, at: '2026-11-09T18:08:26.524Z', ...o });
const act = (o: Partial<CardActRecord> = {}): CardActRecord => ({ id: '1', card: 'stall:jobs:a', action: 'repair', at: '2026-11-10T14:00:00Z', runId: 'jobs:r1', ...o });
const run = (o: Partial<RunItem> = {}) => ({ id: 'jobs:r1', alive: false, statusKind: 'done' as const, hasReport: true, ...o }) as RunItem;

describe('stallRegradeLine', () => {
  it('says nothing while the repair runs, is blocked, or was only an investigation', () => {
    expect(stallRegradeLine({ stall: stall(), act: act(), runs: [run({ alive: true })] })).toBeNull();
    expect(stallRegradeLine({ stall: stall(), act: act(), runs: [run({ statusKind: 'blocked' })] })).toBeNull();
    expect(stallRegradeLine({ stall: stall(), act: act({ action: 'investigate' }), runs: [run()] })).toBeNull();
    expect(stallRegradeLine({ stall: stall(), act: act(), runs: [run({ working: true })] })).toBeNull();
    expect(stallRegradeLine({ stall: stall(), act: act(), runs: [] })).toBeNull();
    expect(stallRegradeLine({ stall: null, act: act(), runs: [run()] })).toBeNull();
  });

  it('after the repair: waiting for the re-grade, tomorrow at the grade cap, or already re-graded', () => {
    expect(stallRegradeLine({ stall: stall(), act: act(), runs: [run()], verify: { byModel: 3, cap: 30 } })).toBe('수리 완료 · 검증·승인 뒤 다시 채점 대기');
    expect(stallRegradeLine({ stall: stall(), act: act(), runs: [run()], verify: { byModel: 30, cap: 30 } })).toBe('수리 완료 · 오늘 한도 도달, 내일 채점');
    const done = stallRegradeLine({ stall: stall({ regraded: ['jobs:r1'] }), act: act(), runs: [run()] });
    expect(done).toBe('수리 완료 · 다시 채점함, 아직 미달');
  });

  it('a 같은 실패 2회 stall waits for the verified repair to open it, not for a grade', () => {
    expect(stallRegradeLine({ stall: stall({ reason: '서비스 시작 실패' }), act: act(), runs: [run()] })).toBe('수리 완료 · 검증 뒤 멈춤 해제');
  });
});

describe('<StallRegrade>', () => {
  afterEach(cleanup);
  it('renders the line inside the card, wrapping the long reason elsewhere untouched', () => {
    const state = { loop: { stalled: [stall({ regraded: ['jobs:r1'] })], verify: { graded: 1, passed: 0, sentBack: 1 } }, cards: { acts: [act()], mutes: {}, tidied: {} } } as unknown as ControlsState;
    const value = { feed: { state, runs: [run()], api: null, refresh: () => {} }, compose: () => {} } as unknown as Parameters<typeof CtlProvider>[0]['value'];
    render(<CtlProvider value={value}><StallRegrade root="jobs:a" /></CtlProvider>);
    expect(screen.getByRole('status').textContent).toContain('다시 채점함');
  });
  it('renders nothing without controls', () => {
    const { container } = render(<StallRegrade root="jobs:a" />);
    expect(container.textContent).toBe('');
  });
});
