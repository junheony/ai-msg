import { describe, expect, it } from 'vitest';
import type { HubGame, HubMode } from '../../shared/hub-types';
import { findDevText } from '../../shared/devtext';
import { ATTN_ORDER, ATTN_STATUS_WORD, attentionHeadline, attentionOf, leftLine, REPEAT_MIN, type AttnInput, type TerminalWait } from './attention';
import type { ApprovalItem, ControlsState, RunItem } from './controls/types';
import { goalsLine } from './controls/Goals';
import { digitFor, modeDef, serverModeId } from './modes';

/** Fake data only: no real session, card or run. */
const T = Date.parse('2026-11-21T05:00:00Z');
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const run = (o: Partial<RunItem>): RunItem => ({ id: 'jobs:x', root: 'jobs', name: 'x', path: '~/jobs/x', title: '작업', mode: 'msg', engine: 'claude', account: 'b', launchedByMsg: true, pids: [], alive: false, startedAt: iso(T - 90 * MIN), endedAt: iso(T - 60 * MIN), elapsedMs: 30 * MIN, status: 'DONE', statusKind: 'done', limitHit: false, hasReport: true, hasLog: true, locked: null, cwd: null, updatedAt: iso(T - 60 * MIN), ...o });
const appr = (o: Partial<ApprovalItem>): ApprovalItem => ({ id: 'a', from: 'bot', mode: 'msg', kind: 'generic', title: 'T', detail: '', links: [], createdAt: iso(T - 10 * MIN), locked: null, hook: false, ...o });
const ctl = (o: Partial<ControlsState> = {}): ControlsState => ({ csrf: 'c', home: '/h', lockedLabel: 'L', lockedModes: [], bots: [], suggested: 'claude', modes: {}, engines: [], approvals: { pending: [], decided: [] }, ...o });
const mode = (id: HubMode['id'], o: Partial<HubMode> = {}): HubMode => ({ id, name: id.toUpperCase(), state: 'ok', lastActivity: null, metrics: {}, alerts: [], links: [], sources: [], ...o } as HubMode);
const game = (o: Partial<HubGame> = {}): HubGame => ({ streak: 1, best: 1, last7: [], since: '2026-11-01', resolved: [], resolvedToday: 0, achievements: [], limits: [], ...o });
const loop = (stalled: { root: string; run: string; reason: string; at: string }[]) => ({ stalled } as unknown as NonNullable<ControlsState['loop']>);
const input = (o: Partial<AttnInput> = {}): AttnInput => ({ ctl: ctl(), runs: [], modes: [], game: game(), waits: [], held: {}, now: T, ...o });
const wait = (o: Partial<TerminalWait>): TerminalWait => ({ requestId: 'r1', sessionId: 's1', kind: 'permission', title: '블로그 글 고치기', ...o });

describe('확인 필요 · 터미널 승인·질문 대기', () => {
  it('one row per session with what it waits on, and the press opens that session', () => {
    const a = attentionOf(input({ waits: [wait({}), wait({ requestId: 'r2', kind: 'question' }), wait({ requestId: 'r3', sessionId: 's2', kind: 'question', title: '게임 레벨 정리' })] }));
    expect(a.byKind.ask.map((r) => [r.who, r.text, r.count, r.go])).toEqual([
      ['블로그 글 고치기', '승인 1건, 질문 1건에 답을 기다려요', 2, { to: 'session', sessionId: 's1' }],
      ['게임 레벨 정리', '질문에 답을 기다려요', 1, { to: 'session', sessionId: 's2' }],
    ]);
  });
  it('a card from a chat with no id yet opens the terminal; a missing name reads as plain words', () => {
    const a = attentionOf(input({ waits: [wait({ sessionId: null, title: null })] }));
    expect(a.byKind.ask).toHaveLength(1);
    expect(a.byKind.ask[0]!.who).toBe('이름 없는 대화');
    expect(a.byKind.ask[0]!.go).toEqual({ to: 'terminal' });
  });
});

