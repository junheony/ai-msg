import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { plainText, rawBits } from '../../shared/products-types';
import { bodyVerdict, checkHealth, createProductsService, lifeFrom, parseFrontMatter, productOf, sortTodos, todoOf, type FetchLike } from './products';

const FILE = `---
slug: bbai
name: BoredBrain (BBai)
ownerBot: Web3- BBai
status: live          # 파일의 선언
url: https://boredbrain.app
extraUrls:
  - label: UpDown
    href: https://boredbrain.app/updown
  - label: bad
    href: javascript:alert(1)
healthCheckUrl: https://boredbrain.app/api/health
lastDeploy: "2026-11-10 12:37"
lastDeployNote: 'it''s logged'
metrics: []
todos:
  - text: "plain open item"
    owner: false
    status: open
  - text: "[오너] marked in text"
  - text: "done one"
    owner: true
    status: done
  - text: "release 승인: 765320e"
    owner: true
    source: "카드 20261120T194823Z"
    uncertain: true
blockers:
  - "프로덕션 배포는 오너 승인 필요"
  - token: abcdef123456
updated: "2026-11-21T07:05:00+09:00"
---

# 본문은 화면에 안 나옴
`;

describe('parseFrontMatter', () => {
  it('reads scalars, comments, quotes, [] and lists of maps', () => {
    const fm = parseFrontMatter(FILE)!;
    expect(fm.status).toBe('live');
    expect(fm.lastDeploy).toBe('2026-11-10 12:37');
    expect(fm.lastDeployNote).toBe("it's logged");
    expect(fm.metrics).toEqual([]);
    expect(fm.extraUrls).toEqual([{ label: 'UpDown', href: 'https://boredbrain.app/updown' }, { label: 'bad', href: 'javascript:alert(1)' }]);
    expect((fm.todos as unknown[]).length).toBe(4);
  });
  it('null without the --- fence, and a null value stays null', () => {
    expect(parseFrontMatter('slug: x\nname: y')).toBeNull();
    expect(parseFrontMatter('---\nslug: x\n')).toBeNull();
    expect(parseFrontMatter('---\nlastDeploy: null\nlist:\n- a\n- b\n---')).toEqual({ lastDeploy: null, list: ['a', 'b'] });
  });
});

describe('productOf', () => {
  it('builds the product: unsafe links dropped, owner items first, done last', () => {
    const p = productOf(FILE, '/x/bbai.md');
    if ('why' in p) throw new Error(p.why);
    expect(p.slug).toBe('bbai');
    expect(p.extraUrls).toEqual([{ label: 'UpDown', href: 'https://boredbrain.app/updown' }]);
    expect(p.healthCheckUrl).toBe('https://boredbrain.app/api/health');
    expect(p.todos.map((t) => [t.text, t.owner, t.done])).toEqual([
      ['marked in text', true, false],
      ['원문은 출처 보기에 있어요', true, false],
      ['plain open item', false, false],
      ['done one', true, true],
    ]);
    expect(p.todos[1]).toMatchObject({ uncertain: true, source: '카드 20261120T194823Z', raw: 'release 승인: 765320e' });
    expect(p.todos[0]!.raw).toBeNull();
    expect(p.blockers).toEqual(['프로덕션 배포는 오너 승인 필요']);
    expect(p.metrics).toEqual([]);
    expect(p.file).toBe('bbai.md');
  });
  it('a missing field reads as null (the page says 미수집)', () => {
    const p = productOf('---\nname: Bare\n---\n', 'bare.md');
    if ('why' in p) throw new Error(p.why);
    expect(p).toMatchObject({ slug: 'bare', url: null, healthCheckUrl: null, lastDeploy: null, declared: null, todos: [], metrics: [], blockers: [] });
  });
  it('refuses a file with no front matter, no name or a bad slug', () => {
    expect(productOf('# just notes', 'a.md')).toHaveProperty('why');
    expect(productOf('---\nslug: a\n---', 'a.md')).toHaveProperty('why');
    expect(productOf('---\nslug: ../x\nname: n\n---', 'a.md')).toHaveProperty('why');
  });
  it('masks a credential shape written by mistake', () => {
    const p = productOf('---\nname: X\nblockers:\n  - "password: hunter22222"\n---', 'x.md');
    if ('why' in p) throw new Error(p.why);
    expect(p.blockers[0]).not.toContain('hunter');
  });
});

describe('todoOf / sortTodos', () => {
  it('understands owner: true and a leading [오너] / (오너)', () => {
    expect(todoOf('[오너] a')).toMatchObject({ text: 'a', owner: true, done: false });
    expect(todoOf({ text: '(오너) b' })).toMatchObject({ text: 'b', owner: true });
    expect(todoOf({ text: 'c', owner: true, status: 'done' })).toMatchObject({ owner: true, done: true });
    expect(todoOf({ text: '' })).toBeNull();
  });
  it('keeps file order within a group', () => {
    const t = (text: string, owner: boolean, done = false) => ({ text, owner, done, source: null, raw: null, uncertain: false });
    expect(sortTodos([t('a', false), t('b', true), t('c', false, true), t('d', true)]).map((x) => x.text)).toEqual(['b', 'd', 'a', 'c']);
  });
});

