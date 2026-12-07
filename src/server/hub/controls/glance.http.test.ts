// 한눈에 (owner 2026-11-15 "바로바로 눌러서 시킬 수 있게"): the 개요's buttons over HTTP — the same CSRF + confirm as every
// control, the guard on what a button may ask for, one job per press, and a tailnet guest refused by the server.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { cookieValueFor } from '../../auth';
import { guestCookieValueFor, parseGuestScope } from '../../guest';
import { createRequestHandler } from '../../http';
import { SessionIndex } from '../../sessions/SessionIndex';
import { UsageService } from '../../usage/UsageService';
import { rootsOf, testRegistry } from '../../../shared/accounts.testkit';
import { HUB_MODE_IDS } from '../../../shared/hub-types';
import { createApprovals } from './approvals';
import { createControls, csrfFor, ONCE_MS } from './http';
import { createBotTasks, createJobs, type ProcInfo } from './jobs';

const TOKEN = 'c'.repeat(64);
const GTOKEN = 'd'.repeat(64);
const HEAD = 'ab'.repeat(20);

describe('한눈에 buttons over HTTP', () => {
  let server: http.Server;
  let base = '';
  let home: string;
  let root: string;
  let spawned = 0;
  let t = Date.parse('2026-11-15T05:00:00Z');
  const cookie = `deck_session=${cookieValueFor(TOKEN)}`;
  const guest = `deck_session=${guestCookieValueFor(GTOKEN)}`;
  const csrf = csrfFor(TOKEN);
  const post = (p: string, body: unknown, h: Record<string, string> = {}) => fetch(`${base}/api/hub/ctl/${p}`, { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json', 'x-msg-csrf': csrf, 'x-msg-confirm': 'yes', ...h }, body: JSON.stringify(body) });
  const actions = async () => (await fs.readFile(path.join(root, 'msg-actions.log'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);

  beforeAll(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'glance-http-'));
    root = path.join(home, '.msg');
    await fs.mkdir(path.join(root, 'approvals', 'pending'), { recursive: true });
    await fs.mkdir(path.join(root, 'autopilot'), { recursive: true });
    for (const d of ['ai-msg', 'engineering-shorts']) await fs.mkdir(path.join(home, d));
    const w = (id: string, o: Record<string, unknown>) => fs.writeFile(path.join(root, 'approvals', 'pending', `${id}.json`), JSON.stringify({ id, from: 'bot', mode: 'msg', kind: 'generic', title: 'T', createdAt: '2026-11-15T00:00:00Z', ...o }));
    await w('held1', { from: 'msg-autopilot', kind: 'pr-merge', title: '머지 승인 필요: fix/a-1115' });
    await w('fake1', { from: 'some-bot', kind: 'pr-merge', title: '머지 승인 필요: fix/b-1115' });
    await w('gone1', { from: 'msg-autopilot', kind: 'pr-merge', title: '머지 승인 필요: fix/nope' });
    await w('trm1', { from: 'msg-autopilot', kind: 'pr-merge', mode: 'trading', title: '머지 승인 필요: fix/c-1115' });
    await fs.writeFile(path.join(root, 'autopilot', 'hold.json'), JSON.stringify({ branches: { 'fix/a-1115': '오너 승인 대기', 'fix/z': '미리보기만' } }));
    await fs.writeFile(path.join(root, 'autopilot', 'state.json'), JSON.stringify({ ship: {
      'feat/m1': { result: 'merged', why: 'ok', at: '2026-11-15T01:00:00Z' },
      'feat/m2': { result: 'merged', why: 'ok', at: '2026-11-10T01:00:00Z' },
      'feat/b1': { result: 'blocked', why: '테스트 실패', at: '2026-11-15T02:00:00Z' },
    } }));
    const procs = new Map<number, ProcInfo>();
    const controls = createControls({
      root, home, token: TOKEN, modes: HUB_MODE_IDS, seats: () => [], now: () => t,
      approvals: createApprovals({ root }),
      tasks: createBotTasks({ root }),
      branchHead: async (b) => (b === 'fix/nope' ? null : HEAD),
      jobs: createJobs({ home, secrets: [TOKEN], pickClaude: async () => 'b', proc: async (p) => procs.get(p) ?? null, kill: () => undefined, spawnDetached: async (argv, o) => { spawned++; const pid = 8000 + spawned; procs.set(pid, { pid, alive: true, startTime: 's', cwd: o.cwd, cmdline: argv.join('\0'), cgroup: '' }); return pid; } }),
    });
    const index = new SessionIndex({ roots: rootsOf({ a: path.join(home, 'a'), b: path.join(home, 'b'), c: path.join(home, 'c') }), pinnedFile: path.join(home, 'p.json') });
    const usage = new UsageService({ accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [] }) }) });
    server = http.createServer(createRequestHandler({ token: TOKEN, uiDir: home, usage, index, guest: { token: () => GTOKEN, scope: () => parseGuestScope(null) }, hub: { status: { status: async () => ({ host: 'h', generated_at: 'x', modes: [] }) }, controls } }));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => server.close());

  it('state carries 루프 건강 counted from its own lists (24h merged/blocked, hold.json)', async () => {
    const st = (await (await fetch(`${base}/api/hub/ctl/state`, { headers: { cookie } })).json()) as { glance: { loop: { merged: string[]; blocked: { branch: string }[]; held: { branch: string }[] } } };
    expect(st.glance.loop.merged).toEqual(['feat/m1']);
    expect(st.glance.loop.blocked.map((b) => b.branch)).toEqual(['feat/b1']);
    expect(st.glance.loop.held.map((b) => b.branch).sort()).toEqual(['fix/a-1115', 'fix/z']);
  });

  it('state gives each hub bot its finished-run total (개요 HUD 레벨), and only the hub bots', async () => {
    const st = (await (await fetch(`${base}/api/hub/ctl/state`, { headers: { cookie } })).json()) as { modes: Record<string, { doneTotal?: number }> };
    for (const m of HUB_MODE_IDS) expect(st.modes[m]!.doneTotal, m).toBe(0);
  });

  it('every button needs CSRF + confirm + JSON, like every control', async () => {
    for (const [p, b] of [['approvals/held1/merge', {}], ['approvals/held1/hold', {}], ['ask', { text: 'README 오타 고치기' }]] as const) {
      expect((await post(p, b, { 'x-msg-csrf': 'nope' })).status, p).toBe(403);
      expect((await post(p, b, { 'x-msg-confirm': '' })).status, p).toBe(428);
      expect((await post(p, b, { 'content-type': 'text/plain' })).status, p).toBe(415);
      expect((await post(p, b, { cookie: '' })).status, p).toBe(401);
      expect((await fetch(`${base}/api/hub/ctl/${p}`, { headers: { cookie } })).status, p).toBe(405);
    }
    expect(spawned).toBe(0);
  });

  it('a tailnet guest is refused by the server (no buttons for a guest, and no back door)', async () => {
    for (const [p, b] of [['approvals/held1/merge', {}], ['approvals/held1/decide', { decision: 'approve' }], ['ask', { text: 'README 오타 고치기' }], ['cards/act', { action: 'retry', card: { key: 'r:jobs:x', runId: 'jobs:x' } }]] as const) {
      const r = await post(p, b, { cookie: guest, 'x-msg-csrf': csrf });
      expect(r.status, p).toBe(403);
    }
    expect((await fetch(`${base}/api/hub/ctl/state`, { headers: { cookie: guest } })).status).toBe(403);
    expect(spawned).toBe(0);
  });

  it('「머지 승인」 moves the hold to released at the branch head and approves the card — nothing is merged here', async () => {
    const r = await post('approvals/held1/merge', {});
    expect(r.status).toBe(202);
    const hold = JSON.parse(await fs.readFile(path.join(root, 'autopilot', 'hold.json'), 'utf8')) as { branches: Record<string, string>; released: Record<string, { head: string; by: string }> };
    expect(hold.branches).toEqual({ 'fix/z': '미리보기만' });
    expect(hold.released['fix/a-1115']).toMatchObject({ head: HEAD, by: 'owner(hub)' });
    const ap = await createApprovals({ root }).list();
    expect(ap.decided.find((a) => a.id === 'held1')?.decision?.status).toBe('approved');
    expect(spawned).toBe(0);
    const log = (await actions()).find((l) => l.action === 'approval.merge' && l.result === 'ok');
    expect(log).toMatchObject({ by: 'owner(hub)', id: 'held1', branch: 'fix/a-1115' });
    expect(typeof log!.ts).toBe('string');
  });

  it('「머지 승인」 only for msg-autopilot hold cards; a missing branch or a trading card is refused', async () => {
    expect((await post('approvals/fake1/merge', {})).status).toBe(400);
    expect((await post('approvals/gone1/merge', {})).status).toBe(404);
    expect((await post('approvals/trm1/merge', {})).status).toBe(403);
    expect((await post('approvals/nope/merge', {})).status).toBe(404);
  });

  it('보류 is written down (who, when, which)', async () => {
    expect((await post('approvals/fake1/hold', {})).status).toBe(200);
    expect((await actions()).some((l) => l.action === 'approval.hold' && l.result === 'ok' && l.id === 'fake1')).toBe(true);
  });

  it('봇 감사: state carries the pick-list; only picked ids become 승인함 cards; unknown ids and empty picks are refused', async () => {
    await fs.mkdir(path.join(root, 'usage-audit'), { recursive: true });
    const items = [1, 2].map((n) => ({ id: `empty:x${n}`, kind: '빈 실행', problem: `문제 ${n}`, evidence: `근거 ${n}`, saving: '', action: '제안', weight: n }));
    await fs.writeFile(path.join(root, 'usage-audit', 'bot-audit.json'), JSON.stringify({ at: '2026-12-05T11:30:00Z', items }));
    const st = (await (await fetch(`${base}/api/hub/ctl/state`, { headers: { cookie } })).json()) as { botAudit: { items: { id: string }[] } };
    expect(st.botAudit.items.map((i) => i.id)).toEqual(['empty:x1', 'empty:x2']);
    const before = (await fs.readdir(path.join(root, 'approvals', 'pending'))).length;
    expect((await post('bot-audit/pick', { ids: [] })).status).toBe(400);
    expect((await post('bot-audit/pick', { ids: ['nope'] })).status).toBe(404);
    const r = await post('bot-audit/pick', { ids: ['empty:x2', 'nope'] });
    expect(r.status).toBe(201);
    expect(((await r.json()) as { filed: unknown[]; ignored: string[] })).toMatchObject({ ignored: ['nope'] });
    expect((await fs.readdir(path.join(root, 'approvals', 'pending'))).length).toBe(before + 1);
    expect((await post('bot-audit/pick', { ids: ['empty:x1'] }, { 'x-msg-confirm': 'no' })).status).toBe(428);
  });

  it('바로 시키기: one line becomes a job in its tab; the same line again within 10 minutes is refused (one job)', async () => {
    const r = await post('ask', { text: '쇼츠 썸네일 문구 3개 만들어 줘' });
    expect(r.status).toBe(201);
    const body = (await r.json()) as { mode: string; run: { id: string } };
    expect(body.mode).toBe('video');
    expect(body.run.id).toMatch(/^jobs:/);
    expect(spawned).toBe(1);
    const again = await post('ask', { text: '쇼츠 썸네일 문구 3개 만들어 줘' });
    expect(again.status).toBe(409);
    expect(spawned).toBe(1);
    const brief = await fs.readFile(path.join(home, body.run.id.replace(/^jobs:/, 'jobs/'), 'BRIEF.md'), 'utf8').catch(() => '');
    expect(brief).toContain('쇼츠 썸네일 문구 3개');
    t += ONCE_MS + 1;
    // after the window a press starts again (the owner meant it)
    expect((await post('ask', { text: '쇼츠 썸네일 문구 3개 만들어 줘' })).status).toBe(201);
    expect(spawned).toBe(2);
  });

  it('바로 시키기 never does a forbidden thing: real orders, keys, protected units, a forced restart, trading', async () => {
    for (const text of ['빗썸에 실주문 넣어줘', 'API 키 교체해줘', 'trading-status 재시작', 'hermes-gateway restart', '강제 재시작 해줘', 'cblabx-sr 다시 켜기', '트레이딩 봇 설정 바꿔줘']) {
      const r = await post('ask', { text });
      expect(r.status, text).toBe(403);
    }
    expect(spawned).toBe(2);
  });

  it('바로 시키기: a line asking for a delete, a deploy or a merge goes to 정하실 일, not a job', async () => {
    const r = await post('ask', { text: '오래된 로그 폴더 삭제해 줘' });
    expect(r.status).toBe(202);
    expect(spawned).toBe(2);
    expect((await post('ask', { text: '' })).status).toBe(400);
  });

  it('다시 시키기 (cards/act retry) twice in a row starts one job', async () => {
    const first = (await (await post('ask', { text: '허브 문구 정리' })).json()) as { run: { id: string } };
    const n = spawned;
    // the first job is still alive: a rerun is refused by jobs (409), and the key is let go after a refusal
    const alive = await post('cards/act', { action: 'retry', card: { key: `r:${first.run.id}`, runId: first.run.id } });
    expect(alive.status).toBe(409);
    expect(spawned).toBe(n);
  });
});
