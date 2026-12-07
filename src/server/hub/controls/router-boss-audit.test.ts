import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseRoute } from './approvals';
import {
  checkAnswers, checksSection, createBoss, deadRunEvidence, judgeCheck, lessonEvidence, mergeEvidence, repeats, reportEvidence,
  RULES_HEAD, withRules, workTreeOf, type BossCheck, type Evidence,
} from './boss';
import type { RunItem } from './jobs';
import { risksOf } from './next';
import { createRouter, focusText, judgeShape, launchFor, mergeJudge, parseJudge, parseRegistry, quotaFromDeck, routeLine, routeRules } from './router';
import { auditItems, parseShow, parseSpan, PROTECTED_UNIT, type AuditFacts } from './usageAudit';

const REG = [
  '| 프로젝트 | 그록봇 | MSG 세션 | 작업 폴더 | 상태 | 메모 |',
  '|---|---|---|---|---|---|',
  '| MSG 허브 / Agentic Harness | Ai-MSG | Agentic Harness · 3640bba1 | ~/ai-msg, ~/ai-msg-* | 운영 | |',
  '| 아비트라지 NEXUS | NEXUS봇 | 없음 | ~/arbitrage-nexus | 운영 | |',
  '| 게임 (Brawl, Neon Apex 등) | (미확인) | 없음 | ~/games, ~/jobs/brawl-* | 개발 | |',
].join('\n');
const REGISTRY = parseRegistry(REG);

/* ───────── router ───────── */

describe('router: registry', () => {
  it('reads project, bot, session id and folders; unknown bots are null', () => {
    expect(REGISTRY.map((r) => r.project)).toEqual(['MSG 허브 / Agentic Harness', '아비트라지 NEXUS', '게임 (Brawl, Neon Apex 등)']);
    expect(REGISTRY[0]).toMatchObject({ bot: 'Ai-MSG', sessionId: '3640bba1' });
    expect(REGISTRY[0]!.folders).toContain('~/ai-msg');
    expect(REGISTRY[2]!.bot).toBeNull();
  });
});

