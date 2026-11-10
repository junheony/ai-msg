import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { globPaths, lastMark, pipeView, readPipe, stageStatus, type PipeConf } from './pipeline';

const H = 3600_000;
const NOW = Date.parse('2026-11-11T03:00:00+09:00');
let home: string;
beforeEach(async () => { home = await fs.mkdtemp(path.join(os.tmpdir(), 'pipe-')); });
afterEach(async () => { await fs.rm(home, { recursive: true, force: true }); });

const put = async (rel: string, body: string, mtime?: number) => {
  const p = path.join(home, rel);
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, body);
  if (mtime) await fs.utimes(p, mtime / 1000, mtime / 1000);
};

describe('pipeline stages', () => {
  it('globs one level per * and takes the newest mtime', async () => {
    await put('logs/produce-1.log', 'a', NOW - 50 * H);
    await put('logs/produce-2.log', 'b', NOW - 2 * H);
    await put('logs/other.log', 'c', NOW);
    expect((await globPaths('~/logs/produce-*.log', home)).length).toBe(2);
    expect(await lastMark({ key: 'g', label: '생성', mode: 'auto', probe: '~/logs/produce-*.log' }, home)).toBe(NOW - 2 * H);
  });
  it('reads a json field, a list[] field and a jsonl last line', async () => {
    await put('s.json', JSON.stringify({ a: { updated_at: '2026-11-10T06:30:00+09:00' }, posts: [{ at: '2026-11-02' }, { at: '2026-11-10T07:30:00+09:00' }, { at: null }] }));
    await put('h.jsonl', '{"at":"2026-11-09T00:00:00+09:00"}\n{"at":"2026-11-11T02:02:06+09:00"}\n');
    expect(await lastMark({ key: 'a', label: 'x', mode: 'auto', probe: '~/s.json', field: 'a.updated_at' }, home)).toBe(Date.parse('2026-11-10T06:30:00+09:00'));
    expect(await lastMark({ key: 'b', label: 'x', mode: 'auto', probe: '~/s.json', field: 'posts[].at' }, home)).toBe(Date.parse('2026-11-10T07:30:00+09:00'));
    expect(await lastMark({ key: 'c', label: 'x', mode: 'auto', probe: '~/h.jsonl', field: 'at' }, home)).toBe(Date.parse('2026-11-11T02:02:06+09:00'));
    expect(await lastMark({ key: 'd', label: 'x', mode: 'auto', probe: '~/missing/*.json' }, home)).toBeNull();
  });
  it('says 멈춤 when an automatic stage is stale or never marked, 수동 for manual whatever the file', () => {
    expect(stageStatus({ key: 'a', label: 'x', mode: 'auto', probe: '~/f', maxAgeH: 30 }, NOW - 31 * H, NOW)).toBe('멈춤');
    expect(stageStatus({ key: 'a', label: 'x', mode: 'auto', probe: '~/f', maxAgeH: 30 }, null, NOW)).toBe('멈춤');
    expect(stageStatus({ key: 'a', label: 'x', mode: 'auto', probe: '~/f', maxAgeH: 30 }, NOW - H, NOW)).toBe('자동');
    expect(stageStatus({ key: 'a', label: 'x', mode: 'semi', probe: '~/f' }, NOW - H, NOW)).toBe('반자동');
    expect(stageStatus({ key: 'a', label: 'x', mode: 'manual', probe: '~/f' }, NOW, NOW)).toBe('수동');
  });
  it('rates 자동 1 · 반자동 ½ and points the next job at the first stopped stage', () => {
    const conf: PipeConf = { stages: [
      { key: 'c', label: '소재 수집', mode: 'semi', human: '손으로 돌림' },
      { key: 'g', label: '생성', mode: 'auto' },
      { key: 'p', label: '예약/발행', mode: 'auto', probe: '~/x', maxAgeH: 30, owner: true, fix: '업로드를 다시 올린다' },
      { key: 'l', label: '학습 반영', mode: 'manual' },
    ] };
    const v = pipeView(conf, [null, null, NOW - 40 * H, null], NOW);
    expect(v.stages.map((s) => s.status)).toEqual(['반자동', '자동', '멈춤', '수동']);
    expect(v.rate).toBe(38);
    expect(v.blocked).toEqual({ key: 'p', label: '예약/발행', status: '멈춤' });
    expect(v.next?.title).toBe('예약/발행 다시 돌게 하기');
    expect(v.next?.owner).toBe(true);
    expect(v.next?.brief).toContain('업로드를 다시 올린다');
    expect(v.next?.brief).toContain('msg-approve request');
  });
  it('a fully automatic fresh pipeline has no blocked stage and no next job', () => {
    const v = pipeView({ stages: [{ key: 'a', label: '생성', mode: 'auto' }] }, [null], NOW);
    expect(v).toMatchObject({ rate: 100, blocked: null, next: null });
  });
  it('reads ~/wiki/pipelines.json per tab, leaving out malformed stages; no file or no tab → null', async () => {
    expect(await readPipe('video', home, NOW)).toBeNull();
    await put('wiki/pipelines.json', JSON.stringify({ video: { note: 'n', stages: [{ key: 'a', label: '생성', mode: 'auto' }, { key: 'b', label: 'x', mode: 'weird' }, null] } }));
    const v = await readPipe('video', home, NOW);
    expect(v?.stages.map((s) => s.key)).toEqual(['a']);
    expect(v?.note).toBe('n');
    expect(await readPipe('blog', home, NOW)).toBeNull();
  });
});
