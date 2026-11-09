/**
 * `GET /api/hub/aws-health` — AWS 오더북 수집기 · ETH/Base/BSC 노드 · NEXUS 소비 상태를 NEXUS 시스템 화면에 붙이는 읽기 전용 어댑터.
 *
 * 하는 일: **로컬 스냅샷 파일 하나**(기본 ~/jobs/nexus-aws-health-20261109/snapshot.json, `DECK_AWS_HEALTH_SNAPSHOT` 로 바꿈)를
 * 1분 캐시로 다시 읽어, 스키마 확인 → 키·깊이·길이 제한 → 비밀 이름 필드 삭제 → 홈 경로·IP·토큰 꼴 문자열 가림 → 봉투 나이·신선도 판정 후 돌려준다.
 * 하지 않는 일: SSH · S3 · 원격 스캔 · 수집 실행 · collect.env 읽기(파일 경로는 스냅샷 하나로 고정, 요청으로 바꿀 수 없다).
 * 실패(없음·깨진 JSON·다른 스키마·너무 큼)는 마지막 좋은 값을 유지한 채 `cache.error` 로 알린다 — 건강한 기본값을 지어내지 않는다.
 * 생산자(collect.sh)는 5분 timer라 "신선" 은 수집 뒤 15분(STALE)·6시간(OLD) 기준이고, 화면 갱신 주기와는 별개다.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { AWS_HEALTH_SCHEMA, type AwsFreshness, type AwsHealthView, type AwsMetric, type AwsSnapshot } from '../../shared/aws-health-types';
import { SECRET_FIELD_RE, errorText, isObj, scrub, stripSecrets } from './shared';

export const AWS_HEALTH_PREFIX = '/api/hub/aws-health';
export const AWS_HEALTH_CACHE_MS = 60_000;
/** After a failed read, the failure is answered from memory this long before the file is tried again. */
export const AWS_HEALTH_RETRY_MS = 30_000;
/** The producer's snapshot is ~75 KiB; anything past this is not our file. */
export const AWS_HEALTH_MAX_BYTES = 2 * 1024 * 1024;
/** Envelope age thresholds: the manual producer takes ~1 min; the gate probe behind several metrics runs every 5 min → 3 misses = 15 min. */
export const AWS_HEALTH_STALE_S = 15 * 60;
export const AWS_HEALTH_OLD_S = 6 * 3600;
export const AWS_HEALTH_LIMITS = { depth: 6, arr: 200, keys: 100, str: 400, key: 80, metrics: 400 } as const;
export const AWS_HEALTH_PRODUCER_NOTE = '자동 수집(collect.sh, systemd timer 5분) — 스냅샷 시각의 관측. 허브는 로컬 스냅샷만 다시 읽는다(SSH·S3 없음).';
export const DEFAULT_AWS_HEALTH_FILE = (home: string): string => path.join(home, 'jobs', 'nexus-aws-health-20261109', 'snapshot.json');

/** The file was read but is not a nexus-aws-health/1 snapshot — the previous value is kept, like a missing file. */
export class AwsHealthValidationError extends Error {}

export interface AwsHealthService { get(): Promise<AwsHealthView> }
export interface AwsHealthDeps {
  file: string;
  readFile?: (p: string) => Promise<Buffer | string>;
  stat?: (p: string) => Promise<{ size: number; mtimeMs: number }>;
  now?: () => number;
}

const KEY_RE = /^[a-z0-9_][a-z0-9_.\-/+@: ]{0,79}$/i;
const IPV4_RE = /\b(?!127\.0\.0\.1\b)(?!0\.0\.0\.0\b)\d{1,3}(?:\.\d{1,3}){3}\b/g;
const TOKEN_IN_TEXT_RE = /\b(api[_-]?key|token|secret|passw(?:or)?d|bearer|authorization)\b(\s*[=:]\s*)\S+/gi;
/** Secret-looking field names are dropped — except the producer's `key` (a channel name like `upbit/orderbook`), which is moved to `name`. */
const CHANNEL_KEY_RE = /^[a-z0-9_]+(?:\/[a-z0-9_@.\-]+)?$/i;

export const cleanText = (v: string, max: number = AWS_HEALTH_LIMITS.str): string =>
  scrub(v, max).replace(IPV4_RE, '[ip]').replace(TOKEN_IN_TEXT_RE, (_m, k: string, sep: string) => `${k}${sep}[가림]`);

