/**
 * AWS 수집기·노드 상태 — `/api/hub/aws-health` 응답을 화면 셀로 바꾸는 순수 함수들(React 없음, 시험 대상).
 * 규칙은 METRICS-CONTRACT.md 의 것만 쓴다: 노드 live = RPC 응답 ∧ 동기화 아님 ∧ 머리 나이 < 60s · 채널 live = 파일 지연 < 60s ∧ 스트림 최대 나이 ≤ 300s(파일은 신선한데 스트림만 낡으면 '일부 심볼 조용') ·
 * 이벤트(_events) 채널은 드문 규칙: ≤12h 대기 · ≤24h 주의 · >24h 멈춤 ·
 * 디스크 ≥ 80% 경고(≥ 90% 위험) · 건강 집계 > 180s 멈춤 · 거래소 health 파일 > 600s 오래됨. 값이 없으면 '없음', metric.error 가 있으면 값은 믿지 않고 '오류'.
 * "HTTP 200" 이나 "공개 RPC 가 닿음" 을 건강으로 세지 않는다 — 셀마다 출처(source)·관측 시각(as_of)·오류를 그대로 붙인다.
 */
import type { AwsHealthView, AwsMetric, AwsSnapshot } from '../../../shared/aws-health-types';

export type Tone = 'ok' | 'warn' | 'bad' | 'dim';
export interface Cell { key: string; label: string; text: string; tone: Tone; asOf: string | null; source: string | null; error: string | null; unit: string | null; present: boolean }
export type Metrics = Record<string, AwsMetric>;

export const NODE_HEAD_LIVE_S = 60;
export const CHANNEL_FILE_LIVE_S = 60;
export const CHANNEL_STREAM_LIVE_S = 300;
export const CHANNEL_STOPPED_S = 3600;
export const DISK_WARN_PCT = 80;
export const DISK_BAD_PCT = 90;
export const HEALTH_AGG_STALL_S = 180;
export const VENUE_HEALTH_STALE_S = 600;
export const S3_UPLOAD_WARN_S = 2 * 3600;

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

export function fmtAge(s: number | null): string {
  if (s === null) return '—';
  if (s < 60) return `${Math.round(s)}초`;
  if (s < 3600) return `${Math.floor(s / 60)}분`;
  if (s < 86400) { const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); return m ? `${h}시간 ${m}분` : `${h}시간`; }
  return `${(s / 86400).toFixed(1)}일`;
}
export const fmtKst = (iso: string | null): string => {
  if (!iso) return '—';
  const t = Date.parse(iso); if (!Number.isFinite(t)) return '—';
  const d = new Date(t + 9 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
};
export const fmtNum = (v: number, d = 0): string => v.toLocaleString('en-US', { maximumFractionDigits: d });
/** A compact, bounded text of any value for the evidence table. */
export function short(v: unknown, max = 140): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'string') return v.length > max ? v.slice(0, max - 1) + '…' : v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.length === 0 ? '[]' : `[${v.length}개] ` + short(JSON.stringify(v), max - 6);
  const s = JSON.stringify(v); return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

/** One metric → one cell. `fmt` turns a trusted value into text+tone; missing → '없음'(dim), metric.error → '오류'(bad, value ignored). */
export function cell(m: Metrics, key: string, label: string, fmt: (v: unknown) => { text: string; tone: Tone } | string = (v) => short(v, 60)): Cell {
  const x = m[key];
  if (!x) return { key, label, text: '없음', tone: 'dim', asOf: null, source: null, error: null, unit: null, present: false };
  const base = { key, label, asOf: x.as_of_utc, source: x.source, unit: x.unit, present: true };
  if (x.error) return { ...base, text: '오류', tone: 'bad', error: x.error };
  if (x.value === null || x.value === undefined) return { ...base, text: '없음', tone: 'dim', error: null };
  const r = fmt(x.value);
  return typeof r === 'string' ? { ...base, text: r, tone: 'dim', error: null } : { ...base, ...r, error: null };
}

export const boolFmt = (yes: string, no: string, noTone: Tone = 'bad') => (v: unknown) => (v === true ? { text: yes, tone: 'ok' as Tone } : v === false ? { text: no, tone: noTone } : { text: short(v, 40), tone: 'dim' as Tone });
export const ageFmt = (liveS: number, warnS = liveS * 10) => (v: unknown) => { const n = num(v); if (n === null) return { text: short(v, 40), tone: 'dim' as Tone }; return { text: fmtAge(n), tone: (n < liveS ? 'ok' : n < warnS ? 'warn' : 'bad') as Tone }; };
export function diskFmt(v: unknown): { text: string; tone: Tone } {
  if (!isObj(v)) return { text: short(v, 40), tone: 'dim' };
  const pct = num(v.used_pct); const used = num(v.used_gib); const size = num(v.size_gib);
  if (pct === null) return { text: short(v, 40), tone: 'dim' };
  const t = `${pct.toFixed(1)}%` + (used !== null && size !== null ? ` · ${fmtNum(used)}/${fmtNum(size)} GiB` : '');
  return { text: t, tone: pct >= DISK_BAD_PCT ? 'bad' : pct >= DISK_WARN_PCT ? 'warn' : 'ok' };
}
const countFmt = (unit = '') => (v: unknown) => { const n = num(v); return n === null ? (Array.isArray(v) ? { text: `${v.length}${unit}`, tone: 'dim' as Tone } : { text: short(v, 40), tone: 'dim' as Tone }) : { text: `${fmtNum(n)}${unit}`, tone: 'dim' as Tone }; };

