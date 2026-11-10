import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isMainCheckout, restoreBrief, resumeVerdict, unmergedApprovals, waitIds } from './approved-resume';
import type { ApprovalItem } from './approvals';
import { createBoss } from './boss';
import { createJobs, rulesFooter } from './jobs';

const card = (id: string, status?: 'approved' | 'rejected', git?: ApprovalItem['git']): ApprovalItem => ({ id, from: 'x', mode: 'msg', kind: 'generic', title: `t-${id}`, detail: '', links: [], createdAt: '2026-11-10T00:00:00Z', locked: null, hook: false, ...(git ? { git } : {}), ...(status ? { decision: { status, by: 'o', at: '2026-11-10T15:07:00Z', note: '', hook: 'none' as const } } : {}) });

describe('waitIds', () => {
  it('reads the ids after 승인 대기: and ignores prose', () => {
    expect(waitIds('요약\n승인 대기: a1b-22, `c3d-44`\n끝')).toEqual(['a1b-22', 'c3d-44']);
    expect(waitIds('승인 대기가 없다')).toEqual([]);
  });
});

describe('resumeVerdict', () => {
  const r = '승인 대기: p-1 p-2';
  it('waits while any card is pending', () => expect(resumeVerdict(r, [card('p-1')], [card('p-2', 'approved')])).toEqual({ kind: 'waiting', ids: ['p-1'] }));
  it('approved when one is approved', () => expect(resumeVerdict(r, [], [card('p-1', 'rejected'), card('p-2', 'approved')]).kind).toBe('approved'));
  it('rejected when all are', () => expect(resumeVerdict(r, [], [card('p-1', 'rejected'), card('p-2', 'rejected')]).kind).toBe('rejected'));
  it('none when the cards are unknown or no id is named', () => { expect(resumeVerdict(r, [], []).kind).toBe('none'); expect(resumeVerdict('STATUS: BLOCKED', [], [card('p-1', 'approved')]).kind).toBe('none'); });
});

describe('unmergedApprovals', () => {
  it('lists approved cards whose branch is not in base; skips rejected, branchless and landed', async () => {
    const g = (head: string) => ({ repo: '~/ai-msg', head, base: 'main' });
    const out = await unmergedApprovals([card('a', 'approved', g('feat/open')), card('b', 'approved', g('feat/in')), card('c', 'rejected', g('feat/no')), card('d', 'approved')], async (x) => x.head === 'feat/in');
    expect(out.map((u) => `${u.id}:${u.branch}`)).toEqual(['a:feat/open']);
  });
});

describe('boss scan', () => {
  it('surfaces an approved card whose branch is not in main as a warning', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'bossu-'));
    const boss = createBoss({ home, root: path.join(home, '.msg'), runs: async () => [], lessons: async () => [], ruleFiles: [], readText: async () => null,
      approvals: { list: async () => ({ pending: [], decided: [card('a', 'approved', { repo: '~/ai-msg', head: 'feat/x', base: 'main' })] }), request: async () => 'n' },
      merged: async () => false });
    const s = await boss.scan({ dry: true });
    expect(s.unmerged.map((u) => u.id)).toEqual(['a']);
  });
});

describe('restoreBrief', () => {
  it('restores a missing BRIEF.md from msg-job.json once, never overwrites', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rb-'));
    await fs.writeFile(path.join(dir, 'msg-job.json'), JSON.stringify({ brief: '# 할 일\n본문', cwd: '/h/ai-x' }));
    expect(await restoreBrief(dir, (cwd) => `[footer ${cwd}]`)).toBe(true);
    expect(await fs.readFile(path.join(dir, 'BRIEF.md'), 'utf8')).toBe('# 할 일\n본문\n[footer /h/ai-x]');
    expect(await restoreBrief(dir, () => 'x')).toBe(false);
  });
  it('does nothing without a brief in msg-job.json', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rb-'));
    expect(await restoreBrief(dir, () => '')).toBe(false);
  });
});

describe('main checkout pre-flight', () => {
  it('knows the main checkout and puts a warning in the brief footer', () => {
    expect(isMainCheckout('/h/ai-msg', '/h')).toBe(true);
    expect(isMainCheckout('/h/ai-msg-x', '/h')).toBe(false);
    expect(rulesFooter('/h/jobs/j', '/h/ai-msg', '/h')).toMatch(/메인 체크아웃/);
    expect(rulesFooter('/h/jobs/j', '/h/ai-msg-x', '/h')).not.toMatch(/메인 체크아웃/);
  });
  it('worktreeOnly refuses a job in ~/ai-msg (409) before anything launches', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'pf-'));
    await fs.mkdir(path.join(home, 'ai-msg'), { recursive: true });
    const jobs = createJobs({ home });
    await expect(jobs.create({ mode: 'msg', engine: 'claude', brief: '# 작업\n할 일', cwd: path.join(home, 'ai-msg'), worktreeOnly: true })).rejects.toMatchObject({ status: 409 });
  });
});
