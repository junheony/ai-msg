/**
 * QUANT research sources (MSG_QUANT_UPGRADE_20261108): the current G0b V4 · G1 PAPER forward test, the IOC research
 * jobs, the stored HS_N4 HOLD results and the legacy stop evidence — read from a fixed allowlist of paths, bounded,
 * never written, never executed. Every reading keeps three separate axes (process / data / research) and its own
 * times (measured window, file mtime, observed); a missing, oversized or malformed file becomes null + a reason, never
 * a 0 or a PASS. The ids `g0b-v4-g1-paper` and `ioc-probe-g1-20261105` are distinct: nothing joins on the name "G1".
 */
import { createHash } from 'node:crypto';
import { isObj, num, scrub, str, type HubDeps } from './shared';

export const G1_DIR = '/mnt/data/re_g1/g0b_v4_g1';
export const IOC_DIR = '/mnt/data/re_live_ioc/ioc_next_20261108';
export const HS_DIR = '/mnt/data/re_live_ioc/long_horizon_plan_20261106/fire_val2/cycle_bn/out';
export const STOP_EVIDENCE = '/mnt/data/re_live_ioc/integration_20261108/post_stop_evidence.json';
/** The three stored HS_N4 HOLD days and the result MD5s the integrated wiki recorded for them. */
export const HS_HOLDS = [
  { file: 'HOLD_2026-10-31_c6.json', md5: 'aa82c722e2ab98582d9ece19c1212ef4' },
  { file: 'HOLD_2026-11-01_c6b.json', md5: '537db0672e47ed55b932361683d97fa7' },
  { file: 'HOLD_2026-11-02_c6c.json', md5: 'bdb98bb79911e59ccf17ce924ac7af34' },
] as const;
/** The IOC research jobs under IOC_DIR, oldest first; each may have its own PID file and REPORT. */
export const IOC_JOBS = [
  { id: 'ioc-next', dir: '', title: '수신시각 인과성 · 독립자료 감사', pid: 'worker.pid' },
  { id: 'continuation-2218', dir: 'continuation_2218', title: '후속 점검 (22:18)', pid: 'worker.pid' },
  { id: 'trigger-next-2345', dir: 'trigger_next_2345', title: '발화 규칙 진단 (23:45)', pid: 'worker2.pid', window: '창 종료 11-09 09:00' },
] as const;
export const MAX_READ = { small: 4_096, md: 65_536, json: 262_144 } as const;

export type ProcessState = 'active' | 'inactive' | 'failed' | 'unknown' | 'retired';
export type DataState = 'fresh' | 'stale' | 'missing' | 'partial' | 'unknown';
export type ResearchState = 'pending' | 'diagnostic' | 'stored-found' | 'independence-unverified' | 'final-pass' | 'fail' | 'blocked';
export const PROCESS_KO: Record<ProcessState, string> = { active: '실행 중', inactive: '멈춤', failed: '실패', unknown: '확인 불가', retired: '보관 종료' };
export const DATA_KO: Record<DataState, string> = { fresh: '최신', stale: '늦음', missing: '없음', partial: '일부', unknown: '미상' };
export const RESEARCH_KO: Record<ResearchState, string> = { pending: '진행 중 · 미판정', diagnostic: '진단 (검증 아님)', 'stored-found': '저장된 FOUND', 'independence-unverified': '독립성 미검증', 'final-pass': '최종 PASS', fail: 'FAIL', blocked: '막힘' };

export interface Read { text: string | null; mtime: number | null; reason: string | null }