describe('확인 필요 · 오너가 정할 카드', () => {
  const pending = [
    appr({ id: 'live', title: '실거래 전환 승인', createdAt: iso(T - 1 * MIN) }),
    appr({ id: 'key', title: '거래소 API 키 교체', createdAt: iso(T - 2 * MIN) }),
    appr({ id: 'login', title: '스토어 계정 로그인 필요', createdAt: iso(T - 3 * MIN) }),
    appr({ id: 'deploy', kind: 'deploy', title: '허브 배포', createdAt: iso(T - 4 * MIN) }),
    appr({ id: 'merge', from: 'msg-autopilot', kind: 'pr-merge', title: '머지 승인 필요: feat/needs-attention', createdAt: iso(T - 5 * MIN) }),
    // an agent carries these on, or they are decided elsewhere: never the owner's row
    appr({ id: 'agent', title: '블로그 초안 다듬기', createdAt: iso(T - 6 * MIN) }),
    appr({ id: 'locked', mode: 'quant', title: '실거래 결정', locked: 'mode quant' }),
    appr({ id: 'auto', title: '허브 배포', kind: 'deploy', autoOk: '안전한 변경' }),
    appr({ id: 'done', title: '스토어 로그인', settled: { by: 'later-work', reason: '이미 다른 작업이 처리' } } as Partial<ApprovalItem>),
    appr({ id: 'held', title: '지갑 키 확인' }),
  ];
  it('lists 실거래 · 키 · 로그인 · 배포 · 머지 with their kind, weightiest first; each opens its card', () => {
    const a = attentionOf(input({ ctl: ctl({ approvals: { pending, decided: [], held: { held: { at: iso(T), by: 'owner' } } } }) }));
    expect(a.byKind.owner.map((r) => [r.go, r.share])).toEqual([
      [{ to: 'card', approvalId: 'live' }, '실거래'],
      [{ to: 'card', approvalId: 'key' }, '키'],
      [{ to: 'card', approvalId: 'login' }, '로그인'],
      [{ to: 'card', approvalId: 'deploy' }, '배포'],
      [{ to: 'card', approvalId: 'merge' }, '머지'],
    ]);
  });
  it('a card tidied on the 개요 is not shown', () => {
    const a = attentionOf(input({ ctl: ctl({ approvals: { pending: pending.slice(0, 1), decided: [] }, cards: { recent: [], mutes: {}, tidied: { 'a:live': { at: iso(T) } } } as unknown as ControlsState['cards'] }) }));
    expect(a.byKind.owner).toEqual([]);
  });
});

describe('확인 필요 · 루프 막힘·3회 실패', () => {
  it('a chain the loop stopped (검증 미달 3회, 같은 실패 두 번) and a blocked run are listed, each opens its report', () => {
    const runs = [run({ id: 'jobs:b1', title: '영상 자막 맞추기', mode: 'video', status: 'BLOCKED: 자막 파일 없음', statusKind: 'blocked', endedAt: iso(T - 20 * MIN), updatedAt: iso(T - 20 * MIN) })];
    const st = ctl({ loop: loop([
      { root: 'c1', run: 'jobs:s1', reason: '검증 미달 3회 (마지막 60점) — 테스트 숫자 없음', at: iso(T - 30 * MIN) },
      { root: 'c2', run: 'jobs:s2', reason: '같은 실패 2회 — 빌드 실패', at: iso(T - 40 * MIN) },
    ]) });
    const a = attentionOf(input({ ctl: st, runs }));
    expect(a.byKind.stuck.map((r) => r.go)).toEqual(expect.arrayContaining([{ to: 'report', runId: 'jobs:b1' }, { to: 'report', runId: 'jobs:s1' }, { to: 'report', runId: 'jobs:s2' }]));
    expect(a.byKind.stuck).toHaveLength(3);
    expect(a.byKind.stuck.find((r) => r.go.to === 'report' && r.go.runId === 'jobs:s1')!.text).toContain('채점 기준 미달');
  });
});

describe('확인 필요 · 반복 알림은 한 줄로', () => {
  it('the same alert coming back is one row with how many times; under the bar it is not shown', () => {
    const g = game({ flaps: [
      { mode: 'ops', modeName: 'OPS · 펍덱', text: '프린터 응답 늦음', count: 4, lastAt: iso(T - 5 * MIN) },
      { mode: 'ops', modeName: 'OPS · 펍덱', text: '프린터 응답 늦음', count: 3, lastAt: iso(T - 50 * MIN) },
      { mode: 'game', modeName: '게임 스튜디오', text: '빌드 느림', count: REPEAT_MIN - 1, lastAt: iso(T - 5 * MIN) },
    ] });
    const a = attentionOf(input({ game: g }));
    expect(a.byKind.repeat).toHaveLength(1);
    expect(a.byKind.repeat[0]!).toMatchObject({ who: 'OPS · 펍덱', count: 7, go: { to: 'mode', mode: 'ops' }, since: iso(T - 5 * MIN) });
  });
});

