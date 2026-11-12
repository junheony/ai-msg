import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assignBrief, assignSkip, familyOf, FAMILY_STOP_AFTER, PROMOTE_AFTER, ruleFor, type AssignFamily, type AssignItem } from './assign';
import { gradeRoom } from './loop';
import type { RunItem } from './jobs';
import { createVerify, fixBrief, formatProblems, missKind, type Verdict } from './verify';

const item = (text: string, mode = 'ops'): AssignItem => ({ key: `k:${text}`, mode, level: 'down', text, since: '2026-11-12T00:00:00Z' });
const none = { paused: new Set<string>(), waits: new Set<string>(), hidden: new Set<string>(), running: new Set<string>() };

describe('채점이 하루 종일 멈춘 일 (2026-11-12)', () => {
  it('spreads the day cap over the day: a midnight backlog cannot take all 30', () => {
    const at = (h: number) => Date.parse('2026-11-12T00:00:00+09:00') + h * 3600_000 + 60_000;
    expect(gradeRoom({ cap: 30, used: 0, nowMs: at(0) })).toBe(9);
    expect(gradeRoom({ cap: 30, used: 9, nowMs: at(0) })).toBe(0);
    expect(gradeRoom({ cap: 30, used: 7, nowMs: at(3) })).toBeGreaterThan(0);
    expect(gradeRoom({ cap: 30, used: 0, nowMs: at(23) })).toBe(30);
    expect(gradeRoom({ cap: 30, used: 30, nowMs: at(23) })).toBe(0);
  });

  it('a report with no STATUS line or no brief is a format miss that needs no model', () => {
    expect(formatProblems({ statusLine: null }, 'brief')).toEqual(['REPORT 에 STATUS 줄이 없음']);
    expect(formatProblems({ statusLine: 'DONE' }, null)[0]).toMatch(/BRIEF\.md 없음/);
    expect(formatProblems({ statusLine: 'DONE' }, '# b')).toEqual([]);
  });

  it('tells a format miss from a quality miss', () => {
    const v = (issues: string[], pass = false) => ({ pass, issues });
    expect(missKind(v(['REPORT 에 STATUS 줄이 없음']))).toBe('format');
    expect(missKind(v(['보고서에 실제로 돌린 테스트·빌드 명령과 끝줄 숫자가 없음', '브리프가 없어 요구를 대조할 수 없다']))).toBe('format');
    expect(missKind(v(['REPORT 에 STATUS 줄이 없음', '펀딩 환산 오류: 10배 차이']))).toBe('quality');
    expect(missKind(v([]))).toBe('quality');
    expect(missKind(v(['REPORT 에 STATUS 줄이 없음'], true))).toBeNull();
  });

  it('a format-only fix run is told to touch the report, not the work', () => {
    const verdict = { attempt: 0, grader: 'rules:format', score: 30, issues: ['REPORT 에 STATUS 줄이 없음'], fixes: [], kind: 'format' } as unknown as Verdict;
    expect(fixBrief({ original: '# b', verdict, reportPath: '~/jobs/x' })).toContain('형식만 고친다');
    expect(fixBrief({ original: '# b', verdict: { ...verdict, kind: 'quality' }, reportPath: '~/jobs/x' })).not.toContain('형식만 고친다');
  });

  describe('grade()', () => {
    let home: string;
    beforeEach(async () => { home = await fs.mkdtemp(path.join(os.tmpdir(), 'loop-health-')); });
    afterEach(async () => { await fs.rm(home, { recursive: true, force: true }); });

    const run = (dir: string): RunItem => ({ id: `jobs:${path.basename(dir)}`, name: path.basename(dir), path: dir, account: 'c', cwd: null, startedAt: null, statusKind: 'done' } as unknown as RunItem);
    const make = async (name: string, report: string, brief: string | null) => {
      const dir = path.join(home, 'jobs', name);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'REPORT.md'), report);
      if (brief !== null) await fs.writeFile(path.join(dir, 'BRIEF.md'), brief);
      return dir;
    };
    const verify = (calls: string[]) => createVerify({ home, dir: path.join(home, 'loop'), orgGrades: null, judges: () => [{ by: 'haiku@a', run: async (p) => { calls.push(p); return '{"score":88,"issues":[],"fixes":[],"rules":[],"next":[]}'; } }] });

    it('grades a report with no STATUS line by the rules, with the cap used up and without a model call', async () => {
      const calls: string[] = [];
      const dir = await make('a-no-status', '요약\n테스트: 안 돌림 — 분석', '# 브리프');
      const v = await verify(calls).grade(run(dir), 0, { noModel: true });
      expect(v).toMatchObject({ grader: 'rules:format', pass: false, kind: 'format', floor: 'REPORT 에 STATUS 줄이 없음' });
      expect(v!.score).toBeLessThanOrEqual(30);
      expect(calls).toHaveLength(0);
      expect((await verify(calls).today())).toMatchObject({ byModel: 0, formatMiss: 1, qualityMiss: 0 });
    });

    it('a job folder with no BRIEF.md is a format miss, not a model call', async () => {
      const calls: string[] = [];
      const dir = await make('b-no-brief', '요약\n\nSTATUS: DONE', null);
      const v = await verify(calls).grade({ ...run(dir), loop: { fix: 0 } } as unknown as RunItem);
      expect(v).toMatchObject({ grader: 'rules:format', kind: 'format', pass: false });
      expect(v!.issues[0]).toMatch(/BRIEF\.md 없음/);
      expect(calls).toHaveLength(0);
      // made outside the loop: not graded at all
      expect(await verify(calls).grade(run(dir))).toBeNull();
    });

    it('a well-shaped report still goes to the model, and waits (null) when no model is left', async () => {
      const calls: string[] = [];
      const dir = await make('c-ok', '요약\n테스트: 안 돌림 — 분석\n\nSTATUS: DONE', '# 브리프');
      expect(await verify(calls).grade(run(dir), 0, { noModel: true })).toBeNull();
      const v = await verify(calls).grade(run(dir));
      expect(v).toMatchObject({ grader: 'haiku@a', pass: true });
      expect(v!.kind).toBeUndefined();
      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain('형식 문제는 한 줄로 합치고');
    });
  });
});

