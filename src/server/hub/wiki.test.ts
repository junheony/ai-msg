import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanWikiPath, createWikiService, isForbiddenName, serveWiki } from './wiki';
import { HIDDEN } from './wikiRedact';

let root = '';
let outside = '';
const IP = ['10', '1', '2', '3'].join('.');
const TOKEN = 'gh' + 'p_' + 'Xy7'.repeat(12);
const w = (rel: string, text: string) => fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true }).then(() => fs.writeFile(path.join(root, rel), text));
const noGit = async () => null;

beforeEach(async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'wiki-'));
  root = path.join(base, 'wiki');
  outside = path.join(base, 'outside');
  await fs.mkdir(root, { recursive: true });
  await fs.mkdir(outside, { recursive: true });
});
afterEach(async () => { await fs.rm(path.dirname(root), { recursive: true, force: true }); });

describe('cleanWikiPath', () => {
  it('lets a plain relative .md path through', () => {
    expect(cleanWikiPath('bots/ai-msg.md')).toBe('bots/ai-msg.md');
    expect(cleanWikiPath('00-start-here-rules.md')).toBe('00-start-here-rules.md');
    expect(cleanWikiPath('log/2026-11.MD')).toBe('log/2026-11.MD');
    expect(cleanWikiPath(encodeURIComponent('work/한글.md'))).toBeNull(); // still percent-encoded: the caller decodes once, a second layer is refused
    expect(cleanWikiPath('work/한글.md')).toBe('work/한글.md');
  });
  it('refuses traversal, absolute and odd paths, other file types, dot-folders, env files and backups', () => {
    for (const bad of [
      '../etc/passwd.md', 'a/../../b.md', '/etc/hosts.md', '..%2Fsecret.md', '%2e%2e/secret.md', 'a/%2e%2e/b.md', 'a\\b.md', 'a/./b.md', 'a//b.md', 'C:/x.md', 'a/b.md\0', 'a/b.md%00',
      '.git/config.md', '.env.md', 'bots/.env.md', 'bots/x.env.md', 'bots/quant.md.bak_20261202-0125', 'goals/blog.md.bak-1.md', 'bots/x.bak.md', 'pipelines.json', 'notes.txt', 'README', 'node_modules/x/readme.md', '', 'a/b/c/d/e/f/g/h.md',
    ]) expect(cleanWikiPath(bad), bad).toBeNull();
    expect(cleanWikiPath(undefined)).toBeNull();
    expect(cleanWikiPath(42)).toBeNull();
    expect(cleanWikiPath('x'.repeat(400) + '.md')).toBeNull();
  });
  it('names the forbidden file names', () => {
    for (const n of ['.env', '.env.local', 'a.env.md', '.git', 'x.bak', 'x.md.bak_2026', 'x.bak-1']) expect(isForbiddenName(n), n).toBe(true);
    for (const n of ['environment.md', 'back-up.md', 'README.md', 'bots']) expect(isForbiddenName(n), n).toBe(false);
  });
});

