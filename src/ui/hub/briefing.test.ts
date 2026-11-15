import { describe, expect, it } from 'vitest';
import type { HubGame, HubMode } from '../../shared/hub-types';
import type { ApprovalItem, ControlsState, RunItem } from './controls/types';
import { DAY_MS, decideTally, decisionsOf, didOf, headlineOf, humanize, leaksOf, loopFixesOf, nowLine, markSeen, modeLabel, runMode, sinceLabel, sinceOf, standText, verbOf, VISIT_GAP_MS } from './briefing';

const T = Date.parse('2026-11-06T09:00:00Z');
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

const run = (o: Partial<RunItem>): RunItem => ({ id: 'jobs:x', root: 'jobs', name: 'x', path: '~/jobs/x', title: '작업', mode: 'msg', engine: 'claude', account: 'b', launchedByMsg: true, pids: [], alive: false, startedAt: iso(T - 90 * MIN), endedAt: iso(T - 60 * MIN), elapsedMs: 30 * MIN, status: 'DONE', statusKind: 'done', limitHit: false, hasReport: true, hasLog: true, locked: null, cwd: null, updatedAt: iso(T - 60 * MIN), ...o });
const mode = (o: Partial<HubMode>): HubMode => ({ id: 'ops', name: 'OPS', state: 'warn', lastActivity: null, metrics: {}, alerts: [], links: [], sources: [], ...o });
const appr = (o: Partial<ApprovalItem>): ApprovalItem => ({ id: 'a', from: 'shorts-bot', mode: 'video', kind: 'generic', title: '5화 업로드', detail: '', links: [], createdAt: iso(T - 10 * MIN), locked: null, hook: false, ...o });
const ctl = (o: Partial<ControlsState>): ControlsState => ({ csrf: 'c', home: '/h', lockedLabel: 'L', lockedModes: [], bots: [], suggested: 'claude', modes: {}, engines: [], approvals: { pending: [], decided: [] }, ...o });
const game = (o: Partial<HubGame>): HubGame => ({ streak: 0, best: 0, last7: [], since: '2026-11-01', resolved: [], resolvedToday: 0, achievements: [], limits: [], ...o });

describe('지난번', () => {
  it('a first visit reads the last 24 hours; a refresh within 30 minutes keeps the window; a later visit starts at the one before', () => {
    expect(sinceOf(null, T)).toEqual({ since: T - DAY_MS, first: true });
    const a = markSeen(null, T - 5 * 3600_000);
    const b = markSeen(a, T - 5 * 3600_000 + 5 * MIN); // a refresh
    expect(b).toBe(a);
    expect(sinceOf(b, T)).toEqual({ since: T - 5 * 3600_000, first: false });
    const c = markSeen(b, T);
    expect(sinceOf(c, T + VISIT_GAP_MS - MIN)).toEqual({ since: T - 5 * 3600_000, first: false });
    expect(sinceOf({ prev: null, last: T - 30 * DAY_MS }, T).since).toBe(T - 7 * DAY_MS);
    expect(sinceLabel(T - 5 * 3600_000, false, T)).toBe('지난번(5시간 전) 이후');
    expect(sinceLabel(T - DAY_MS, true, T)).toBe('최근 24시간');
  });
});

describe('humanize', () => {
  it.each([
    ['NEXUS 유닛 실패 4 (전체 15)', 'NEXUS', '자동 작업 15개 중 4개 실패'],
    ['v9pp-ex 실패 (exit-code) · 10-15 00:43', undefined, '「v9pp-ex」 실패'],
    ['로그 오류 3건 (24h): yb.sched: job ai_news failed: RuntimeError', undefined, '로그 오류 3건 (24시간)'],
    ['sprinkler-independent-activation · 오디오 게이트 차단', undefined, '오디오 게이트 차단'],
    ['메인 watch DOWN · service is not running', undefined, '메인 멈춤'],
    ['초안 14건 5일 이상 대기 · 최고 10-22 08:22', undefined, '초안 14건 5일 이상 대기'],
    ['Gemini 로그인 필요', undefined, 'Gemini 로그인 필요'],
    ['box snapshot stale >24h', undefined, '자료가 오래됨 (24시간 넘음)'],
  ])('%s', (text, m, want) => { expect(humanize(text, m)).toBe(want); });

  it('gives up (null) rather than show machine output', () => {
    expect(humanize('Traceback: KeyError foo_bar')).toBeNull();
    expect(humanize('job_runner')).toBeNull();
  });
});