describe('같은 운영 문제는 한 묶음 (2026-11-12)', () => {
  it('groups the wordings of one problem, not different problems', () => {
    expect(familyOf(item('서브3(맥북) 정지 · launchd 프로세스 없음 · 하트비트 5분 전'))).toBe(familyOf(item('서브3 맥북 launchd 프로세스 없음인데 하트비트 생존 — 확인')));
    expect(familyOf(item('서브#(맥북) 정지 · 데몬 응답 없음'))).toBe(familyOf(item('서브#(맥북) 정지 · launchd 프로세스 없음')));
    expect(familyOf(item('서브#(서버) 정지 · 유닛 정지'))).not.toBe(familyOf(item('서브#(맥북) 정지 · 유닛 정지')));
    expect(familyOf(item('프린터 상태 시간 초과 · 3분 전 값 사용'))).toBe(familyOf(item('프린터 상태 시간 초과 · 9분 전 값 사용')));
    expect(familyOf(item('프린터 상태 시간 초과', 'ops'))).not.toBe(familyOf(item('프린터 상태 시간 초과', 'video')));
  });

  const fam = (o: Partial<AssignFamily>): AssignFamily => ({ mode: 'ops', launches: 1, day: '2026-11-12', today: 1, job: '~/jobs/j1', at: '2026-11-12T00:00:00Z', ...o });
  const o = { day: '2026-11-12', ...none };

  it('shares the day\'s tries across wordings, waits for a running job, and stops after the repair', () => {
    const it2 = item('서브3 맥북 새 문구');
    expect(assignSkip(it2, undefined, o, fam({ today: 2 }))).toBe('today-done');
    expect(assignSkip(it2, undefined, o, fam({ today: 1 }))).toBeNull();
    expect(assignSkip(it2, undefined, { ...o, running: new Set(['~/jobs/j1']) }, fam({}))).toBe('running');
    expect(assignSkip(it2, undefined, { ...o, day: '2026-11-13' }, fam({ today: 2, launches: 2 }))).toBeNull();
    expect(assignSkip(it2, undefined, { ...o, day: '2026-11-13' }, fam({ launches: FAMILY_STOP_AFTER }))).toBe('family-stopped');
  });

  it('inherits the earlier result, and from the third launch becomes the one root-cause repair', () => {
    const rule = ruleFor('ops')!;
    const prev = { job: '~/jobs/j1', lines: ['원인: 맥북 launchd 라벨 오타', '남은 일: 없음'] };
    const first = assignBrief(item('서브3 맥북 정지'), rule, 1);
    expect(first.title).toMatch(/^담당 점검/);
    const second = assignBrief(item('서브3 맥북 정지'), rule, 2, { launches: 1, prev });
    expect(second.title).toMatch(/^담당 점검/);
    expect(second.brief).toContain('앞 작업 결과 (이어받는다)');
    expect(second.brief).toContain('원인: 맥북 launchd 라벨 오타');
    const root = assignBrief(item('서브3 맥북 정지'), rule, 1, { launches: PROMOTE_AFTER, prev });
    expect(root.title).toMatch(/^원인 수리/);
    expect(root.brief).toContain('근본 원인 수리');
    expect(root.brief).toContain('`정하실 일:`');
    expect(root.actions).toContain('msg-approve request');
    // a trading-side field is still look-only when promoted
    const ro = assignBrief(item('할 일 고장', 'nexus'), ruleFor('nexus')!, 1, { launches: PROMOTE_AFTER, prev });
    expect(ro.actions).toContain('아무것도 바꾸지 않는다');
    expect(ro.actions).not.toContain('msg-approve');
  });
});

describe('외부 잡 집계 제외', () => {
  it('루프가 만들지 않았고 BRIEF.md 없으면 외부 잡', async () => {
    const { isExternal } = await import('./verify');
    expect(isExternal({ loop: undefined }, null)).toBe(true);
    expect(isExternal({ loop: undefined }, '  ')).toBe(true);
    expect(isExternal({ loop: undefined }, '브리프')).toBe(false);
    expect(isExternal({ loop: { fix: 0 } } as never, null)).toBe(false);
  });
});