describe('router: rules', () => {
  it('the folder it runs in picks the project; design goes to Opus, a brief that names Fable to Fable (Opus when Fable is full)', () => {
    const v = routeRules({ title: '개요 화면 레이아웃 재디자인', text: '390 모바일 화면에서 카드 겹침', cwd: '~/ai-msg-ring' }, REGISTRY);
    expect(v).toMatchObject({ project: 'MSG 허브 / Agentic Harness', bot: 'Ai-MSG', kind: 'design', engine: 'opus', by: 'rules' });
    expect(routeRules({ title: '개요 화면 레이아웃 재디자인', text: '-m fable', cwd: '~/ai-msg-ring' }, REGISTRY).engine).toBe('fable');
    expect(routeRules({ title: '개요 화면 레이아웃 재디자인', text: '-m fable', cwd: '~/ai-msg-ring' }, REGISTRY, { fableFull: true }).engine).toBe('opus');
  });
  it('research is urgency 1 on Opus; an outage is 3; a blocked run is 3', () => {
    const r = routeRules({ title: 'NEXUS 지갑 비율 출처 조사', text: '읽기 전용 감사. 카드 숫자를 재계산해 맞는지 비교' }, REGISTRY);
    expect(r).toMatchObject({ project: '아비트라지 NEXUS', kind: 'research', urgency: 1, engine: 'opus' });
    expect(routeRules({ title: '허브 장애: 500 에러', text: '' }, REGISTRY).urgency).toBe(3);
    expect(routeRules({ title: '로그 정리', text: '', statusKind: 'blocked' }, REGISTRY).urgency).toBe(3);
  });
  it('every kind goes to Opus unless the brief names a model on its own line; a full Claude week or a Codex title goes to Codex; never Grok', () => {
    expect(routeRules({ title: 'jobs.ts 리팩터 (여러 파일)', text: '구현과 테스트' }, REGISTRY).engine).toBe('opus');
    expect(routeRules({ title: '로그 정리', text: '운영 점검' }, REGISTRY).engine).toBe('opus');
    expect(routeRules({ title: 'jobs.ts 리팩터 (여러 파일)', text: '구현과 테스트' }, REGISTRY, { fableFull: true }).engine).toBe('opus');
    expect(routeRules({ title: 'jobs.ts 리팩터', text: '구현과 테스트\n- 모델: opus' }, REGISTRY).engine).toBe('opus');
    // a mention inside a sentence is not a pick
    expect(routeRules({ title: '모델 등급', text: 'Fable 은 브리프에 -m fable 명시한 것만' }, REGISTRY).engine).toBe('opus');
    expect(routeRules({ title: '버그 수정', text: '' }, REGISTRY, { claudeWeeklyMinPct: 90 }).engine).toBe('codex');
    expect(routeRules({ title: 'Codex 로 교차 리뷰', text: '' }, REGISTRY).engine).toBe('codex');
    expect(routeRules({ title: 'Codex 로 교차 리뷰', text: '' }, REGISTRY, { codexLimited: true }).engine).not.toBe('codex');
  });
  it('fence lines do not pick the kind, the urgency or the risks', () => {
    const brief = '목표: 버튼 문구 구현과 테스트.\n금지: 삭제, push, 키 교체, 방치된 프로세스 kill\nSTATUS: DONE|BLOCKED';
    expect(focusText(brief)).not.toMatch(/금지|STATUS/);
    const v = routeRules({ title: '버튼 문구', text: brief, cwd: '~/ai-msg-x' }, REGISTRY);
    expect(v.urgency).toBe(2);
    // the fence line names nothing to ask for (a trading word in it still flags trading — guard.ts is broad on purpose)
    expect(v.risk.reasons.filter((r) => r !== 'trading')).toEqual([]);
  });
  it('risks needing the owner come through, and the line says so', () => {
    const v = routeRules({ title: '머지 후 재시작', text: '테스트 통과하면 main 에 머지 후 systemctl --user restart ai-msg.service. push·삭제 금지.' }, REGISTRY);
    expect(v.risk.reasons).toEqual(['merge', 'restart']);
    expect(routeLine(v)).toContain('승인 필요: 머지·서비스 재시작');
  });
  it('an unknown project is null with low confidence', () => {
    const v = routeRules({ title: '아무거나', text: '' }, REGISTRY);
    expect(v.project).toBeNull();
    expect(v.confidence).toBeLessThan(0.6);
  });
  it('launches: Claude with its model, or Codex', () => {
    expect(launchFor('opus')).toEqual({ engine: 'claude', model: 'opus' });
    expect(launchFor('codex')).toEqual({ engine: 'codex' });
  });
  it('quota from the usage-deck snapshot', () => {
    const q = quotaFromDeck({ providers: { claude: { cards: [
      { status: 'ok', rows: [{ label: 'Weekly', used: 20, cap: 100 }, { label: 'Fable', used: 100, cap: 100 }] },
      { status: 'ok', rows: [{ label: 'Weekly', used: 60, cap: 100 }, { label: 'Fable', used: 100, cap: 100 }] },
    ] }, codex: { cards: [{ rows: [{ label: 'Weekly', used: 1, cap: 100 }] }] } } });
    expect(q).toMatchObject({ claudeWeeklyMinPct: 20, fableFull: true, codexLimited: false });
  });
});

