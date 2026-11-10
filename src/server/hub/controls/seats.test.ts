import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { countSeats, createSeatQueue, overflowEngine, seatPrio, SEAT_QUEUE_TTL_MS, type SeatProc } from './seats';
import { createApprovals } from './approvals';
import { dailyBatch } from './loop-live';
import { goalBrief, goalGaps, goalReportLines, parseGoal } from './goals';
import { observedCycleMs } from '../nexus';
import { gateFailuresOf } from '../shorts';

const NOW = Date.parse('2026-11-10T03:00:00Z');
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'seats-'));

describe('seats', () => {
  const p = (pid: number, o: Partial<SeatProc> = {}): SeatProc => ({ pid, argv: ['claude', '-p', 'x'], state: 'S', cwd: `/j/${pid}`, startMs: NOW - 3600_000, ...o });

  it('a grader, a zombie and a worker whose REPORT is final 30+ min do not hold a seat', async () => {
    const reports: Record<string, { text: string; mtimeMs: number }> = {
      '/j/3': { text: '# R\nSTATUS: DONE', mtimeMs: NOW - 40 * 60_000 },
      '/j/4': { text: '# R\nSTATUS: DONE', mtimeMs: NOW - 5 * 60_000 }, // just wrote it: still finishing
      '/j/5': { text: 'STATUS: DONE', mtimeMs: NOW - 2 * 3600_000 }, // main's old copy, from before the start
    };
    const c = await countSeats([
      p(1), p(2, { argv: ['claude', '-p', 'g', '--no-session-persistence', '--tools', ''] }), p(3), p(4), p(5), p(6, { state: 'Z' }), p(7, { argv: ['node', 'x'] }),
    ], async (cwd) => reports[cwd] ?? null, NOW);
    expect(c.busy).toBe(3);
    expect(c.reclaimed.map((r) => r.pid)).toEqual([3, 6]);
    expect(c.reclaimed[0]!.why).toBe('REPORT 끝난 지 40분');
  });

  it('class: an outage repair or ship goes first, a new job last; overflow is Codex for code, Hermes otherwise', () => {
    expect(seatPrio({ kind: 'repair', text: '허브 빈 화면 수정' })).toBe(0);
    expect(seatPrio({ kind: 'new', text: '장애 대응 문서' })).toBe(3);
    expect(seatPrio({ kind: 'ship' })).toBe(1);
    expect(seatPrio({ kind: 'repair', text: '테스트 실패' })).toBe(2);
    expect(overflowEngine({ code: true, openAiLimited: false })).toBe('codex');
    expect(overflowEngine({ code: false, openAiLimited: false })).toBe('hermes');
    expect(overflowEngine({ code: true, openAiLimited: true })).toBeNull();
  });

  it('the queue: best class then oldest, keeps since, ahead() is the better classes, old entries drop', async () => {
    let t = NOW;
    const q = createSeatQueue({ root: await tmp(), now: () => t });
    expect(await q.wait({ key: 'new:a', prio: 3, title: 'a', by: 'loop' })).toBe(1);
    t += 60_000;
    expect(await q.wait({ key: 'fix:b', prio: 2, title: 'b', by: 'ap' })).toBe(1);
    expect(await q.wait({ key: 'new:a', prio: 3, title: 'a', by: 'loop' })).toBe(2);
    expect((await q.list())[1]!.since).toBe(new Date(NOW).toISOString());
    expect((await q.ahead(3)).map((w) => w.key)).toEqual(['fix:b']);
    expect(await q.ahead(2)).toEqual([]);
    await q.done('fix:b');
    expect((await q.list()).map((w) => w.key)).toEqual(['new:a']);
    t += SEAT_QUEUE_TTL_MS;
    expect(await q.list()).toEqual([]);
  });
});

describe('the day\'s one approval card', () => {
  it('the first draft opens the card, later ones join it; a decided card starts a new one', async () => {
    let t = Date.parse('2026-11-10T01:00:00Z');
    const a = createApprovals({ root: await tmp(), now: () => new Date(t) });
    const batch = dailyBatch(a, () => t);
    const id = await batch({ title: '초안 1 (push)', detail: 'd1', root: 'r1', run: 'j1' });
    expect(await batch({ title: '초안 2 (삭제)', detail: 'd2', root: 'r2', run: 'j2' })).toBe(id);
    const { pending } = await a.list();
    expect(pending).toHaveLength(1);
    expect(pending[0]!.title).toBe('자가 개선 루프 묶음 2026-11-10 · 2건');
    expect(pending[0]!.detail).toContain('### 초안 1 (push)');
    expect(pending[0]!.detail).toContain('### 초안 2 (삭제)');
    await a.decide(id, 'rejected', '', 'owner');
    expect(await a.append(id, { detail: 'x' })).toBe(false);
    t += 60_000;
    const id2 = await batch({ title: '초안 3', detail: 'd3', root: 'r3', run: 'j3' });
    expect(id2).not.toBe(id);
  });
});