describe('wiki service: index', () => {
  it('lists only .md pages (folder, title, updated line), never env files, backups, dot-folders or other types', async () => {
    await w('README.md', 'updated: 2026-12-01, source: x\n\n# 위키 시작\n');
    await w('bots/ai-msg.md', '# Ai-MSG 봇\n\ntext');
    await w('bots/quant.md.bak_20261202-0125', '# old');
    await w('goals/blog.md.bak-1', '# old');
    await w('.env', 'SECRET=1');
    await w('.git/HEAD.md', '# git');
    await w('notes.txt', 'x');
    await w('pipelines.json', '{}');
    await w('node_modules/pkg/readme.md', '# dep');
    await w('work/decisions.md', '# 결정 기록');
    const svc = createWikiService(root, { run: noGit });
    const idx = await svc.index();
    expect(idx.file).toBe('ok');
    expect(idx.docs.map((d) => d.path)).toEqual(['README.md', 'bots/ai-msg.md', 'work/decisions.md']);
    expect(idx.docs[0]).toMatchObject({ title: '위키 소개', folder: '', updated: '2026-12-01' });
    expect(idx.docs[1]).toMatchObject({ title: 'Ai-MSG 봇 노트', folder: 'bots', updated: null });
    expect(idx.pinned).toEqual([{ path: 'work/decisions.md', label: '결정 기록' }]);
    expect(idx.recent).toEqual([]);
  });

  it('says missing when there is no wiki folder', async () => {
    expect(await createWikiService(path.join(root, 'nope'), { run: noGit }).index()).toEqual({ file: 'missing', docs: [], recent: [], pinned: [], openDecisions: [], settled: [] });
  });

  it('does not follow a symlink out of the wiki, for a file or a folder', async () => {
    await w('ok.md', '# ok');
    await fs.writeFile(path.join(outside, 'secret.md'), '# secret outside');
    await fs.symlink(path.join(outside, 'secret.md'), path.join(root, 'link.md'));
    await fs.symlink(outside, path.join(root, 'linkdir'));
    const svc = createWikiService(root, { run: noGit });
    expect((await svc.index()).docs.map((d) => d.path)).toEqual(['ok.md']);
    expect(await svc.doc('link.md')).toBeNull();
    expect(await svc.doc('linkdir/secret.md')).toBeNull();
    expect((await svc.search('secret')).hits).toEqual([]);
  });

  it('builds the recent list from git log: newest first, each page once, only pages the wiki lists, a plain Korean line instead of the commit text', async () => {
    await w('a.md', '# A');
    await w('bots/b.md', '# B');
    const log = [
      '\x1e2026-12-08T10:00:00+09:00\x1fbots/trading-room: Bot notes — SR paper self-improvement loop (2026-12-08)\n\na.md\n.env\nbots/gone.md\n',
      '\x1e2026-12-07T10:00:00+09:00\x1fdocs: 인수인계\n\nbots/b.md\na.md\n../escape.md\n',
      '\x1enot a date\x1fjunk\n\nbots/b.md\n',
    ].join('');
    const calls: string[][] = [];
    const svc = createWikiService(root, { run: async (_cwd, args) => { calls.push(args); return log; } });
    const idx = await svc.index();
    expect(idx.recent).toEqual([
      { path: 'a.md', at: '2026-12-08T10:00:00+09:00', line: '내용이 바뀌었어요.' },
      { path: 'bots/b.md', at: '2026-12-07T10:00:00+09:00', line: '봇 노트가 갱신됐어요.' },
    ]);
    expect(calls[0]![0]).toBe('log'); // read-only git only
  });

  it('keeps the script-made pages out of the recent list: the morning digest, the automatic handoff, the X tips and the evaluation cases', async () => {
    for (const f of ['log/digest/2026-12-08.md', 'handoff/HANDOFF-latest.md', 'xtip-20261208.md', 'evals/hub-ui-preview/cases/x/great.md', 'log/autopilot/2026-12-08.md', 'bots/quant.md']) await w(f, '# t');
    const log = [
      '\x1e2026-12-08T09:00:00+09:00\x1fdigest: 2026-12-08 morning digest (auto, tools/morning-digest.sh)\n\nlog/digest/2026-12-08.md\nhandoff/HANDOFF-latest.md\n',
      '\x1e2026-12-08T08:00:00+09:00\x1fbots: 봇 노트\n\nxtip-20261208.md\nevals/hub-ui-preview/cases/x/great.md\nlog/autopilot/2026-12-08.md\nbots/quant.md\n',
    ].join('');
    const idx = await createWikiService(root, { run: async () => log }).index();
    expect(idx.recent.map((r) => r.path)).toEqual(['bots/quant.md']);
    expect(idx.docs).toHaveLength(6); // still browsable in their own folders
  });

  it('shows no recent list when git fails', async () => {
    await w('a.md', '# A');
    expect((await createWikiService(root, { run: async () => null }).index()).recent).toEqual([]);
  });
});

describe('wiki service: one page', () => {
  it('returns the page, redacted, with its last change', async () => {
    await w('bots/x.md', `# 제목\n\nhost ${IP}\ntoken=${TOKEN}\n`);
    const svc = createWikiService(root, { run: async () => '2026-12-08T09:00:00+09:00\x1ffix: 메모 ' + IP + '\n' });
    const d = await svc.doc('bots/x.md');
    expect(d).not.toBeNull();
    expect(d!.body).toBe(`# 제목\n\nhost ${HIDDEN}\ntoken=${HIDDEN}\n`);
    expect(d!.hidden).toBe(2);
    expect(d!.title).toBe('제목');
    expect(d!.truncated).toBe(false);
    expect(d!.lastAt).toBe('2026-12-08T09:00:00+09:00');
    expect(JSON.stringify(d)).not.toContain(IP);
    expect(JSON.stringify(d)).not.toContain(TOKEN);
  });

  it('answers null for anything that is not an allowed page', async () => {
    await w('a.md', '# a');
    await w('.env', 'SECRET=abc');
    await w('x.md.bak_1', 'old');
    await w('dir.md/inner.md', '# inner'); // a folder named like a page
    await fs.writeFile(path.join(outside, 'o.md'), '# outside');
    const svc = createWikiService(root, { run: noGit });
    for (const bad of ['../outside/o.md', '.env', 'x.md.bak_1', 'dir.md', '/etc/passwd', `${root}/a.md`, 'a.md/', 'missing.md', null, 7]) expect(await svc.doc(bad), String(bad)).toBeNull();
    expect((await svc.doc('a.md'))?.title).toBe('기본 문서');
  });

  it('cuts a very long page and says so; a page over the file limit is not served', async () => {
    await w('long.md', '# long\n' + 'word '.repeat(100_000));
    await w('huge.md', 'x'.repeat(1_600_000));
    const svc = createWikiService(root, { run: noGit });
    const d = await svc.doc('long.md');
    expect(d!.truncated).toBe(true);
    expect(d!.body.length).toBe(400_000);
    expect(await svc.doc('huge.md')).toBeNull();
  });
});

