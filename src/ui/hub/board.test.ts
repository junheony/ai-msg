/** 개요 경보판 (board.ts): the tiles, the counts and the sentence come from one array; nothing is made up. */
import { describe, expect, it } from 'vitest';
import { hubStatusFixture } from './__fixtures__/status';
import { boardOf, causeOf, countsOf, loopOf, numsOf, resumeText, seatName, seatsOf, tilesOf, verdictOf } from './board';
import type { HubMode } from '../../shared/hub-types';
import type { ControlsState } from './controls/types';

const NOW = Date.parse('2026-11-28T10:00:00Z');
const modes = hubStatusFixture(NOW).modes;
const mode = (o: Partial<HubMode>): HubMode => ({ id: 'msg', name: 'x', state: 'ok', lastActivity: null, metrics: {}, alerts: [], links: [], sources: [], ...o });

describe('tilesOf / countsOf', () => {
  it('one tile per mode the status carries, worst first; the counts are the same tiles filtered', () => {
    const tiles = tilesOf(modes);
    expect(tiles).toHaveLength(modes.length);
    expect(tiles.map((t) => t.lamp)).toEqual(['down', 'warn', 'ok', 'ok', 'ok', 'ok', 'ok', 'off', 'none']);
    const c = countsOf(tiles);
    expect(c).toEqual({ down: tiles.filter((t) => t.lamp === 'down').length, warn: tiles.filter((t) => t.lamp === 'warn').length, ok: tiles.filter((t) => t.lamp === 'ok').length, rest: 2 });
    expect(c.down + c.warn + c.ok + c.rest).toBe(tiles.length);
  });

  it('a lit tile says its word and its cause; an unlit one no cause; a stopped one says so in words', () => {
    const tiles = tilesOf([...modes, mode({ id: 'updown', state: 'idle', paused: { since: null, signal: 'x' }, stateLabel: '보류' })].filter((m, i, a) => a.findLastIndex((x) => x.id === m.id) === i));
    const nexus = tiles.find((t) => t.id === 'nexus')!;
    expect(nexus).toMatchObject({ lamp: 'down', word: '막힘', cause: '연결 실패' });
    expect(tiles.find((t) => t.id === 'ops')).toMatchObject({ lamp: 'warn', word: '주의', cause: 'sub1 하트비트 정지 · 12분 전' });
    expect(tiles.find((t) => t.id === 'msg')).toMatchObject({ lamp: 'ok', word: '정상', cause: null });
    expect(tiles.find((t) => t.id === 'updown')).toMatchObject({ lamp: 'paused', word: '보류', cause: '오너가 일부러 멈춤' });
    expect(tiles.find((t) => t.id === 'yapping')).toMatchObject({ lamp: 'none', word: '데이터 없음', nums: [] });
    expect(tiles.find((t) => t.id === 'trading')!.badge).toBe('PAPER');
    // a badge in English status words is said in Korean (the PAPER ONLY rule stays visible, design-lint no-devtext)
    expect(tilesOf([mode({ id: 'trading', tag: 'PAPER ONLY' }), mode({ id: 'nexus', tag: 'DRY RUN' })]).map((t) => t.badge)).toEqual(['모의 실행', '모의 거래만']);
  });

  it('cause: worst alert, else a decision that asks something, else the headline segment that names the problem', () => {
    expect(causeOf(mode({ state: 'warn', alerts: [{ level: 'info', text: 'i' }, { level: 'warn', text: 'w' }, { level: 'bad', text: 'b' }] }))).toBe('b');
    expect(causeOf(mode({ state: 'warn', page: { headline: 'h', decision: '서브2 정지 — 확인', kpis: [], sections: [] } }))).toBe('서브2 정지 — 확인');
    expect(causeOf(mode({ state: 'warn', page: { headline: 'Quant 상태 2분 전 · 살아 있음 · 확인할 일 5건', decision: '정하실 일 없음', kpis: [], sections: [] } }))).toBe('확인할 일 5건');
    expect(causeOf(mode({ state: 'warn', page: { headline: 'Quant 상태 2분 전 · 빗썸 의도적 정지 오늘 0원 · 확인할 일 5건', decision: '정하실 일 없음', kpis: [], sections: [] } }))).toBe('확인할 일 5건');
    // in the owner's words: a path or an id never reaches the tile; an alert with nothing readable left gives way
    expect(causeOf(mode({ state: 'warn', alerts: [{ level: 'warn', text: 'v9pp-ex 실패 · renders/draft.mp4' }], page: { headline: '작업 · 확인할 일 2건', decision: '', kpis: [], sections: [] } }))).toBe('확인할 일 2건');
    expect(causeOf(mode({ state: 'warn' }))).toBeNull();
    expect(tilesOf([mode({ state: 'warn' })])[0]!.cause).toBe('원인 기록 없음');
  });

  it('numbers are the mode’s own, preferred labels first, short values only; none = none drawn', () => {
    const m = mode({ id: 'video', metrics: { '개설 채널': '10', '구독자 합': '141', '가장 가까운 채널': '궁금한 1분' }, page: { headline: '', decision: '', kpis: [{ label: '에피소드', value: '—' }, { label: '게이트', value: '—' }], sections: [] } });
    expect(numsOf(m)).toEqual([{ label: '구독자 합', value: '141' }, { label: '개설 채널', value: '10' }]);
    expect(numsOf(mode({ id: 'quant', metrics: { G1: '최종 불통과 — 7번 미달: 시간초과 청산 17.0%', mid: '+24.9bp', '친구 계정': 6 } }))).toEqual([{ label: 'mid', value: '+24.9bp' }, { label: '친구 계정', value: '6' }]);
    expect(numsOf(mode({ metrics: { a: null, b: '—' } }))).toEqual([]);
    expect(numsOf(mode({ id: 'game', metrics: { 테스트: '120/120', 빌드: 'PASS' } }))).toEqual([{ label: '테스트', value: '120/120' }]);
  });
});