/** A bounded read: at most `max` bytes, else null + reason (a truncated file is never parsed as if whole). */
export async function boundedRead(deps: HubDeps, file: string, max: number): Promise<Read> {
  const [mtime, size] = await Promise.all([deps.fileMtime(file).catch(() => null), deps.fileSize?.(file).catch(() => null) ?? Promise.resolve(null)]);
  if (size !== null && size > max) return { text: null, mtime, reason: '파일이 너무 큼' };
  // readTail drops a partial first line when it cuts, so a cut file reads shorter than max + 1: compare both ends.
  const text = await deps.readTail(file, max + 1).catch(() => null);
  if (text === null) return { text: null, mtime, reason: mtime === null ? '파일 없음' : '읽기 실패' };
  if (Buffer.byteLength(text, 'utf8') > max || (size === null && (await deps.readTail(file, max + 2).catch(() => null)) !== text)) return { text: null, mtime, reason: '파일이 너무 큼' };
  return { text, mtime, reason: null };
}
const parseJson = (r: Read): { data: Record<string, unknown> | null; reason: string | null } => {
  if (r.text === null) return { data: null, reason: r.reason };
  try { const d: unknown = JSON.parse(r.text); return isObj(d) ? { data: d, reason: null } : { data: null, reason: '형식 오류' }; } catch { return { data: null, reason: '형식 오류 (잘린 파일?)' }; }
};
/** "2026-11-08 23:51:10 KST" → ISO; anything else → null. */
export function kstStamp(v: unknown): string | null {
  const m = typeof v === 'string' ? /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?\s*(?:KST)?$/.exec(v.trim()) : null;
  if (!m) return null;
  const iso = `${m[1]}T${m[2]!.length === 5 ? `${m[2]}:00` : m[2]}+09:00`;
  return Number.isFinite(Date.parse(iso)) ? new Date(iso).toISOString() : null;
}
const isoOf = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());
/** KST calendar day of an epoch ms. */
export const kstDay = (ms: number): string => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Is PID alive *and* the expected program? `/proc/<pid>/cmdline` read only; null = cannot tell (no /proc). */
async function pidAlive(deps: HubDeps, pid: number | null, expect: RegExp): Promise<boolean | null> {
  if (pid === null || !Number.isInteger(pid) || pid <= 1) return null;
  const cmd = await deps.readText(`/proc/${pid}/cmdline`).catch(() => null);
  if (cmd === null) return (await deps.fileMtime('/proc/self').catch(() => null)) === null ? null : false;
  return expect.test(cmd.replace(/\0/g, ' '));
}

/* ───────── G0b V4 · G1 PAPER ───────── */

export interface FillModel { key: 'mid' | 'pess' | 'opt'; n: number | null; days: number | null; mean: number | null; ciLo: number | null; ciHi: number | null; p50: number | null; timeout: number | null; krwDay: number | null; symdayPos: number | null; h1: number | null; h2: number | null }
export interface G1Reading {
  id: 'g0b-v4-g1-paper';
  periodFrom: string | null; periodTo: string | null;
  /** The last KST day with a daily report, and the report's own file time. */
  latestDay: string | null; latestAt: string | null;
  daysDone: number | null; daysNeeded: 7;
  criteria: { label: string; pass: boolean | null }[];
  models: FillModel[];
  worstDd: number | null;
  heartbeatAt: string | null; pid: number | null; alive: boolean | null;
  prereg: boolean;
  /** The final verdict file (`out/G1_verdict.json`). `pass` = the runner's own `PASS` boolean (all 8 criteria);
   *  null when the file has no usable value. A smoke-run file is never a verdict. */
  verdict: { text: string; at: string | null; pass: boolean | null } | null;
  process: ProcessState; data: DataState; research: ResearchState;
  latestMd5: string | null;
  reasons: string[];
}

