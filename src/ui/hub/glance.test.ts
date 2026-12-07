import { describe, expect, it } from 'vitest';
import { autoDoneOf, tallyOf } from '../../shared/health-view';
import type { ApprovalItem, ControlsState, RunItem } from './controls/types';
import { cardJobOf, firstShareOf, flowOf, glanceHeadline, JUST_MOVED_MS, loopHealthOf, ownerDecisionsOf, resultsOf, STALL_MS, tgSyncOf, waitWordOf } from './glance';

const T = Date.parse('2026-11-15T05:00:00Z');
/** What the owner must never read (same as shared/consequence.test.ts): a path, a branch, a slug, a hash, a status code. */
const DEV_TEXT = /[/\\_`{}<>=]|\b[a-z0-9]+(?:-[a-z0-9]+)+\b|\b[0-9a-f]{7,}\b|\b(?:DONE|BLOCKED|pending|approved|undefined|null)\b|\w+\(\)/;
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const run = (o: Partial<RunItem>): RunItem => ({ id: 'jobs:x', root: 'jobs', name: 'x', path: '~/jobs/x', title: '작업', mode: 'msg', engine: 'claude', account: 'b', launchedByMsg: true, pids: [], alive: false, startedAt: iso(T - 90 * MIN), endedAt: iso(T - 60 * MIN), elapsedMs: 30 * MIN, status: 'DONE', statusKind: 'done', limitHit: false, hasReport: true, hasLog: true, locked: null, cwd: null, updatedAt: iso(T - 60 * MIN), ...o });
const appr = (o: Partial<ApprovalItem>): ApprovalItem => ({ id: 'a', from: 'bot', mode: 'msg', kind: 'generic', title: 'T', detail: '', links: [], createdAt: iso(T - 10 * MIN), locked: null, hook: false, ...o });
const ctl = (pending: ApprovalItem[]): ControlsState => ({ csrf: 'c', home: '/h', lockedLabel: 'L', lockedModes: [], bots: [], suggested: 'claude', modes: {}, engines: [], approvals: { pending, decided: [] } });

describe('한눈에 > 오너 결정 필요', () => {
  // the real inbox of 2026-11-15, cut down
  const pending = [
    appr({ id: 'login', title: 'Artist: Suno account, distributor, publish policy', humanTitle: 'AI 아티스트 곡 만들기·발행 계정 정하기', createdAt: iso(T - 1 * MIN) }),
    appr({ id: 'restart', title: 'restart listing-hedged-ddari.service', createdAt: iso(T - 2 * MIN) }),
    appr({ id: 'held', from: 'msg-autopilot', kind: 'pr-merge', title: '머지 승인 필요: fix/entry-cards-paperbook-1115', createdAt: iso(T - 3 * MIN) }),
    appr({ id: 'agentmerge', kind: 'pr-merge', title: 'Merge hitrun-20261115 (hitrun flag, default off)', createdAt: iso(T - 4 * MIN) }),
    appr({ id: 'nexus', title: 'NEXUS labels/watch/home row (merged 7 cards)', createdAt: iso(T - 5 * MIN) }),
    appr({ id: 'law', title: 'stable 법률 근거 원문 열람 + redlines 문서 갱신', createdAt: iso(T - 6 * MIN) }),
    appr({ id: 'shipping', title: 'Merge feat/y', kind: 'pr-merge', autopilot: '자동 머지', createdAt: iso(T - 7 * MIN) }),
    appr({ id: 'quant', mode: 'quant', title: 'Han live decisions', locked: 'mode quant', createdAt: iso(T - 8 * MIN) }),
    appr({ id: 'disk', title: 'Server disk cleanup (merged 2 cards)', createdAt: iso(T - 9 * MIN) }),
  ];

  it('lists only logins, real trading, keys, deletes, deploys and held merges; the rest is a number', () => {
    const d = ownerDecisionsOf(ctl(pending), { disk: true })!;
    expect(d.items.map((x) => [x.item.id, x.share])).toEqual([['login', '로그인'], ['restart', '배포'], ['held', '머지']]);
    expect(d.items.find((x) => x.item.id === 'held')!.branch).toBe('fix/entry-cards-paperbook-1115');
    expect(d.held.map((a) => a.id)).toEqual(['disk']);
    expect(d.locked.map((a) => a.id)).toEqual(['quant']);
    expect(d.auto.map((a) => a.item.id)).toEqual(['shipping']);
    expect(d.agents.map((a) => a.item.id)).toEqual(['agentmerge', 'nexus', 'law']);
    // every pending card is in exactly one bucket
    expect(d.items.length + d.held.length + d.locked.length + d.auto.length + d.agents.length + d.past.length).toBe(pending.length);
  });

  it('a card the server marked settled goes to 지난 일 with its reason, never also to 정하실 일; the rest say why they stay', () => {
    const settled = { by: 'later-work' as const, reason: '그 뒤 다른 작업이 이어서 다뤘어요 · 서울 IOC 수익 최적화' };
    const d = ownerDecisionsOf(ctl([...pending.slice(0, 2).map((a, i) => (i === 0 ? { ...a, settled } : a)), ...pending.slice(2)]), {})!;
    expect(d.past.map((x) => [x.item.id, x.reason])).toEqual([['login', settled.reason]]);
    expect(d.items.map((x) => x.item.id)).toEqual(['disk', 'restart', 'held']);
    expect(d.items.every((x) => x.why.length > 0 && !/[a-z_]{3,}/.test(x.why))).toBe(true);
    const line = glanceHeadline({ decide: d.items.length, first: firstShareOf(d.items), stalled: 0, results: 0, moving: 0 });
    expect(line).toContain(`정하실 일 ${d.items.length}건`);
  });

  it('the headline number is the length of the list under it', () => {
    const d = ownerDecisionsOf(ctl(pending), {})!;
    const line = glanceHeadline({ decide: d.items.length, first: firstShareOf(d.items), stalled: 0, results: 0, moving: 0 });
    expect(line).toBe(`정하실 일 ${d.items.length}건, 로그인 1건부터 보세요`);
    expect(d.items).toHaveLength(4);
  });

  it('the weightiest kind comes first and the headline points at it (실거래 before a deploy)', () => {
    const d = ownerDecisionsOf(ctl([
      appr({ id: 'dep', title: 'restart a.service', createdAt: iso(T - 1 * MIN) }),
      appr({ id: 'live1', title: '실거래 전환 승인', createdAt: iso(T - 2 * MIN) }),
      appr({ id: 'live2', title: 'go live: Han', createdAt: iso(T - 3 * MIN) }),
    ]), {})!;
    expect(d.items.map((x) => x.item.id)).toEqual(['live1', 'live2', 'dep']);
    expect(firstShareOf(d.items)).toEqual({ share: '실거래', n: 2 });
    expect(glanceHeadline({ decide: d.items.length, first: firstShareOf(d.items), stalled: 0, results: 0, moving: 0 })).toBe('정하실 일 3건, 실거래 2건부터 보세요');
    expect(glanceHeadline({ decide: 2, first: { share: '배포', n: 2 }, stalled: 0, results: 0, moving: 0 })).toBe('정하실 일 2건, 모두 배포 요청이에요');
  });

  it('a 머지 승인 필요 card from anyone but msg-autopilot is not a held branch', () => {
    const d = ownerDecisionsOf(ctl([appr({ id: 'x', from: 'some-bot', kind: 'pr-merge', title: '머지 승인 필요: fix/a' })]), {})!;
    expect(d.items).toEqual([]);
    expect(d.auto).toEqual([]);
    expect(d.agents.map((a) => a.item.id)).toEqual(['x']);
  });

  it('자동 처리 N건 is the list under it: the same rows, each with one line; 자동 승인 cards leave 정하실 일', () => {
    const d = ownerDecisionsOf(ctl([...pending, appr({ id: 'auto1', from: 'msg-autopilot', kind: 'pr-merge', title: '머지 승인 필요: fix/a', autoOk: '머지 (테스트·빌드 통과 후)' })]), { disk: true })!;
    expect(d.items.map((x) => x.item.id)).not.toContain('auto1');
    const a = d.auto.find((x) => x.item.id === 'auto1')!;
    expect(a.line).toBe('자동 승인 대기 · 머지 (테스트·빌드 통과 후)');
    // another agent's card is not MSG's own 자동 처리: listed apart, so the count is only what MSG does by itself
    expect(d.auto.find((x) => x.item.id === 'agentmerge')).toBeUndefined();
    expect(d.agents.find((x) => x.item.id === 'agentmerge')!.line).toBe('에이전트가 이어서 해요');
    expect(new Set(d.auto.map((x) => x.item.id)).size).toBe(d.auto.length);
    expect(d.items.length + d.held.length + d.locked.length + d.auto.length + d.agents.length + d.past.length).toBe(pending.length + 1);
  });

  it('a merge msg-autopilot ships is 자동 처리 with its line; one it holds (보류) waits on someone, so it is not', () => {
    const d = ownerDecisionsOf(ctl([
      appr({ id: 'ship', from: 'some-bot', kind: 'pr-merge', title: '머지 승인 필요: fix/a', autopilot: 'msg-autopilot: 자동 승인 — 테스트·빌드 후 머지' }),
      appr({ id: 'hold', from: 'some-bot', kind: 'pr-merge', title: '머지 승인 필요: fix/b', autopilot: 'msg-autopilot: 보류 — BRIEF "머지 금지"' }),
    ]), {})!;
    expect(d.auto.map((x) => [x.item.id, x.line])).toEqual([['ship', '자동 승인 — 테스트·빌드 후 머지']]);
    expect(d.agents.map((x) => x.item.id)).toEqual(['hold']);
  });

  it('자동 승인으로 끝낸 일 of the last 24h is listed once, under 자동 처리(24시간) — 「무엇 → 결과 · 시각」, same set as its number', () => {
    const dec = (id: string, by: string, ageH: number, result?: string, more: Record<string, unknown> = {}) => appr({ id, title: `카드 ${id}`, ...more, decision: { status: 'approved', by, at: iso(T - ageH * 3600_000), note: '', hook: 'none', ...(result ? { result } : {}) } });
    const decided = [
      dec('m1', 'msg-auto', 1, '끝남 · grok/scrap-q1113 을 로컬 main 에 머지했고 테스트 343개 통과 (6fa9889)', { kind: 'pr-merge', title: 'Merge grok/scrap-q1113 (r60) into main', humanTitle: '스크랩 영웅 스프라이트 머지' }),
      dec('t1', 'msg-auto', 2, '막힘 — 새는 곳에서 수리', { title: '잡 PATH 에 ~/.local/bin 추가', humanTitle: '잡 도구 두 개를 명령어로 쓸 수 있게 연결' }),
      dec('g1', 'msg-auto', 3, undefined, { title: 'r8 stable-donation copy' }),
      dec('m2', 'msg-auto', 30), dec('edge', 'msg-auto', 24.01), dec('o1', 'owner(hub)', 1),
    ];
    const st = { ...ctl(pending), approvals: { pending, decided } };
    const d = ownerDecisionsOf(st, {})!;
    expect(d.past.map((p) => p.item.id)).not.toContain('m1');
    expect(d.auto.map((x) => x.item.id)).not.toContain('m1');
    const rows = autoDoneOf(st, T);
    expect(rows.map((r) => [r.id, r.then, r.result])).toEqual([
      ['m1', '스크랩 영웅 스프라이트 머지를 승인하면 메인에 합쳐져요', '끝남'],
      ['t1', '잡 도구 두 개를 명령어로 쓸 수 있게 연결 → MSG가 대신 처리해요', '막힘'],
      ['g1', '이 요청 → MSG가 대신 처리해요', '진행 중'],
    ]);
    expect(rows).toHaveLength(tallyOf(st, T)!.auto24h);
    // the owner reads plain words only: no branch, hash, path or status code from the raw note/result
    for (const r of rows) expect(`${r.then} ${r.result}`).not.toMatch(DEV_TEXT);
    expect(autoDoneOf({ approvals: { pending: [], decided: [] } }, T)).toEqual([]);
  });

  it('no controls, no answer (never a guessed 0)', () => {
    expect(ownerDecisionsOf(null, {})).toBeNull();
  });

  it('보류 kept on the server leaves the list on every device', () => {
    const st = { ...ctl(pending), approvals: { pending, decided: [], held: { login: { at: iso(T), by: 'owner(telegram)' } } } };
    const d = ownerDecisionsOf(st, {})!;
    expect(d.items.map((x) => x.item.id)).not.toContain('login');
    expect(d.held.map((a) => a.id)).toContain('login');
  });
});

describe('한눈에 > 텔레와 같음', () => {
  const pending = [
    appr({ id: 'login', title: 'Artist: Suno account login', createdAt: iso(T - 1 * MIN) }),
    appr({ id: 'restart', title: 'restart listing-hedged-ddari.service', createdAt: iso(T - 2 * MIN) }),
    appr({ id: 'deploy2', title: 'restart b.service', createdAt: iso(T - 3 * MIN) }),
  ];
  const view = (o: object) => ({ on: true, buttons: false, decide: 3, same: 2, sameIds: ['login', 'restart'], issues: [], oldUnknown: 0, at: iso(T), ...o });

  it('the denominator is the 정하실 일 list itself, the same set as the headline', () => {
    const st = { ...ctl(pending), glance: { loop: null, tgSync: view({ issues: [{ id: 'deploy2', title: 'b', why: '아직 텔레로 보내지 못했어요. 다음 확인 때 보내요' }] }) } };
    const d = ownerDecisionsOf(st, {})!;
    const tg = tgSyncOf(st, d.items)!;
    expect(tg.total).toBe(d.items.length);
    expect(glanceHeadline({ decide: d.items.length, first: firstShareOf(d.items), stalled: 0, results: 0, moving: 0 })).toContain(`정하실 일 ${tg.total}건`);
    expect(tg).toMatchObject({ same: 2, total: 3, state: 'ok', reasons: [{ why: '아직 텔레로 보내지 못했어요. 다음 확인 때 보내요', n: 1 }] });
    expect(tg.same + tg.reasons.reduce((n, r) => n + r.n, 0)).toBe(tg.total);
  });

  it('보류 here takes the card out of both numbers at once', () => {
    const st = { ...ctl(pending), glance: { loop: null, tgSync: view({}) } };
    const d = ownerDecisionsOf(st, { restart: true })!;
    expect(tgSyncOf(st, d.items)).toMatchObject({ same: 1, total: 2 });
  });

  it('a pass that could not compare never reads as 같음; no mirror, no line', () => {
    const st = { ...ctl(pending), glance: { loop: null, tgSync: view({ failed: true }) } };
    expect(tgSyncOf(st, ownerDecisionsOf(st, {})!.items)).toMatchObject({ state: 'failed', same: 0 });
    expect(tgSyncOf(ctl(pending), [])).toBeNull();
  });
});

describe('한눈에 > 최근 24시간 결과', () => {
  it('finished runs of the last day, grouped by tab, newest first, a rerun shown once', () => {
    const g = resultsOf([
      run({ id: 'jobs:a', mode: 'video', title: '썸네일 문구', endedAt: iso(T - 30 * MIN) }),
      run({ id: 'jobs:a0', mode: 'video', title: '썸네일 문구', endedAt: iso(T - 300 * MIN) }),
      run({ id: 'jobs:b', mode: 'msg', title: '허브 문구', endedAt: iso(T - 60 * MIN), humanSummary: '문구를 고쳤어요' }),
      run({ id: 'jobs:c', mode: 'video', title: '업로드 예약', endedAt: iso(T - 90 * MIN), statusKind: 'partial', status: 'PARTIAL' }),
      run({ id: 'jobs:old', mode: 'msg', title: '어제 일', endedAt: iso(T - 25 * 60 * MIN) }),
      run({ id: 'jobs:blk', mode: 'msg', title: '막힌 일', statusKind: 'blocked', status: 'BLOCKED: x' }),
      run({ id: 'jobs:live', mode: 'msg', title: '하는 중', live: true, alive: true, statusKind: 'none', status: null }),
    ], T);
    expect(g.map((x) => [x.who, x.rows.map((r) => r.runId)])).toEqual([['영상 스튜디오', ['jobs:a', 'jobs:c']], ['MSG 터미널', ['jobs:b']]]);
    expect(g[1]!.rows[0]!.sub).toBe('문구를 고쳤어요');
    expect(g[0]!.rows[1]!.partial).toBe(true);
  });
});

describe('한눈에 > 진행 중 / 멈춤', () => {
  it('moving = live or still writing; 멈춤 = no change for 30 minutes (stop a quiet PID, rerun a job that died without a word)', () => {
    const f = flowOf([
      run({ id: 'jobs:live', title: '하는 중', live: true, alive: true, statusKind: 'none', status: null, movedAt: iso(T - 2 * MIN), pids: [{ pid: 11, alive: true, source: 'msg', file: 'msg-job.json', stoppable: true, why: null }] }),
      run({ id: 'jobs:quiet', title: '조용함', live: false, alive: true, stalled: 'quiet', statusKind: 'none', status: null, movedAt: iso(T - 45 * MIN), pids: [{ pid: 12, alive: true, source: 'msg', file: 'msg-job.json', stoppable: true, why: null }] }),
      run({ id: 'jobs:dead', title: '죽음', alive: false, statusKind: 'none', status: null, hasReport: false, movedAt: iso(T - STALL_MS - MIN) }),
      run({ id: 'jobs:fresh', title: '방금', alive: false, working: true, statusKind: 'none', status: null, hasReport: false, movedAt: iso(T - 5 * MIN) }),
      run({ id: 'jobs:lock', title: '잠김', alive: false, statusKind: 'none', status: null, hasReport: false, movedAt: iso(T - 40 * MIN), locked: 'mode trading' }),
      run({ id: 'jobs:done', title: '끝남' }),
      run({ id: 'wt:x', root: 'wt', title: '워크트리', alive: false, statusKind: 'none', status: null, movedAt: iso(T - 40 * MIN) }),
    ], T);
    expect(f.moving.map((r) => r.runId)).toEqual(['jobs:live', 'jobs:fresh']);
    expect(f.stalled.map((r) => [r.runId, r.act])).toEqual([['jobs:dead', 'rerun'], ['jobs:lock', null], ['jobs:quiet', 'stop']]);
    expect(f.stalled.find((r) => r.runId === 'jobs:quiet')!.pids).toEqual([12]);
  });
});

describe('한눈에 > 진행 줄 칩 (막힘 · 승인 기다림 · 방금 바뀜)', () => {
  // the live inbox of 2026-11-17: what a card's from / key look like next to the run ids (`jobs:<folder>`)
  it('a card names its job by `from` (msg-approve inside a job) or msg-autopilot\'s owner key — nothing else links', () => {
    expect(cardJobOf({ from: 'msg-xtip-20261116', key: 'msg-xtip-20261116-rows' })).toBe('msg-xtip-20261116');
    expect(cardJobOf({ from: 'han-daily-20261117', key: 'han-xrp-min-krw-5600' })).toBe('han-daily-20261117');
    expect(cardJobOf({ from: 'msg-autopilot', key: 'msg-autopilot:owner:jobs:20261117-2d' })).toBe('20261117-2d');
    // msg-autopilot's own goal / assign questions name no job
    expect(cardJobOf({ from: 'msg-autopilot', key: 'msg-autopilot:owner:goal:msg:2026-11-16' })).toBeNull();
    expect(cardJobOf({ from: 'msg-autopilot' })).toBeNull();
  });

  const live = (o: Partial<RunItem>) => run({ alive: false, working: true, statusKind: 'none', status: null, hasReport: false, ...o });
  const quietPid = { pid: 12, alive: true, source: 'msg' as const, file: 'msg-job.json', stoppable: true, why: null };
  const chips = (rs: RunItem[], asks: Pick<ApprovalItem, 'from' | 'key'>[] = []) => {
    const f = flowOf(rs, T, asks);
    return Object.fromEntries([...f.moving, ...f.stalled].map((r) => [r.runId, r.chip ?? null]));
  };

  it('승인 기다림 only for the job an open card names, matched on the job folder (a worktree of the same name is not it)', () => {
    const c = chips([
      live({ id: 'jobs:msg-xtip-20261116', name: 'msg-xtip-20261116', movedAt: iso(T - 20 * MIN) }),
      live({ id: 'jobs:20261117-2d', name: '20261117-2d', movedAt: iso(T - 2 * MIN) }),
      live({ id: 'jobs:other', name: 'other', movedAt: iso(T - 20 * MIN) }),
      live({ id: 'wt:msg-xtip-20261116', root: 'wt', name: 'msg-xtip-20261116', movedAt: iso(T - 20 * MIN) }),
    ], [{ from: 'msg-xtip-20261116', key: 'msg-xtip-20261116-rows' }, { from: 'msg-autopilot', key: 'msg-autopilot:owner:jobs:20261117-2d' }]);
    // the owner's card outranks a fresh log line
    expect(c).toEqual({ 'jobs:msg-xtip-20261116': '승인 기다림', 'jobs:20261117-2d': '승인 기다림', 'jobs:other': null, 'wt:msg-xtip-20261116': null });
  });

  it('내 답 기다리는 중: the row knows the card it stopped for (exact job match, the longest-waiting card) and how long', () => {
    const f = flowOf([
      live({ id: 'jobs:cheon-opt3-20261119', name: 'cheon-opt3-20261119', movedAt: iso(T - 3 * MIN) }),
      live({ id: 'jobs:cheon-opt3-20261119-b', name: 'cheon-opt3-20261119-b', movedAt: iso(T - 3 * MIN) }),
      live({ id: 'jobs:other', name: 'other', movedAt: iso(T - 20 * MIN) }),
    ], T, [
      { id: 'new', from: 'cheon-opt3-20261119', key: 'a', createdAt: iso(T - 5 * MIN) },
      { id: 'old', from: 'cheon-opt3-20261119', key: 'b', createdAt: iso(T - 42 * MIN) },
      // no id or time: still 승인 기다림, but nothing to open and no minutes made up
      { from: 'cheon-opt3-20261119-b', key: 'c' },
    ]);
    const by = Object.fromEntries(f.moving.map((r) => [r.runId, r]));
    expect(by['jobs:cheon-opt3-20261119']!.wait).toEqual({ cardId: 'old', since: iso(T - 42 * MIN) });
    expect(by['jobs:cheon-opt3-20261119-b']!.chip).toBe('승인 기다림');
    expect(by['jobs:cheon-opt3-20261119-b']!.wait).toBeNull();
    expect(by['jobs:other']!.wait).toBeNull();
    expect(waitWordOf(by['jobs:cheon-opt3-20261119']!.wait!, T)).toBe('내 답 기다리는 중 · 42분째');
    expect(waitWordOf({ cardId: 'x', since: iso(T - 150 * MIN) }, T)).toBe('내 답 기다리는 중 · 2시간째');
    expect(waitWordOf({ cardId: 'x', since: iso(T - 50 * 60 * MIN) }, T)).toBe('내 답 기다리는 중 · 2일째');
    expect(waitWordOf({ cardId: 'x', since: iso(T) }, T)).toBe('내 답 기다리는 중 · 0분째');
    expect(waitWordOf({ cardId: 'x', since: iso(T - 42 * MIN) }, T)).not.toMatch(DEV_TEXT);
  });

  it('막힘 = quiet after its log hit the usage limit; a job still writing after the limit line is not stuck', () => {
    const c = chips([
      run({ id: 'jobs:limit', name: 'limit', alive: true, stalled: 'quiet', statusKind: 'none', status: null, limitHit: true, movedAt: iso(T - 45 * MIN), pids: [quietPid] }),
      run({ id: 'jobs:quiet', name: 'quiet', alive: true, stalled: 'quiet', statusKind: 'none', status: null, movedAt: iso(T - 45 * MIN), pids: [quietPid] }),
      live({ id: 'jobs:goes-on', name: 'goes-on', limitHit: true, movedAt: iso(T - 10 * MIN) }),
    ]);
    expect(c).toEqual({ 'jobs:limit': '막힘', 'jobs:quiet': null, 'jobs:goes-on': null });
  });

  it('방금 바뀜 = the log moved in the last five minutes; older, or a clock ahead of now, is no chip', () => {
    const c = chips([
      live({ id: 'jobs:now', name: 'now', movedAt: iso(T - 1 * MIN) }),
      live({ id: 'jobs:edge', name: 'edge', movedAt: iso(T - JUST_MOVED_MS) }),
      live({ id: 'jobs:ten', name: 'ten', movedAt: iso(T - 10 * MIN) }),
    ]);
    expect(c).toEqual({ 'jobs:now': '방금 바뀜', 'jobs:edge': null, 'jobs:ten': null });
  });

  it('the folder name matches exactly: a card from `foo` is not `foo-2`, nor the other way round', () => {
    const c = chips([
      live({ id: 'jobs:foo-2', name: 'foo-2', movedAt: iso(T - 20 * MIN) }),
      live({ id: 'jobs:bar', name: 'bar', movedAt: iso(T - 20 * MIN) }),
    ], [{ from: 'foo' }, { from: 'bar-2' }, { from: 'msg-autopilot', key: 'msg-autopilot:owner:jobs:fo' }]);
    expect(c).toEqual({ 'jobs:foo-2': null, 'jobs:bar': null });
  });

  it('one chip per row, in this order: 막힘 > 승인 기다림 > 방금 바뀜', () => {
    const c = chips([
      run({ id: 'jobs:both', name: 'both', alive: true, stalled: 'quiet', statusKind: 'none', status: null, limitHit: true, movedAt: iso(T - 45 * MIN), pids: [quietPid] }),
      live({ id: 'jobs:asked', name: 'asked', movedAt: iso(T - 1 * MIN) }),
    ], [{ from: 'both' }, { from: 'asked' }]);
    expect(c).toEqual({ 'jobs:both': '막힘', 'jobs:asked': '승인 기다림' });
  });

  it('no card, no limit, no fresh line: no chip (never guessed)', () => {
    expect(flowOf([live({ id: 'jobs:a', name: 'a', movedAt: iso(T - 15 * MIN) })], T).moving[0]!.chip).toBeNull();
  });
});

describe('한눈에 > 루프 건강', () => {
  it('numbers are the lengths of the server lists', () => {
    expect(loopHealthOf({ merged: ['a', 'b'], blocked: [{ branch: 'c', why: 'x' }], held: [], released: ['d'] })).toEqual({ merged: 2, blocked: 1, held: 0, released: 1 });
    expect(loopHealthOf(null)).toBeNull();
  });
});
