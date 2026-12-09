/**
 * `GET /api/hub/sr-paper` — SR × 켈리 페이퍼 루프 요약 (트레이딩 요약 카드). ~/jobs/sr-kelly-loop 의 파일을 읽기만 한다:
 *   journal/proposals.jsonl · results.jsonl            (v1, 컨트롤)
 *   journal/proposals_v3a.jsonl · results_v3a.jsonl     (v3a, 전진 전용 병렬 북 · 쉬는 동안엔 파일이 없을 수 있음)
 *   journal/proposals_v4.jsonl · results_v4.jsonl       (v4, 하락장 롱 금지 병렬 북)
 *   journal/proposals_crime.jsonl · results_crime.jsonl (크라임×SR 북, 2분할 다리별 기록)
 *   loop/books.json                                     (루프가 만든 북 중 전진 시험·통과만 → 같은 이름 규칙의 저널)
 *   journal/runs_<북>.jsonl 마지막 줄                   (오늘 관망 사유)
 *   loop_status.json                                    (자가개선 루프 상태: 원인 · 후보 · 게이트 · 다음 단계)
 *   research_status.json                                (연구 상태, 수기 갱신)
 *   watch_status.json                                   (SR 진입자리 감시: BTC 국면 · 코인별 상태 · 가상 포지션 · 알림, 매시 :15 갱신)
 *   paper_books_status.json                             (전 북 PAPER 기록: 북별 체결 · 승률 · R · 원인, 감시기 요약, 규칙 변경 기록)
 *   SR 스냅샷 머리 8KB (운영 ~/trading-status/snapshot/sr · 루프 ~/jobs/sr-kelly-loop/snapshots)
 * 주문·키·쓰기 없음. 파일 경로와 읽기 오류의 원문은 응답에 싣지 않는다(한국어 한 줄만). 짧은 캐시.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { SR_PAPER_MAX_AGE_H, buildBook, cleanLoopBooks, cleanLoopStatus, cleanResearch, cleanRunNote, loopStageMap, type RawProposal, type RawResult, type SrPaperBook, type SrPaperResearch, type SrPaperSnapshot, type SrPaperStage, type SrPaperView } from '../../shared/sr-paper';
import { cleanPaperBooks } from '../../shared/sr-paper-books';
import { cleanWatch, type SrWatchView } from '../../shared/sr-watch';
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

/** 고정 북. 파일 이름은 `proposals<접미>.jsonl` · `results<접미>.jsonl` · `runs_<북>.jsonl` (v1 만 접미 없음). */
const BOOKS: { id: string; suffix: string; stage: SrPaperStage; label: string; rule: string }[] = [
  { id: 'v1', suffix: '', stage: 'control', label: '기준 북 v1 (비교용)', rule: '손절 0.5ATR · 추세 방향만 · SR 2단계 이상' },
  { id: 'v3a', suffix: '_v3a', stage: 'parallel', label: '병렬 북 v3a (전진만)', rule: '손절 1.5ATR · BTC가 200일선 아래면 쉼' },
  { id: 'v4', suffix: '_v4', stage: 'parallel', label: '병렬 북 v4 (하락장 롱 금지)', rule: '손절 1.5ATR · BTC<200일선이면 롱 금지·숏 허용 · 손절 뒤 24h 재진입 금지 · 1틱 관통 체결' },
  { id: 'crime', suffix: '_crime', stage: 'parallel', label: '크라임×SR 북', rule: '🔴/🟠 국면 코인 2분할 숏 · 손절 +20%↑ · 7일 보유 · 아이디어당 0.25%' },
];
const readJson = async (readFile: (p: string) => Promise<string>, file: string): Promise<unknown> => { try { return JSON.parse(await readFile(file)); } catch { return null; } };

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