describe('router: the cheap model', () => {
  it('parses only valid fields; never grok; unknown project dropped', () => {
    const j = parseJudge('blah {"project":"아비트라지 NEXUS","urgency":3,"kind":"ops","engine":"grok","risks":["deploy","bogus"],"why":"장애"} x', REGISTRY);
    expect(j).toEqual({ project: '아비트라지 NEXUS', urgency: 3, kind: 'ops', risks: ['deploy'], why: '장애' });
    expect(parseJudge('no json', REGISTRY)).toEqual({});
    expect(parseJudge('{"project":"없는 프로젝트"}', REGISTRY)).toEqual({});
  });
  it('a model can add risks but never remove them', () => {
    const base = routeRules({ title: '머지', text: 'main 에 머지' }, REGISTRY);
    const m = mergeJudge(base, { risks: [], kind: 'code' }, REGISTRY, 'sonnet');
    expect(m.risk.reasons).toContain('merge');
    expect(mergeJudge(base, { risks: ['trading'] }, REGISTRY, 'hermes').risk.reasons).toEqual(['merge', 'trading']);
  });
  it('asks the model only when unsure, once per text, and logs every verdict', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'router-'));
    let calls = 0;
    const r = createRouter({ home: root, root, registry: async () => REG, judge: { by: 'sonnet', run: async () => { calls++; return '{"project":"아비트라지 NEXUS","kind":"research","why":"지갑 분석"}'; } } });
    const sure = await r.route({ title: '레이아웃 재디자인 화면', text: '모바일 화면 카드 레이아웃', cwd: '~/ai-msg-x' });
    expect(sure.by).toBe('rules');
    expect(calls).toBe(0);
    const unsure = await r.route({ title: '이거 봐줘', text: '' });
    expect(unsure).toMatchObject({ by: 'sonnet', project: '아비트라지 NEXUS', kind: 'research' });
    await r.route({ title: '이거 봐줘', text: '' });
    expect(calls).toBe(1);
    const log = (await fs.readFile(r.paths.verdicts, 'utf8')).trim().split('\n');
    expect(log).toHaveLength(3);
  });
  it('a judge may say who really answered (the local box) and the verdict carries it', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'router-'));
    const r = createRouter({ home: root, root, registry: async () => REG, judge: { by: 'haiku', run: async () => ({ text: '{"project":"아비트라지 NEXUS","kind":"research","urgency":2,"why":"지갑 분석"}', by: 'local' as const }) } });
    expect(await r.route({ title: '이거 봐줘', text: '' })).toMatchObject({ by: 'local', kind: 'research' });
  });
  it('judgeShape: only a JSON object with a known kind, an urgency and a why is usable', () => {
    expect(judgeShape('{"kind":"code","urgency":2,"why":"버그"}')).toBe(true);
    expect(judgeShape('네, 결과는 {"kind":"code","urgency":3,"why":"x"} 입니다')).toBe(true);
    expect(judgeShape('{"kind":"magic","urgency":2,"why":"x"}')).toBe(false);
    expect(judgeShape('{"kind":"code","urgency":7,"why":"x"}')).toBe(false);
    expect(judgeShape('no json')).toBe(false);
  });
  it('a model error keeps the rules verdict', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'router-'));
    const r = createRouter({ home: root, root, registry: async () => REG, judge: { by: 'sonnet', run: async () => { throw new Error('timeout'); } } });
    expect((await r.route({ title: '이거 봐줘', text: '' })).by).toBe('rules');
  });
});

describe('approvals: route', () => {
  it('keeps a valid verdict and drops a malformed one', () => {
    const v = routeRules({ title: '버그 수정', text: '' }, REGISTRY);
    expect(parseRoute(v)).toEqual(v);
    expect(parseRoute({ ...v, engine: 'grok' })).toBeUndefined();
    expect(parseRoute('x')).toBeUndefined();
  });
});

describe('risks', () => {
  it('reads asks per clause and keys as their own risk', () => {
    expect(risksOf('통과하면 main 에 머지 후 재시작. push·삭제 금지.')).toEqual(['merge', 'restart']);
    expect(risksOf('Read-only. No engine restart, no deploy, no keys.')).toEqual([]);
    expect(risksOf('금지: 시크릿 출력, 삭제, push')).toEqual([]);
    expect(risksOf('API 키 교체')).toContain('key');
  });
});

/* ───────── boss ───────── */

const ev = (pattern: string, source: string, at: string, text = pattern): Evidence => ({ pattern, rule: 'd', source, at, text: `${text} ${source}` });

