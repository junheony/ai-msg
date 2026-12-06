import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { advisorLine } from '../../../ui/hub/controls/Runs';
import { ADVISOR_MARKER, advisorHeader, advisorUse, briefOnly, createJobs, rulesFooter } from './jobs';

let home = '';
const ON = { MSG_ADVISOR: 'fable' } as NodeJS.ProcessEnv;
beforeEach(async () => { home = await fs.mkdtemp(path.join(os.tmpdir(), 'adv-')); await fs.mkdir(path.join(home, 'x')); });

const launch = async (o: { model?: 'sonnet' | 'opus' | 'fable'; brief?: string; env?: NodeJS.ProcessEnv } = {}) => {
  const seen: { argv: string[]; env: NodeJS.ProcessEnv }[] = [];
  const jobs = createJobs({ home, env: o.env ?? {}, spawnDetached: async (argv, opts) => { seen.push({ argv, env: opts.env }); return 4242424; }, proc: async () => null, pickClaude: async () => 'b', fablePct: async () => 10 });
  const out = await jobs.create({ mode: 'ops', engine: 'claude', ...(o.model ? { model: o.model } : {}), brief: o.brief ?? '# 작은 일\n할 일 하나', cwd: path.join(home, 'x') });
  const dir = path.join(home, 'jobs', path.basename(out.jobDir));
  const brief = await fs.readFile(path.join(dir, 'BRIEF.md'), 'utf8');
  const meta = JSON.parse(await fs.readFile(path.join(dir, 'msg-job.json'), 'utf8')) as { model?: string; modelNote?: string; advisor?: string };
  return { jobs, out, dir, brief, meta, spawn: seen[0]! };
};

describe('조언자 방식 (Fable advisor)', () => {
  it('is off by default (2026-12-07): no header, no advisor rules, no fable-advise, the model as asked', async () => {
    const { brief, meta, spawn } = await launch({ model: 'fable' });
    expect(brief).not.toContain(ADVISOR_MARKER);
    expect(brief).not.toMatch(/fable-advise|조언자/);
    expect(spawn.env.MSG_ADVISOR).toBe('none');
    expect(meta.model).toBe('fable');
  });
  it('puts the three policy lines at the very top of BRIEF.md and the call rules in the footer', async () => {
    const { brief, spawn, dir } = await launch({ env: ON });
    expect(brief.startsWith(ADVISOR_MARKER)).toBe(true);
    expect(brief.split('\n').filter((l) => /^> 정책 [123]\./.test(l))).toHaveLength(3);
    expect(brief).toMatch(/fable-advise plan/);
    expect(brief).toMatch(/fable-advise mid/);
    expect(brief).toMatch(/fable-advise final/);
    expect(spawn.env.MSG_JOB_DIR).toBe(dir);
    expect(spawn.env.MSG_ADVISOR).toBe('fable');
  });
  it('keeps the owner brief clean: briefOnly drops the policy header and the rules', async () => {
    const { brief } = await launch({ brief: '# 작은 일\n할 일 하나', env: ON });
    expect(briefOnly(brief)).toBe('# 작은 일\n할 일 하나');
  });
  it('a job that asks for Fable runs on Opus, Fable only advises', async () => {
    const { meta, spawn } = await launch({ model: 'fable', env: ON });
    expect(meta.model).toBe('opus');
    expect(meta.advisor).toBe('fable');
    expect(meta.modelNote).toMatch(/조언만/);
    expect(spawn.argv).toContain('opus');
    expect(spawn.argv.join(' ')).not.toMatch(/fable/);
  });
  it('the default stays Opus', async () => {
    const { meta } = await launch({ env: ON });
    expect(meta.model).toBe('opus');
  });
  it('MSG_ADVISOR=none turns it off: no header, no rules, Fable as asked', async () => {
    const { brief, meta } = await launch({ model: 'fable', env: { MSG_ADVISOR: 'none' } });
    expect(brief).not.toContain(ADVISOR_MARKER);
    expect(brief).not.toMatch(/fable-advise/);
    expect(meta.model).toBe('fable');
    expect(advisorHeader('none')).toBe('');
    expect(rulesFooter('/h/jobs/j', '/h/x', '/h', '', 'none')).not.toMatch(/fable-advise/);
  });
  it('counts advisor.jsonl calls per model and shows them on the run', async () => {
    const { jobs, out, dir } = await launch({ env: ON });
    const rows = [
      { stage: 'plan', model: 'fable', ok: true },
      { stage: 'mid', model: 'fable', ok: false, note: 'Fable 한도 → opus' },
      { stage: 'mid', model: 'opus', ok: true },
      { stage: 'final', model: 'fable', ok: true },
    ];
    await fs.writeFile(path.join(dir, 'advisor.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\nnot json\n');
    const run = await jobs.get(out.run.id);
    expect(run.advisor).toEqual({ calls: 4, byModel: { fable: 2, opus: 1 }, stages: ['plan', 'mid', 'final'], failed: 1 });
    expect(advisorLine(run.advisor!)).toBe('4번 · Fable 2번 · Opus 1번 · 실패 1번');
  });
  it('no log, or only switched-off rows, means no advisor on the run', () => {
    expect(advisorUse('')).toBeNull();
    expect(advisorUse(JSON.stringify({ stage: 'plan', model: 'none', ok: true }))).toBeNull();
  });
});