/** chronyc 식 여러 줄 문자열("System time : 0.0000006 seconds slow of NTP time\nLeap status : Normal") → 한 줄. 1초 넘게 어긋나면 경고. */
export function clockFmt(v: unknown): { text: string; tone: Tone } {
  if (isObj(v)) return { text: short(v.synchronized ?? v.status ?? v, 40), tone: v.synchronized === true || v.synchronized === 'yes' ? 'ok' : 'dim' };
  if (typeof v !== 'string') return { text: short(v, 40), tone: 'dim' };
  const mt = /([0-9.eE+-]+)\s+seconds\s+(slow|fast)/.exec(v);
  const leap = /Leap status\s*:\s*(\S+)/.exec(v)?.[1];
  if (!mt) return { text: short(v.split('\n')[0], 60), tone: 'dim' };
  const off = Math.abs(Number(mt[1]));
  const offTxt = !Number.isFinite(off) ? mt[1] : off < 0.001 ? `${(off * 1e6).toFixed(1)}µs` : off < 1 ? `${(off * 1e3).toFixed(1)}ms` : `${off.toFixed(2)}s`;
  return { text: `NTP 와 ${offTxt} ${mt[2] === 'slow' ? '느림' : '빠름'}${leap ? ` · leap ${leap}` : ''}`, tone: !Number.isFinite(off) ? 'dim' : off >= 1 ? 'warn' : leap && leap !== 'Normal' ? 'warn' : 'ok' };
}
/** {cpu_pct, cpu_avg_15m, load[], mem_used_pct} → "CPU 44% (15분 51%) · 메모리 47%" · 85% 넘으면 경고 */
export function systemFmt(v: unknown): { text: string; tone: Tone } {
  if (!isObj(v)) return { text: short(v, 40), tone: 'dim' };
  const cpu = num(v.cpu_pct); const cpu15 = num(v.cpu_avg_15m); const mem = num(v.mem_used_pct);
  if (cpu === null && mem === null) return { text: short(v, 40), tone: 'dim' };
  const parts: string[] = [];
  if (cpu !== null) parts.push(`CPU ${cpu.toFixed(0)}%${cpu15 !== null ? ` (15분 ${cpu15.toFixed(0)}%)` : ''}`);
  if (mem !== null) parts.push(`메모리 ${mem.toFixed(0)}%`);
  const hot = Math.max(cpu15 ?? cpu ?? 0, mem ?? 0);
  return { text: parts.join(' · '), tone: hot >= 95 ? 'bad' : hot >= 85 ? 'warn' : 'ok' };
}
/** journal 줄 모음 {last_finished_line, last_uploaded_line, last_pruned_line, fail_lines_3h, service_state_now} → "마지막 완료 11-09 06:23 KST · 올림 42 · 지움 35 · 3h 실패 0 · 지금 inactive(타이머 대기)" */
export function uploadTimerFmt(v: unknown): { text: string; tone: Tone } {
  if (!isObj(v)) return { text: short(v, 60), tone: 'dim' };
  const iso = (line: unknown) => (typeof line === 'string' ? /^(\d{4}-\d{2}-\d{2}T[\d:]+(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))/.exec(line)?.[1] ?? null : null);
  const tail = (line: unknown, re: RegExp) => (typeof line === 'string' ? re.exec(line)?.[1] ?? null : null);
  const fin = iso(v.last_finished_line) ?? iso(v.last_uploaded_line);
  const up = tail(v.last_uploaded_line, /uploaded\s+(\d+)/); const pr = tail(v.last_pruned_line, /pruned\s+(\d+)/); const disk = tail(v.last_pruned_line, /disk%\s*([\d.]+)/);
  const fails = num(v.fail_lines_3h); const state = str(v.service_state_now);
  const parts: string[] = [];
  parts.push(fin ? `마지막 완료 ${fmtKst(fin)} KST` : '완료 시각 없음');
  if (up) parts.push(`올림 ${up}`); if (pr) parts.push(`지움 ${pr}${disk ? ` (disk ${disk}%)` : ''}`);
  if (fails !== null) parts.push(`3h 실패 ${fails}`);
  if (state) parts.push(`지금 ${state}${state === 'inactive' ? '(oneshot·타이머 대기)' : ''}`);
  // 나이는 지금 시각이 아니라 관측 시각 기준이어야 하는데 여기엔 as_of 가 없다 → 색은 실패 줄 수만으로(오래됨은 봉투 띠가 말한다)
  return { text: parts.join(' · '), tone: (fails ?? 0) > 0 ? 'bad' : !fin ? 'dim' : 'ok' };
}
/** {keep_days, rule, timer, s3_lifecycle} → "로컬 7일 · obc-upload.timer hourly :07 UTC · S3: Glacier IR after 30 days" (rule 전문은 증거 표에 있음) */
export function retentionFmt(v: unknown): { text: string; tone: Tone } {
  if (!isObj(v)) return { text: short(v, 80), tone: 'dim' };
  const parts: string[] = [];
  const kd = num(v.keep_days); if (kd !== null) parts.push(`로컬 ${kd}일 보관(S3 재검증 뒤 삭제)`);
  const t = str(v.timer); if (t) parts.push(short(t.replace(/\s*\([^)]*\)\s*$/, ''), 60)); // 괄호 설명은 증거 표에서
  const s3 = str(v.s3_lifecycle); if (s3) parts.push(`S3: ${short(s3, 50)}`);
  return parts.length ? { text: parts.join(' · '), tone: 'dim' } : { text: short(v, 80), tone: 'dim' };
}
/** {day, generated, per_exchange{…}} → "2026-11-07 묶음 · 생성 11-08 09:15 KST · 거래소 8곳" */
export function dailyFmt(v: unknown): { text: string; tone: Tone } {
  if (!isObj(v)) return { text: short(v, 80), tone: 'dim' };
  const day = str(v.day); const gen = str(v.generated); const n = isObj(v.per_exchange) ? Object.keys(v.per_exchange).length : null;
  if (!day && !gen) return { text: short(v, 80), tone: 'dim' };
  const text = `${day ?? '?'} 묶음${gen ? ` · 생성 ${fmtKst(gen)} KST` : ''}${n !== null ? ` · 거래소 ${n}곳` : ''}`;
  return { text, tone: 'dim' }; // 정보성 — 나이 판단은 관측 시각이 필요해 여기서 안 한다
}

