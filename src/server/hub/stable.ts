/**
 * 스테이블 후원 (stablecoin donation platform): the product's page, read on every GET so an edited wiki line or a new
 * loop report needs no restart; nothing here writes. Sources: the product note (~/wiki/projects/stable-donation.md,
 * `키: 값` lines), the tab goal and its 출시 체크리스트 (~/wiki/goals/stable.md, stable-launch.md), the loop's state
 * (~/.msg/loop/state.json → the last goal job's REPORT `현재:` / `다음:`), and, once the note names one, the code's git
 * history (count and last time only). The 정하실 일 come with their candidate answers (`브랜드 후보:` …) for the tab's buttons. Lenient: a missing file or line is null (the page says 미수집). No path, id or
 * commit subject leaves the server; credential shapes are masked.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { parseLaunch } from '../../shared/launch-checklist';
import { STABLE_STAGES, type StableChoiceKey, type StableEvent, type StableOption, type StableResponse, type StableSimilar, type StableStage } from '../../shared/stable-types';
import { redact } from './artist';
import { goalReportLines } from './controls/goals';

export const STABLE_PREFIX = '/api/hub/stable';
const MAX_BYTES = 400_000;
const run = promisify(execFile);

export interface StablePaths { product: string; goal: string; launch: string; loopState: string; home: string }
export const stablePaths = (home: string = os.homedir()): StablePaths => ({
  product: process.env.MSG_STABLE_NOTE ?? path.join(home, 'wiki', 'projects', 'stable-donation.md'),
  goal: path.join(home, 'wiki', 'goals', 'stable.md'),
  launch: path.join(home, 'wiki', 'goals', 'stable-launch.md'),
  loopState: path.join(home, '.msg', 'loop', 'state.json'),
  home,
});

async function readCapped(file: string): Promise<string | null> {
  try {
    const h = await fs.open(file, 'r');
    try { const b = Buffer.alloc(MAX_BYTES); const { bytesRead } = await h.read(b, 0, MAX_BYTES, 0); return b.subarray(0, bytesRead).toString('utf8'); }
    finally { await h.close(); }
  } catch { return null; }
}

/** Every value of `키: 값` lines (a leading `-` is fine), masked and trimmed. */
export function lines(text: string, key: string): string[] {
  const re = new RegExp(`^\\s*[-*]?\\s*${key}\\s*:\\s*(.+?)\\s*$`, 'gm');
  return [...text.matchAll(re)].map((m) => redact(m[1]!).slice(0, 400));
}
const one = (text: string, key: string): string | null => lines(text, key)[0] ?? null;

const STAGE_WORDS: Record<string, StableStage> = { 아이디어: 'idea', 기획: 'idea', 설계: 'design', 개발: 'build', 테스트: 'test', 출시: 'launch' };
export function stageOf(v: string | null): StableStage | null {
  if (!v) return null;
  const s = v.trim().toLowerCase();
  if ((STABLE_STAGES as readonly string[]).includes(s)) return s as StableStage;
  return STAGE_WORDS[v.trim().split(/\s/)[0]!] ?? null;
}
/** `2026-11-09 19:38 | 글` → when + text; a line with no time is text only. */
export function eventOf(v: string): StableEvent {
  const [a, ...rest] = v.split('|').map((x) => x.trim());
  return rest.length && a && /^\d{4}-\d{2}-\d{2}/.test(a) ? { when: a, text: rest.join(' | ') } : { when: null, text: v.trim() };
}
const httpUrl = (v: string | undefined): string | null => {
  if (!v) return null;
  try { return /^https?:$/.test(new URL(v).protocol) ? v : null; } catch { return null; }
};
export function similarOf(v: string): StableSimilar {
  const [name, url, ...note] = v.split('|').map((x) => x.trim());
  return { name: name || '이름 미수집', url: httpUrl(url), note: note.join(' | ') || null };
}