describe('에이전트가 한 일', () => {
  it('tags each finished run by its own words, keeps the window, lists what is under way and what cleared', () => {
    expect(verbOf({ title: 'SNS 성과 수집 오류 원인 찾기', status: 'DONE' })).toBe('배움');
    expect(verbOf({ title: '개요 다시 짜기', status: 'VALIDATED' })).toBe('검증');
    expect(verbOf({ title: '5화 썸네일 두 안 만들기', status: 'DONE' })).toBe('보완');
    const d = didOf([
      run({ id: 'r1', title: 'nexus 스캔 정체 점검', mode: 'nexus' }),
      run({ id: 'r2', title: '썸네일 만들기', statusKind: 'partial', status: 'PARTIAL' }),
      run({ id: 'old', endedAt: iso(T - 2 * DAY_MS) }),
      run({ id: 'blk', statusKind: 'blocked', status: 'BLOCKED: limit' }),
      run({ id: 'live', alive: true, endedAt: null, title: '테스트 돌리기' }),
    ], game({ resolved: [{ mode: 'ops', modeName: 'OPS', text: '토너 부족', level: 'warn', since: iso(T - 5 * 3600_000), resolvedAt: iso(T - 3600_000), tookMs: 4 * 3600_000 }] }), T - DAY_MS, T);
    expect(d.done.map((x) => [x.runId, x.verb, x.partial])).toEqual([['r1', '배움', false], ['r2', '보완', true]]);
    expect(d.done[0]!.text).toBe('스캔 정체 점검'); // the row already says NEXUS
    expect(d.tally).toEqual({ 배움: 1, 보완: 1, 검증: 0 });
    expect(d.working.map((w) => w.text)).toEqual(['테스트 돌리기']);
    expect(d.cleared.map((c) => c.text)).toEqual(['토너 부족']);
  });
});