describe('확인 필요 · 한도 소진·의도된 정지는 빼고', () => {
  const runs = [
    run({ id: 'jobs:lim', title: '블로그 글 쓰기', mode: 'blog', status: 'BLOCKED: 주간 한도', statusKind: 'blocked', limitHit: true, endedAt: iso(T - 10 * MIN) }),
    run({ id: 'jobs:paused', title: '영상 렌더', mode: 'video', status: 'BLOCKED: 렌더 실패', statusKind: 'blocked', endedAt: iso(T - 10 * MIN) }),
  ];
  const st = ctl({ loop: loop([{ root: 'c9', run: 'jobs:q', reason: '같은 실패 2회 — usage limit reached', at: iso(T - 5 * MIN) }]) });
  const modes = [mode('video', { paused: { since: iso(T - 60 * MIN), signal: '정지 파일' } })];
  const g = game({ limits: [{ id: 'b', label: '계정 B', weekly: 100, resetsAt: iso(T + 60 * MIN) } as HubGame['limits'][number]], flaps: [{ mode: 'video', modeName: '영상 스튜디오', text: '렌더 지연', count: 9, lastAt: iso(T) }] });
  it('a used-up limit, a paused mode (its run and its repeating alert) and a limit stall are not rows', () => {
    const a = attentionOf(input({ ctl: st, runs, modes, game: g }));
    expect(a.rows).toEqual([]);
    expect(attentionHeadline(a)).toBe('지금 정할 일 없음');
    expect(a.pausedNames).toEqual(['VIDEO']);
  });
  it('the same blocked run in a mode that is not paused is a row (the exclusion is the pause, not the run)', () => {
    const a = attentionOf(input({ ctl: st, runs, modes: [], game: g }));
    expect(a.byKind.stuck.map((r) => r.go)).toEqual([{ to: 'report', runId: 'jobs:paused' }]);
    expect(a.byKind.repeat).toHaveLength(1);
  });
});

describe('확인 필요 · 헤드라인과 목록', () => {
  const full = input({
    waits: [wait({})],
    ctl: ctl({ approvals: { pending: [appr({ id: 'k', title: '거래소 API 키 교체' })], decided: [] }, loop: loop([{ root: 'c1', run: 'jobs:s1', reason: '같은 실패 2회 — 빌드 실패', at: iso(T - 5 * MIN) }]) }),
    game: game({ flaps: [{ mode: 'ops', modeName: 'OPS · 펍덱', text: '프린터 응답 늦음', count: 5, lastAt: iso(T) }] }),
  });
  it('the headline count is the rows listed, every kind once, owner decisions first', () => {
    const a = attentionOf(full);
    expect(a.rows).toHaveLength(4);
    expect(attentionHeadline(a)).toBe(`지금 확인하실 일 ${a.rows.length}건`);
    expect(ATTN_ORDER.reduce((n, k) => n + a.byKind[k].length, 0)).toBe(a.rows.length);
    expect(a.rows.map((r) => r.kind)).toEqual(['owner', 'ask', 'stuck', 'repeat']);
    expect(new Set(a.rows.map((r) => r.key)).size).toBe(a.rows.length);
  });
  it('no row carries developer words (devtext)', () => {
    const lines = attentionOf(full).rows.flatMap((r) => [r.who, r.text, r.sub ?? '']);
    expect(lines.flatMap((l) => findDevText(l).map((h) => `${h.kind}: ${h.text} ← ${l}`))).toEqual([]);
  });
});

const cards = (o: { mutes?: Record<string, string>; tidied?: Record<string, unknown> }) => ({ recent: [], mutes: o.mutes ?? {}, tidied: o.tidied ?? {} }) as unknown as ControlsState['cards'];
const blocked = (id: string, o: Partial<RunItem> = {}) => run({ id, title: `작업 ${id}`, mode: 'blog', status: 'BLOCKED: 빌드 실패', statusKind: 'blocked', reason: '빌드 실패', endedAt: iso(T - 20 * MIN), updatedAt: iso(T - 20 * MIN), ...o });