/** Bounded, secret-free copy of any JSON value. Unknown shapes become null, never throw. */
export function sanitizeValue(v: unknown, depth = 0): unknown {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return cleanText(v);
  if (depth >= AWS_HEALTH_LIMITS.depth) return null;
  if (Array.isArray(v)) return v.slice(0, AWS_HEALTH_LIMITS.arr).map((x) => sanitizeValue(x, depth + 1));
  if (isObj(v)) {
    const out: Record<string, unknown> = {};
    let n = 0;
    for (const [k, x] of Object.entries(v)) {
      if (n >= AWS_HEALTH_LIMITS.keys) break;
      if (!KEY_RE.test(k)) continue;
      if (k === 'key' && typeof x === 'string' && CHANNEL_KEY_RE.test(x)) { out.name = cleanText(x, AWS_HEALTH_LIMITS.key); n++; continue; }
      if (SECRET_FIELD_RE.test(k)) continue;
      out[k] = sanitizeValue(x, depth + 1); n++;
    }
    return out;
  }
  return null;
}

const isoOrNull = (v: unknown): string | null => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v.slice(0, 40) : null);

function metricOf(v: unknown): AwsMetric | null {
  if (!isObj(v) || !('value' in v)) return null;
  const error = typeof v.error === 'string' && v.error ? cleanText(v.error) : null;
  const m: AwsMetric = {
    value: sanitizeValue(v.value),
    unit: typeof v.unit === 'string' ? cleanText(v.unit, 40) : null,
    as_of_utc: isoOrNull(v.as_of_utc), as_of_kst: isoOrNull(v.as_of_kst),
    source: typeof v.source === 'string' ? cleanText(v.source) : null,
    error,
  };
  if ('note' in v && v.note !== null && v.note !== undefined) m.note = sanitizeValue(v.note);
  return m;
}

/** Throws AwsHealthValidationError unless `raw` is a nexus-aws-health/1 snapshot. Returns the sanitized copy + how many metric entries were refused. */
export function validateSnapshot(raw: unknown): { snapshot: AwsSnapshot; dropped: number } {
  if (!isObj(raw)) throw new AwsHealthValidationError('스냅샷이 객체가 아님');
  if (raw.schema !== AWS_HEALTH_SCHEMA) throw new AwsHealthValidationError(`지원하지 않는 스키마: ${typeof raw.schema === 'string' ? cleanText(raw.schema, 60) : typeof raw.schema}`);
  const generated_utc = isoOrNull(raw.generated_utc);
  if (!generated_utc) throw new AwsHealthValidationError('generated_utc 없음/형식 오류');
  if (!isObj(raw.metrics)) throw new AwsHealthValidationError('metrics 없음');
  const hosts: Record<string, string> = {};
  if (isObj(raw.hosts)) for (const [k, v] of Object.entries(raw.hosts).slice(0, 20)) if (KEY_RE.test(k) && !SECRET_FIELD_RE.test(k) && typeof v === 'string') hosts[k] = cleanText(v, 80); // 비밀 이름 필드는 hosts 에서도 버린다
  const metrics: Record<string, AwsMetric> = {};
  let dropped = 0; let n = 0;
  for (const [k, v] of Object.entries(raw.metrics)) {
    if (n >= AWS_HEALTH_LIMITS.metrics) { dropped++; continue; }
    const m = KEY_RE.test(k) && !SECRET_FIELD_RE.test(k.split('.').pop() ?? '') ? metricOf(v) : null;
    if (!m) { dropped++; continue; }
    metrics[k] = m; n++;
  }
  return { snapshot: { schema: AWS_HEALTH_SCHEMA, generated_utc, generated_kst: isoOrNull(raw.generated_kst), read_only: typeof raw.read_only === 'boolean' ? raw.read_only : null, hosts, metrics }, dropped };
}

export function freshnessOf(ageS: number | null): AwsFreshness {
  if (ageS === null) return 'none';
  if (ageS > AWS_HEALTH_OLD_S) return 'old';
  if (ageS > AWS_HEALTH_STALE_S) return 'stale';
  return 'fresh';
}

interface Loaded { snapshot: AwsSnapshot; dropped: number; mtime_utc: string | null; bytes: number }