describe('시간이 새는 곳', () => {
  it('bad first, then the longest standing; a blocked run (not quota) and a flapping alert count', () => {
    const modes = [
      mode({ id: 'ops', name: 'OPS', alerts: [{ level: 'warn', text: '프린터 멈춤' }, { level: 'info', text: 'fyi' }] }),
      mode({ id: 'nexus', name: 'NEXUS', state: 'warn', alerts: [{ level: 'warn', text: '스캔 정체' }, { level: 'warn', text: '할 일 6건' }] }),
      mode({ id: 'quant', name: 'QUANT', alerts: [{ level: 'bad', text: '전략 실패' }] }),
    ];
    const g = game({ open: [{ mode: 'nexus', modeName: 'NEXUS', text: '할 일 9건', level: 'warn', since: iso(T - 4 * DAY_MS) }, { mode: 'ops', modeName: 'OPS', text: '프린터 멈춤', level: 'warn', since: iso(T - DAY_MS) }], flaps: [{ mode: 'nexus', modeName: 'NEXUS', text: '스캔 정체 · 5분 전', count: 2, lastAt: iso(T) }, { mode: 'nexus', modeName: 'NEXUS', text: '전략 스캔 정체', count: 2, lastAt: iso(T) }] });
    const c = ctl({ engines: [{ id: 'claude', label: 'Claude', available: false, limitedUntil: iso(T + 3600_000), reason: null, quota: 'anthropic', detail: '' }] });
    const leaks = leaksOf(modes, g, c, [run({ id: 'b', statusKind: 'blocked', status: 'BLOCKED: other', title: '긴 작업' }), run({ id: 'b-old', statusKind: 'blocked', endedAt: iso(T - 5 * DAY_MS) }), run({ id: 'b-lim', statusKind: 'blocked', status: 'BLOCKED: limit', title: '한도 작업', limitHit: true })], T);
    // engines-all-limited and quota-blocked runs are not leaks (limits chip only)
    expect(leaks.map((l) => l.key)).toEqual(['alert:quant', 'blocked:b', 'alert:nexus', 'alert:ops', 'flap:nexus']);
    const nexus = leaks.find((l) => l.key === 'alert:nexus')!;
    expect([nexus.text, nexus.more, standText(nexus.since, T)]).toEqual(['할 일 6건', 1, '4일째']);
    expect(leaks.find((l) => l.key === 'blocked:b')).toMatchObject({ text: '긴 작업', sub: '막혀서 멈췄어요' });
    expect(leaks.find((l) => l.key === 'alert:quant')!.since).toBeNull();
  });

  it('an exhausted weekly limit is not a leak or the headline — only the limits chip shows it', () => {
    const g = game({ limits: [
      { id: 'grok', label: 'Grok', weekly: 100, resetsAt: iso(T + DAY_MS) },
      { id: 'ok', label: 'Codex', weekly: 42, resetsAt: null },
    ] });
    const c = ctl({ engines: [
      { id: 'claude', label: 'Claude', available: false, limitedUntil: iso(T + DAY_MS), reason: null, quota: 'anthropic', detail: '' },
      { id: 'codex', label: 'Codex', available: false, limitedUntil: iso(T + 3600_000), reason: null, quota: 'openai', detail: '' },
    ] });
    const alone = leaksOf([], g, c, [run({ id: 'lim', statusKind: 'blocked', status: 'BLOCKED: limit', title: '조사', limitHit: true })], T);
    expect(alone.map((l) => l.key)).toEqual([]);
    expect(headlineOf({ decide: null, leaks: alone })).toBe('정하실 일도, 막힌 곳도 없어요');
    // near-cap (not exhausted) can still warn; exhausted Grok must not own the headline
    const near = game({ limits: [
      { id: 'grok', label: 'Grok', weekly: 100, resetsAt: iso(T + DAY_MS) },
      { id: 'claude', label: 'Claude', weekly: 97, resetsAt: iso(T + 2 * DAY_MS) },
    ] });
    const withNear = leaksOf([mode({ id: 'nexus', name: 'NEXUS', alerts: [] })], near, null, [], T);
    expect(withNear.map((l) => l.key)).toEqual(['limit:claude']);
    expect(headlineOf({ decide: null, leaks: withNear })).not.toMatch(/Grok/);
    expect(headlineOf({ decide: null, leaks: withNear })).toBe('Claude에서 시간이 가장 많이 새고 있어요');
  });
});