/** The note's candidate line per 정하실 일 (`브랜드 후보: 바로도네 | 근거 | 추천`). */
export const CHOICE_LINE: Record<StableChoiceKey, string> = { brand: '브랜드 후보', entity: '법인 후보', fee: '수수료 후보', start: '시작 시점 후보' };
export function optionOf(v: string): StableOption {
  const parts = v.split('|').map((x) => x.trim());
  const recommended = parts.length > 1 && /^추천$/.test(parts[parts.length - 1]!);
  if (recommended) parts.pop();
  const [label, ...hint] = parts;
  return { label: (label || '이름 미수집').slice(0, 80), hint: hint.join(' | ').slice(0, 240) || null, recommended };
}
export function choicesOf(text: string): Record<StableChoiceKey, StableOption[]> {
  const out = {} as Record<StableChoiceKey, StableOption[]>;
  for (const [k, line] of Object.entries(CHOICE_LINE) as [StableChoiceKey, string][]) {
    const seen = new Set<string>();
    out[k] = lines(text, line).map(optionOf).filter((o) => !seen.has(o.label) && (seen.add(o.label), true)).slice(0, 5);
  }
  return out;
}

async function codeOf(repo: string | null, home: string): Promise<StableResponse['code']> {
  if (!repo) return null;
  const dir = repo.startsWith('~/') ? path.join(home, repo.slice(2)) : repo;
  try {
    const opts = { cwd: dir, timeout: 4_000 };
    const [{ stdout: n }, { stdout: at }] = await Promise.all([run('git', ['rev-list', '--count', 'HEAD'], opts), run('git', ['log', '-1', '--format=%cI'], opts)]);
    return { commits: Number(n.trim()) || 0, lastAt: at.trim() || null };
  } catch { return { commits: 0, lastAt: null }; }
}

async function loopOf(p: StablePaths): Promise<StableResponse['loop']> {
  const raw = await readCapped(p.loopState);
  let g: { at?: unknown; job?: unknown } | null = null;
  try { g = (JSON.parse(raw ?? 'null') as { goals?: Record<string, { at?: unknown; job?: unknown }> } | null)?.goals?.stable ?? null; } catch { g = null; }
  if (!g) return null;
  const job = typeof g.job === 'string' && g.job ? g.job.replace(/^~(?=\/)/, p.home) : null;
  const report = job ? await readCapped(path.join(job, 'REPORT.md')) : null;
  const { now, next } = report ? goalReportLines(report) : { now: null, next: null };
  return { at: typeof g.at === 'string' ? g.at : null, now: now && redact(now), next: next && redact(next) };
}

export interface StableService { get(): Promise<StableResponse> }

export function createStableService(p: StablePaths): StableService {
  return {
    async get() {
      const [note, goal, launchText, loop, stat] = await Promise.all([
        readCapped(p.product), readCapped(p.goal), readCapped(p.launch), loopOf(p), fs.stat(p.product).catch(() => null),
      ]);
      const n = note ?? '';
      const launch = launchText === null ? null : parseLaunch(launchText);
      return {
        name: one(n, '이름'),
        oneLine: one(n, '한줄'),
        stage: stageOf(one(n, '단계')),
        status: one(n, '상태'),
        design: lines(n, '구조'),
        recent: lines(n, '최근').map(eventOf).sort((a, b) => (b.when ?? '').localeCompare(a.when ?? '')),
        blocked: lines(n, '막힘'),
        decisions: lines(n, '정하실 일'),
        choices: choicesOf(n),
        similar: lines(n, '비슷한 서비스').map(similarOf),
        code: await codeOf(one(n, '저장소'), p.home),
        goals: goal === null ? [] : lines(goal, '목표').map((g) => g.replace(/\s+—\s+[^—]*$/, '')),
        launch: launch && launch.total ? { items: launch.items, done: launch.done, total: launch.total } : null,
        loop,
        productState: note === null ? 'missing' : one(n, '이름') === null && one(n, '상태') === null ? 'invalid' : 'ok',
        updatedAt: stat ? stat.mtime.toISOString() : null,
      };
    },
  };
}

export async function serveStable(service: StableService, method: string | undefined, res: ServerResponse): Promise<void> {
  res.setHeader('Allow', 'GET');
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (method !== 'GET') { send(405, { error: 'method not allowed' }); return; }
  send(200, await service.get());
}