describe('verdictOf', () => {
  const tiles = tilesOf(modes);
  it('blocked by name, then the 정하실 일 count', () => {
    expect(verdictOf(tiles, 2)).toBe('NEXUS 막힘, 정하실 일 2건');
    expect(verdictOf(tiles, 0)).toBe('NEXUS 막힘, 정하실 일 없음');
    expect(verdictOf(tiles, null)).toBe('NEXUS 막힘');
  });
  it('no blocked: the places to look at, the first two by name', () => {
    const warn = tilesOf(['nexus', 'ops', 'quant', 'game'].map((id) => mode({ id: id as HubMode['id'], state: 'warn', alerts: [{ level: 'warn', text: 'x' }] })));
    expect(verdictOf(warn, 1)).toBe('NEXUS·게임 외 2곳 주의, 정하실 일 1건');
    expect(verdictOf(tilesOf([mode({})]), 0)).toBe('모든 현장 정상, 정하실 일 없음');
    expect(verdictOf([], null)).toBe('현장 상태 데이터 없음');
  });
});

describe('seats and loop', () => {
  const st = {
    engines: [
      { id: 'claude', label: 'Claude', available: false, limitedUntil: null, reason: '모든 계정 한도 근접', quota: 'anthropic', detail: '' },
      { id: 'codex', label: 'Codex', available: false, limitedUntil: '2026-11-29T17:07:00.000Z', reason: 'x', quota: 'openai', detail: '' },
    ],
    loop: { enabled: true, killed: false, dailyCap: 30, chainCap: 3, today: 20, lastTickAt: null, nextAt: null, timerQuiet: false, last: null, stalled: [{}, {}], running: 'jobs:x' },
  } as unknown as ControlsState;

  it('seats by name and percent only — an account-looking label is never shown', () => {
    expect(seatName({ id: 'a', label: 'Max 계정' })).toBe('a');
    expect(seatName({ id: 'gpt', label: 'GPT' })).toBe('GPT');
    expect(seatName({ id: 'x9', label: 'someone@example.com' })).toBe('x9');
    const s = seatsOf(st, [{ id: 'a', label: 'A', weekly: 88, resetsAt: null }, { id: 'b', label: 'B', weekly: null, resetsAt: null }], NOW);
    expect(s.engines!.map((e) => e.line)).toEqual(['모든 계정 한도 근접', '한도, 11/30 02:07 재개 (1일 후)']);
    const shared = seatsOf({ ...st, engines: [...st.engines, { ...st.engines[1]!, id: 'hermes', label: 'Hermes' }] } as ControlsState, null, NOW);
    expect(shared.engines!.map((e) => `${e.label} ${e.line}`)).toEqual(['Claude 모든 계정 한도 근접', 'Codex·Hermes 한도, 11/30 02:07 재개 (1일 후)']);
    expect(s.use).toEqual([{ name: 'a', pct: 88 }, { name: 'b', pct: null }]);
    expect(seatsOf(null, [], NOW)).toEqual({ engines: null, use: null });
    expect(resumeText('2026-11-28T09:00:00Z', NOW)).toBe('한도');
  });

  it('the loop from controls, the org from its feed; either missing = null (shown as 데이터 없음)', () => {
    expect(loopOf(st, null)).toEqual({ loop: { on: true, today: 20, cap: 30, stalled: 2, running: true, nextAt: null }, org: null });
    expect(loopOf(null, { linked: false } as never).org).toBeNull();
    expect(loopOf(null, { linked: true, queue: { ready: 3, running: 1, done: 9, waitingQuota: 0 }, autopilot: { at: '', merged: 4, blocked: 0, fixJobs: 0 } } as never).org).toEqual({ ready: 3, running: 1, waitingQuota: 0, merged24h: 4 });
  });

  it('boardOf: counts are countsOf(tiles)', () => {
    const b = boardOf({ modes, st: null, limits: [], org: null, now: NOW });
    expect(b.counts).toEqual(countsOf(b.tiles));
  });
});
