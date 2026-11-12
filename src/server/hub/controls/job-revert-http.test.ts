import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rootsOf, testRegistry } from '../../../shared/accounts.testkit';
import { HUB_MODE_IDS } from '../../../shared/hub-types';
import { cookieValueFor } from '../../auth';
import { guestCookieValueFor, parseGuestScope } from '../../guest';
import { createRequestHandler } from '../../http';
import { SessionIndex } from '../../sessions/SessionIndex';
import { UsageService } from '../../usage/UsageService';
import { createApprovals } from './approvals';
import { createControls, csrfFor } from './http';
import { createBotTasks, createJobs } from './jobs';

const TOKEN = 'd'.repeat(64);
const GTOKEN = 'a'.repeat(64);
const sh = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();

describe('되돌리기 over HTTP: owner only, queued, no hash on the wire', () => {
  let server: http.Server;
  let base = '';
  let runId = '';
  let wt = '';
  const queued: [string, string][] = [];
  const owner = `deck_session=${cookieValueFor(TOKEN)}`;
  const guest = `deck_session=${guestCookieValueFor(GTOKEN)}`;
  const csrf = csrfFor(TOKEN);
  const post = (cookie: string, p: string, body: unknown, h: Record<string, string> = {}) => fetch(`${base}${p}`, { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json', 'x-msg-csrf': csrf, 'x-msg-confirm': 'yes', ...h }, body: JSON.stringify(body) });

  beforeAll(async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'rv-http-'));
    const main = path.join(home, 'ai-msg');
    await fs.mkdir(main, { recursive: true });
    sh(main, 'init', '-q', '-b', 'main');
    sh(main, 'config', 'user.email', 't@example.com');
    sh(main, 'config', 'user.name', 't');
    await fs.writeFile(path.join(main, 'a.txt'), 'base\n');
    sh(main, 'add', '-A');
    sh(main, 'commit', '-qm', 'base');
    const root = path.join(home, '.msg');
    const jobs = createJobs({ home, spawnDetached: async () => 4242424, proc: async () => null });
    const out = await jobs.create({ mode: 'msg', engine: 'codex', brief: '# 작업\n할 일', cwd: main });
    runId = out.run.id;
    wt = path.join(home, 'jobs', path.basename(out.jobDir), 'wt');
    for (const [i, t] of ['one', 'two', 'three'].entries()) { await fs.writeFile(path.join(wt, 'a.txt'), `${t}\n`); sh(wt, 'add', '-A'); sh(wt, 'commit', '-qm', `${i + 1}번째 일`); }
    const controls = createControls({ root, home, token: TOKEN, modes: HUB_MODE_IDS, seats: () => [], approvals: createApprovals({ root }), tasks: createBotTasks({ root }), jobs, deploy: { request: async (by, ref) => { queued.push([by, ref]); } } });
    const roots = { a: path.join(home, 'a'), b: path.join(home, 'b'), c: path.join(home, 'c') };
    const index = new SessionIndex({ roots: rootsOf(roots), pinnedFile: path.join(home, 'p.json') });
    const usage = new UsageService({ accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [] }) }) });
    server = http.createServer(createRequestHandler({ token: TOKEN, uiDir: home, usage, index, guest: { token: () => GTOKEN, scope: () => parseGuestScope(null) }, hub: { status: { status: async () => ({ host: 'h', generated_at: 'x', modes: [] }) }, controls } }));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => server.close());

  const url = (op: string) => `/api/hub/ctl/runs/${encodeURIComponent(runId)}/${op}`;

  it('shows steps to the owner without any hash', async () => {
    const res = await fetch(`${base}${url('steps')}`, { headers: { cookie: owner } });
    expect(res.status).toBe(200);
    const text = await res.text();
    const j = JSON.parse(text) as { checkpoints: { n: number; subject: string }[] };
    expect(j.checkpoints.map((c) => c.subject)).toEqual(['1번째 일', '2번째 일', '3번째 일']);
    expect(text).not.toMatch(/[0-9a-f]{40}/);
  });

  it('a guest gets 403 on steps and on revert, and nothing changes', async () => {
    const head = sh(wt, 'rev-parse', 'HEAD');
    expect((await fetch(`${base}${url('steps')}`, { headers: { cookie: guest } })).status).toBe(403);
    expect((await post(guest, url('revert'), { step: 1 })).status).toBe(403);
    expect(sh(wt, 'rev-parse', 'HEAD')).toBe(head);
    expect(queued).toEqual([]);
  });

  it('the owner needs the CSRF value and the confirm; only then one revert commit is made and queued', async () => {
    expect((await post(owner, url('revert'), { step: 1 }, { 'x-msg-csrf': 'nope' })).status).toBe(403);
    expect((await post(owner, url('revert'), { step: 1 }, { 'x-msg-confirm': 'no' })).status).toBe(428);
    expect((await post(owner, url('revert'), { step: 'x' })).status).toBe(400);
    expect(queued).toEqual([]);
    const res = await post(owner, url('revert'), { step: 1 });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ ok: true, undone: 2, queued: true });
    expect(queued).toEqual([['ai-msg-bot', sh(wt, 'rev-parse', 'HEAD')]]);
    expect(await fs.readFile(path.join(wt, 'a.txt'), 'utf8')).toBe('one\n');
  });
});