describe('확인 필요 · 상태를 쉬운 말로 (b)', () => {
  it('each row carries a plain status word and a reason; a stop with nothing on record reads 확인 안 됨, never a guess', () => {
    const runs = [blocked('jobs:known'), blocked('jobs:bare', { status: 'BLOCKED', reason: null, humanSummary: null })];
    const st = ctl({ approvals: { pending: [appr({ id: 'k', title: '거래소 API 키 교체' })], decided: [] }, loop: loop([{ root: 'c1', run: 'jobs:s1', reason: '', at: iso(T - 5 * MIN) }]) });
    const a = attentionOf(input({ ctl: st, runs, waits: [wait({})] }));
    const by = (id: string) => a.rows.find((r) => r.go.to === 'report' && r.go.runId === id)!;
    expect(a.byKind.owner[0]!.status).toBe('waiting');
    expect(a.byKind.ask[0]!.status).toBe('waiting');
    expect(by('jobs:known').status).toBe('blocked');
    expect(by('jobs:known').sub).toContain('빌드 실패');
    expect(by('jobs:bare').status).toBe('unverified');
    expect(by('jobs:bare').sub).toContain('확인 안 됨');
    expect(by('jobs:s1').status).toBe('unverified');
    expect(ATTN_STATUS_WORD.unverified).toBe('확인 안 됨');
    // every row says why, in words a person reads
    for (const r of a.rows) expect(r.sub, r.key).toBeTruthy();
    expect(a.rows.flatMap((r) => [r.text, r.sub ?? '']).flatMap((l) => findDevText(l).map((h) => `${h.kind}: ${h.text} ← ${l}`))).toEqual([]);
  });
  it('무시함 (muted or tidied — still there) and 취소함 (a run stopped on purpose — gone) are counted apart, never as rows', () => {
    const runs = [blocked('jobs:muted'), blocked('jobs:tidy', { title: '작업 정리' }), blocked('jobs:cancel', { title: '작업 취소', status: 'BLOCKED: 오너가 취소함', reason: '오너가 취소함' }), blocked('jobs:abort', { title: '작업 중단', status: 'BLOCKED: cancelled by owner', reason: 'cancelled by owner' })];
    const st = ctl({ cards: cards({ mutes: { 'blocked:jobs:muted': iso(T + 60 * MIN) }, tidied: { 'blocked:jobs:tidy': { at: iso(T) } } }) });
    const a = attentionOf(input({ ctl: st, runs }));
    expect(a.rows).toEqual([]);
    expect(a.left).toMatchObject({ ignored: 2, cancelled: 2, limit: 0 });
    const line = leftLine(a.left)!;
    expect(line).toContain('무시함 2건');
    expect(line).toContain('취소함 2건');
    expect(line.indexOf('무시함')).not.toBe(line.indexOf('취소함'));
  });
  it('an expired mute is not 무시함 any more: the row is back', () => {
    const st = ctl({ cards: cards({ mutes: { 'blocked:jobs:m': iso(T - MIN) } }) });
    const a = attentionOf(input({ ctl: st, runs: [blocked('jobs:m')] }));
    expect(a.byKind.stuck).toHaveLength(1);
    expect(a.left.ignored).toBe(0);
  });
});