/** {method: ms, …} → "최대 29ms(web3_clientVersion) · 중앙값 0.5ms" · 1초 넘으면 경고 */
export function latencyFmt(v: unknown): { text: string; tone: Tone } {
  const n = num(v); if (n !== null) return { text: `${fmtNum(n)} ms`, tone: n < 1000 ? 'ok' : 'warn' };
  if (!isObj(v)) return { text: short(v, 30), tone: 'dim' };
  const xs = Object.entries(v).flatMap(([k, x]) => { const ms = num(x); return ms === null ? [] : [[k, ms] as const]; });
  if (!xs.length) return { text: short(v, 30), tone: 'dim' };
  const max = xs.reduce((a, b) => (b[1] > a[1] ? b : a));
  const sorted = xs.map((x) => x[1]).sort((a, b) => a - b); const med = sorted[Math.floor(sorted.length / 2)]!;
  const ms = (x: number) => (x < 100 ? x.toFixed(1) : fmtNum(x));
  return { text: `최대 ${ms(max[1])}ms(${max[0]}) · 중앙값 ${ms(med)}ms · ${xs.length}개 메서드`, tone: max[1] >= 1000 ? 'warn' : 'ok' };
}
/** systemd 유닛 {name: "active/running since …"} → "active 1/1: erigon" · inactive 가 있으면 경고 */
export function servicesFmt(v: unknown): { text: string; tone: Tone } {
  if (!isObj(v)) return { text: short(v, 60), tone: 'dim' };
  const es = Object.entries(v).map(([k, st]) => [k.replace(/\.service$/, ''), String(st)] as const);
  if (!es.length) return { text: '없음', tone: 'dim' };
  const act = es.filter(([, st]) => st.startsWith('active'));
  const bad = es.filter(([, st]) => !st.startsWith('active'));
  return { text: `active ${act.length}/${es.length}: ${act.map(([k]) => k).join(', ') || '—'}${bad.length ? ` · 아님: ${bad.map(([k, st]) => `${k}(${short(st.split(' ')[0], 20)})`).join(', ')}` : ''}`, tone: bad.length ? 'warn' : 'ok' };
}
/** systemd 유닛 {name: "active/enabled/…"} (기록만) → "활성 2/4: a, b" — 터널은 만들지도 끊지도 않는다 */
export function unitsFmt(v: unknown): { text: string; tone: Tone } {
  if (!isObj(v)) return { text: short(v, 80), tone: 'dim' };
  const es = Object.entries(v).map(([k, st]) => [k, String(st)] as const);
  const act = es.filter(([, st]) => st.startsWith('active'));
  return { text: `활성 ${act.length}/${es.length}${act.length ? `: ${act.map(([k]) => k).join(', ')}` : ''}`, tone: 'dim' };
}
/** {port: {open, eth_chainId, eth_blockNumber, *_ms}} → "18545 열림 chain 1 머리 26,372,879 26ms · …" */
export function tunnelRpcFmt(v: unknown): { text: string; tone: Tone } {
  if (!isObj(v)) return { text: short(v, 80), tone: 'dim' };
  const parts = Object.entries(v).map(([port, x]) => {
    if (!isObj(x)) return `${port} ${short(x, 12)}`;
    const head = num(x.eth_blockNumber); const ms = num(x.eth_blockNumber_ms); const cid = num(x.eth_chainId);
    return `${port} ${x.open === true ? '열림' : x.open === false ? '닫힘' : '?'}${cid !== null ? ` chain ${cid}` : ''}${head !== null ? ` 머리 ${fmtNum(head)}` : ''}${ms !== null ? ` ${fmtNum(ms)}ms` : ''}`;
  });
  const anyClosed = Object.values(v).some((x) => isObj(x) && x.open === false);
  return { text: parts.join(' · ') || '없음', tone: anyClosed ? 'warn' : 'dim' };
}
/** rpc_meter 24h {by_chain{…}, n_procs, own_tagged_1h{…}} → 합계 + own 태그 1h */
export function meterFmt(v: unknown): { text: string; tone: Tone } {
  if (!isObj(v)) return { text: short(v, 120), tone: 'dim' };
  const bc = isObj(v.by_chain) ? v.by_chain : {};
  let calls = 0, fail = 0, own = 0;
  for (const [k, x] of Object.entries(bc)) { if (!isObj(x)) continue; const c = num(x.calls) ?? 0; calls += c; fail += num(x.fail) ?? 0; if (k.endsWith('+own')) own += c; }
  const procs = num(v.n_procs);
  const own1h = isObj(v.own_tagged_1h) ? Object.entries(v.own_tagged_1h).map(([k, x]) => `${k} ${fmtNum(isObj(x) ? num(x.calls) ?? 0 : 0)}`).join(', ') : '';
  return { text: `24h 호출 ${fmtNum(calls)} · 실패 ${fmtNum(fail)} · own 태그 ${fmtNum(own)}${procs !== null ? ` · 프로세스 ${procs}` : ''}${own1h ? ` · own 1h: ${own1h}` : ' · own 1h 없음'}`, tone: own1h ? 'ok' : 'warn' };
}
/** {duration_s, interval_s, samples, hits_by_port_script{…}, probe_scripts_excluded_from_verdict[]} → 표본 요약(적중 없음은 '관측 안 됨' 이지 '안 씀' 이 아니다) */
export function sampleFmt(v: unknown): { text: string; tone: Tone } {
  if (!isObj(v)) return { text: short(v, 120), tone: 'dim' };
  const d = num(v.duration_s); const n = num(v.samples); const hits = isObj(v.hits_by_port_script) ? Object.entries(v.hits_by_port_script) : [];
  const ex = Array.isArray(v.probe_scripts_excluded_from_verdict) ? v.probe_scripts_excluded_from_verdict.map((x) => short(x, 16)).join(', ') : '';
  return { text: `${d !== null ? `${fmtNum(d)}초 창` : '창 ?'}${n !== null ? ` · 표본 ${n}` : ''} · 소비 적중 ${hits.length ? hits.map(([k, x]) => `${k} ${short(x, 20)}`).join(', ') : '없음(표본 창 안 관측 없음)'}${ex ? ` · 제외 ${ex}` : ''}`, tone: 'dim' };
}
/** {exists, vars[], nonempty_vars[]} → 이름만("설정 ETH, BASE") — 값은 스냅샷에도 없다 */
export function envFmt(v: unknown): { text: string; tone: Tone } {
  if (!isObj(v)) return { text: short(v, 100), tone: 'dim' };
  const ne = Array.isArray(v.nonempty_vars) ? v.nonempty_vars.map((x) => String(x).replace(/^NEXUS_RPC_/, '')) : [];
  const all = Array.isArray(v.vars) ? v.vars.length : null;
  return { text: v.exists === false ? '파일 없음' : `설정 ${ne.length}${all !== null ? `/${all}` : ''}: ${ne.join(', ') || '없음'} (이름만)`, tone: v.exists === false ? 'warn' : ne.length ? 'ok' : 'dim' };
}
/** {srcs[], local_src_present, last{status,h,n_ok,ts}} → "소스 4(blastapi, …) · 자체 소스 없음 · 마지막 live h 54,916,349 (4/4 ok)" */
export function haltSourcesFmt(v: unknown): { text: string; tone: Tone } {
  if (!isObj(v)) return { text: short(v, 100), tone: 'dim' };
  const srcs = Array.isArray(v.srcs) ? v.srcs.map((x) => short(x, 16)) : [];
  const last = isObj(v.last) ? v.last : null;
  const h = last ? num(last.h) : null; const ok = last ? num(last.n_ok) : null; const st = last ? str(last.status) : null;
  return { text: `소스 ${srcs.length}${srcs.length ? `(${srcs.join(', ')})` : ''} · 자체 소스 ${v.local_src_present === true ? '있음' : '없음'}${st ? ` · 마지막 ${st}` : ''}${h !== null ? ` h ${fmtNum(h)}` : ''}${ok !== null ? ` (${ok}/${srcs.length} ok)` : ''}`, tone: st === 'live' ? 'ok' : st ? 'warn' : 'dim' };
}

