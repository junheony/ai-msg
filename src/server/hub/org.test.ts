import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { clean, createOrgService, lessonsOf } from './org';

let root = '';
afterEach(async () => { if (root) await fs.rm(root, { recursive: true, force: true }); root = ''; });
const put = async (rel: string, body: string) => { const f = path.join(root, rel); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, body); };

describe('org state reader', () => {
  it('is not linked when the org has no state snapshot', async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'org-'));
    expect(await createOrgService(path.join(root, 'none')).get()).toMatchObject({ linked: false, plan: null, grades: null });
    await put('state.json', '{ torn');
    expect((await createOrgService(root).get()).linked).toBe(false);
  });

  it('reads plan, queue, grades and lessons, and leaves out what is missing', async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'org-'));
    await put('state.json', JSON.stringify({ v: 1, date: '2026-11-06', updated_at: '2026-11-06T22:40:00+09:00', budgets: { max_concurrent: 3, max_jobs_per_day: 8, jobs_started_today: 1 } }));
    await put('plan/2026-11-06.json', JSON.stringify({ date: '2026-11-06', generated_at: '2026-11-06T22:33:10+09:00', engine: 'script', summary: '오늘 1건.', items: [{ goal: '최근 3일 ~/jobs/*/REPORT.md 의 마지막 STATUS 줄을 읽어 정리', engine: 'claude', owner_gate: '자율' }], owner_cards: [{ title: '디스크 정리', why: '/ 또는 /mnt/data 사용률이 높음' }] }));
    await put('queue/done/20261106-a.json', JSON.stringify({ id: '20261106-a', goal: 'x', engine: 'claude', pid: 99, queued_at: '2026-11-06T22:33:30+09:00', grade: 'pass' }));
    await fs.mkdir(path.join(root, 'queue', 'ready'), { recursive: true });
    await put('memory/grades.jsonl', `${JSON.stringify({ ts: '2026-11-06T22:35:15+09:00', job: '20261106-a', verdict: 'fail', score: 20, lessons: ['l'] })}\n{"bad":\n${JSON.stringify({ ts: '2026-11-06T22:35:39+09:00', job: '20261106-a', verdict: 'pass', score: 90 })}\n`);
    const o = await createOrgService(root).get();
    expect(o.linked).toBe(true);
    expect(o.plan?.items[0]).toEqual({ goal: '최근 3일 보고서의 마지막 끝줄을 읽어 정리', engine: 'claude', autonomous: true });
    expect(o.plan?.ownerCards[0]?.why).toBe('루트 또는 다른 디스크 사용률이 높음');
    expect(o.queue).toEqual({ ready: 0, running: 0, done: 1, waitingQuota: 0 });
    expect(o.budgets).toEqual({ maxConcurrent: 3, maxJobsPerDay: 8, startedToday: 1 });
    expect(o.grades?.map((g) => g.verdict)).toEqual(['pass', 'fail']);
    expect(o.lessons).toBeNull();
    expect(JSON.stringify(o)).not.toMatch(/\/home|~\/|pid/);
  });

  it('takes the 교훈 bullets but not the empty placeholder', () => {
    expect(lessonsOf('# m\n## 교훈\n- (아직 없음)\n\n## 규칙\n- x')).toEqual([]);
    expect(lessonsOf('## 교훈\n- 한 번에 하나만\n- 끝줄 먼저\n## 규칙\n- x')).toEqual(['한 번에 하나만', '끝줄 먼저']);
  });

  it('cuts paths and process ids out of text', () => {
    expect(clean('PM 배정: 20261106-a (claude/c pid 2269402)')).toBe('PM 배정: 20261106-a (claude/c)');
    expect(clean('작업 시작 (pid 12)')).toBe('작업 시작');
    expect(clean('참모총장: /home/max/msg-org/plan/2026-11-06.json 작성')).toBe('참모총장: 폴더 작성');
  });

  it('names a script by its file name and folds a run of folders into one word', () => {
    expect(clean('`~/wiki/tools/refresh.sh` 가 exit 1로 실패한 원인을 찾는다.')).toBe('refresh.sh가 exit 1로 실패한 원인을 찾는다.');
    expect(clean('멈춘 잡 ~/jobs/a, ~/jobs/b, ~/jobs/c 의 BRIEF 를 읽는다')).toBe('멈춘 잡 폴더 여러 곳의 지시서를 읽는다');
  });
});