describe('BRIEF22: a paused mode and real names', () => {
  it('a flapping mode is one card named by its most frequent alert, "외 N종" for the rest', () => {
    const f = (text: string, count: number) => ({ mode: 'nexus' as const, modeName: 'NEXUS', text, count, lastAt: iso(T) });
    const g = game({ flaps: [f('donato_watcher 스캔 정체', 542), f('NEXUS 유닛 실패', 72), f('국내갭 자료 낡음', 6)] });
    const leak = leaksOf([mode({ id: 'nexus', name: 'NEXUS' })], g, ctl({}), [], T).find((l) => l.key === 'flap:nexus')!;
    expect(leak.text).toContain('외 2종');
    expect(leak.text).toContain('620번');
    expect(leak.text).not.toContain('국내갭');
  });

  it('a mode the owner paused is no leak and never the headline, even with its old 주의 and flaps on record', () => {
    const ops = mode({ id: 'ops', name: 'OPS · 펍덱', state: 'idle', stateLabel: '멈춤', paused: { since: iso(T - 22 * 3600_000), signal: '메인 유닛 꺼 둠' }, alerts: [{ level: 'info', text: '메인(서버) 멈춤 · 유닛 꺼 둠 (disabled)' }] });
    const stuck = { ...ops, alerts: [{ level: 'bad' as const, text: '메인(서버) 정지' }] };
    const g = game({ open: [{ mode: 'ops', modeName: 'OPS · 펍덱', text: '메인(서버) 정지', level: 'bad', since: iso(T - DAY_MS) }], flaps: [{ mode: 'ops', modeName: 'OPS · 펍덱', text: '하트비트', count: 9, lastAt: iso(T) }] });
    for (const m of [ops, stuck]) {
      const leaks = leaksOf([m, mode({ id: 'nexus', name: 'NEXUS', alerts: [{ level: 'warn', text: '스캔 정체' }] })], g, null, [], T);
      expect(leaks.map((l) => l.key)).toEqual(['alert:nexus']);
      expect(headlineOf({ decide: null, leaks })).not.toMatch(/OPS/);
    }
  });

  it('a run with no readable title keeps its job name; its mode is the one the name says, else no badge — never 기타 / 이름 없는 작업', () => {
    const runs = [
      run({ id: 'a', name: 'birb-deep-20261106', title: 'birb-deep-20261106', mode: null, endedAt: iso(T - 10 * MIN) }),
      run({ id: 'b', name: 'updown-analysis', title: 'updown-analysis', mode: null, endedAt: iso(T - 20 * MIN) }),
    ];
    const did = didOf(runs, null, T - DAY_MS, T);
    expect(did.done.map((d) => [d.who, d.text])).toEqual([['', 'birb deep'], ['UPDOWN', 'updown analysis']]);
    expect(runMode({ mode: null, name: 'ops-three-20261104', title: '' })).toBe('ops');
    expect(runMode({ mode: null, name: 'crime-reverse-20261106', title: '' })).toBeNull();
    expect(modeLabel(null)).toBe('');
    expect(modeLabel('nope')).toBe('');
  });

  it('an alert humanize cannot read is shown in its plain words, not a stand-in', () => {
    const leaks = leaksOf([mode({ id: 'quant', name: 'QUANT', alerts: [{ level: 'warn', text: 'ab' }] })], null, null, [], T);
    expect(leaks[0]!.text).toBe('ab');
  });
});

