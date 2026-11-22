import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cookieValueFor } from './auth';
import { createRequestHandler } from './http';
import { SessionIndex } from './sessions/SessionIndex';
import { UsageService } from './usage/UsageService';
import { rootsOf, testRegistry } from '../shared/accounts.testkit';
import type { ProjectEntry } from '../shared/session-types';
import type { ListCounts, SessionPage } from '../shared/sessionPage';

const TOKEN = 'e'.repeat(64);
const cookie = { cookie: `deck_session=${cookieValueFor(TOKEN)}` };
const NEW = '11111111-1111-4111-8111-111111111111';
const OLD = '22222222-2222-4222-8222-222222222222';
const DAY = 86_400_000;
let base = '';
let server: http.Server;
let dir: string;

beforeAll(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'deck-page-')));
  const root = path.join(dir, 'b');
  await fs.mkdir(path.join(root, '-w-p'), { recursive: true });
  for (const [id, title, at] of [[NEW, 'fresh work', Date.now() - DAY], [OLD, '지난 분기 정리', Date.now() - 61 * DAY]] as const) {
    const f = path.join(root, '-w-p', `${id}.jsonl`);
    await fs.writeFile(f, JSON.stringify({ type: 'user', cwd: '/w/p', message: { role: 'user', content: title } }) + '\n');
    await fs.utimes(f, at / 1000, at / 1000);
  }
  const index = new SessionIndex({ roots: rootsOf({ a: path.join(dir, 'a'), b: root, c: path.join(dir, 'c') }), pinnedFile: path.join(dir, 'p.json') });
  await index.refresh();
  const usage = new UsageService({ accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [] }) }) });
  server = http.createServer(createRequestHandler({ token: TOKEN, uiDir: dir, usage, index, home: dir, onIndexChanged: () => {} }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => { server.close(); await fs.rm(dir, { recursive: true, force: true }); });

const ids = (ps: ProjectEntry[]) => ps.flatMap((p) => p.sessions.map((s) => s.sessionId));
const page = async (q: string) => (await (await fetch(`${base}/api/sessions/page?${q}`, { headers: cookie })).json()) as SessionPage;

describe('slim bootstrap + /api/sessions/page', () => {
  it('bootstrap leaves the 60-day session out but counts it; the page endpoint lists it', async () => {
    const boot = (await (await fetch(`${base}/api/bootstrap`, { headers: cookie })).json()) as { projects: ProjectEntry[]; listCounts: ListCounts };
    expect(ids(boot.projects)).toEqual([NEW]);
    expect(boot.listCounts).toEqual({ total: 2, auto: 0, archived: 1 });
    const archived = await page('group=archived');
    expect(archived.total).toBe(boot.listCounts.archived);
    expect(archived.projects[0]!.sessions[0]).toMatchObject({ sessionId: OLD, archived: true, aged: true });
    expect((await page('group=all')).total).toBe(boot.listCounts.total);
  });

  it('a title search and an id find the archived session; paging stops with next = null', async () => {
    expect(ids((await page(`q=${encodeURIComponent('분기')}`)).projects)).toEqual([OLD]);
    expect(ids((await page(`id=${OLD}`)).projects)).toEqual([OLD]);
    expect(await page('group=all&limit=1')).toMatchObject({ total: 2, offset: 0, next: 1 });
    expect(await page('group=all&offset=1&limit=1')).toMatchObject({ total: 2, offset: 1, next: null });
  });

  it('needs the login cookie', async () => {
    expect((await fetch(`${base}/api/sessions/page?group=all`)).status).toBe(401);
  });
});