/* ───────── envelope ───────── */
export interface Envelope { tone: Tone; title: string; detail: string; ageText: string; generatedKst: string; producer: string; cacheText: string; cacheError: string | null }
export function envelope(v: AwsHealthView): Envelope {
  const generatedKst = v.snapshot ? fmtKst(v.snapshot.generated_utc) : '—';
  const ageText = fmtAge(v.generated_age_s);
  const producer = '자동 수집(collect.sh, 5분마다)';
  const cacheText = `허브 캐시 ${v.cache.ttl_s}초 · 마지막 읽기 ${v.cache.at_utc ? fmtKst(v.cache.at_utc) : '—'}`;
  // 마지막 좋은 값이 있을 때(ready)만 "표시" 라고 말한다 — 처음부터 못 읽었으면 보여줄 값이 없다
  const cacheError = v.cache.error ? `최근 다시 읽기 실패: ${v.cache.error} — ${v.ready ? '마지막 좋은 값 표시' : '보여줄 마지막 좋은 값 없음'}` : null;
  if (!v.ready) return { tone: 'bad', title: '스냅샷 없음', detail: v.error ?? '읽지 못함', ageText, generatedKst, producer, cacheText, cacheError };
  const stale = `신선 기준 ${Math.round(v.stale_after_s / 60)}분 · 오래됨 ${Math.round(v.old_after_s / 3600)}시간`;
  if (v.freshness === 'fresh') return { tone: 'ok', title: `관측 ${ageText} 전`, detail: `${stale} — 이 값은 최근 수집 스냅샷이지 실시간 SSH 조회가 아니다`, ageText, generatedKst, producer, cacheText, cacheError };
  if (v.freshness === 'stale') return { tone: 'warn', title: `오래된 관측 · ${ageText} 전`, detail: `${stale} — 그 뒤 수집이 돌지 않았다. 아래 값은 관측 시각 기준`, ageText, generatedKst, producer, cacheText, cacheError };
  return { tone: 'bad', title: `아주 오래된 관측 · ${ageText} 전`, detail: `${stale} — 현재 상태로 읽으면 안 된다`, ageText, generatedKst, producer, cacheText, cacheError };
}

/* ───────── collector ───────── */
export interface ExRow { name: string; service: string; tone: Tone; msgsPerS: number | null; healthAgeS: number | null; quiet: number; stuck: number; symbols: string; why: string }
export type ChKind = 'price' | 'events';
export type ChStatus = 'live' | 'quiet' | 'idle' | 'caution' | 'lagging' | 'stopped' | 'unknown';
export interface ChRow { name: string; title: string; kind: ChKind; status: ChStatus; tone: Tone; fileLagS: number | null; streamAgeS: number | null; reconnects: number | null; gaps: number | null; inProgress: boolean | null; error: string | null; quiet: string[] }
export interface CollectorView { tiles: Cell[]; storage: Cell[]; exchanges: ExRow[]; exAsOf: string | null; channels: ChRow[]; chAsOf: string | null; channelCounts: Record<ChStatus, number>; gaps: { highReconnects: { name: string; reconnects: number }[]; streamOld: { name: string; ageS: number }[]; stoppedExchanges: string[] }; evidence: Cell[] }

/** 이벤트 채널(상장·공지 등)은 일이 있을 때만 파일을 쓴다 — 시세 문턱(60초/1시간)으로 재면 늘 '멈춤'처럼 보인다. */
export const EVENTS_IDLE_S = 12 * 3600;
export const EVENTS_STOPPED_S = 24 * 3600;
export const channelKind = (name: string): ChKind => (/\/_events$/.test(name) ? 'events' : 'price');

/**
 * 시세: 파일 ≥1시간 멈춤 · 파일 <60초 ∧ 스트림 ≤300초 실시간 · 파일 <60초인데 스트림만 낡음 → 일부 심볼 조용(채널은 쓰고 있다) · 그 밖 지연.
 * 이벤트: 파일 ≤12시간 대기 · ≤24시간 주의 · 그 넘으면 멈춤. 쓰는 중(in_progress)이 아닌 것은 멈춤 근거가 아니다 — 이벤트가 없을 뿐.
 */
export function channelStatus(fileLagS: number | null, streamAgeS: number | null, error: string | null, kind: ChKind = 'price'): ChStatus {
  if (error) return 'unknown';
  if (fileLagS === null) return 'unknown';
  if (kind === 'events') return fileLagS <= EVENTS_IDLE_S ? 'idle' : fileLagS <= EVENTS_STOPPED_S ? 'caution' : 'stopped';
  if (fileLagS >= CHANNEL_STOPPED_S) return 'stopped';
  if (fileLagS < CHANNEL_FILE_LIVE_S) return streamAgeS === null || streamAgeS <= CHANNEL_STREAM_LIVE_S ? 'live' : 'quiet';
  return 'lagging';
}
const CH_TONE: Record<ChStatus, Tone> = { live: 'ok', idle: 'ok', quiet: 'warn', caution: 'warn', lagging: 'warn', stopped: 'bad', unknown: 'dim' };
export const CH_KO: Record<ChStatus, string> = { live: '실시간', idle: '대기', quiet: '일부 심볼 조용', caution: '주의', lagging: '지연', stopped: '멈춤', unknown: '알 수 없음' };
/** 주의가 필요한 순서 — 표 정렬과 요약 글자 순서가 같다. */
export const CH_ORDER: ChStatus[] = ['stopped', 'unknown', 'lagging', 'caution', 'quiet', 'idle', 'live'];
/** 바로 보일 표(주의 필요)와 접는 표(정상: 실시간·대기)를 나누는 기준. */
export const chNeedsLook = (s: ChStatus): boolean => s !== 'live' && s !== 'idle';
/** 헤드라인 요약 — 화면 구획 알약과 시스템 개요 카드가 같은 글자를 쓴다(0 인 상태는 뺀다, 실시간은 늘 보인다). */
export function channelSummary(k: Record<ChStatus, number>): string {
  return [...CH_ORDER].reverse().filter((s) => s === 'live' || k[s] > 0).map((s) => `${CH_KO[s]} ${k[s]}`).join(' · ');
}
export const channelsTone = (k: Record<ChStatus, number>, total: number): Tone => (k.stopped ? 'bad' : k.lagging || k.unknown || k.caution || k.quiet ? 'warn' : total ? 'ok' : 'dim');