describe('정하실 일', () => {
  it('newest first, every open owner request listed, held, locked and merges set apart; a hook is weighty', () => {
    const c = ctl({ approvals: { decided: [], pending: [
      appr({ id: 'a1', createdAt: iso(T - 50 * MIN) }), appr({ id: 'a2', kind: 'pr-merge', createdAt: iso(T - 40 * MIN) }), appr({ id: 'a3', hook: true, createdAt: iso(T - 30 * MIN) }),
      appr({ id: 'a4', createdAt: iso(T - 20 * MIN) }), appr({ id: 'a5', createdAt: iso(T - 10 * MIN) }), appr({ id: 'q', mode: 'quant', locked: 'mode quant' }),
    ] } });
    const d = decisionsOf(c, { a1: true }, T)!;
    expect(d.items.map((x) => [x.item.id, x.weighty, x.who])).toEqual([['a5', false, '영상 스튜디오'], ['a4', false, '영상 스튜디오'], ['a3', true, '영상 스튜디오']]);
    expect(d.merges.map((x) => x.id)).toEqual(['a2']);
    expect(d.held.map((x) => x.id)).toEqual(['a1']);
    expect(d.locked.map((x) => x.id)).toEqual(['q']);
    expect(decisionsOf(null, {})).toBeNull();
  });

  it('an owner request stays listed whatever its age; a merge asked as 합치기 or merge- is not the owner\'s (owner, 2026-11-11)', () => {
    const c = ctl({ approvals: { decided: [], pending: [
      appr({ id: 'gh-login', createdAt: iso(T - 49 * 60 * MIN) }), appr({ id: 'day', createdAt: iso(T - 23 * 60 * MIN) }),
      appr({ id: '20261109-merge-feat-sdk', createdAt: iso(T - 30 * MIN) }), appr({ id: 'tabs', title: '상품 탭 작업 합치기 대기', createdAt: iso(T - 20 * MIN) }),
      appr({ id: 'x-feat-approved-resume-main', title: '자동 재개 반영', createdAt: iso(T - 15 * MIN) }),
      appr({ id: 'stuck', title: '터미널 끊김', detail: '막힌 이유 (보고 그대로): 병합·배포 승인 대기; 나머지는 미완료', createdAt: iso(T - 12 * MIN) }),
      appr({ id: 'sdk-login', title: 'SDK 배포용 깃허브 로그인', detail: '배포 승인과 무관한 로그인', createdAt: iso(T - 11 * MIN) }),
    ] } });
    const d = decisionsOf(c, {}, T)!;
    expect(d.items.map((x) => x.item.id)).toEqual(['sdk-login', 'day', 'gh-login']);
    expect(d.merges.map((x) => x.id)).toEqual(['stuck', 'x-feat-approved-resume-main', 'tabs', '20261109-merge-feat-sdk']);
    expect(decisionsOf(c, {}, T + 2 * 60 * MIN)!.items.map((x) => x.item.id)).toEqual(['sdk-login', 'day', 'gh-login']);
  });

  it('the sentence on top follows the priority', () => {
    expect(headlineOf({ decide: 2, leaks: [] })).toBe('정하실 일 2건만 보시면 돼요');
    expect(headlineOf({ decide: 0, leaks: [{ key: 'k', kind: 'alert', tone: 'bad', mode: 'quant', who: 'QUANT', text: 'x', more: 0, since: null }] })).toBe('QUANT에서 시간이 가장 많이 새고 있어요');
    expect(headlineOf({ decide: null, leaks: [] })).toBe('정하실 일도, 막힌 곳도 없어요');
  });
});

