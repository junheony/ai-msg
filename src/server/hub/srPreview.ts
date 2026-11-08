/**
 * SR PREVIEW snapshot — the room's SR writer (`~/tr_inputs/sr_vpvr/vpvr_sr_mtf.py`) stopped publishing after 2026-10-31
 * because publishing was always a manual copy into `~/trading-status/snapshot/sr/` (no timer, no cron, no service). This
 * module lets MSG read a snapshot that the SAME writer produced into a separate PREVIEW directory
 * (`~/.local/state/ai-msg/sr-preview/`, via scripts/sr/refresh-preview.ts), so the panel can show current analytical zones
 * as 미검증 material in a closed fold while the production file stays untouched. Guard rails, by construction:
 *   - the production snapshot dir and the writer's own default `out/` dir are refused as a preview dir (read or write);
 *   - only files named `sr_ranges_vpvr_mtf_<tag>.json` are considered, the newest by mtime wins;
 *   - the file must be an SRRangesFile (object with a `ranges` list) and is mapped by the same `mapSr` as the live feed;
 *   - a missing directory / file / malformed file is `null`, never an error for `/api/hub/sr`.
 * Nothing here starts a process; `buildRefreshArgs` only composes the writer's argv for the CLI to run by hand.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';
import type { SrPreview } from '../../shared/sr-types';
import { mapSr } from './sr';
import { isObj, slowCache } from './shared';

export const SR_PREVIEW_DIR_REL = '.local/state/ai-msg/sr-preview';
export const SR_PREVIEW_CACHE_MS = 60_000;
export const SR_PREVIEW_FILE_RE = /^sr_ranges_vpvr_mtf_([A-Za-z0-9][A-Za-z0-9_-]{0,39})\.json$/;
/** Where the writer lives and what it is called (the CLI's defaults; both overridable, never auto-run). */
export const SR_WRITER_REL = 'tr_inputs/sr_vpvr/vpvr_sr_mtf.py';
/** Paths that are production or the writer's own history: never a preview dir. */
export const SR_PRODUCTION_DIRS_REL: readonly string[] = ['trading-status/snapshot', 'tr_inputs/sr_vpvr/out'];
export const SR_PREVIEW_VALIDATION = '미검증 · 프리뷰 경로' as const;
const TAG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const BASE_RE = /^[A-Z0-9]{2,20}$/;

export const defaultSrPreviewDir = (home: string = homedir()): string => join(home, SR_PREVIEW_DIR_REL);

const under = (p: string, root: string): boolean => { const a = resolve(p), b = resolve(root); return a === b || a.startsWith(b + sep); };

/** True when `p` is (inside) the room's production snapshot tree or the writer's own output history. */
export function isProductionSrPath(p: string, home: string = homedir()): boolean {
  const abs = isAbsolute(p) ? p : resolve(p);
  return SR_PRODUCTION_DIRS_REL.some((rel) => under(abs, join(home, rel)));
}

export interface SrPreviewFile { path: string; name: string; tag: string; mtimeMs: number }

/** The newest `sr_ranges_vpvr_mtf_<tag>.json` in `dir` (by mtime), or null when the dir is missing / holds none. */
export function newestPreviewFile(dir: string): SrPreviewFile | null {
  let names: string[];
  try { names = readdirSync(dir); } catch { return null; }
  let best: SrPreviewFile | null = null;
  for (const name of names) {
    const m = SR_PREVIEW_FILE_RE.exec(name);
    if (!m) continue;
    let mtimeMs: number;
    try { const st = statSync(join(dir, name)); if (!st.isFile()) continue; mtimeMs = st.mtimeMs; } catch { continue; }
    if (!best || mtimeMs > best.mtimeMs || (mtimeMs === best.mtimeMs && name > best.name)) best = { path: join(dir, name), name, tag: m[1]!, mtimeMs };
  }
  return best;
}

/** A raw SRRangesFile document + its file identity → the panel's preview shape (same mapping as the live feed). */
export function previewOf(doc: unknown, file: Pick<SrPreviewFile, 'name' | 'mtimeMs'>, now: number): SrPreview | null {
  if (!isObj(doc) || !Array.isArray(doc.ranges)) return null;
  const ageHours = Math.max(0, (now - file.mtimeMs) / 3_600_000);
  const m = mapSr({ ...doc, source: file.name, snapshot_mtime_kst: new Date(file.mtimeMs).toISOString(), snapshot_age_h: Math.round(ageHours * 100) / 100 });
  return { source: m.source, snapshotAt: m.snapshotAt, createdAt: m.createdAt, ageHours: m.ageHours, policy: m.policy, schemaVersion: m.schemaVersion, symbols: m.symbols, ranges: m.ranges, rangeCount: m.rangeCount, validation: SR_PREVIEW_VALIDATION };
}