const EX_KO: Record<string, string> = { binance_spot: '바이낸스 현물', binance_usdm: '바이낸스 선물', bitget_spot: '비트겟 현물', bitget_usdt_futures: '비트겟 선물', bithumb: '빗썸', bybit_linear: '바이비트 선물', bybit_spot: '바이비트 현물', gate_spot: '게이트 현물', gate_usdt_futures: '게이트 선물', okx_spot: 'OKX 현물', okx_swap: 'OKX 선물', upbit: '업비트' };
const STREAM_KO: Record<string, string> = {
  _events: '이벤트(상장·공지)', trade: '체결', trades: '체결', publicTrade: '체결', transaction: '체결 내역', aggTrade: '체결(묶음)', 'trades-all': '체결(전체)',
  orderbook: '호가', books: '호가', orderbook50: '호가 50단', depth: '호가 변화', order_book_update: '호가 변화', orderbookdepth: '호가 깊이', bookTicker: '최우선 호가', 'bbo-tbt': '최우선 호가',
  depth_snapshot: '호가 스냅샷', orderbook_snapshot: '호가 스냅샷', ticker: '현재가', markPrice: '표시 가격', 'mark-price': '표시 가격', 'funding-rate': '펀딩비', openInterest: '미결제약정', 'open-interest': '미결제약정', forceOrder: '청산', 'liquidation-orders': '청산',
};
/** 채널 이름(`upbit/trade`) → 사람 글자("업비트 · 체결"). 모르는 이름은 그대로. */
export function channelTitle(name: string): string {
  const i = name.indexOf('/'); if (i < 0) return name;
  const ex = name.slice(0, i), st = name.slice(i + 1);
  return `${EX_KO[ex] ?? ex} · ${STREAM_KO[st] ?? st}`;
}
/** 수집기가 주는 조용한 묶음 id(`usdt-trade#28` = USDT 마켓 체결 28번 묶음) 중 이 채널 것만, 사람 글자로. 심볼 이름 자체는 스냅샷에 없다. */
export function quietFor(name: string, quiet: Record<string, unknown>): string[] {
  const i = name.indexOf('/'); if (i < 0) return [];
  const ex = name.slice(0, i), st = name.slice(i + 1);
  const list = quiet[ex] ?? quiet[ex.split('_')[0]!];
  if (!Array.isArray(list)) return [];
  const out = new Set<string>();
  for (const x of list) {
    const mt = typeof x === 'string' ? /^([a-z0-9]+)-([A-Za-z0-9_-]+)#(\d+)$/.exec(x) : null;
    if (mt && mt[2] === st) out.add(`${mt[1]!.toUpperCase()} 마켓 ${mt[3]}번 묶음`);
  }
  return [...out];
}