describe('humanize — dated asides', () => {
  it('drops a whole KST stamp instead of leaving "(2026- KST"', () => {
    expect(humanize('MSG 전면 개편 · 리드 브리프 (2026-11-08 23:45 KST, 오너 요청 t298u)')).not.toMatch(/2026-|KST|\(\s|\(,/);
    expect(humanize("MSG '블로그 자동화' 탭 추가 (2026-11-08 오너 요청, 네이버 블로그 자동 운영봇 경유)")).toMatch(/\(오너 요청/);
  });
});

describe('humanize — job brief titles', () => {
  it('never leaves a bracket the "label:" cut opened, and drops the BRIEF label', () => {
    expect(humanize('BRIEF — ROT SIGNAL visual overhaul (milestone 1: LOCAL QA build only)')).toBeNull();
    expect(humanize('BRIEF: 홈 화면 정리 (1단계: 미리보기만)')).toBe('홈 화면 정리');
  });
});

describe('그록봇 jobs and the loop on the overview', () => {
  it('a grok job reads 그록봇 (its folder is agent text); a fresh log without REPORT is under way; BLOCKED says why; a loop stall is a leak', () => {
    const g = game({});
    const runs = [
      run({ id: 'jobs:g1', name: '20261106-nexus', source: 'grok', launchedByMsg: false, title: 'NEXUS 조사' }),
      run({ id: 'jobs:g2', name: '20261106-wip', source: 'grok', launchedByMsg: false, status: null, statusKind: 'none', hasReport: false, endedAt: null, working: true, title: '쇼츠 점검' }),
      run({ id: 'jobs:g3', name: '20261106-blk', source: 'grok', launchedByMsg: false, status: 'BLOCKED: 키 권한 없음', statusKind: 'blocked', reason: '키 권한 없음', title: '배포 준비' }),
      run({ id: 'act:grok:x', root: 'act', name: 'grok', source: 'activity', bot: 'grok-nexus', hasReport: false, title: '봇 메모' }),
    ];
    const d = didOf(runs, g, T - DAY_MS, T);
    const g1 = d.done.find((x) => x.runId === 'jobs:g1')!;
    expect(g1.src).toBe('그록봇');
    expect(g1.canNext).toBe(true);
    expect(d.done.find((x) => x.runId === 'act:grok:x')).toMatchObject({ src: 'grok nexus', canNext: false });
    expect(d.working.map((w) => w.src)).toEqual(['그록봇']);
    const c = ctl({ loop: { enabled: true, killed: false, dailyCap: 6, chainCap: 3, today: 2, lastTickAt: iso(T - 5 * MIN), nextAt: iso(T + 5 * MIN), timerQuiet: false, last: null, running: null, stalled: [{ root: 'jobs:r', run: 'jobs:g3', reason: 'timeout after 31s', at: iso(T - 10 * MIN) }] } });
    const leaks = leaksOf([], g, c, runs, T);
    const blk = leaks.find((l) => l.key === 'blocked:jobs:g3')!;
    expect(blk).toMatchObject({ text: '배포 준비', sub: '막힌 이유: 키 권한 없음', src: '그록봇', canNext: true });
    const stall = leaks.find((l) => l.kind === 'stall')!;
    // the row names what stopped (the stalled run's own title), not just 자가 개선 루프
    expect(stall.who).toBe('배포 준비');
    expect(stall.text).toContain('같은 실패가 두 번');
  });
});

describe('자가 개선 루프 멈춤: 같은 이유는 한 줄, 줄마다 무엇이 멈췄는지 (owner, 2026-11-15)', () => {
  const loopOf = (stalled: { root: string; run: string; reason: string; at: string }[]) => ctl({ loop: { enabled: true, killed: false, dailyCap: 6, chainCap: 3, today: 2, lastTickAt: iso(T), nextAt: null, timerQuiet: false, last: null, running: null, stalled } });
  const S = (tab: string, day: string, score: number, ago: number, why = '테스트 evidence 끝줄 불일치') => ({ root: `goal:${tab}:${day}`, run: `jobs:x-${tab}`, reason: `검증 미달 3회 (마지막 ${score}점) — ${why}`, at: iso(T - ago * HOUR) });
  const HOUR = 3_600_000;
  const four = [S('yapping', '2026-11-05', 22, 30), S('video', '2026-11-05', 60, 18), S('game', '2026-11-06', 42, 7), S('ops', '2026-11-06', 38, 6)];

  it('four stalls with the same reason are one row with 4건, each chain by name with its score and since', () => {
    const leaks = leaksOf([], null, loopOf([...four, S('blog', '2026-11-05', 38, 20, 'guard 수치가 하루 지난 값')]), [], T);
    const stalls = leaks.filter((l) => l.kind === 'stall');
    expect(stalls).toHaveLength(2);
    const g = stalls.find((l) => l.group)!;
    expect(g.group!.map((x) => [x.name, x.score])).toEqual([['X · Telegram 목표 점검 · 11/5', 22], ['영상 목표 점검 · 11/5', 60], ['게임 목표 점검 · 11/6', 42], ['OPS 목표 점검 · 11/6', 38]]);
    expect(g.text).toBe('4건이 같은 이유로 채점 기준 미달로 멈춤');
    expect(g.sub).toBe('채점 이유: 보고한 테스트 결과가 실제 실행 결과와 달라요');
    expect(g.since).toBe(four[0]!.at);
    expect(g.regrade).toBe(true);
    // the lone one keeps its own row, named
    const one = stalls.find((l) => !l.group)!;
    expect(one).toMatchObject({ key: 'stall:goal:blog:2026-11-05', who: '블로그 목표 점검 · 11/5', text: '채점 기준 미달로 멈춤 (마지막 38점)' });
    // no id, no path, no job slug on any of it
    for (const l of stalls) for (const t of [l.who, l.text, l.sub ?? '', ...(l.group ?? []).map((x) => x.name)]) expect(t).not.toMatch(/goal:|jobs:|~\/|\d{8}/);
  });

  it('the count on top is the rows below: 새는 곳 N곳 = rows, and the group counts as one place (boss:count-mismatch)', () => {
    const leaks = leaksOf([], null, loopOf(four), [], T);
    expect(leaks).toHaveLength(1);
    expect(nowLine({ modes: [], leaks, decide: null })).toContain('새는 곳 1곳');
    expect(leaks[0]!.group).toHaveLength(4);
  });

  it('a chain the owner muted or tidied leaves the group; a group of one is a plain row', () => {
    const c = loopOf(four.slice(0, 2));
    c.cards = { acts: [], mutes: { 'stall:goal:yapping:2026-11-05': iso(T + DAY_MS) }, tidied: {} } as never;
    const leaks = leaksOf([], null, c, [], T);
    expect(leaks).toHaveLength(1);
    expect(leaks[0]).toMatchObject({ key: 'stall:goal:video:2026-11-05', who: '영상 목표 점검 · 11/5' });
    expect(leaks[0]!.group).toBeUndefined();
  });
});

describe('msg-autopilot marks', () => {
  it('keeps runs the autopilot took off 새는 곳 and its merges off 정하실 일', () => {
    const leaks = leaksOf([], null, null, [run({ id: 'a', statusKind: 'blocked', status: 'BLOCKED: x', title: '가', autopilot: { note: '대신함', hide: true } }), run({ id: 'b', statusKind: 'blocked', status: 'BLOCKED: y', title: '나' })], T);
    expect(leaks.map((l) => l.runId)).toEqual(['b']);
    const ap = (id: string, o: Partial<ApprovalItem> = {}): ApprovalItem => ({ id, from: 'boss', mode: 'msg', kind: 'generic', title: id, detail: '', links: [], createdAt: iso(T), locked: null, hook: false, ...o } as ApprovalItem);
    const d = decisionsOf(ctl({ approvals: { pending: [ap('owner'), ap('merge', { autopilot: '자동 머지' })], decided: [] } }), {}, T);
    expect(d!.items.map((i) => i.item.id)).toEqual(['owner']);
  });
});

describe('헤드라인 숫자 = 정하실 일 칸 (boss:count-mismatch)', () => {
  it('pending 14 with nothing open: the sentence never says "정하실 일은 없고" without naming what is still waiting', () => {
    const pending = [
      ...Array.from({ length: 6 }, (_, i) => appr({ id: `old${i}`, kind: 'pr-merge', createdAt: iso(T - (30 + i) * 60 * MIN) })),
      ...Array.from({ length: 4 }, (_, i) => appr({ id: `held${i}`, createdAt: iso(T - (10 + i) * MIN) })),
      appr({ id: 'q1', mode: 'quant', locked: 'mode quant' }), appr({ id: 'q2', mode: 'quant', locked: 'mode quant' }),
      appr({ id: 'ap1', autopilot: '자동 머지' }), appr({ id: 'ap2', autopilot: '자동 머지' }),
    ];
    const d = decisionsOf(ctl({ approvals: { pending, decided: [] } }), { held0: true, held1: true, held2: true, held3: true }, T)!;
    const t = decideTally(d)!;
    expect(t).toEqual({ open: 0, merges: 6, held: 4, locked: 2 });
    // every pending request is in exactly one place: the card's lists or the bot's own (autopilot)
    expect(t.open + t.merges + t.held + t.locked + 2).toBe(pending.length);
    const line = headlineOf({ decide: t.open, leaks: [], ...t });
    expect(line).not.toBe('정하실 일도, 막힌 곳도 없어요');
    expect(line).toBe('새로 정하실 일은 없고, 보류한 일 4건 · 다른 곳에서 정하는 일 2건이 승인함에 따로 있어요');
  });

  it('the number in the sentence is the number of cards in the list', () => {
    const c = ctl({ approvals: { decided: [], pending: [appr({ id: 'a' }), appr({ id: 'b' }), appr({ id: 'c' })] } });
    const d = decisionsOf(c, { b: true }, T)!;
    const t = decideTally(d)!;
    expect(headlineOf({ decide: t.open, leaks: [], ...t })).toBe(`정하실 일 ${d.items.length}건만 보시면 돼요`);
    expect(decideTally(null)).toBeNull();
  });
});

describe('개요 정리 (owner, 2026-11-11)', () => {
  it('a 새는 곳 row waiting on an open owner decision leaves the list; 지금 상태 reads the same leaks and the same count', () => {
    const modes = [mode({ id: 'video', name: '영상 스튜디오', alerts: [{ level: 'warn', text: '내일 예약 없음' }] }), mode({ id: 'nexus', name: 'NEXUS', alerts: [{ level: 'bad', text: '유닛 실패 6' }] }),
      mode({ id: 'updown', name: 'UPDOWN', state: 'idle', paused: { since: null, signal: '오너 보류' } })];
    const c = ctl({ waits: [{ key: 'alert:video', why: '유튜브 로그인 대기', approval: 'yt' }], approvals: { decided: [], pending: [appr({ id: 'yt' }), appr({ id: 'm', kind: 'pr-merge' })] } });
    const leaks = leaksOf(modes, null, c, [], T);
    expect(leaks.map((l) => l.key)).toEqual(['alert:nexus']);
    const t = decideTally(decisionsOf(c, {}, T))!;
    const line = nowLine({ modes, leaks, decide: t.open });
    expect(line).toBe(`2곳 정상 · 보류 1곳 · 새는 곳 ${leaks.length}곳 · 정하실 일 ${t.open}건`);
    expect(headlineOf({ decide: t.open, leaks, ...t })).toBe(`정하실 일 ${t.open}건만 보시면 돼요`);
  });

  it('오늘 루프가 고친 일: MSG-launched runs done today (KST) that say they went in, newest first, three at most', () => {
    const at = (h: number) => iso(T - h * 60 * MIN);
    const went = '고쳐서 반영했어요';
    const runs = [
      run({ id: 'a', title: '깜빡임 고치기', endedAt: at(1), humanSummary: went }),
      run({ id: 'b', title: '합치기 대기', endedAt: at(2), humanSummary: '고쳤지만 머지 승인을 기다려요' }),
      run({ id: 'b2', title: '머지 준비', endedAt: at(2), humanSummary: '머지 준비를 마쳤고, 머지와 배포는 자동 운영이 맡아요' }),
      run({ id: 'b3', title: '고쳐 둠', endedAt: at(2), humanSummary: '고치고 커밋했어요' }),
      run({ id: 'c', title: '손으로 한 일', endedAt: at(3), launchedByMsg: false, humanSummary: went }),
      run({ id: 'd', title: '테스트 고치기', endedAt: at(4), humanSummary: 'main 에 머지했고 재시작까지 마쳤어요' }),
      run({ id: 'e', title: '어제 일', endedAt: at(20), humanSummary: went }),
      run({ id: 'f', title: '막힘', endedAt: at(1), statusKind: 'blocked', status: 'BLOCKED: x', humanSummary: went }),
      run({ id: 'g', title: '깜빡임 고치기', endedAt: at(5), humanSummary: went }),
    ];
    expect(loopFixesOf(runs, T).map((f) => f.runId)).toEqual(['a', 'd']);
    expect(loopFixesOf(null, T)).toEqual([]);
  });
});
