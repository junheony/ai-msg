import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBlogService, parseMeta, postsFromMeta, type BlogPaths } from './blog';

describe('parseMeta', () => {
  it('reads scalars, wrapped scalars, both list forms and one level of map', () => {
    const meta = parseMeta(['title: \'it\'\'s long', '  and wrapped\'', 'platform_targets: [wordpress, tistory]', 'tags:', '- a', '- b', 'published:', '  url: https://x.test/1', '  published_at: \'2026-11-06T23:08:00+09:00\'', 'quality_gate:', '  items:', '    A1: PASS', 'status: DONE # moved'].join('\n'));
    expect(meta.title).toBe("it's long and wrapped");
    expect(meta.platform_targets).toEqual(['wordpress', 'tistory']);
    expect(meta.tags).toEqual(['a', 'b']);
    expect(meta.published).toEqual({ url: 'https://x.test/1', published_at: '2026-11-06T23:08:00+09:00' });
    expect(meta.status).toBe('DONE');
  });
});

describe('postsFromMeta', () => {
  it('makes one card per channel and gives each the link on its own host', () => {
    const posts = postsFromMeta({ title: 'T', platform_targets: ['tistory', 'medium'], published_url: 'https://a.tistory.com/1', published_url_en: 'https://medium.com/@a/1' }, 'DONE', 'crypto/x')!;
    expect(posts.map((p) => [p.channel, p.owner, p.url])).toEqual([['tistory', 'blog-auto', 'https://a.tistory.com/1'], ['medium', 'blog-auto', 'https://medium.com/@a/1']]);
  });
  it('maps naver_blog to the 네이버 bot and drops a non-http link', () => {
    const [p] = postsFromMeta({ title: 'T', platform_targets: ['naver_blog'], published_url: 'javascript:alert(1)' }, 'APPROVED', 'travel/x')!;
    expect(p).toMatchObject({ channel: 'naver', owner: 'naver-bot', url: null });
  });
  it('refuses a post with no title or no target', () => {
    expect(postsFromMeta({ platform_targets: ['tistory'] }, 'DRAFT', 'x')).toBeNull();
    expect(postsFromMeta({ title: 'T' }, 'DRAFT', 'x')).toBeNull();
  });
});