export function collectorView(m: Metrics): CollectorView {
  const units = m['collector.units'];
  const active = m['collector.units.active_collectors'];
  const inactive = m['collector.units.inactive_collectors'];
  const activeN = Array.isArray(active?.value) ? active!.value.length : null;
  const inactiveN = Array.isArray(inactive?.value) ? inactive!.value.length : null;
  const tiles: Cell[] = [
    cell(m, 'collector.reachable', '수집기 호스트', boolFmt('닿음(SSH 확인)', '닿지 않음')),
    { ...cell(m, 'collector.units.active_collectors', '수집 유닛 가동', () => ({ text: activeN === null ? '없음' : `${activeN}개 가동${inactiveN !== null ? ` · ${inactiveN}개 정지` : ''}`, tone: inactiveN ? 'warn' : 'ok' })), asOf: active?.as_of_utc ?? units?.as_of_utc ?? null },
    cell(m, 'collector.health.status_age_s', '건강 집계 나이', ageFmt(HEALTH_AGG_STALL_S, HEALTH_AGG_STALL_S * 4)),
    cell(m, 'collector.health.alerts', '수집기 경보', (v) => (Array.isArray(v) ? { text: v.length ? `${v.length}건` : '없음(0건)', tone: v.length ? 'warn' : 'ok' } : short(v, 40))),
    cell(m, 'collector.units.restarts_24h', '24h 재시작', (v) => { const n = num(v); if (n !== null) return { text: `${n}회`, tone: n ? 'warn' : 'ok' }; if (isObj(v)) { const tot = Object.values(v).reduce<number>((a, x) => a + (num(x) ?? 0), 0); return { text: `${tot}회`, tone: tot ? 'warn' : 'ok' }; } return short(v, 40); }),
    cell(m, 'collector.clock_sync', '시계 동기(NTP)', clockFmt),
    cell(m, 'collector.system', 'CPU · 메모리', systemFmt),
  ];
  const storage: Cell[] = [
    cell(m, 'collector.disk.data', '/data 디스크', diskFmt),
    cell(m, 'collector.disk.root', '/ 디스크', diskFmt),
    cell(m, 'collector.s3.upload_db', 'S3 업로드 장부(로컬 sqlite)', (v) => {
      if (!isObj(v)) return short(v, 60);
      const rows = num(v.rows); const ver = num(v.verified); const unv = num(v.unverified); const age = num(v.last_upload_age_s); const gib = num(v.sum_size_gib);
      const t = `${rows === null ? '?' : fmtNum(rows)}행 · 검증 표시 ${ver === null ? '?' : fmtNum(ver)}${unv ? ` · 미검증 ${unv}` : ''} · 마지막 ${fmtAge(age)} 전${gib !== null ? ` · ${fmtNum(gib)} GiB` : ''}`;
      return { text: t, tone: (unv ?? 0) > 0 || (age !== null && age > S3_UPLOAD_WARN_S) ? 'warn' : 'ok' };
    }),
    cell(m, 'collector.s3.upload_timer_last_run', '업로드 타이머 마지막 실행(journal)', uploadTimerFmt),
    cell(m, 'collector.retention.policy', '보존 정책', retentionFmt),
    cell(m, 'collector.retention.observed_oldest_local_date', '로컬 가장 오래된 날짜', (v) => short(v, 40)),
    cell(m, 'collector.daily_last', '일별 묶음 마지막', dailyFmt),
  ];
  const cov = m['collector.exchanges.coverage'];
  const exchanges: ExRow[] = [];
  if (cov && !cov.error && isObj(cov.value)) {
    for (const [name, x] of Object.entries(cov.value)) {
      if (!isObj(x)) continue;
      const service = str(x.service) ?? '?';
      const healthAgeS = num(x.health_age_s);
      const quiet = num(x.quiet_streams_n) ?? (Array.isArray(x.quiet_streams) ? x.quiet_streams.length : 0);
      const stuck = Array.isArray(x.stuck_streams) ? x.stuck_streams.length : 0;
      const symbols = isObj(x.universe_symbols) ? Object.entries(x.universe_symbols).map(([k, n]) => `${k} ${num(n) ?? '?'}`).join(' · ') : '—';
      let tone: Tone = 'ok'; let why = 'health 파일 최신 · 조용/막힘 없음';
      if (service !== 'active') { tone = 'bad'; why = `서비스 ${service}`; }
      else if (healthAgeS === null) { tone = 'dim'; why = 'health 나이 없음'; }
      else if (healthAgeS > VENUE_HEALTH_STALE_S) { tone = 'warn'; why = `health 파일 ${fmtAge(healthAgeS)} 전(>${VENUE_HEALTH_STALE_S}s)`; }
      else if (stuck) { tone = 'warn'; why = `막힌 스트림 ${stuck}`; }
      else if (quiet) { tone = 'warn'; why = `조용한 스트림 ${quiet}(원인 모름)`; }
      exchanges.push({ name, service, tone, msgsPerS: num(x.msgs_per_s), healthAgeS, quiet, stuck, symbols, why });
    }
  }
  const kg = m['collector.known_gaps'];
  const gv = kg && !kg.error && isObj(kg.value) ? kg.value : {};
  // 조용한 묶음: known_gaps 의 전체 목록이 먼저, 없으면 거래소 coverage 의 (12개로 자른) 목록
  const quietSrc: Record<string, unknown> = isObj(gv.quiet_streams) ? { ...gv.quiet_streams } : {};
  if (cov && !cov.error && isObj(cov.value)) for (const [ex, x] of Object.entries(cov.value)) if (!(ex in quietSrc) && isObj(x) && Array.isArray(x.quiet_streams)) quietSrc[ex] = x.quiet_streams;
  const chm = m['collector.channels'];
  const channels: ChRow[] = [];
  if (chm && !chm.error && Array.isArray(chm.value)) {
    for (const r of chm.value) {
      if (!isObj(r)) continue;
      const name = str(r.name) ?? '?';
      const kind = channelKind(name);
      const fileLagS = num(r.file_lag_s); const streamAgeS = num(r.stream_max_last_age_s); const error = str(r.error);
      const status = channelStatus(fileLagS, streamAgeS, error, kind);
      channels.push({ name, title: channelTitle(name), kind, status, tone: CH_TONE[status], fileLagS, streamAgeS, reconnects: num(r.stream_reconnects), gaps: num(r.stream_gaps), inProgress: typeof r.in_progress === 'boolean' ? r.in_progress : null, error, quiet: status === 'quiet' ? quietFor(name, quietSrc) : [] });
    }
  }
  channels.sort((a, b) => CH_ORDER.indexOf(a.status) - CH_ORDER.indexOf(b.status) || (b.fileLagS ?? 0) - (a.fileLagS ?? 0) || a.name.localeCompare(b.name));
  const channelCounts = Object.fromEntries(CH_ORDER.map((s) => [s, 0])) as Record<ChStatus, number>;
  for (const c of channels) channelCounts[c.status]++;
  const highReconnects = (Array.isArray(gv.high_reconnects) ? gv.high_reconnects : []).filter(isObj).map((x) => ({ name: str(x.name) ?? '?', reconnects: num(x.reconnects) ?? 0 }));
  const streamOld = (Array.isArray(gv.stream_max_last_age_gt_300s) ? gv.stream_max_last_age_gt_300s : []).filter(isObj).map((x) => ({ name: str(x.name) ?? '?', ageS: num(x.age_s) ?? 0 }));
  const so = m['collector.exchanges.stale_or_stopped'];
  const stoppedExchanges = so && !so.error && Array.isArray(so.value) ? so.value.filter((x): x is string => typeof x === 'string') : [];
  const evidence = Object.keys(m).filter((k) => k.startsWith('collector.')).sort().map((k) => cell(m, k, k, (v) => short(v, 140)));
  return { tiles, storage, exchanges, exAsOf: cov?.as_of_utc ?? null, channels, chAsOf: chm?.as_of_utc ?? null, channelCounts, gaps: { highReconnects, streamOld, stoppedExchanges }, evidence };
}

/* ───────── nodes ───────── */
export type NodeStatus = 'live' | 'syncing' | 'stalled' | 'down' | 'unknown';
export const NODE_KO: Record<NodeStatus, string> = { live: '실시간', syncing: '동기화 중', stalled: '머리 멈춤', down: '응답 없음', unknown: '알 수 없음' };
const NODE_TONE: Record<NodeStatus, Tone> = { live: 'ok', syncing: 'warn', stalled: 'bad', down: 'bad', unknown: 'dim' };
export interface NodeRow { host: string; label: string; status: NodeStatus; tone: Tone; why: string; asOf: string | null; cells: Cell[]; evidence: Cell[]; syncStages: { stage: string; block: number }[] | null; gap: Record<string, number> | null }
export const NODE_HOSTS: { host: string; label: string }[] = [{ host: 'eth-node', label: 'ETH' }, { host: 'base-node', label: 'Base' }, { host: 'bsc-node', label: 'BSC' }];