describe('display text carries no ids', () => {
  it('rawBits finds hashes, env names, paths, card ids', () => {
    expect(rawBits('release 승인: 765320e')).toContain('765320e');
    expect(rawBits('MSG_DEPLOY_SKIP_FRESH 켜짐').length).toBeGreaterThan(0);
    expect(rawBits('~/wiki/products/bbai.md 정리').length).toBeGreaterThan(0);
    expect(rawBits('카드 20261120T194823Z').length).toBeGreaterThan(0);
    expect(rawBits('시즌 리셋 승인')).toEqual([]);
    expect(rawBits('2026-11-21 배포 12건')).toEqual([]);
    expect(rawBits('12/1 정산 (debate_stake 포함)')).toContain('debate_stake');
    expect(plainText('12/1 정산 (debate_stake 포함)')).toBe('12/1 정산');
  });
  it('plainText keeps the plain clause or gives up', () => {
    expect(plainText('~/wiki/products/bbai.md 정리 필요')).toBe('정리 필요');
    expect(plainText('release 승인: 765320e')).toBe('');
    expect(rawBits(plainText('배포 승인 대기: release-20261120T1948 (MSG_FOO=1)'))).toEqual([]);
  });
  it('a leaky deploy note moves to the source; accent must be #rrggbb', () => {
    const p = productOf('---\nname: X\naccent: "#8FA8E8"\nlastDeploySource: 기록\nlastDeployNote: "배포 완료 — BUILD_ID=abc123def"\n---', 'x.md');
    if ('why' in p) throw new Error(p.why);
    expect(p.lastDeployNote).toBe('배포 완료');
    expect(p.lastDeploySource).toContain('BUILD_ID');
    expect(p.accent).toBe('#8fa8e8');
    const q = productOf('---\nname: X\naccent: red\n---', 'x.md');
    if ('why' in q) throw new Error(q.why);
    expect(q.accent).toBeNull();
  });
  it('the live wiki files show no hash, env name or path (when present)', async () => {
    const live = path.join(os.homedir(), 'wiki', 'products');
    const names = await fs.readdir(live).catch(() => null);
    if (!names) return;
    for (const n of names.filter((x) => x.endsWith('.md') && x !== 'README.md')) {
      const p = productOf(await fs.readFile(path.join(live, n), 'utf8'), n);
      if ('why' in p) continue;
      for (const t of [...p.todos.map((x) => x.text), ...p.blockers, p.lastDeployNote ?? '']) expect(rawBits(t), `${n}: ${t}`).toEqual([]);
    }
  });
});

const res = (status: number, body: string, headers: Record<string, string> = {}) => new Response(status >= 300 && status < 400 ? null : body, { status, headers });

describe('checkHealth', () => {
  it('200 + {ok:true} and 200 + {status:"ok"} are up; code and ms only', async () => {
    for (const body of ['{"ok":true,"ts":1,"db":true}', '{"status":"ok"}', '{"uptime":3}']) {
      const h = await checkHealth('https://a.test/api/health', async () => res(200, body));
      expect(h).toMatchObject({ state: 'up', code: 200, reason: null });
      expect(typeof h.ms).toBe('number');
      expect(JSON.stringify(h)).not.toContain('uptime');
    }
  });
  it('sends a plain GET: no cookie, no auth, manual redirects', async () => {
    let seen: RequestInit | null = null;
    await checkHealth('https://a.test/h', async (_u, init) => { seen = init; return res(200, '{}'); });
    expect(seen).toMatchObject({ method: 'GET', redirect: 'manual', credentials: 'omit' });
    const h = (seen as unknown as RequestInit).headers as Record<string, string>;
    expect(Object.keys(h).map((k) => k.toLowerCase())).not.toContain('cookie');
    expect(Object.keys(h).map((k) => k.toLowerCase())).not.toContain('authorization');
  });
  it('a failing code is down with the code', async () => {
    expect(await checkHealth('https://a.test/h', async () => res(503, 'busy'))).toMatchObject({ state: 'down', code: 503, reason: 'HTTP 503' });
  });
  it('a 200 that says it failed is down; an odd body is unknown', async () => {
    expect(await checkHealth('https://a.test/h', async () => res(200, '{"ok":false}'))).toMatchObject({ state: 'down' });
    expect(await checkHealth('https://a.test/h', async () => res(200, '{"status":"error"}'))).toMatchObject({ state: 'down' });
    expect(await checkHealth('https://a.test/h', async () => res(200, '<html>login</html>'))).toMatchObject({ state: 'unknown', reason: '응답이 JSON이 아님' });
    expect(bodyVerdict('[1,2]').state).toBe('unknown');
  });
  it('a connection error is down: 연결 실패', async () => {
    expect(await checkHealth('https://a.test/h', async () => { throw new TypeError('fetch failed'); })).toMatchObject({ state: 'down', code: null, reason: '연결 실패' });
  });
  it('a slow answer times out', async () => {
    const hang: FetchLike = (_u, init) => new Promise((_, rej) => init.signal!.addEventListener('abort', () => rej(init.signal!.reason)));
    const h = await checkHealth('https://a.test/h', hang, 40);
    expect(h).toMatchObject({ state: 'down', code: null });
    expect(h.reason).toMatch(/^시간 초과/);
  });
  it('follows a same-host redirect, never another host', async () => {
    const calls: string[] = [];
    const f: FetchLike = async (u) => { calls.push(u); return u.endsWith('/h') ? res(301, '', { location: '/h2' }) : res(200, '{"ok":true}'); };
    expect(await checkHealth('https://a.test/h', f)).toMatchObject({ state: 'up' });
    expect(calls).toEqual(['https://a.test/h', 'https://a.test/h2']);
    const away: string[] = [];
    const g: FetchLike = async (u) => { away.push(u); return res(302, '', { location: 'https://evil.test/h' }); };
    expect(await checkHealth('https://a.test/h', g)).toMatchObject({ state: 'unknown', code: 302 });
    expect(away).toEqual(['https://a.test/h']);
  });
  it('a bad URL is unknown without a request', async () => {
    expect(await checkHealth('not a url', async () => { throw new Error('should not run'); })).toMatchObject({ state: 'unknown', code: null });
  });
});