describe('createBlogService', () => {
  let root: string; let paths: BlogPaths;
  const post = async (dir: string, meta: string) => { await fs.mkdir(dir, { recursive: true }); await fs.writeFile(path.join(dir, 'meta.yaml'), meta); };
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'blog-test-'));
    paths = { pipelineDir: path.join(root, 'posts'), singlePostDirs: [path.join(root, 'single')], naverFile: path.join(root, 'naver.json') };
  });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

  it('reports every source as missing without failing', async () => {
    const r = await createBlogService(paths).get();
    expect(r).toMatchObject({ posts: [], sources: { pipeline: 'missing', singlePosts: 'missing' }, naver: { state: 'missing', neighbors: null } });
  });

  it('takes the state from the folder, counts REJECTED and unreadable posts, skips dotfiles', async () => {
    await post(path.join(paths.pipelineDir, 'travel/APPROVED/a'), 'title: A\nstatus: DRAFT\nplatform_targets: [naver_blog]\n');
    await post(path.join(paths.pipelineDir, 'travel/REJECTED/b'), 'title: B\nplatform_targets: [naver_blog]\n');
    await post(path.join(paths.pipelineDir, 'travel/READY/c'), 'status: READY\n');
    await fs.writeFile(path.join(paths.pipelineDir, 'travel/APPROVED/.gitkeep'), '');
    const r = await createBlogService(paths).get();
    expect(r.posts.map((p) => [p.title, p.state])).toEqual([['A', 'APPROVED']]);
    expect(r).toMatchObject({ rejected: 1, skipped: 1, sources: { pipeline: 'ok' } });
  });

  it('reads the standalone post from its meta status, and does not list it twice', async () => {
    await post(paths.singlePostDirs[0]!, 'pipeline: travel\nslug: s\ntitle: S\nstatus: DRAFT\nplatform_targets:\n- naver_blog\n');
    await post(path.join(paths.pipelineDir, 'travel/DONE/2026-11-03-s'), 'slug: s\ntitle: S\nplatform_targets: [naver_blog]\n');
    const r = await createBlogService(paths).get();
    expect(r.posts.map((p) => p.state)).toEqual(['DONE']);
  });

  it('picks up a new naver.json with no restart; the bot wins on a match and bad entries are counted', async () => {
    await post(path.join(paths.pipelineDir, 'travel/APPROVED/a'), 'title: 같은 제목\nplatform_targets: [naver_blog]\n');
    const service = createBlogService(paths);
    expect((await service.get()).naver.state).toBe('missing');
    await fs.writeFile(paths.naverFile, JSON.stringify({
      updated_at: '2026-11-09T01:00:00+09:00',
      weekly_views: [{ week: '2026-W45', views: 20 }, { week: '2026-W44', views: 10 }, { week: 'x', views: -1 }],
      neighbors: { total: 5, mutual: 3, pending: 1 },
      posts: [{ id: 1, title: '같은  제목', status: 'ready', scheduled_at: '2026-11-10T09:00:00+09:00', url: 'https://blog.naver.com/a/1' }, { id: 2, title: '새 글', status: 'draft' }, { id: 3, title: 'bad', status: 'NOPE' }],
    }));
    const r = await service.get();
    expect(r.posts.map((p) => [p.title, p.state, p.scheduledAt])).toEqual([['같은 제목', 'READY', '2026-11-10T09:00:00+09:00'], ['새 글', 'DRAFT', null]]);
    expect(r.naver).toMatchObject({ state: 'ok', weeklyViews: [{ week: '2026-W44', views: 10 }, { week: '2026-W45', views: 20 }], neighbors: { total: 5, mutual: 3, pending: 1 } });
    expect(r.skipped).toBe(2);
  });

  it('says invalid for a broken naver.json', async () => {
    await fs.writeFile(paths.naverFile, '{ not json');
    expect((await createBlogService(paths).get()).naver.state).toBe('invalid');
  });

  const metrics = (over: Record<string, unknown> = {}) => ({
    as_of: '2026-11-21T06:34:10+09:00', yesterday: { date: '2026-11-20', views: null }, views_7d: null, views_7d_partial: 174, views_7d_prev: null, wow_pct: null,
    views_30d: 331, views_30d_complete: false, views_30d_days: 6,
    daily: [{ date: '2026-11-15', views: 99, partial: true }, { date: '2026-11-14', views: 75, partial: false }, { date: '2026-11-16', views: null, partial: false }, { date: 'bad', views: 1 }],
    top_posts: [], cadence_7d: 13, cadence_target: 14, adpost: { state: 'checking', label: '확인 중' },
    coverage: { from: '2026-11-14', to: '2026-11-15', missing: ['2026-11-16'], note: '일별 조회수가 없어요.' }, ...over,
  });
  const withMetrics = async (m: unknown) => {
    await fs.writeFile(paths.naverFile, JSON.stringify({ updated_at: '2026-11-21T06:00:00+09:00', weekly_views: [{ week: '2026-W46', views: 5 }], metrics: m }));
    return (await createBlogService(paths).get()).naver;
  };

  it('passes metrics through camelCased; missing days stay null and are never zero', async () => {
    const n = await withMetrics(metrics());
    expect(n.weeklyViews).toEqual([{ week: '2026-W46', views: 5 }]);
    expect(n.metrics).toMatchObject({ yesterday: { date: '2026-11-20', views: null }, views7d: null, views7dPartial: 174, wowPct: null, views30d: 331, views30dDays: 6, views30dComplete: false, cadence7d: 13, cadenceTarget: 14, adpost: { label: '확인 중' } });
    expect(n.metrics!.daily).toEqual([{ date: '2026-11-14', views: 75 }, { date: '2026-11-15', views: 99, partial: true }, { date: '2026-11-16', views: null }]);
    expect(n.metrics!.coverage.note).toBe('일별 조회수가 없어요.');
  });
  it('keeps the top posts that are valid and drops a non-http link', async () => {
    const n = await withMetrics(metrics({ top_posts: [{ id: 'a', title: 'A', url: 'javascript:x', views: 10, delta: 3 }, { id: 'b', title: '', views: 1 }] }));
    expect(n.metrics!.topPosts).toEqual([{ id: 'a', title: 'A', url: null, views: 10, delta: 3 }]);
  });
  it('gives null metrics when the block is absent or lacks its required parts, without touching the rest', async () => {
    expect((await withMetrics(undefined)).metrics).toBeNull();
    const n = await withMetrics({ views_30d: 5 });
    expect(n).toMatchObject({ state: 'ok', metrics: null, weeklyViews: [{ week: '2026-W46', views: 5 }] });
  });
  it('accepts a block that has only the required parts', async () => {
    const n = await withMetrics({ yesterday: { date: '2026-11-20', views: 12 }, daily: [] });
    expect(n.metrics).toMatchObject({ yesterday: { views: 12 }, views7d: null, views30dComplete: false, topPosts: [], adpost: null, coverage: { missing: [], note: null } });
  });
});
