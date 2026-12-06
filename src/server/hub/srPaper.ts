/**
 * `GET /api/hub/sr-paper` — SR × 켈리 페이퍼 루프 요약 (트레이딩 요약 카드). ~/jobs/sr-kelly-loop 의 파일을 읽기만 한다:
 *   journal/proposals.jsonl · results.jsonl            (v1, 컨트롤)
 *   journal/proposals_v3a.jsonl · results_v3a.jsonl     (v3a, 전진 전용 병렬 북 · 쉬는 동안엔 파일이 없을 수 있음)
 *   research_status.json                                (연구 상태, 수기 갱신)
 *   SR 스냅샷 머리 8KB (운영 ~/trading-status/snapshot/sr · 루프 ~/jobs/sr-kelly-loop/snapshots)
 * 주문·키·쓰기 없음. 파일 경로와 읽기 오류의 원문은 응답에 싣지 않는다(한국어 한 줄만). 짧은 캐시.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { SR_PAPER_MAX_AGE_H, buildBook, cleanResearch, type RawProposal, type RawResult, type SrPaperResearch, type SrPaperSnapshot, type SrPaperView } from '../../shared/sr-paper';
import { stripSecrets } from './shared';

export const SR_PAPER_PREFIX = '/api/hub/sr-paper';
export const SR_PAPER_CACHE_MS = 20_000;
export const SR_PAPER_MAX_BYTES = 4 * 1024 * 1024;
export const SR_SNAPSHOT_RE = /^sr_ranges_vpvr_mtf_[\w-]+\.json$/;
export const DEFAULT_SR_LOOP_DIR = (home: string): string => path.join(home, 'jobs', 'sr-kelly-loop');
export const DEFAULT_SR_OPS_DIR = (home: string): string => path.join(home, 'trading-status', 'snapshot', 'sr');

export interface SrPaperService { get(): Promise<SrPaperView> }
export interface SrPaperDeps {
  loopDir: string; opsDir: string;
  readdir?: (p: string) => Promise<string[]>;
  readFile?: (p: string) => Promise<string>;
  /** 파일 앞부분만 (스냅샷 머리). */
  readHead?: (p: string, bytes: number) => Promise<string>;
  stat?: (p: string) => Promise<{ size: number; mtimeMs: number }>;
  now?: () => number;
}

const BOOKS = {
  v1: { label: '기준 북 v1 (비교용)', rule: '손절 0.5ATR · 추세 방향만 · SR 2단계 이상' },
  v3a: { label: '병렬 북 v3a (전진만)', rule: '손절 1.5ATR · BTC가 200일선 아래면 쉼' },
} as const;

/** 줄마다 JSON 한 개. 깨진 줄은 건너뛴다. */
export function parseJsonl<T>(textBody: string): T[] {
  const out: T[] = [];
  for (const line of textBody.split('\n')) { const t = line.trim(); if (!t) continue; try { out.push(JSON.parse(t) as T); } catch { /* 깨진 줄 */ } }
  return out;
}

/** 스냅샷 머리의 `created_at_kst` (ISO, +09:00) → UTC ISO. */
export function createdFromHead(head: string): string | null {
  const m = /"created_at_kst"\s*:\s*"([^"]{10,40})"/.exec(head);
  if (!m) return null;
  const t = Date.parse(m[1]!);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export function createSrPaperService(deps: SrPaperDeps): SrPaperService {
  const readdir = deps.readdir ?? ((p: string) => fs.readdir(p));
  const readFile = deps.readFile ?? ((p: string) => fs.readFile(p, 'utf8'));
  const stat = deps.stat ?? ((p: string) => fs.stat(p));
  const readHead = deps.readHead ?? (async (p: string, bytes: number) => { const h = await fs.open(p, 'r'); try { const b = Buffer.alloc(bytes); const { bytesRead } = await h.read(b, 0, bytes, 0); return b.subarray(0, bytesRead).toString('utf8'); } finally { await h.close(); } });
  const now = deps.now ?? Date.now;
  let cached: { at: number; view: SrPaperView } | null = null;

  async function readLines<T>(file: string, notes: string[], name: string): Promise<T[] | null> {
    try {
      const st = await stat(file);
      if (st.size > SR_PAPER_MAX_BYTES) { notes.push(`${name} 기록이 너무 커서 읽지 않았어요`); return null; }
      return parseJsonl<T>(await readFile(file));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') notes.push(`${name} 기록을 읽지 못했어요`);
      return null;
    }
  }

  async function newestSnapshot(dir: string, notes: string[], name: string): Promise<SrPaperSnapshot | null> {
    let names: string[];
    try { names = await readdir(dir); } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') notes.push(`${name} SR 스냅샷 폴더를 읽지 못했어요`); return null; }
    const files = names.filter((n) => SR_SNAPSHOT_RE.test(n));
    if (files.length === 0) return null;
    const stats = await Promise.all(files.map(async (n) => { try { return { n, m: (await stat(path.join(dir, n))).mtimeMs }; } catch { return null; } }));
    const best = stats.filter((s): s is { n: string; m: number } => s !== null).sort((a, b) => b.m - a.m)[0];
    if (!best) return null;
    let created: string | null = null;
    try { created = createdFromHead(await readHead(path.join(dir, best.n), 8192)); } catch { /* 수정 시각으로 대신 */ }
    return { name: best.n, createdAt: created ?? new Date(best.m).toISOString(), fromFile: created !== null };
  }

  return {
    async get() {
      const t = now();
      if (cached && t - cached.at < SR_PAPER_CACHE_MS) return cached.view;
      const notes: string[] = [];
      const j = (f: string): string => path.join(deps.loopDir, 'journal', f);
      const [p1, r1, p3, r3, ops, loop] = await Promise.all([
        readLines<RawProposal>(j('proposals.jsonl'), notes, 'v1 제안'), readLines<RawResult>(j('results.jsonl'), notes, 'v1 결과'),
        readLines<RawProposal>(j('proposals_v3a.jsonl'), notes, 'v3a 제안'), readLines<RawResult>(j('results_v3a.jsonl'), notes, 'v3a 결과'),
        newestSnapshot(deps.opsDir, notes, '운영'), newestSnapshot(path.join(deps.loopDir, 'snapshots'), notes, '루프'),
      ]);
      let research: SrPaperResearch | null = null;
      try { research = cleanResearch(JSON.parse(await readFile(path.join(deps.loopDir, 'research_status.json')))); } catch { /* 없으면 이 줄은 안 그린다 */ }
      const view: SrPaperView = {
        generatedAt: new Date(t).toISOString(),
        snapshots: { ops, loop }, maxAgeH: SR_PAPER_MAX_AGE_H,
        books: [buildBook('v1', BOOKS.v1, p1, r1, t), buildBook('v3a', BOOKS.v3a, p3, r3, t)],
        research, notes,
      };
      cached = { at: t, view };
      return view;
    },
  };
}

export async function serveSrPaper(service: SrPaperService, method: string | undefined, res: ServerResponse): Promise<void> {
  const send = (status: number, body: unknown) => {
    const payload = JSON.stringify(stripSecrets(body));
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(payload), 'cache-control': 'no-store' });
    res.end(payload);
  };
  if (method !== 'GET' && method !== 'HEAD') { res.setHeader('allow', 'GET'); send(405, { error: 'method not allowed' }); return; }
  try { send(200, await service.get()); } catch { send(503, { error: 'SR 페이퍼 기록을 읽지 못했어요' }); }
}