describe('lifeFrom', () => {
  it('the GET wins over the file', () => {
    const h = (state: 'up' | 'down' | 'unknown', reason: string | null = null) => ({ state, code: null, ms: 1, reason, at: 't' });
    expect(lifeFrom('live', h('down', '시간 초과 (5초)'))).toEqual({ life: 'down', lifeReason: '시간 초과 (5초)' });
    expect(lifeFrom('down', h('up')).life).toBe('live');
    expect(lifeFrom('down', h('up')).lifeReason).toContain('헬스 응답 정상');
    expect(lifeFrom('live', h('unknown', '응답이 JSON이 아님'))).toEqual({ life: 'unknown', lifeReason: '응답이 JSON이 아님' });
    expect(lifeFrom('live', null).life).toBe('unknown');
  });
});

describe('createProductsService', () => {
  let dir: string;
  beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'products-')); });
  afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

  it('a missing folder is an empty board, not an error', async () => {
    const r = await createProductsService({ dir: path.join(dir, 'nope') }).get();
    expect(r).toMatchObject({ products: [], dir: 'missing', skipped: [] });
  });
  it('an empty folder (README only) is empty', async () => {
    await fs.writeFile(path.join(dir, 'README.md'), '---\nname: not a product\n---');
    expect((await createProductsService({ dir }).get()).dir).toBe('empty');
  });
  it('reads every product, checks health in parallel, skips a broken file with why', async () => {
    await fs.writeFile(path.join(dir, 'bbai.md'), FILE);
    await fs.writeFile(path.join(dir, 'soh.md'), '---\nslug: soh\nname: SoH\nstatus: live\nhealthCheckUrl: https://soh.test/api/health\n---');
    await fs.writeFile(path.join(dir, 'notes.md'), '# no front matter');
    const hits: string[] = [];
    const f: FetchLike = async (u) => { hits.push(u); return u.includes('soh') ? res(503, '') : res(200, '{"ok":true,"db":true}'); };
    const r = await createProductsService({ dir, fetch: f, now: () => Date.parse('2026-11-21T00:00:00Z') }).get();
    expect(r.dir).toBe('ok');
    expect(r.products.map((p) => [p.slug, p.life])).toEqual([['bbai', 'live'], ['soh', 'down']]);
    expect(r.products[1]!.lifeReason).toBe('HTTP 503');
    expect(r.skipped).toEqual([{ file: 'notes.md', why: expect.any(String) }]);
    expect(hits.sort()).toEqual(['https://boredbrain.app/api/health', 'https://soh.test/api/health']);
    expect(r.checkedAt).toBe('2026-11-21T00:00:00.000Z');
    expect(JSON.stringify(r)).not.toContain('"db"');
    expect(r.products[0]).not.toHaveProperty('healthCheckUrl');
  });

  it('the live seed files parse (when this machine has the wiki)', async () => {
    const live = path.join(os.homedir(), 'wiki', 'products');
    const names = await fs.readdir(live).catch(() => null);
    if (!names) return;
    for (const n of names.filter((x) => x.endsWith('.md') && x !== 'README.md')) {
      const p = productOf(await fs.readFile(path.join(live, n), 'utf8'), n);
      expect(p, n).not.toHaveProperty('why');
      if (!('why' in p)) {
        expect(p.healthCheckUrl, n).toMatch(/^https:\/\//);
        expect(p.todos.length, n).toBeGreaterThan(0);
        // owner items lead the list
        const firstOther = p.todos.findIndex((t) => !t.owner || t.done);
        if (firstOther >= 0) expect(p.todos.slice(firstOther).some((t) => t.owner && !t.done), n).toBe(false);
      }
    }
  });
});
