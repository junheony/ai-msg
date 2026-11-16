import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApprovals } from './approvals';
import type { EngineState } from './engines';
import type { JobsService, RunItem } from './jobs';
import { buildTimeline, createTabNext, dedupeRecs, goalTodos, parseRecs, ruleRecs } from './tabnext';

const eng = (): EngineState[] => [{ id: 'claude', label: 'Claude', available: true } as EngineState];

function fakeJobs(runs: RunItem[] = []) {
  const calls: Record<string, unknown>[] = [];
  const jobs = {
    create: async (o: Record<string, unknown>) => { calls.push(o); return { run: { id: `jobs:tab-${calls.length}`, title: 't', mode: o.mode } as unknown as RunItem, jobDir: '/tmp/x' }; },
    list: async () => runs,
  } as unknown as JobsService;
  return { jobs, calls };
}

describe('탭 다음 할 일', () => {
  let root: string;
  let home: string;
  let t = Date.parse('2026-11-10T14:00:00Z');
  beforeEach(async () => {
    t = Date.parse('2026-11-10T14:00:00Z');
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'tabnext-'));
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'tabnext-home-'));
    await fs.mkdir(path.join(home, 'wiki', 'goals'), { recursive: true });
    await fs.writeFile(path.join(home, 'wiki', 'goals', 'stable.md'), '# stable\n## 체크리스트\n- [x] 끝난 일\n- [ ] 법률 질문지 초안 쓰기\n- [ ] 브랜드 이름 오너가 정하기\n');
  });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); await fs.rm(home, { recursive: true, force: true }); });

  const make = (model: ((p: string) => Promise<string>) | null = null) => {
    const approvals = createApprovals({ root, now: () => new Date(t) });
    const { jobs, calls } = fakeJobs();
    const tabs = createTabNext({ root, home, jobs, approvals, engines: async () => eng(), modes: ['msg', 'video', 'quant', 'nexus'], model, now: () => t });
    return { tabs, calls, approvals };
  };

  it('reads open checklist items and marks owner ones', () => {
    const got = goalTodos('## 할 일\n- [ ] 코인 비교\n- [x] 끝\n- 회사 국가 오너 결정\n## 메모\n- 그냥 메모');
    expect(got).toEqual([{ text: '코인 비교', owner: false }, { text: '회사 국가 오너 결정', owner: true }]);
  });

  it('the same problem is one card, even when the numbers or the wording around it differ (NEXUS 김치프리미엄 스캔 멈춤)', () => {
    const r = ruleRecs('nexus', { alerts: [{ level: 'warn', text: '김치프리미엄 스캔 멈춤 · 5분 전' }, { level: 'warn', text: '김치프리미엄 스캔 멈춤 · 6분 전' }] } as never, []);
    expect(r).toHaveLength(1);
    const model = { id: 'model:x', title: "김치프리미엄 스캔 멈춤 · 5분 전 원인 찾아 고치기", why: '', eta: '40분', lane: 'go', from: 'model', brief: '- x' } as const;
    expect(dedupeRecs([model, ...r]).map((x) => x.id)).toEqual(['model:x']);
    expect(dedupeRecs([...r, { ...model, id: 'model:y', title: '전혀 다른 일 하나' }])).toHaveLength(2);
  });

  it('puts alerts before goal items', () => {
    const r = ruleRecs('video', { alerts: [{ level: 'warn', text: '3시간 갱신 없음' }] } as never, [{ text: '썸네일 개선', owner: false }]);
    expect(r.map((x) => x.from)).toEqual(['alert', 'goal']);
    expect(r[0]!.title).toContain('3시간 갱신 없음');
    expect(ruleRecs('stable', null, [{ text: '법인 국가 비교 — 후보 3곳의 `비용`', owner: false }])[0]!.title).toBe('법인 국가 비교');
  });

  it('parses model picks, drops ids in titles, forces owner lane on risky work', () => {
    const got = parseRecs('ok [{"id":"new:a","title":"jobs:abc 고치기","why":"x"},{"id":"new:b","title":"메인넷 배포하기","why":"y","todo":"- 배포"},{"id":"new:c","title":"G2 페이퍼 준비","why":"z"}]', []);
    expect(got.map((x) => x.title)).toEqual(['메인넷 배포하기', 'G2 페이퍼 준비']);
    expect(got[0]!.lane).toBe('owner');
    expect(got[1]!.lane).toBe('go');
  });

  it('builds a 7-day timeline with score changes and no ids', () => {
    const tl = buildTimeline('video', {
      decisions: [
        { ts: '2026-11-01T00:00:00Z', act: 'graded', goal: 'video', score: 10, why: 'old' },
        { ts: '2026-11-09T00:00:00Z', act: 'graded', goal: 'video', score: 60, why: '작업 채점 — 60점 통과 — 썸네일 좋아짐 jobs:abc' },
        { ts: '2026-11-10T00:00:00Z', act: 'graded', goal: 'video', score: 75, why: '자막 맞춤' },
        { ts: '2026-11-10T01:00:00Z', act: 'graded', goal: 'nexus', score: 99, why: '다른 탭' },
      ], verdicts: [], ticks: [],
    }, [], t);
    expect(tl.items).toHaveLength(2);
    expect(tl.score).toEqual({ last: 75, delta: 15, runs: 2 });
    expect(tl.items[1]!.text).not.toMatch(/jobs:|60점/);
    expect(tl.items[0]!.delta).toBe(15);
  });

  it('keeps a game goal-check (worker mode ops) out of the OPS timeline and in game', () => {
    const runs = [{ id: 'jobs:20261116-1-2-game', mode: 'ops', title: '수정 1/2 — 목표 점검: game', humanTitle: null }] as never;
    const decisions = [
      { ts: '2026-11-09T01:00:00Z', act: 'graded', run: 'jobs:20261116-1-2-game', score: 22, why: '미달' },
      { ts: '2026-11-09T02:00:00Z', act: 'sent-back', run: 'jobs:20261116-1-2-game', why: '돌려보냄 2/2' },
      { ts: '2026-11-09T03:00:00Z', act: 'launched', run: 'goal:game:20261109', goal: 'game' },
    ];
    const lines = { decisions, verdicts: [], ticks: [] };
    expect(buildTimeline('ops', lines, runs, t).items).toHaveLength(0);
    expect(buildTimeline('game', lines, runs, t).items.map((i) => i.kind).sort()).toEqual(['graded', 'launched', 'sent-back']);
  });

  it('builds the status line and the cards from one read of the facts', async () => {
    let n = 0;
    const approvals = createApprovals({ root, now: () => new Date(t) });
    const { jobs } = fakeJobs();
    const down = { state: 'down', stateLabel: null, lastActivity: null, alerts: [{ level: 'bad', text: '앱 DB 연결 끊김' }], metrics: {} };
    const up = { state: 'ok', stateLabel: null, lastActivity: null, alerts: [], metrics: {} };
    const tabs = createTabNext({ root, home, jobs, approvals, engines: async () => eng(), modes: ['msg', 'video', 'quant', 'nexus', 'updown'], facts: async () => (n++ % 2 === 0 ? down : up), model: null, now: () => t });
    const v = await tabs.view('updown');
    expect(v.now).toContain('장애');
    expect(v.recs.map((r) => r.title).join()).toContain('앱 DB 연결 끊김');
  });

  it('writes card titles in plain words: no file names, slugs or unit names', () => {
    const r = ruleRecs('game', { alerts: [{ level: 'warn', text: 'neon-apex-phone-check · 검증 후 소스 16개 변경 — 재검증 필요' }, { level: 'warn', text: 'kimchi_premium.timer 스캔 정체' }] } as never,
      [{ text: '발행 주소가 있는 곡의 조회수를 round.json 에 하루 한 번 모은다', owner: false }]);
    expect(r).toHaveLength(3);
    for (const x of r) expect(x.title).not.toMatch(/neon-apex|kimchi_premium|\.timer|round\.json/);
    expect(r[0]!.title).toContain('재검증 필요');
    expect(r[0]!.brief).toContain('neon-apex-phone-check');
  });

  it('keeps job-folder ids and repo paths out of the loop timeline', () => {
    const tl = buildTimeline('video', {
      decisions: [], verdicts: [],
      ticks: [{ ts: '2026-11-10T01:00:00Z', acts: [{ ok: true, item: 'jobs:x', act: '오너 몫 (승인함에 이미 있음)', result: '20261110T155527Z-golf-shorts-timeout-60-120-hydrate 를 기다림 · 자동 수리 안 보냄' }, { ok: true, item: 'jobs:x', act: '시작', result: 'BRIEF: 조회수 연구 (repo ~/golf-shorts-automation) 시작' }] }],
    }, [{ id: 'jobs:x', mode: 'video', title: 't' } as never], t);
    expect(tl.items.length).toBe(2);
    for (const it of tl.items) expect(it.text).not.toMatch(/\d{8}T\d{6}|golf-shorts|~\//);
  });

  it('shows rule recs for a page tab and runs one as an MSG job', async () => {
    const { tabs, calls } = make();
    const v = await tabs.view('stable');
    expect(v.recs.map((r) => r.title)).toEqual(['법률 질문지 초안 쓰기', '브랜드 이름 오너가 정하기']);
    const go = v.recs[0]!;
    const out = await tabs.act('stable', go.id, 'run');
    expect('run' in out && out.run?.id).toBe('jobs:tab-1');
    expect(calls[0]).toMatchObject({ mode: 'msg', engine: 'claude' });
    expect(String(calls[0]!.brief)).toContain('법률 질문지');
    expect((await tabs.view('stable')).acts.at(-1)).toMatchObject({ key: go.id, runId: 'jobs:tab-1' });
  });

  it('files owner recs and risky runs to 정하실 일 instead of starting', async () => {
    const { tabs, calls, approvals } = make();
    const v = await tabs.view('stable');
    const owner = v.recs.find((r) => r.lane === 'owner')!;
    const q = await tabs.act('stable', owner.id, 'run');
    expect('queued' in q && q.queued).toBeTruthy();
    t += 2000;
    const r = await tabs.run('video', { key: 'deploy', title: '프로덕션 배포', brief: '- 배포한다' });
    expect(r.queued).toBeTruthy();
    expect(calls).toHaveLength(0);
    expect((await approvals.list()).pending).toHaveLength(2);
  });

  it('holds and skips recs', async () => {
    const { tabs } = make();
    const [a, b] = (await tabs.view('stable')).recs;
    await tabs.act('stable', a!.id, 'hold');
    await tabs.act('stable', b!.id, 'other');
    expect((await tabs.view('stable')).recs).toHaveLength(0);
  });

  it('records a decision and starts the apply job', async () => {
    const { tabs, calls } = make();
    await tabs.decide('nexus', { key: 'net-profit', question: '순수익>0 추가?', choice: '그대로 둔다' });
    expect(calls).toHaveLength(0);
    const out = await tabs.decide('nexus', { key: 'net-profit', question: '순수익>0 추가?', choice: '추가한다', apply: '- 합격 기준에 순수익>0 을 넣는다' });
    expect(out.decision.runId).toBe('jobs:tab-1');
    expect(calls[0]).toMatchObject({ mode: 'nexus' });
    expect((await tabs.view('nexus')).decisions['net-profit']).toMatchObject({ choice: '추가한다', runId: 'jobs:tab-1' });
  });

  it('starts read-only QUANT research from a button; live orders, keys and deploys still wait for the owner; unknown tabs fail', async () => {
    const { tabs, calls, approvals } = make();
    expect((await tabs.view('quant')).locked).toBe(false);
    const out = await tabs.run('quant', { key: 'quant:job:ioc-bt', title: 'IOC 발사 규칙 백테스트', brief: '- 저장된 자료로 백테스트만 한다' });
    expect(out.run?.id).toBe('jobs:tab-1');
    expect(calls[0]).toMatchObject({ mode: 'quant', research: true });
    expect(String(calls[0]!.brief)).toContain('읽기 전용');
    await tabs.run('quant', { key: 'quant:live', title: 'G2 실거래 시작', brief: '- 실주문을 낸다' });
    expect(calls).toHaveLength(1);
    expect(JSON.stringify((await approvals.list()).pending)).toContain('G2 실거래');
    await expect(tabs.view('nope')).rejects.toMatchObject({ status: 400 });
  });

  it('uses the model picks once they arrive', async () => {
    const { tabs } = make(async () => '[{"id":"new:x","title":"새 추천","why":"이유","eta":"20분","lane":"go","todo":"- 하기"}]');
    expect((await tabs.view('stable')).by).toBe('rule');
    await new Promise((r) => setTimeout(r, 10));
    const v = await tabs.view('stable');
    expect(v.by).toBe('model');
    expect(v.recs[0]!.title).toBe('새 추천');
  });
});

describe('추천 캐시', () => {
  it('asks the model again only when the kind of problem changes, not when a count moves', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tabnext-c-'));
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'tabnext-ch-'));
    await fs.mkdir(path.join(home, 'wiki', 'goals'), { recursive: true });
    await fs.writeFile(path.join(home, 'wiki', 'goals', 'nexus.md'), '# nexus\n목표: 페이퍼 검증\n');
    let n = 3; let asked = 0;
    const tabs = createTabNext({ root, home, jobs: fakeJobs().jobs, approvals: createApprovals({ root }), engines: async () => eng(), modes: ['nexus'],
      facts: async () => ({ alerts: [{ level: 'warn', text: `유닛 실패 ${n}` }] } as never), model: async () => { asked++; return '[{"id":"new:a","title":"페이퍼 검증","why":"x"}]'; } });
    await tabs.view('nexus'); await new Promise((r) => setTimeout(r, 10));
    n = 5;
    const v = await tabs.view('nexus');
    expect(asked).toBe(1);
    expect(v.by).toBe('model');
    await fs.rm(root, { recursive: true, force: true }); await fs.rm(home, { recursive: true, force: true });
  });
});