export function createAwsHealthService(deps: AwsHealthDeps): AwsHealthService {
  const now = deps.now ?? (() => Date.now());
  const readFile = deps.readFile ?? ((p: string) => fs.readFile(p));
  const stat = deps.stat ?? (async (p: string) => { const s = await fs.stat(p); return { size: s.size, mtimeMs: s.mtimeMs }; });
  const file = deps.file; // fixed at construction — nothing in a request can change which file is read
  const load = async (): Promise<Loaded> => {
    const st = await stat(file);
    if (st.size > AWS_HEALTH_MAX_BYTES) throw new AwsHealthValidationError(`스냅샷이 너무 큼 (${st.size} B > ${AWS_HEALTH_MAX_BYTES})`);
    const buf = await readFile(file);
    const text = typeof buf === 'string' ? buf : buf.toString('utf8');
    if (Buffer.byteLength(text, 'utf8') > AWS_HEALTH_MAX_BYTES) throw new AwsHealthValidationError('스냅샷이 너무 큼');
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { throw new AwsHealthValidationError('JSON 해석 실패'); }
    const { snapshot, dropped } = validateSnapshot(raw);
    return { snapshot, dropped, mtime_utc: Number.isFinite(st.mtimeMs) ? new Date(st.mtimeMs).toISOString() : null, bytes: st.size };
  };
  // Own last-good cache (not `slowCache`): its errorText() would flatten "지원하지 않는 스키마 …" into "오류"; the view must say why.
  let last: Loaded | null = null; let at: number | null = null; let error: string | null = null; let errAt: number | null = null; let inflight: Promise<void> | null = null;
  const refresh = async () => {
    const t = now();
    if (at !== null && error === null && t - at < AWS_HEALTH_CACHE_MS) return;
    if (error !== null && errAt !== null && t - errAt < AWS_HEALTH_RETRY_MS && !inflight) return;
    inflight ??= load().then((v) => { last = v; at = now(); error = null; errAt = null; }, (err: unknown) => { error = awsHealthErrorText(err); errAt = now(); }).finally(() => { inflight = null; });
    await inflight;
  };
  return {
    async get() {
      await refresh();
      const t = now();
      const snap = last?.snapshot ?? null;
      const genMs = snap ? Date.parse(snap.generated_utc) : NaN;
      const age = Number.isFinite(genMs) ? Math.max(0, Math.round((t - genMs) / 1000)) : null;
      const errored = snap ? Object.values(snap.metrics).filter((m) => m.error !== null).length : 0;
      return {
        ready: snap !== null,
        snapshot: snap,
        generated_age_s: age,
        freshness: freshnessOf(age),
        stale_after_s: AWS_HEALTH_STALE_S, old_after_s: AWS_HEALTH_OLD_S,
        producer: { mode: 'scheduled', scheduled: true, note: AWS_HEALTH_PRODUCER_NOTE },
        file: { name: path.basename(file), dir: path.dirname(file).split(path.sep).filter(Boolean).slice(-2).join('/'), mtime_utc: last?.mtime_utc ?? null, bytes: last?.bytes ?? null },
        cache: { at_utc: at === null ? null : new Date(at).toISOString(), ttl_s: AWS_HEALTH_CACHE_MS / 1000, stale: error !== null, error },
        counts: { metrics: snap ? Object.keys(snap.metrics).length : 0, errored, dropped: last?.dropped ?? 0 },
        error: snap === null ? (error ?? '아직 읽지 못함') : null,
        server_now_utc: new Date(t).toISOString(),
      };
    },
  };
}

/** Loader errors as the view shows them: validation text verbatim (already clean), fs errors by code, never a path. */
export function awsHealthErrorText(err: unknown): string {
  if (err instanceof AwsHealthValidationError) return err.message;
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'ENOENT') return '스냅샷 파일 없음';
  if (code === 'EACCES' || code === 'EPERM') return '스냅샷 읽기 권한 없음';
  return errorText(err);
}

/** GET only; the body is the view (secret-named fields stripped once more), cached by the browser 15 s. */
export async function serveAwsHealth(service: AwsHealthService, method: string | undefined, res: ServerResponse): Promise<void> {
  const send = (status: number, body: unknown, maxAge = 0) => {
    const text = JSON.stringify(stripSecrets(body));
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'cache-control': maxAge > 0 ? `private, max-age=${maxAge}` : 'no-store' });
    res.end(text);
  };
  if (method !== 'GET' && method !== 'HEAD') { res.setHeader('allow', 'GET'); send(405, { error: 'method not allowed' }); return; }
  try { send(200, await service.get(), 15); }
  catch (err) { send(503, { error: awsHealthErrorText(err) }); }
}