describe('boss: evidence', () => {
  it('reads only review sections, once per pattern per report', () => {
    const md = '# REPORT\n## 구현\n카드 겹침 없앰 기능\n## Anti-slop review\n- 390 에서 긴 이름이 옆 칸과 겹침 → 줄바꿈\n- 또 겹침\n- 같은 목록 중복\n```\n겹침\n```';
    const e = reportEvidence('~/jobs/a/REPORT.md', '2026-11-08T00:00:00Z', md);
    expect(e.map((x) => x.pattern).sort()).toEqual(['dup-content', 'overlap']);
  });
  it('owner lessons and rejections: known patterns by id, the rest grouped by what was said', () => {
    const e = lessonEvidence(
      [{ ts: '2026-11-08T00:00:00Z', kind: 'manual', ref: 'manual', title: '머지 안 된 채 방치하지 말 것', note: '' }],
      [{ id: 'a1', title: '타이머 추가', from: 'msg-loop', decision: { status: 'rejected', at: '2026-11-08T01:00:00Z', note: '중복' } } as never],
    );
    expect(e[0]).toMatchObject({ pattern: 'unmerged-done', rule: 'a' });
    expect(e[1]).toMatchObject({ pattern: 'dup-content' });
  });
  it('(a): DONE then waiting past N hours, dated when it became overdue; merged but not restarted', () => {
    const f = { run: 'jobs:t', path: '~/jobs/t', worktree: '~/ai-msg-t', branch: 'feat/t', doneAt: '2026-11-08T21:54:00Z', mergedAt: '2026-11-09T05:41:00Z' };
    const e = mergeEvidence(f, Date.parse('2026-11-09T12:00:00Z'), 4)!;
    expect(e.text).toContain('7.8시간 방치');
    expect(e.at).toBe('2026-11-09T05:41:00.000Z');
    const open = mergeEvidence({ ...f, mergedAt: null }, Date.parse('2026-11-09T12:00:00Z'), 4)!;
    expect(open.at).toBe('2026-11-09T01:54:00.000Z');
    expect(mergeEvidence({ ...f, mergedAt: null }, Date.parse('2026-11-08T23:00:00Z'), 4)).toBeNull();
    const fast = { ...f, mergedAt: '2026-11-08T22:30:00Z', restartedAt: '2026-11-08T22:00:00Z' };
    expect(mergeEvidence(fast, Date.parse('2026-11-09T12:00:00Z'), 4)!.source).toBe('~/jobs/t#restart');
    expect(mergeEvidence({ ...fast, restartedAt: '2026-11-08T23:00:00Z' }, Date.parse('2026-11-09T12:00:00Z'), 4)).toBeNull();
  });
  it('(c): alive but not live and stalled', () => {
    const r = { name: 'x', path: '~/jobs/x', alive: true, live: false, stalled: 'reported', status: 'DONE', pids: [{ pid: 7, alive: true }], updatedAt: '2026-11-08T00:00:00Z' } as unknown as RunItem;
    expect(deadRunEvidence(r)?.text).toContain('PID 7');
    expect(deadRunEvidence({ ...r, live: true })).toBeNull();
  });
  it('repeats: two separate jobs; two files of one job count once', () => {
    const list = [ev('overlap', '~/jobs/a/REPORT.md', '1'), ev('overlap', '~/jobs/a/AUDIT.md', '2'), ev('dup-content', '~/jobs/a/REPORT.md', '1'), ev('dup-content', '~/jobs/b/REPORT.md', '3')];
    const r = repeats(list);
    expect(r.map((x) => x.pattern)).toEqual(['dup-content']);
    expect(r[0]).toMatchObject({ count: 2, first: '1', last: '3' });
  });
  it('finds the worktree a brief names', () => {
    expect(workTreeOf('작업: 워크트리 ~/ai-msg-boss (feat/x)')).toBe('~/ai-msg-boss');
  });
  it('keeps a nested worktree path whole (~/jobs/fix-game-bottleneck/wt was read as ~/jobs, so autopilot never shipped it)', () => {
    expect(workTreeOf('- 파일: verify.ts (워크트리 ~/jobs/fix-game-bottleneck/wt).')).toBe('~/jobs/fix-game-bottleneck/wt');
    expect(workTreeOf('워크트리: `~/jobs/fix-game-bottleneck/wt/`, 브랜치 org/fix-game-bottleneck')).toBe('~/jobs/fix-game-bottleneck/wt');
    expect(workTreeOf('워크트리 ~/ai-msg-boss. 다음 줄')).toBe('~/ai-msg-boss');
    expect(workTreeOf('워크트리 ~/jobs/a/wt 에서 고쳤다')).toBe('~/jobs/a/wt');
  });
});