const cleanResearchSafe = (doc: unknown): SrPaperResearch | null => { try { return cleanResearch(doc); } catch { return null; } };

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

  /** 감시 기록. 없거나 못 읽거나 모양이 다르면 null (카드가 「읽지 못했어요」 를 보인다). */
  async function readWatch(notes: string[]): Promise<SrWatchView | null> {
    const file = path.join(deps.loopDir, 'watch_status.json');
    try {
      const st = await stat(file);
      if (st.size > SR_PAPER_MAX_BYTES) { notes.push('감시 기록이 너무 커서 읽지 않았어요'); return null; }
      const w = cleanWatch(JSON.parse(await readFile(file)));
      if (!w) notes.push('감시 기록의 모양을 알아보지 못했어요');
      return w;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') notes.push('감시 기록을 읽지 못했어요');
      return null;
    }
  }

  /** 전 북 페이퍼 기록. 없거나 못 읽거나 모양이 다르면 null. */
  async function readPaperBooks(notes: string[]) {
    const file = path.join(deps.loopDir, 'paper_books_status.json');
    try {
      const st = await stat(file);
      if (st.size > SR_PAPER_MAX_BYTES) { notes.push('전 북 기록이 너무 커서 읽지 않았어요'); return null; }
      const b = cleanPaperBooks(JSON.parse(await readFile(file)));
      if (!b) notes.push('전 북 기록의 모양을 알아보지 못했어요');
      return b;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') notes.push('전 북 기록을 읽지 못했어요');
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
      const [ops, loop, loopDoc, registry, research] = await Promise.all([
        newestSnapshot(deps.opsDir, notes, '운영'), newestSnapshot(path.join(deps.loopDir, 'snapshots'), notes, '루프'),
        readJson(readFile, path.join(deps.loopDir, 'loop_status.json')),
        readJson(readFile, path.join(deps.loopDir, 'loop', 'books.json')),
        readJson(readFile, path.join(deps.loopDir, 'research_status.json')),
      ]);
      const watch = await readWatch(notes);
      const paperBooks = await readPaperBooks(notes);
      const stages = loopStageMap(loopDoc);
      const specs = [
        ...BOOKS.map((b) => ({ id: b.id, suffix: b.suffix, stage: stages[b.id] ?? b.stage, label: b.label, rule: b.rule })),
        ...cleanLoopBooks(registry).map((b) => ({
          id: b.id, suffix: `_${b.id}`, stage: b.stage,
          label: `${b.kind === 'crime' ? '크라임 변형' : '루프 북'} ${b.id} (${b.stage === 'forward_pass' ? '전진 통과' : '전진 시험'})`,
          rule: `${b.base ?? '기준'} 북 + 변경 1개${b.change ? ` (${b.change})` : ''} · 전진 기록만`,
        })),
      ];
      const books: SrPaperBook[] = await Promise.all(specs.map(async (b) => {
        const [pr, rs, runs] = await Promise.all([
          readLines<RawProposal>(j(`proposals${b.suffix}.jsonl`), notes, `${b.id} 제안`),
          readLines<RawResult>(j(`results${b.suffix}.jsonl`), notes, `${b.id} 결과`),
          readLines<{ note?: unknown; ts_kst?: unknown }>(j(`runs_${b.id}.jsonl`), notes, `${b.id} 실행`),
        ]);
        const lastRun = runs && runs.length > 0 ? runs[runs.length - 1]! : null;
        const book = buildBook(b.id, { label: b.label, rule: b.rule }, pr, rs, t);
        return { ...book, stage: b.stage, runNote: cleanRunNote(lastRun?.note), runKst: typeof lastRun?.ts_kst === 'string' ? lastRun.ts_kst.slice(0, 32) : null };
      }));
      const view: SrPaperView = {
        generatedAt: new Date(t).toISOString(),
        snapshots: { ops, loop }, maxAgeH: SR_PAPER_MAX_AGE_H,
        books,
        research: cleanResearchSafe(research),
        loop: cleanLoopStatus(loopDoc), notes, watch, paperBooks,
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
