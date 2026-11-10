import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApprovals } from './approvals';
import { cardBrief, createCardActs, parseCard, pickEngine } from './cardacts';
import type { EngineState } from './engines';
import { approvalLock } from './guard';
import type { JobsService, RunItem } from './jobs';

const eng = (claude: boolean, codex = true): EngineState[] => [
  { id: 'claude', label: 'Claude', available: claude } as EngineState,
  { id: 'codex', label: 'Codex', available: codex } as EngineState,
  { id: 'hermes', label: 'Hermes', available: false } as EngineState,
];

function fakeJobs() {
  const calls: { op: string; arg: Record<string, unknown> }[] = [];
  const run = (id: string) => ({ id, title: 't', mode: 'msg' } as unknown as RunItem);
  const jobs = {
    create: async (o: Record<string, unknown>) => { calls.push({ op: 'create', arg: o }); return { run: run('jobs:card-1'), jobDir: '/tmp/x' }; },
    rerun: async (id: string, engine: string, o: Record<string, unknown>) => { calls.push({ op: 'rerun', arg: { id, engine, ...o } }); return { run: run('jobs:card-2'), jobDir: '/tmp/y' }; },
  } as unknown as JobsService;
  return { jobs, calls };
}

describe('개요 카드 버튼', () => {
  let root: string;
  let t: number;
  beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'cardacts-')); t = Date.parse('2026-11-10T11:00:00Z'); });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

  const make = (claude = true) => {
    const approvals = createApprovals({ root, now: () => new Date(t) });
    const { jobs, calls } = fakeJobs();
    const cards = createCardActs({ root, jobs, approvals, engines: async () => eng(claude), modes: ['msg', 'video', 'trading'], now: () => t });
    return { approvals, calls, cards };
  };

  it('validates the card it is handed', () => {
    expect(() => parseCard({ key: 'alert:video', text: '내일 예약 없음' })).not.toThrow();
    expect(() => parseCard({ key: 'bad<key>' })).toThrow();
    expect(() => parseCard({})).toThrow();
    expect(parseCard({ key: 'blocked:x', runId: '../../etc' }).runId).toBeNull();
  });

  it('picks Claude first and falls back to Codex', () => {
    expect(pickEngine(eng(true))).toBe('claude');
    expect(pickEngine(eng(false))).toBe('codex');
    expect(() => pickEngine(eng(false, false))).toThrow();
  });

  it('조사 starts a read-only job with the card and the fence in its brief', async () => {
    const { cards, calls } = make();
    const out = await cards.act('investigate', parseCard({ key: 'flap:nexus', mode: 'msg', text: 'NEXUS 알림이 켜졌다 꺼졌다 함' }));
    expect(out.run?.id).toBe('jobs:card-1');
    expect(calls[0]!.op).toBe('create');
    const brief = String(calls[0]!.arg.brief);
    expect(brief).toContain('NEXUS 알림이 켜졌다 꺼졌다 함');
    expect(brief).toContain('금지');
    expect((await cards.view()).acts[0]).toMatchObject({ card: 'flap:nexus', action: 'investigate', runId: 'jobs:card-1', engine: 'claude' });
  });

  it('이렇게 해 줘 puts the owner line in the brief; a merge/deploy line is filed, not started', async () => {
    const { cards, calls, approvals } = make();
    await cards.act('custom', parseCard({ key: 'alert:video', mode: 'video', text: '내일 예약 없음' }), { note: '내일 3편 예약 잡아 줘' });
    expect(String(calls[0]!.arg.brief)).toContain('내일 3편 예약 잡아 줘');
    expect(calls[0]!.arg.mode).toBe('video');
    const q = await cards.act('custom', parseCard({ key: 'alert:video', mode: 'video', text: '내일 예약 없음' }), { note: '고치고 main 에 머지해' });
    expect(q.queued).toBeTruthy();
    expect(calls).toHaveLength(1);
    expect((await approvals.list()).pending.map((a) => a.id)).toContain(q.queued);
    await expect(cards.act('custom', parseCard({ key: 'x' }), { note: '' })).rejects.toThrow();
  });

  it('refuses a trading card and retries a stuck run with the note', async () => {
    const { cards, calls } = make(false);
    await expect(cards.act('repair', parseCard({ key: 'alert:trading', mode: 'trading' }))).rejects.toMatchObject({ status: 403 });
    const out = await cards.act('retry', parseCard({ key: 'blocked:jobs:a', runId: 'jobs:a' }), { note: '테스트부터' });
    expect(out.run?.id).toBe('jobs:card-2');
    expect(calls[0]).toMatchObject({ op: 'rerun', arg: { id: 'jobs:a', engine: 'codex' } });
    expect(String(calls[0]!.arg.note)).toContain('테스트부터');
  });

  it('mutes for a day and unmutes', async () => {
    const { cards } = make();
    await cards.act('mute', parseCard({ key: 'flap:updown' }));
    expect(Object.keys((await cards.view()).mutes)).toEqual(['flap:updown']);
    t += 2 * 86_400_000;
    expect((await cards.view()).mutes).toEqual({});
    await cards.act('mute', parseCard({ key: 'flap:updown' }), { span: 'week' });
    await cards.act('unmute', parseCard({ key: 'flap:updown' }));
    expect((await cards.view()).mutes).toEqual({});
  });

  it('치우기 moves a request card aside (kept), 되돌리기 brings it back', async () => {
    const { cards, approvals } = make();
    const id = await approvals.request({ title: '테스트 카드', detail: 'x', from: 'test' });
    await cards.act('tidy', parseCard({ key: `a:${id}`, approvalId: id }));
    expect((await approvals.list()).pending).toHaveLength(0);
    expect((await cards.view()).tidied[`a:${id}`]).toMatchObject({ approvalId: id });
    await cards.act('untidy', parseCard({ key: `a:${id}`, approvalId: id }));
    expect((await approvals.list()).pending.map((a) => a.id)).toEqual([id]);
    expect((await cards.view()).tidied).toEqual({});
  });

  it('writes a human brief title', () => {
    const { title, brief } = cardBrief('repair', parseCard({ key: 'stall:x', text: '같은 실패 두 번 나서 멈춤' }), '');
    expect(title).toMatch(/같은 실패/);
    expect(brief).toMatch(/worktree/);
  });
});

describe('승인 카드 잠금 (허브에서 누를 수 있는 것)', () => {
  it('keeps real trading and key asks locked', () => {
    expect(approvalLock({ mode: 'msg', title: 'NEXUS 유닛', detail: 'BSC 공용 RPC 용량(유료/개인 키 발급) 결정' })).toBe('keys');
    expect(approvalLock({ mode: 'msg', kind: 'deploy', title: 'restart cblabx-lab' })).not.toBeNull();
    expect(approvalLock({ mode: 'msg', title: '실거래 전환' })).not.toBeNull();
  });
  it('does not lock a card for a 금지 line, a path or a project name', () => {
    expect(approvalLock({ mode: 'msg', title: '루프 묶음', detail: '금지: 실거래·go live·키 사용' })).toBeNull();
    expect(approvalLock({ mode: 'msg', title: '위키 갱신', detail: '출처: ~/wiki/projects/cblabx-lab.md:5 (CBLabx 연구소)' })).toBeNull();
  });
});