/** Reads and maps the newest preview file of `dir`; null on any shortfall (missing, unreadable, malformed). */
export function readSrPreview(dir: string, now: number): SrPreview | null {
  const f = newestPreviewFile(dir);
  if (!f) return null;
  try { return previewOf(JSON.parse(readFileSync(f.path, 'utf8')) as unknown, f, now); } catch { return null; }
}

export interface SrPreviewReaderDeps { dir?: string; home?: string; now?: () => number; ttlMs?: number }

/**
 * The service hook: a cached reader (`SR_PREVIEW_CACHE_MS`) that never throws into `/api/hub/sr`. Refuses a production
 * directory at construction (loud, once, at startup) rather than silently reading the live file as a "preview".
 */
export function createSrPreviewReader(deps: SrPreviewReaderDeps = {}): () => Promise<SrPreview | null> {
  const home = deps.home ?? homedir();
  const dir = deps.dir ?? defaultSrPreviewDir(home);
  if (isProductionSrPath(dir, home)) throw new Error(`SR 프리뷰 디렉터리로 운영 경로를 쓸 수 없음: ${dir}`);
  const now = deps.now ?? (() => Date.now());
  const cached = slowCache<SrPreview | null>(deps.ttlMs ?? SR_PREVIEW_CACHE_MS, async () => readSrPreview(dir, now()), now);
  return async () => { const r = await cached(); return r.value ?? null; };
}

/* ───────── the refresh CLI's argv (composed here so it is testable; the CLI runs it, nothing else does) ───────── */

export interface RefreshArgsInput { symbols: readonly string[]; outDir: string; tag?: string | null; workers?: number | null; no1m?: boolean; home?: string }

/** `preview_YYYYMMDD_HHMM` in KST — sorts by time, never collides with the writer's `YYYYMMDD[b]` production tags. */
export function previewTag(now: number): string {
  const k = new Date(now + 9 * 3_600_000).toISOString();
  return `preview_${k.slice(0, 10).replace(/-/g, '')}_${k.slice(11, 16).replace(':', '')}`;
}

/**
 * The writer's argv for a preview run: bases upper-cased and validated, the out dir never production, the tag never the
 * writer's production shape. Throws with a plain reason on bad input — the CLI prints it and exits non-zero.
 */
export function buildRefreshArgs(i: RefreshArgsInput): string[] {
  const home = i.home ?? homedir();
  const bases = [...new Set(i.symbols.map((s) => s.trim().toUpperCase().replace(/USDT$/, '')).filter(Boolean))];
  if (bases.length === 0) throw new Error('--symbols 가 비어 있음 (예: BTC,ETH,ARIA)');
  const bad = bases.filter((b) => !BASE_RE.test(b));
  if (bad.length) throw new Error(`심볼 형식 오류: ${bad.join(', ')} (영문 대문자·숫자 2–20자)`);
  if (bases.length > 120) throw new Error(`심볼 ${bases.length}개 · 한 번에 120개까지`);
  if (isProductionSrPath(i.outDir, home)) throw new Error(`--out 이 운영 경로를 가리킴: ${i.outDir} · 프리뷰 경로만 허용`);
  const tag = i.tag ?? previewTag(Date.now());
  if (!TAG_RE.test(tag)) throw new Error(`--tag 형식 오류: ${tag}`);
  if (/^\d{8}[a-z]?$/.test(tag)) throw new Error(`--tag ${tag} 는 운영 스냅샷 이름 모양 · preview_ 접두사를 쓰세요`);
  const args = ['--symbols', bases.join(','), '--out', resolve(i.outDir), '--tag', tag];
  if (i.workers !== null && i.workers !== undefined) { if (!Number.isInteger(i.workers) || i.workers < 1 || i.workers > 8) throw new Error('--workers 는 1–8'); args.push('--workers', String(i.workers)); }
  if (i.no1m) args.push('--no-1m');
  return args;
}