describe('boss: rules and checks', () => {
  const rep = repeats([ev('overlap', '~/jobs/a/R.md', '2026-11-01'), ev('overlap', '~/jobs/b/R.md', '2026-11-02')]);
  it('adds a section once; the same scan again adds nothing', () => {
    const a = withRules('# 규칙\n본문', rep, '2026-11-09');
    expect(a.added).toEqual(['overlap']);
    expect(a.text).toContain(RULES_HEAD);
    expect(a.text).toContain('<!-- boss:overlap -->');
    expect(withRules(a.text, rep, '2026-11-10')).toEqual({ text: a.text, added: [] });
  });
  it('appends inside the existing section, before the next heading', () => {
    const t = `${RULES_HEAD}\n- old\n## 다른 섹션\n끝`;
    const out = withRules(t, rep, '2026-11-09').text;
    expect(out.indexOf('boss:overlap')).toBeLessThan(out.indexOf('## 다른 섹션'));
  });
  const check: BossCheck = { id: 'overlap-20261109', pattern: 'overlap', label: 'l', fix: 'f', createdAt: '2026-11-09T00:00:00Z', status: 'open', checkedAt: null, note: '' };
  it('the brief section asks for an answer line, which reads back', () => {
    expect(checksSection([check])).toContain('`overlap-20261109`');
    expect(checksSection([{ ...check, status: 'fixed' }])).toBe('');
    expect(checkAnswers('보스 체크: overlap-20261109 — 해결 — 줄바꿈').get('overlap-20261109')).toBe('fixed');
    expect(checkAnswers('보스 체크: `x-1` — 해당 없음').get('x-1')).toBe('na');
  });
  it('recurred when seen again, fixed when a later report says so or two runs pass', () => {
    const now = '2026-11-10T00:00:00Z';
    expect(judgeCheck(check, [ev('overlap', 's', '2026-11-09T05:00:00Z')], [], now).status).toBe('recurred');
    expect(judgeCheck(check, [], [{ at: '2026-11-09T05:00:00Z', answers: new Map([['overlap-20261109', 'fixed' as const]]) }], now).status).toBe('fixed');
    const two = [{ at: '2026-11-09T05:00:00Z', answers: new Map() }, { at: '2026-11-09T06:00:00Z', answers: new Map() }];
    expect(judgeCheck(check, [], two, now).status).toBe('fixed');
    expect(judgeCheck(check, [], two.slice(0, 1), now).status).toBe('open');
  });
});