describe('확인 필요 · 의도된 멈춤과 예상 못 한 정지 (c)', () => {
  const modes = [
    mode('video', { state: 'idle', stateLabel: '보류', paused: { since: iso(T - 60 * MIN), signal: '오너 보류: 렌더 서버 교체 중' } }),
    mode('ops', { state: 'idle', stateLabel: '멈춤', paused: { since: iso(T - 30 * MIN), signal: '꺼짐 (오너 메모: 프린터 점검)' } }),
    mode('game', { name: '게임 스튜디오', state: 'down', alerts: [{ level: 'bad', text: '빌드 서버 응답 없음' }] }),
    mode('updown', { name: 'UPDOWN 봇', state: 'down', alerts: [] }),
    mode('nexus', { state: 'ok' }),
  ];
  it('a tab down with no stop from the owner is a row of its own; the tabs the owner stopped are not rows, only named', () => {
    const a = attentionOf(input({ modes }));
    expect(a.byKind.halt.map((r) => [r.who, r.status, r.go])).toEqual([
      ['게임 스튜디오', 'halted', { to: 'mode', mode: 'game' }],
      ['UPDOWN 봇', 'unverified', { to: 'mode', mode: 'updown' }],
    ]);
    expect(a.byKind.halt[0]!.sub).toContain('빌드 서버 응답 없음');
    expect(a.byKind.halt[1]!.sub).toContain('확인 안 됨');
    expect(a.rows.some((r) => r.go.to === 'mode' && (r.go.mode === 'video' || r.go.mode === 'ops'))).toBe(false);
    expect(a.left.paused).toEqual(['VIDEO', 'OPS']);
    expect(leftLine(a.left)).toContain('일부러 멈춘 2곳');
    // the two never share a section
    expect(a.byKind.stuck).toEqual([]);
    expect(a.rows.map((r) => r.kind)).toEqual(['halt', 'halt']);
  });
  it('an unexpected stop muted on the 개요 is 무시함, not a row; repeat alerts still fold to one line', () => {
    const st = ctl({ cards: cards({ mutes: { 'alert:game': iso(T + 60 * MIN) } }) });
    const g = game({ flaps: [{ mode: 'nexus', modeName: 'NEXUS', text: '응답 늦음', count: 3, lastAt: iso(T) }, { mode: 'nexus', modeName: 'NEXUS', text: '응답 늦음', count: 2, lastAt: iso(T - MIN) }] });
    const a = attentionOf(input({ ctl: st, modes, game: g }));
    expect(a.byKind.halt.map((r) => r.go)).toEqual([{ to: 'mode', mode: 'updown' }]);
    expect(a.left.ignored).toBe(1);
    expect(a.byKind.repeat).toHaveLength(1);
    expect(a.byKind.repeat[0]!.count).toBe(5);
  });
});

describe('확인 필요 · 한 가지 일은 한 줄 (d)', () => {
  it('a stopped run whose chat waits in the terminal is only the 터미널 row', () => {
    const runs = [blocked('jobs:b', { sessionId: 's1' })];
    const a = attentionOf(input({ runs, waits: [wait({ sessionId: 's1' })] }));
    expect(a.byKind.ask).toHaveLength(1);
    expect(a.byKind.stuck).toEqual([]);
    expect(a.rows).toHaveLength(1);
  });
  it('a card decided elsewhere (no longer pending) or held is not a row; the headline follows', () => {
    const pending = [appr({ id: 'k', title: '거래소 API 키 교체' }), appr({ id: 'l', title: '스토어 계정 로그인 필요' })];
    expect(attentionOf(input({ ctl: ctl({ approvals: { pending, decided: [] } }) })).rows).toHaveLength(2);
    const decided = attentionOf(input({ ctl: ctl({ approvals: { pending: pending.slice(1), decided: [{ ...pending[0]!, decision: { status: 'approved', by: 'owner', at: iso(T), note: '', hook: 'none' } }] } }) }));
    expect(decided.rows.map((r) => r.key)).toEqual(['owner:l']);
    const held = attentionOf(input({ ctl: ctl({ approvals: { pending, decided: [] } }), held: { l: true } }));
    expect(held.rows.map((r) => r.key)).toEqual(['owner:k']);
    expect(attentionHeadline(held)).toBe('지금 확인하실 일 1건');
  });
});

describe('확인 필요 · 레일 자리', () => {
  it('is a view of the 개요, not a working tab: no digit, no goal of its own, and an unknown key still falls back to the terminal', () => {
    expect(digitFor('attn')).toBeNull();
    expect(serverModeId('attn')).toBe('home');
    expect(modeDef('nope' as never).id).toBe('msg');
    // 목표 없음 counts working tabs only; 확인 필요 never shows up as a tab missing a goal
    const all = ['msg', 'nexus', 'trading', 'video', 'game', 'products', 'ops', 'updown', 'quant', 'yapping', 'blog', 'artist', 'stable', 'payback', 'stock', 'research', 'design'];
    expect(goalsLine(all.map((tab) => ({ tab, alerts: 0 }) as never))).toBe(`목표 ${all.length}개 탭`);
  });
});