describe('wiki service: search', () => {
  it('finds words in any order, ranks title and path above body, and shows a snippet', async () => {
    await w('bots/ai-msg.md', '# Ai-MSG\n\nThe deploy queue restarts once.');
    await w('log/2026-11.md', '# log\n\nWe talked about deploy and queue and more. ' + 'filler '.repeat(40) + 'deploy deploy');
    await w('work/deploy.md', '# 배포 안내\n\nnothing else');
    const svc = createWikiService(root, { run: noGit });
    const r = await svc.search('  QUEUE   deploy ');
    expect(r.q).toBe('QUEUE deploy');
    expect(r.hits.map((h) => h.path)).toEqual(['log/2026-11.md', 'bots/ai-msg.md']);
    expect(r.hits[1]!.snippet).toContain('deploy queue');
    expect((await svc.search('배포')).hits.map((h) => h.path)).toEqual(['work/deploy.md']);
    expect((await svc.search('zzzz')).hits).toEqual([]);
    expect((await svc.search('')).hits).toEqual([]);
    expect((await svc.search(undefined)).total).toBe(0);
  });

  it('cannot find what the reader hides', async () => {
    await w('a.md', `# a\n\nssh max@${IP}\ntoken=${TOKEN}\nsafe words`);
    const svc = createWikiService(root, { run: noGit });
    expect((await svc.search(IP)).hits).toEqual([]);
    expect((await svc.search(TOKEN)).hits).toEqual([]);
    const r = await svc.search('ssh');
    expect(r.hits).toHaveLength(1);
    expect(r.hits[0]!.snippet).toContain(HIDDEN);
    expect(JSON.stringify(r)).not.toContain(IP);
  });

  it('caps the list and the query, and picks up an edited page without a restart', async () => {
    for (let i = 0; i < 60; i += 1) await w(`n/p${String(i).padStart(2, '0')}.md`, `# page ${i}\n\ncommon`);
    let t = 1_000;
    const svc = createWikiService(root, { run: noGit, now: () => t });
    const r = await svc.search('common ' + 'x'.repeat(400));
    expect(r.q.length).toBe(120);
    const r2 = await svc.search('common');
    expect(r2.total).toBe(60);
    expect(r2.hits).toHaveLength(50);
    await w('n/p00.md', '# page 0\n\nuniquewordhere');
    t += 60_000;
    expect((await svc.search('uniquewordhere')).hits.map((h) => h.path)).toEqual(['n/p00.md']);
  });
});

describe('serveWiki', () => {
  const call = async (method: string, qs: string, svc = createWikiService(root, { run: noGit })) => {
    const res = { headers: {} as Record<string, string>, status: 0, body: '', setHeader(k: string, v: string) { this.headers[k] = v; }, writeHead(s: number, h: Record<string, string>) { this.status = s; Object.assign(this.headers, h); }, end(b: string) { this.body = b; } };
    await serveWiki(svc, method, new URLSearchParams(qs), res as never);
    return res;
  };
  it('is GET only, never cached, and 404s a page it will not serve', async () => {
    await w('a.md', '# a');
    for (const m of ['POST', 'PUT', 'DELETE', undefined]) expect((await call(m as string, '')).status).toBe(405);
    const idx = await call('GET', '');
    expect(idx.status).toBe(200);
    expect(idx.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(idx.body).docs).toHaveLength(1);
    expect((await call('GET', 'path=a.md')).status).toBe(200);
    expect((await call('GET', 'path=..%2F..%2Fetc%2Fpasswd.md')).status).toBe(404);
    expect((await call('GET', 'path=.env')).status).toBe(404);
    expect(JSON.parse((await call('GET', 'q=a')).body).hits).toHaveLength(1);
  });
});