export function syncingOf(v: unknown): boolean | null {
  if (v === true || v === false) return v;
  if (isObj(v)) { if (typeof v.syncing === 'boolean') return v.syncing; if ('currentBlock' in v || 'highestBlock' in v || 'stages' in v) return true; }
  return null;
}
export function nodeStatus(m: Metrics, host: string): { status: NodeStatus; why: string } {
  const reach = m[`${host}.reachable`]; const rpc = m[`${host}.rpc.self_rpc_working`]; const sync = m[`${host}.syncing`]; const head = m[`${host}.head_age_s`];
  if (reach && !reach.error && reach.value === false) return { status: 'down', why: '호스트에 닿지 않음' };
  if (rpc?.error) return { status: 'unknown', why: `RPC 확인 오류: ${rpc.error}` };
  if (rpc && rpc.value === false) return { status: 'down', why: '자기 RPC 응답 없음' };
  if (!rpc || rpc.value !== true) return { status: 'unknown', why: rpc ? '자기 RPC 관측 값 없음' : '자기 RPC 관측 없음(공개 RPC 가 닿아도 자기 노드 연결은 아님)' };
  const s = sync && !sync.error ? syncingOf(sync.value) : null;
  if (s === true) return { status: 'syncing', why: '동기화 중(eth_syncing)' };
  if (head?.error) return { status: 'unknown', why: `머리 나이 오류: ${head.error}` };
  const age = head ? num(head.value) : null;
  if (age === null) return { status: 'unknown', why: rpc?.value === true ? 'RPC 응답은 있으나 머리 나이 없음' : '관측 없음' };
  if (age < NODE_HEAD_LIVE_S) return { status: 'live', why: `머리 ${fmtAge(age)} 전 · 동기화 아님 · RPC 응답` };
  return { status: 'stalled', why: `머리 ${fmtAge(age)} 전(≥${NODE_HEAD_LIVE_S}s)` };
}
export function nodeRows(m: Metrics): NodeRow[] {
  return NODE_HOSTS.map(({ host, label }) => {
    const { status, why } = nodeStatus(m, host);
    const sync = m[`${host}.syncing`];
    const stagesObj = sync && !sync.error && isObj(sync.value) && isObj(sync.value.stages) ? sync.value.stages : null;
    const syncStages = stagesObj ? Object.entries(stagesObj).map(([stage, b]) => ({ stage, block: num(b) ?? 0 })).sort((a, b) => a.block - b.block) : null;
    const gapM = m[`${host}.gap_blocks`];
    const gap = gapM && !gapM.error && isObj(gapM.value) ? Object.fromEntries(Object.entries(gapM.value).flatMap(([k, v]) => { const n = num(v); return n === null ? [] : [[k, n]]; })) : null;
    const cells: Cell[] = [
      cell(m, `${host}.rpc.self_rpc_working`, '자기 RPC', boolFmt('응답', '응답 없음')),
      cell(m, `${host}.head_block`, '머리 블록', (v) => { const n = num(v); return n === null ? short(v, 30) : { text: fmtNum(n), tone: 'dim' }; }),
      cell(m, `${host}.head_age_s`, '머리 나이', ageFmt(NODE_HEAD_LIVE_S, 3600)),
      cell(m, `${host}.syncing`, '동기화', (v) => { const s = syncingOf(v); return s === null ? short(v, 40) : s ? { text: '동기화 중', tone: 'warn' } : { text: '아님', tone: 'ok' }; }),
      cell(m, `${host}.peers`, '피어', countFmt('')),
      cell(m, `${host}.rpc.latency_ms`, 'RPC 지연', latencyFmt),
      cell(m, `${host}.services`, '서비스 유닛', servicesFmt),
      cell(m, `${host}.archive_trace`, '아카이브/trace', (v) => (isObj(v) ? { text: Object.entries(v).map(([k, x]) => `${k} ${x === true ? '○' : x === false ? '×' : short(x, 12)}`).join(' · '), tone: Object.values(v).every((x) => x === true) ? 'ok' : 'dim' } : boolFmt('가능', '불가', 'warn')(v))),
      cell(m, `${host}.disk.data`, host === 'bsc-node' ? '/data 디스크' : '/data 디스크', diskFmt),
      ...(m[`${host}.disk.data2`] ? [cell(m, `${host}.disk.data2`, '/data2 디스크', diskFmt)] : []),
      cell(m, `${host}.disk./`, '/ 디스크', diskFmt),
      cell(m, `${host}.rpc.client_version`, '클라이언트', (v) => short(v, 60)),
      cell(m, `${host}.chain_id`, '체인 ID', (v) => short(v, 20)),
      cell(m, `${host}.listeners`, '열린 포트', (v) => (Array.isArray(v) ? v.map((x) => short(x, 8)).join(' ') || '없음' : short(v, 40))),
      cell(m, `${host}.clock_sync`, '시계 동기(NTP)', clockFmt),
      cell(m, `${host}.reachable`, '호스트', boolFmt('닿음', '닿지 않음')),
    ];
    const asOf = m[`${host}.head_age_s`]?.as_of_utc ?? m[`${host}.rpc.self_rpc_working`]?.as_of_utc ?? m[`${host}.reachable`]?.as_of_utc ?? null;
    const evidence = Object.keys(m).filter((k) => k.startsWith(host + '.')).sort().map((k) => cell(m, k, k, (v) => short(v, 140)));
    return { host, label, status, tone: NODE_TONE[status], why, asOf, cells, evidence, syncStages, gap };
  });
}

