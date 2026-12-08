/**
 * `GET /api/hub/infra` — 인프라 상태판 (개요 맨 위). A read-only adapter over TWO local files, re-read on a short cache:
 *   1. MSG's own collector output  ~/.local/state/msg-infra/infra_health.json  (scripts/infra-health/collect.py, user timer)
 *   2. Quant's sweep               ~/quant-status/infra_health.json, else its newest infra_health_YYYYMMDD.json (read only, never written here)
 * It never runs ssh, tailscale, df or anything else itself: the collector does, on its own timer. The merge and the warning
 * rules are in shared/infra-health.ts. A missing/broken file is reported as such (sources[].note), never as healthy.
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { buildInfraView, type FeedInput, type InfraView } from '../../shared/infra-health';
import { stripSecrets } from './shared';

export const INFRA_PREFIX = '/api/hub/infra';
export const INFRA_CACHE_MS = 20_000;
export const INFRA_MAX_BYTES = 1024 * 1024;
export const DEFAULT_INFRA_OWN_FILE = (home: string): string => path.join(home, '.local', 'state', 'msg-infra', 'infra_health.json');
export const DEFAULT_INFRA_QUANT_DIR = (home: string): string => path.join(home, 'quant-status');
/** Quant's fixed file first (`infra_health.json`), else its newest dated sweep (`infra_health_YYYYMMDD.json`). */
export const DEFAULT_UPBIT1_DATA_DIR = (home: string): string => path.join(home, 'quant_analyzer', 're_data_archive', 'upbit_acct1');
const DATA_FILE = /_(\d{4}-\d{2}-\d{2})\.jsonl$/;

/** The newest write in a data folder: file times only (never contents), the latest dated files only. */
export async function newestWrite(dir: string, readdir: (p: string) => Promise<string[]>, stat: (p: string) => Promise<{ mtimeMs: number }>): Promise<string | null> {
  let names: string[];
  try { names = await readdir(dir); } catch { return null; }
  const dated = names.filter((n) => DATA_FILE.test(n)).sort((a, b) => DATA_FILE.exec(b)![1]!.localeCompare(DATA_FILE.exec(a)![1]!)).slice(0, 8);
  let best = 0;
  for (const n of dated) { try { best = Math.max(best, (await stat(path.join(dir, n))).mtimeMs); } catch { /* gone */ } }
  return best ? new Date(best).toISOString() : null;
}

export const QUANT_FIXED = 'infra_health.json';
export const QUANT_DATED = /^infra_health_\d{8}[\w-]*\.json$/;

export interface InfraHealthService { get(): Promise<InfraView> }
export interface InfraHealthDeps {
  ownFile: string; quantDir: string;
  /** 업비트1 데이터: the RE collector's output folder (only file times are read) */
  upbitDataDir?: string;
  readdir?: (p: string) => Promise<string[]>;
  readFile?: (p: string) => Promise<Buffer | string>;
  stat?: (p: string) => Promise<{ size: number; mtimeMs: number }>;
  now?: () => number;
}

async function readOne(file: string, d: Required<Pick<InfraHealthDeps, 'readFile' | 'stat'>>): Promise<FeedInput> {
  try {
    const st = await d.stat(file);
    if (st.size > INFRA_MAX_BYTES) return { doc: null, mtimeIso: null, error: '파일이 너무 커서 읽지 않았어요' };
    const text = String(await d.readFile(file));
    try { return { doc: JSON.parse(text) as unknown, mtimeIso: new Date(st.mtimeMs).toISOString(), error: null }; }
    catch { return { doc: null, mtimeIso: new Date(st.mtimeMs).toISOString(), error: '파일이 깨져 있어요' }; }
  } catch (err) {
    return { doc: null, mtimeIso: null, error: (err as NodeJS.ErrnoException).code === 'ENOENT' ? '아직 파일이 없어요' : '파일을 읽지 못했어요' };
  }
}

/** The one Quant file to read: the fixed name when it is there, else the newest dated one; null when there is none. */
export async function pickQuantFile(dir: string, readdir: (p: string) => Promise<string[]>): Promise<string | null> {
  let names: string[];
  try { names = await readdir(dir); } catch { return null; }
  if (names.includes(QUANT_FIXED)) return path.join(dir, QUANT_FIXED);
  const dated = names.filter((n) => QUANT_DATED.test(n)).sort().reverse();
  return dated[0] ? path.join(dir, dated[0]) : null;
}

export function createInfraHealthService(deps: InfraHealthDeps): InfraHealthService {
  const readdir = deps.readdir ?? ((p: string) => fs.readdir(p));
  const d = { readFile: deps.readFile ?? ((p: string) => fs.readFile(p)), stat: deps.stat ?? ((p: string) => fs.stat(p)) };
  const now = deps.now ?? Date.now;
  let cached: { at: number; view: InfraView } | null = null;
  return {
    async get() {
      const t = now();
      if (cached && t - cached.at < INFRA_CACHE_MS) return cached.view;
      const quantFile = await pickQuantFile(deps.quantDir, readdir);
      const [own, quant] = await Promise.all([readOne(deps.ownFile, d), quantFile ? readOne(quantFile, d) : Promise.resolve<FeedInput>({ doc: null, mtimeIso: null, error: '아직 파일이 없어요' })]);
      const upbit1 = await newestWrite(deps.upbitDataDir ?? DEFAULT_UPBIT1_DATA_DIR(os.homedir()), readdir, d.stat);
      const view = buildInfraView(own, quant, t, { upbit1 });
      cached = { at: t, view };
      return view;
    },
  };
}

export async function serveInfraHealth(service: InfraHealthService, method: string | undefined, res: ServerResponse): Promise<void> {
  const send = (status: number, body: unknown) => {
    const text = JSON.stringify(stripSecrets(body));
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' });
    res.end(text);
  };
  if (method !== 'GET' && method !== 'HEAD') { res.setHeader('allow', 'GET'); send(405, { error: 'method not allowed' }); return; }
  try { send(200, await service.get()); } catch { send(503, { error: '인프라 상태를 읽지 못했어요' }); }
}