describe('tab goals', () => {
  it('reads the owner\'s lines; no 목표 line or an unknown tab is no goal', () => {
    const g = parseGoal('# Q\n탭: quant\n목표: Sharpe ≥ 1.0\n목표: MDD < 15%\n출처: ~/quant-engine/GOAL.md:16\n현재 보는 곳: /mnt/x\n', '/w/quant.md');
    expect(g).toMatchObject({ tab: 'quant', goals: ['Sharpe ≥ 1.0', 'MDD < 15%'], source: '~/quant-engine/GOAL.md:16', where: '/mnt/x' });
    expect(parseGoal('탭: quant\n출처: x', '/w/q.md')).toBeNull();
    expect(parseGoal('탭: nope\n목표: x', '/w/q.md')).toBeNull();
    expect(parseGoal('목표: y', '/w/msg.md')!.tab).toBe('msg');
  });

  it('gaps: open down alerts first; README is not a goal; the brief is read-only and asks for 현재/다음', async () => {
    const dir = await tmp();
    await fs.writeFile(path.join(dir, 'README.md'), '탭: msg\n목표: x');
    await fs.writeFile(path.join(dir, 'msg.md'), '탭: msg\n목표: 루프');
    await fs.writeFile(path.join(dir, 'quant.md'), '탭: quant\n목표: Sharpe');
    const hist = path.join(dir, 'h.json');
    await fs.writeFile(hist, JSON.stringify({ open: { a: { mode: 'quant', level: 'down', text: 'G1 엔진 멈춤', since: '2026-11-10T00:00:00Z' }, b: { mode: 'msg', level: 'warn', text: 'w' } } }));
    const gaps = await goalGaps({ goalsDir: dir, historyFile: hist });
    expect(gaps.map((g) => g.tab)).toEqual(['quant', 'msg']);
    const { title, brief } = goalBrief(gaps[0]!, (p) => p);
    expect(title).toBe('목표 점검: quant — 목표와 지금의 차이');
    expect(brief).toContain('- [down] G1 엔진 멈춤');
    expect(brief).toContain('`현재: ');
    expect(brief).toMatch(/^금지: /m);
    expect(goalReportLines('# R\n- **현재:** Sharpe 0.4\n다음 작업: 비용 모델\n')).toEqual({ now: 'Sharpe 0.4', next: '비용 모델' });
  });
});

describe('goal launch checklist', () => {
  it('a tab with <tab>-launch.md hands its goal job the first open item; the checklist itself is not a goal', async () => {
    const dir = await tmp();
    await fs.writeFile(path.join(dir, 'stable.md'), '탭: stable\n목표: 상용화 퀄리티로 실제 출시');
    await fs.writeFile(path.join(dir, 'stable-launch.md'), '탭: stable\n목표: 아님\n## 법\n- [x] 구조\n- [ ] 법률 검토 — 의견서 받기\n');
    await fs.writeFile(path.join(dir, 'msg.md'), '탭: msg\n목표: 루프');
    const gaps = await goalGaps({ goalsDir: dir, historyFile: path.join(dir, 'none.json') });
    expect(gaps.map((g) => g.tab).sort()).toEqual(['msg', 'stable']);
    const st = gaps.find((g) => g.tab === 'stable')!;
    expect(st.launch).toMatchObject({ done: 1, total: 2, next: { group: '법', text: '법률 검토' } });
    expect(gaps.find((g) => g.tab === 'msg')!.launch).toBeUndefined();
    const { brief, actions } = goalBrief(st, (p) => p);
    expect(brief).toContain('1/2 완료');
    expect(brief).toContain('**법 · 법률 검토** — 의견서 받기');
    expect(actions).not.toContain('법률 검토');
  });

  it('a trading tab\'s <tab>-live-ready.md (라이브 준비) is read the same way and named in the brief', async () => {
    const dir = await tmp();
    await fs.writeFile(path.join(dir, 'nexus.md'), '탭: nexus\n목표: 키만 주면 바로 고');
    await fs.writeFile(path.join(dir, 'nexus-live-ready.md'), '## 한도\n- [x] 삼중 잠금\n- [ ] 첫 라이브 설정 파일 — 초안\n## 오너 전용\n- [ ] 키 입력\n');
    const gaps = await goalGaps({ goalsDir: dir, historyFile: path.join(dir, 'none.json') });
    expect(gaps.map((g) => g.tab)).toEqual(['nexus']);
    const nx = gaps[0]!;
    expect(nx.launch).toMatchObject({ done: 1, total: 3, next: { group: '한도', text: '첫 라이브 설정 파일' }, file: path.join(dir, 'nexus-live-ready.md') });
    expect(goalBrief(nx, (p) => p).brief).toContain(`(${path.join(dir, 'nexus-live-ready.md')}, 1/3 완료)`);
  });
});

describe('NEXUS scan cycle', () => {
  it('learns a strategy\'s real cycle from its scan count after a 10-minute watch', () => {
    const seen = new Map<string, { at: number; n: number }>();
    expect(observedCycleMs('donato', 100, NOW, seen)).toBeNull();
    expect(observedCycleMs('donato', 101, NOW + 5 * 60_000, seen)).toBeNull();
    expect(observedCycleMs('donato', 102, NOW + 16 * 60_000, seen)).toBe(8 * 60_000);
    expect(observedCycleMs('donato', 5, NOW + 17 * 60_000, seen)).toBeNull(); // restarted: count went down
  });
});

describe('Shorts gate failures', () => {
  it('only the last run within 24 h; the rest is counted as cleared', () => {
    const last = '2026-11-10T02:00:00Z';
    const g = (at: string, d: string) => ({ gate: 'duration', at, detail: d });
    const r = gateFailuresOf([g('2026-11-08T02:00:00Z', 'old'), g('2026-11-10T00:10:00Z', 'prev run'), g('2026-11-10T01:55:00Z', 'this run'), 'plain'], last, NOW);
    expect(r).toEqual({ gateFailures: ['duration · this run', 'plain'], gateCleared: 2 });
    expect(gateFailuresOf('x', last, NOW)).toEqual({ gateFailures: null, gateCleared: 0 });
  });
});