/* ───────── NEXUS consumption ───────── */
export interface VerdictCell { kind: 'PROVEN' | 'PATH UP' | 'NOT PROVEN' | 'unknown'; tone: Tone; text: string }
export function verdictOf(v: unknown): VerdictCell {
  const s = str(v); if (!s) return { kind: 'unknown', tone: 'dim', text: short(v, 80) };
  const up = s.toUpperCase();
  if (up.startsWith('PROVEN')) return { kind: 'PROVEN', tone: 'ok', text: s };
  if (up.startsWith('PATH UP')) return { kind: 'PATH UP', tone: 'warn', text: s };
  if (up.startsWith('NOT PROVEN') || up.startsWith('UNPROVEN') || up.startsWith('NO ')) return { kind: 'NOT PROVEN', tone: 'bad', text: s };
  return { kind: 'unknown', tone: 'dim', text: s };
}
export interface ChainOwn { chain: string; ownOk: boolean | null; why: string; lag: number | null; head: number | null; publicHead: number | null; ms: number | null; client: string | null; err: string | null }
export interface NexusView { verdictNodes: VerdictCell & { asOf: string | null; present: boolean; error: string | null }; verdictCollector: VerdictCell & { asOf: string | null; present: boolean; error: string | null }; verdictNote: string | null; gateAgeS: number | null; gateAsOf: string | null; chains: ChainOwn[]; cells: Cell[]; evidence: Cell[] }
export function nexusView(m: Metrics): NexusView {
  const vd = m['nexus.consumption.verdict'];
  const vv = vd && !vd.error && isObj(vd.value) ? vd.value : null;
  const mk = (v: unknown) => ({ ...verdictOf(vd?.error ? null : v), asOf: vd?.as_of_utc ?? null, present: !!vd, error: vd?.error ?? null });
  const verdictNodes = mk(vv?.self_nodes_rpc);
  const verdictCollector = mk(vv?.collector_data);
  const gate = m['nexus.rpc.own_node_health_state'];
  const gv = gate && !gate.error && isObj(gate.value) ? gate.value : null;
  const chains: ChainOwn[] = [];
  if (gv && isObj(gv.chains)) {
    for (const [chain, c] of Object.entries(gv.chains)) {
      if (!isObj(c)) continue;
      const own = isObj(c.own) ? c.own : {};
      chains.push({ chain, ownOk: typeof c.own_ok === 'boolean' ? c.own_ok : null, why: str(c.why) ?? '—', lag: num(own.lag), head: num(own.head), publicHead: num(c.public_head), ms: num(own.ms), client: str(own.client), err: str(c.own_err) && c.own_err !== 'None' ? str(c.own_err) : null });
    }
  }
  const cells: Cell[] = [
    cell(m, 'nexus.rpc.own_node_health_state', 'NEXUS 게이트 상태 나이', (v) => { const a = isObj(v) ? num(v.age_s) : null; return a === null ? short(v, 40) : { text: `${fmtAge(a)} 전 · 프로필 ${isObj(v) ? short(v.profile, 12) : '?'}`, tone: a < 600 ? 'ok' : 'warn' }; }),
    cell(m, 'nexus.rpc.meter_24h', 'RPC 미터 24h', meterFmt),
    cell(m, 'nexus.local.ssh_tunnel_procs_to_aws_hosts', '터널 프로세스(기록만)', countFmt('개')),
    cell(m, 'nexus.local.tunnel_units', '터널 유닛(기록만)', unitsFmt),
    cell(m, 'nexus.local.tunnel_rpc', '터널 RPC(로컬 포트)', tunnelRpcFmt),
    cell(m, 'nexus.local.tcp_127_0_0_1', '로컬 포트 응답', (v) => (isObj(v) ? { text: Object.entries(v).map(([p, st]) => `${p} ${short(st, 10)}`).join(' · '), tone: 'dim' } : short(v, 60))),
    cell(m, 'nexus.local.listen_rpc_ports', '로컬 RPC 포트', (v) => (Array.isArray(v) ? v.map((x) => short(x, 8)).join(' ') || '없음' : short(v, 60))),
    cell(m, 'nexus.local.established_conns_to_aws_hosts', 'AWS 로의 연결 수', countFmt('개')),
    cell(m, 'nexus.consumption.tunnel_consumer_sample', '터널 소비 표본', sampleFmt),
    cell(m, 'nexus.config.own_node_module', '자체 노드 모듈', (v) => (isObj(v) ? { text: `${v.exists === true ? '있음' : v.exists === false ? '없음' : '?'}${Array.isArray(v.importers) ? ` · 쓰는 곳 ${v.importers.length}: ${v.importers.map((x) => short(x, 24)).join(', ')}` : ''}`, tone: v.exists === true ? 'ok' : 'dim' } : short(v, 80))),
    cell(m, 'nexus.config.rpc_own_env', '자체 RPC env(이름만)', envFmt),
    cell(m, 'nexus.config.rpc_json_profile', 'RPC 프로필', (v) => short(v, 60)),
    cell(m, 'nexus.chain_halt.base_sources', 'Base 체인 정지 감시 소스', haltSourcesFmt),
    cell(m, 'nexus.collector_consumption.crime_ob_watch', 'crime OB 감시 소비', (v) => { if (!isObj(v)) return short(v, 100); const ok = str(v.last_sync_ok_line); const nf = num(v.n_fail_lines); const ns = num(v.n_symbols); return { text: `마지막 동기 OK ${ok ?? '없음'}${nf !== null ? ` · 실패 줄 ${nf}` : ''}${ns !== null ? ` · 심볼 ${ns}` : ''}`, tone: !ok ? 'dim' : (nf ?? 0) > 0 ? 'warn' : 'ok' }; }),
    cell(m, 'nexus.collector_consumption.crime_ob_slice_unit', 'crime OB 슬라이스 유닛', (v) => { if (!isObj(v)) return short(v, 100); const r = num(v.runs_6h); const l = str(v.last_finished); return { text: `${r !== null ? `6h ${r}회` : '횟수 없음'}${l ? ` · 마지막 ${fmtKst(l)} KST` : ''}`, tone: r === null ? 'dim' : r > 0 ? 'ok' : 'warn' }; }),
  ];
  const evidence = Object.keys(m).filter((k) => k.startsWith('nexus.')).sort().map((k) => cell(m, k, k, (v) => short(v, 140)));
  return { verdictNodes, verdictCollector, verdictNote: vv && isObj(vv) ? (str(vv.note) ?? (vv.note ? short(vv.note, 400) : null)) : null, gateAgeS: gv ? num(gv.age_s) : null, gateAsOf: gate?.as_of_utc ?? null, chains, cells, evidence };
}

/** Metric keys no section claims — shown in the footer so nothing in the snapshot is silently hidden. */
export function unclaimedKeys(s: AwsSnapshot): string[] {
  return Object.keys(s.metrics).filter((k) => !/^(collector|eth-node|base-node|bsc-node|nexus)\./.test(k)).sort();
}