const model = (key: FillModel['key'], o: unknown): FillModel | null => {
  if (!isObj(o)) return null;
  return { key, n: num(o.N), days: num(o.days), mean: num(o.mean), ciLo: num(o.ci_lo), ciHi: num(o.ci_hi), p50: num(o.p50), timeout: num(o.timeout), krwDay: num(o.krw_day), symdayPos: num(o.symday_pos), h1: num(o.h1), h2: num(o.h2) };
};
/** `- opt: N=2461 days=5 mean=+36.43bp CI[+23.4,+43.4] p50=+23.32 … timeout=12.1% KRW/day=53,760` (누적 block only). */
export function latestModel(md: string, key: FillModel['key']): FillModel | null {
  const block = md.split(/^## /m).find((b) => b.startsWith('누적')) ?? '';
  const line = block.split('\n').find((l) => l.startsWith(`- ${key}:`));
  if (!line) return null;
  const f = (re: RegExp): number | null => { const m = re.exec(line); return m ? Number(m[1]!.replace(/,/g, '')) : null; };
  const ci = /CI\[([+-]?[\d.]+),([+-]?[\d.]+)\]/.exec(line);
  const t = f(/timeout=([\d.]+)%/);
  return { key, n: f(/N=(\d+)/), days: f(/days=(\d+)/), mean: f(/mean=([+-]?[\d.]+)bp/), ciLo: ci ? Number(ci[1]) : null, ciHi: ci ? Number(ci[2]) : null, p50: f(/p50=([+-]?[\d.]+)/), timeout: t === null ? null : t / 100, krwDay: f(/KRW\/day=([\d,]+)/), symdayPos: null, h1: null, h2: null };
}

export async function readG1(deps: HubDeps, now: number): Promise<G1Reading> {
  const reasons: string[] = [];
  const [hb, latest, prereg, verdictR, days] = await Promise.all([
    boundedRead(deps, `${G1_DIR}/heartbeat.json`, MAX_READ.small),
    boundedRead(deps, `${G1_DIR}/out/LATEST.md`, MAX_READ.md),
    deps.fileMtime(`${G1_DIR}/G1_PREREG.md`).catch(() => null),
    boundedRead(deps, `${G1_DIR}/out/G1_verdict.json`, MAX_READ.json),
    deps.listDir(`${G1_DIR}/out/daily`).catch(() => null),
  ]);
  const hbj = parseJson(hb);
  if (!hbj.data) reasons.push(`heartbeat: ${hbj.reason}`);
  const heartbeatAt = kstStamp(hbj.data?.ts);
  const pid = num(hbj.data?.pid);
  const st = isObj(hbj.data?.state) ? hbj.data.state : null;
  const endMs = num(st?.end);
  const alive = await pidAlive(deps, pid, /g1_runner/);

  const md = latest.text;
  if (md === null) reasons.push(`LATEST: ${latest.reason}`);
  const per = md ? /G1 기간 (\d{4}-\d{2}-\d{2}) ~ (\d{4}-\d{2}-\d{2})/.exec(md) : null;
  const periodFrom = per?.[1] ?? null;
  const periodTo = per?.[2] ?? (endMs !== null ? kstDay(endMs) : null);

  const dayNames = (days ?? []).map((n) => /^G1_daily_(\d{4}-\d{2}-\d{2})\.json$/.exec(n)?.[1]).filter((d): d is string => !!d).sort();
  const latestDay = dayNames[dayNames.length - 1] ?? null;
  if (days === null) reasons.push('일일 보고 폴더 없음');
  let criteria: G1Reading['criteria'] = [];
  let mid: FillModel | null = null, pess: FillModel | null = null, worstDd: number | null = null, latestAt: string | null = null;
  if (latestDay) {
    const r = await boundedRead(deps, `${G1_DIR}/out/daily/G1_daily_${latestDay}.json`, MAX_READ.json);
    const j = parseJson(r);
    latestAt = isoOf(r.mtime);
    if (!j.data) reasons.push(`일일 ${latestDay}: ${j.reason}`);
    else {
      criteria = isObj(j.data.criteria) ? Object.entries(j.data.criteria).slice(0, 12).map(([label, v]) => ({ label: scrub(label, 60), pass: typeof v === 'boolean' ? v : null })) : [];
      mid = model('mid', j.data.v4_mid); pess = model('pess', j.data.v4_pess); worstDd = num(j.data.worst_dd_krw);
    }
  }
  // A verdict exists only as its own file; its existence alone is never a PASS. g1_runner.py write_summary() writes
  // `final: true` and a boolean `PASS` (all 8 criteria) — no `verdict`/`status` string; those older names stay readable.
  const vj = parseJson(verdictR);
  const vd = vj.data && vj.data.smoke !== true && vj.data.final !== false ? vj.data : null;
  const vStr = vd ? (str(vd.verdict, 40) ?? str(vd.status, 40)) : null;
  const vPass = vd ? (typeof vd.PASS === 'boolean' ? vd.PASS : vStr?.toUpperCase() === 'PASS' ? true : vStr?.toUpperCase() === 'FAIL' ? false : null) : null;
  const vText = vStr ? scrub(vStr, 40) : vPass === true ? 'PASS' : vPass === false ? 'FAIL' : null;
  const verdict = vd ? { text: vText ?? '값 없음', at: isoOf(verdictR.mtime), pass: vPass } : null;
  if (verdictR.text !== null && !vj.data) reasons.push(`판정 파일: ${vj.reason}`);
  // The verdict file carries the final criteria and models: they win over the last daily report.
  if (vd && isObj(vd.criteria) && !('note' in vd.criteria)) {
    criteria = Object.entries(vd.criteria).slice(0, 12).map(([label, v]) => ({ label: scrub(label, 60), pass: typeof v === 'boolean' ? v : null }));
    const vm = model('mid', vd.v4_mid), vp = model('pess', vd.v4_pess), vdd = num(vd.worst_dd_krw);
    if (vm) mid = vm;
    if (vp) pess = vp;
    if (vdd !== null) worstDd = vdd;
  }
  const opt = md ? latestModel(md, 'opt') : null;
  mid ??= md ? latestModel(md, 'mid') : null;
  pess ??= md ? latestModel(md, 'pess') : null;
  const models = [mid, pess, opt].filter((m): m is FillModel => m !== null);

  const ended = endMs !== null && now >= endMs;
  const hbAge = heartbeatAt ? now - Date.parse(heartbeatAt) : null;
  const process: ProcessState = alive === true ? 'active' : alive === false ? (ended ? 'retired' : 'inactive') : hbAge !== null && hbAge < 15 * 60_000 ? 'active' : 'unknown';
  // The day D report is written shortly after 00:45 on D+1: before 02:00 KST yesterday's may legitimately be missing.
  const kstHour = new Date(now + 9 * 3_600_000).getUTCHours();
  const expectDay = addDays(kstDay(now), kstHour >= 2 ? -1 : -2);
  const lastDay = periodTo ? addDays(periodTo, -1) : null;
  const want = lastDay && expectDay > lastDay ? lastDay : expectDay;
  const data: DataState = !latestDay ? 'missing' : periodFrom && want < periodFrom ? 'fresh' : latestDay >= want ? (criteria.length ? 'fresh' : 'partial') : 'stale';
  const research: ResearchState = verdict?.pass === true ? 'final-pass' : verdict?.pass === false ? 'fail' : 'pending';
  const latestMd5 = md ? createHash('md5').update(md).digest('hex') : null;
  return {
    id: 'g0b-v4-g1-paper', periodFrom, periodTo, latestDay, latestAt, daysDone: mid?.days ?? null, daysNeeded: 7, criteria, models, worstDd,
    heartbeatAt, pid, alive, prereg: prereg !== null, verdict, process, data, research, latestMd5, reasons,
  };
}

/* ───────── IOC research jobs ───────── */

export interface IocJob {
  id: string; title: string; window: string | null;
  launchedAt: string | null; account: string | null;
  pid: number | null; alive: boolean | null;
  progressAt: string | null; checks: { done: number; todo: number } | null;
  report: { status: string; at: string | null } | null;
  files: { name: string; at: string | null }[];
  process: ProcessState; research: ResearchState;
  reasons: string[];
}

/** `STATUS: …` on the REPORT's last non-empty line (null when none). */
export function reportStatus(md: string): string | null {
  const last = md.trimEnd().split('\n').reverse().find((l) => l.trim());
  const m = last ? /^STATUS:\s*(.+)$/.exec(last.trim()) : null;
  return m ? scrub(m[1], 200) : null;
}

export async function readIocJob(deps: HubDeps, job: (typeof IOC_JOBS)[number]): Promise<IocJob> {
  const dir = job.dir ? `${IOC_DIR}/${job.dir}` : IOC_DIR;
  const reasons: string[] = [];
  const [launched, account, pidR, progress, report, ...files] = await Promise.all([
    boundedRead(deps, `${dir}/${job.id === 'trigger-next-2345' ? 'launched2_at.txt' : 'launched_at.txt'}`, MAX_READ.small),
    boundedRead(deps, `${dir}/account.txt`, 64),
    boundedRead(deps, `${dir}/${job.pid}`, 64),
    boundedRead(deps, `${dir}/PROGRESS.md`, MAX_READ.md),
    boundedRead(deps, `${dir}/REPORT.md`, MAX_READ.md),
    ...['EXPOSURE_LEDGER.md', 'FREEZE.md', 'DRAFT_PREREG.md', 'DRAFT_PREREG_V2.md', 'REVIEW.md'].map(async (name) => ({ name, at: isoOf(await deps.fileMtime(`${dir}/${name}`).catch(() => null)) })),
  ]);
  const pid = pidR.text && /^\d+$/.test(pidR.text.trim()) ? Number(pidR.text.trim()) : null;
  const alive = await pidAlive(deps, pid, /claude|codex/);
  const status = report.text ? reportStatus(report.text) : null;
  if (report.text !== null && !status) reasons.push('REPORT 마지막 줄에 STATUS 없음');
  if (progress.text === null) reasons.push(`PROGRESS: ${progress.reason}`);
  const checks = progress.text ? { done: (progress.text.match(/^\s*- \[x\]/gim) ?? []).length, todo: (progress.text.match(/^\s*- \[ \]/gm) ?? []).length } : null;
  const label = account.text?.trim() ?? '';
  const process: ProcessState = alive === true ? 'active' : alive === null ? 'unknown' : status ? 'retired' : 'inactive';
  const s = status?.toUpperCase() ?? '';
  const research: ResearchState = s.startsWith('BLOCKED') ? 'blocked' : s.startsWith('DONE') ? 'diagnostic' : s.startsWith('FAIL') ? 'fail' : 'pending';
  return {
    id: job.id, title: job.title, window: 'window' in job ? job.window : null,
    launchedAt: kstStamp(launched.text?.trim()), account: /^[a-z]$/.test(label) ? label : null,
    pid, alive, progressAt: isoOf(progress.mtime), checks,
    report: status ? { status, at: isoOf(report.mtime) } : null,
    files: files.filter((f) => f.at !== null), process, research, reasons,
  };
}

/* ───────── HS_N4 stored HOLD results ───────── */

export interface HsRow { file: string; day: string | null; cycle: string | null; verdict: string | null; hashOk: boolean | null; at: string | null; comb: { p: number | null; r: number | null; n: number | null } | null; nonbnComb: { p: number | null; r: number | null; n: number | null; placebo: number | null } | null; reason: string | null }

export async function readHs(deps: HubDeps): Promise<HsRow[]> {
  return Promise.all(HS_HOLDS.map(async (h): Promise<HsRow> => {
    const r = await boundedRead(deps, `${HS_DIR}/${h.file}`, MAX_READ.json);
    const j = parseJson(r);
    const base = { file: h.file, at: isoOf(r.mtime), hashOk: r.text === null ? null : createHash('md5').update(r.text).digest('hex') === h.md5 };
    if (!j.data) return { ...base, day: null, cycle: null, verdict: null, comb: null, nonbnComb: null, reason: j.reason };
    const n4 = isObj(j.data.hypotheses) && isObj(j.data.hypotheses.HS_N4) ? j.data.hypotheses.HS_N4 : null;
    const pr = (o: unknown) => (isObj(o) ? { p: num(o.precision), r: num(o.recall), n: num(o.n_pos), placebo: num(o.placebo_P) } : null);
    return { ...base, day: str(j.data.day, 10), cycle: str(j.data.cycle, 10), verdict: str(j.data.verdict, 20), comb: pr(n4?.COMB), nonbnComb: pr(n4?.NONBN_COMB), reason: n4 ? null : 'HS_N4 항목 없음' };
  }));
}

/* ───────── legacy stop evidence ───────── */

export interface StopEvidence { observedAt: string | null; units: Record<string, { active: string | null; file: string | null }>; leftover: number | null; reason: string | null }

export async function readStopEvidence(deps: HubDeps): Promise<StopEvidence> {
  const j = parseJson(await boundedRead(deps, STOP_EVIDENCE, MAX_READ.json));
  if (!j.data) return { observedAt: null, units: {}, leftover: null, reason: j.reason };
  const units: StopEvidence['units'] = {};
  if (isObj(j.data.units)) for (const [k, v] of Object.entries(j.data.units).slice(0, 20)) {
    const t = typeof v === 'string' ? v : '';
    units[scrub(k, 40)] = { active: /ActiveState=(\w+)/.exec(t)?.[1] ?? null, file: /UnitFileState=(\w+)/.exec(t)?.[1] ?? null };
  }
  const obs = str(j.data.observed_kst, 40);
  return { observedAt: obs ? kstStamp(obs.replace('T', ' ').replace(/\.\d+$/, '')) : null, units, leftover: Array.isArray(j.data.remaining_exact_paper_processes) ? j.data.remaining_exact_paper_processes.length : null, reason: null };
}