describe('boss: scan', () => {
  it('backs up and writes rules, opens checks, files one approval per overdue branch, and a dry scan writes nothing', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'boss-'));
    const root = path.join(home, '.msg');
    const rules = path.join(home, 'CLAUDE.md');
    await fs.writeFile(rules, '# 규칙\n');
    const job = (n: string) => path.join(home, 'jobs', n);
    for (const n of ['a', 'b']) {
      await fs.mkdir(job(n), { recursive: true });
      await fs.writeFile(path.join(job(n), 'REPORT.md'), `# R ${n}\n## 오너 지적\n- ${n} 화면에서 긴 이름이 겹침\n\nSTATUS: DONE`);
    }
    const run = (n: string) => ({ id: `jobs:${n}`, root: 'jobs', name: n, path: `~/jobs/${n}`, statusKind: 'done', hasReport: true, endedAt: '2026-11-08T21:00:00Z', alive: false, pids: [], cwd: `~/wt-${n}`, updatedAt: '2026-11-08T21:00:00Z' }) as unknown as RunItem;
    const filed: string[] = [];
    const boss = createBoss({
      home, root, now: () => Date.parse('2026-11-09T12:00:00Z'), ruleFiles: [rules],
      runs: async () => [run('a'), run('b')], lessons: async () => [],
      approvals: { list: async () => ({ pending: [], decided: [] }), request: async (o) => { filed.push(o.title); return `ap${filed.length}`; } },
      mergeFact: async (dir) => ({ branch: `feat/${path.basename(dir)}`, mergedAt: null, repo: path.join(home, 'repo') }),
      startedAt: async () => null,
    });
    const dry = await boss.scan({ dry: true });
    expect(dry.repeats.map((r) => r.pattern).sort()).toEqual(['overlap', 'unmerged-done']);
    expect(await fs.readFile(rules, 'utf8')).toBe('# 규칙\n');
    expect(filed).toEqual([]);

    const s = await boss.scan();
    expect(s.rulesAdded.sort()).toEqual(['overlap', 'unmerged-done']);
    expect(await fs.readFile(rules, 'utf8')).toContain('<!-- boss:overlap -->');
    expect((await fs.readdir(home)).some((f) => f.startsWith('CLAUDE.md.bak-boss-'))).toBe(true);
    expect(s.checks.map((c) => c.status)).toEqual(['open', 'open']);
    expect(filed).toHaveLength(2);
    expect(await boss.checksSection()).toContain('보스 체크');
    // again: no duplicate rules, checks or approvals
    const again = await boss.scan();
    expect(again.rulesAdded).toEqual([]);
    expect(again.checks).toHaveLength(2);
    expect(filed).toHaveLength(2);

    const w = await boss.weekly(again, { wikiDir: path.join(home, 'wiki') });
    expect(await fs.readFile(w.file, 'utf8')).toContain('feat/wt-a');
    expect((await boss.headline())?.line).toBe(w.line);
  });
});

/* ───────── usage audit ───────── */

const NOW = Date.parse('2026-11-09T12:00:00Z');
const facts = (o: Partial<AuditFacts> = {}): AuditFacts => ({
  now: NOW, seats: [], codexWeeklyPct: null, codexOut: 0, hermesSessions7d: 0, timers: [], failed: [], sessions: [], runs: [], listens: [], worktrees: [], ...o,
});
const timer = (name: string, o: Partial<AuditFacts['timers'][number]> = {}) => ({ timer: `${name}.timer`, service: `${name}.service`, everySec: 60, calendar: false, result: 'success', exitStatus: 0, cpuSec: 1, exec: `/usr/bin/python3 /x/${name}.py`, execMissing: false, lastAt: null, ...o });

describe('usage audit', () => {
  it('parses systemd spans and show blocks', () => {
    expect(parseSpan('5min 30s')).toBe(330);
    expect(parseSpan('1d')).toBe(86400);
    expect(parseSpan('x')).toBeNull();
    expect(parseShow('Id=a.timer\nResult=success\n\nId=b.service\nResult=exit-code\n')).toEqual([{ Id: 'a.timer', Result: 'success' }, { Id: 'b.service', Result: 'exit-code' }]);
  });
  it('protected units and ports are always kept, never stop or delete', () => {
    expect(PROTECTED_UNIT.test('cblabx-tg.timer')).toBe(true);
    const items = auditItems(facts({
      timers: [timer('cblabx-poll', { result: 'exit-code', exitStatus: 1 }), timer('trading-status-x', { execMissing: true }), timer('hermes-gw', { result: 'exit-code' })],
      failed: [{ unit: 'go-live-status.service', desc: 'x' }],
      listens: [{ pid: 1, port: 8771, cmd: 'node', cwd: '/home/u/jobs/x', rssMb: 900 }],
    }));
    expect(items.filter((i) => i.verdict === '정지' || i.verdict === '삭제')).toEqual([]);
    expect(items.every((i) => i.protected)).toBe(true);
  });
  it('proposes: failing / missing-script timers stop, busy 1-min timers shrink, duplicates shrink', () => {
    const items = auditItems(facts({ timers: [
      timer('a', { result: 'exit-code', exitStatus: 2 }), timer('b', { execMissing: true }), timer('c', { cpuSec: 2 }), timer('ok', { cpuSec: 0.1 }),
      timer('d1', { exec: '/bin/x same', everySec: 3600 }), timer('d2', { exec: '/bin/x same', everySec: 3600 }),
    ] }));
    const by = (n: string) => items.find((i) => i.name === n);
    expect(by('a.timer')?.verdict).toBe('정지');
    expect(by('b.timer')?.verdict).toBe('정지');
    expect(by('c.timer')).toMatchObject({ verdict: '축소' });
    expect(by('ok.timer')).toBeUndefined();
    expect(items.find((i) => i.area === '중복')?.name).toBe('d1.timer, d2.timer');
  });
  it('a result=success with a declared exit code is not a failure', () => {
    expect(auditItems(facts({ timers: [timer('q', { exitStatus: 1, cpuSec: 0.1 })] })).find((i) => i.name === 'q.timer')).toBeUndefined();
  });
  it('leftover servers of finished jobs stop; a live job’s server and a busy worktree are left alone', () => {
    const runs = [
      { id: 'jobs:done', root: 'jobs', name: 'done', path: '~/jobs/done', title: 'd', alive: false, live: false, working: false, hasReport: true, statusKind: 'done', updatedAt: '2026-11-08T00:00:00Z' },
      { id: 'jobs:live', root: 'jobs', name: 'live', path: '~/jobs/live', title: 'l', alive: true, live: true, working: true, hasReport: false, statusKind: 'none', updatedAt: '2026-11-09T11:00:00Z' },
    ] as unknown as RunItem[];
    const items = auditItems(facts({
      runs,
      listens: [{ pid: 10, port: 9388, cmd: 'node preview', cwd: '/home/u/jobs/done/tools', rssMb: 60 }, { pid: 11, port: 9389, cmd: 'node preview', cwd: '/home/u/jobs/live', rssMb: 60 }, { pid: 12, port: 9390, cmd: 'vite', cwd: '/home/u/ai-msg-x', rssMb: 60 }],
      worktrees: [{ path: '/home/u/ai-msg-x', branch: 'feat/x', merged: true, lastCommitAt: '2026-11-01T00:00:00Z', sizeMb: 600, busy: true }, { path: '/home/u/ai-msg-y', branch: 'feat/y', merged: true, lastCommitAt: '2026-11-01T00:00:00Z', sizeMb: 600 }],
    }));
    expect(items.filter((i) => i.area === '프로세스').map((i) => i.name)).toEqual([':9388 PID 10']);
    expect(items.find((i) => i.name === 'ai-msg-x')?.verdict).toBe('유지');
    expect(items.find((i) => i.name === 'ai-msg-y')).toMatchObject({ verdict: '삭제', saving: '디스크 600MB' });
  });
  it('seats: a full Fable week is a shrink proposal (Opus on that seat); an Opus/Fable-heavy mix is the policy, not a finding', () => {
    const items = auditItems(facts({ seats: [{ id: 'b', weeklyPct: 53, fablePct: 100, out: { opus: 9e6, sonnet: 1e6 }, msgs: 10 }] }));
    expect(items.map((i) => i.name)).toContain('계정 b Fable');
    expect(items.find((i) => i.name === '계정 b Fable')?.why).toContain('Opus 로 자동 대체');
    expect(items.map((i) => i.name)).not.toContain('계정 b 모델 배분');
  });
});
