/**
 * QUANT 탭 「오더북 수집」 (오너 12/06 19:19 "MSG 퀀트탭에 붙이라니까 붙이지도 않고"). Quant 의 파일 셋을 읽기만 한다:
 *   - 수집 품질 피드 (5분마다 다시 씀) → 거래소별 상태 · 받는 종목 / 상장 · 문제 문장, 열린 문제 맨 위
 *   - 디스크 정리 문서 (Quant 가 손으로 · 스크립트로 이어 씀) → 시작 전 · 진행 기록 · 마지막 사용률
 *   - Quant 상태 피드의 디떱 IOC 실시간 채점 (최신 비율 · 50% 목표 · 채점 잡)
 * 쓰기 · 명령 실행 · 다른 서버 접속은 없다. 없거나 깨진 파일은 「아직 자료 없음」으로 말하고, 모르는 숫자는 null (화면에서 —).
 */
import path from 'node:path';
import type { QcHost, QcIoc, QcIocJob, QcMarket, QcOffload, QcOffloadLine, QcQuality, QcServerKey, QcTone, QuantCollectView } from '../../shared/quant-collect';
import { fmtInt, isObj, num, objs, scrub, toIso, type HubDeps } from './shared';

export const QC_QUALITY_FILE = 'quant-status/data_quality.json';
export const QC_STATUS_FILE = 'quant-status/status.json';
export const QC_OFFLOAD_FILE = 'quant-status/disk_offload_20261204.md';
/** 품질 피드는 5분 주기 — 세 번(15분) 넘게 안 바뀌면 오래된 자료. */
export const QC_QUALITY_STALE_MIN = 15;
export const QC_STATUS_STALE_MIN = 30;
const MAX_BYTES = 4_000_000;

const text = (v: unknown, max = 300): string => (typeof v === 'string' ? scrub(v, max).replace(/\s+/g, ' ').trim() : '');
const minutesAgo = (iso: string | null, now: number): number | null => (iso ? Math.max(0, Math.round((now - Date.parse(iso)) / 60_000)) : null);

const OLD_BASES = new Set(['binance', 'okx', 'upbit', 'bithumb', 'bybit', 'hyperliquid', 'coinone', 'deribit']);
const NEW_BASES = new Set(['kucoin', 'htx', 'kraken', 'mexc', 'coinbase', 'bitget', 'bitgetx', 'gate', 'gatex']);
/** 기존 서버(ob-collector) / 새 서버(obx-collector). 새 서버의 전종목 수집은 id 앞부분에 x 가 붙는다 (bybitx, bitgetx, gatex). */
export function serverOf(id: string): QcServerKey {
  const base = id.toLowerCase().split(/[_-]/)[0] ?? '';
  if (NEW_BASES.has(base)) return 'new';
  if (base.endsWith('x') && OLD_BASES.has(base.slice(0, -1))) return 'new';
  if (OLD_BASES.has(base)) return 'old';
  return 'other';
}
export const QC_GROUP_TITLE: Record<QcServerKey, string> = { old: '기존 수집 서버', new: '새 수집 서버', other: '기타' };

const STATUS: Record<string, [string, QcTone]> = { ok: ['정상', 'ok'], warn: ['주의', 'warn'], breach: ['기준 미달', 'bad'], stale: ['늦어짐', 'warn'], down: ['멈춤', 'bad'], unknown: ['모름', 'none'] };
const statusOf = (v: unknown): [string, QcTone] => STATUS[text(v, 20)] ?? (text(v, 20) ? [text(v, 20), 'warn'] : ['모름', 'none']);

/** Quant 문장 속 영어 스트림 이름만 쉬운 말로 (그 외 문장은 그대로). */
export function plainIssue(s: string): string {
  return s.replace(/\bbook\b/gi, '호가').replace(/\btrades?\b/gi, '체결').replace(/\bticker\b/gi, '시세').replace(/\bdepth\b/gi, '호가 깊이').replace(/\baggTrade\b/g, '체결 묶음');
}

function hostOf(o: unknown): QcHost | null {
  if (!isObj(o)) return null;
  const mb = num(o.mem_avail_mb);
  const h: QcHost = { cpuPct: num(o.cpu_pct), load1: num(o.load1), memAvailGb: mb === null ? null : Math.round(mb / 100) / 10, diskPct: num(o.disk_pct), diskFreeGb: num(o.disk_free_gb) };
  return Object.values(h).some((x) => x !== null) ? h : null;
}

const emptyQuality = (why: string): QcQuality => ({
  ok: false, why, at: null, ageMin: null, stale: false, word: '자료 없음', tone: 'none', summary: '', issues: [], groups: [],
  totals: { markets: 0, okMarkets: 0, symbols: 0, listed: 0 }, procs: { total: 0, running: 0, notRunning: [], restarted: [] }, hosts: { old: null, new: null },
});

/** Pure: the quality feed → the view. */
export function qualityView(data: unknown, now: number): QcQuality {
  if (data === null || data === undefined) return emptyQuality('아직 자료 없음 — Quant 가 수집 품질 점검을 쓰면 여기에 나와요.');
  if (!isObj(data)) return emptyQuality('자료 모양이 달라서 읽지 못했어요.');
  const markets = objs(data.markets).slice(0, 80);
  if (markets.length === 0 && !Array.isArray(data.open_issues)) return emptyQuality('점검 자료는 있는데 거래소 항목이 비어 있어요.');
  const at = toIso(data.generated_kst ?? data.generated_at);
  const ageMin = minutesAgo(at, now);
  const stale = at === null || (ageMin !== null && ageMin > QC_QUALITY_STALE_MIN);
  const [word, tone] = statusOf(data.overall);
  const rows: QcMarket[] = markets.map((m) => {
    const id = text(m.id, 40);
    const sym = isObj(m.symbols) ? m.symbols : {};
    const nowN = num(sym.now);
    const listed = num(sym.exchange_lists) ?? num(sym.expected);
    const [w, t] = statusOf(m.status);
    const issues = (Array.isArray(m.issues) ? m.issues : []).slice(0, 10).map((x) => plainIssue(typeof x === 'string' ? text(x, 200) : isObj(x) ? text(x.text, 200) : '')).filter(Boolean);
    const streams = objs(m.streams).slice(0, 40);
    return {
      name: text(m.name, 40) || id || '이름 모름', server: serverOf(id), word: w, tone: t,
      now: nowN, listed, target: num(sym.expected), pct: nowN !== null && listed ? Math.round((nowN / listed) * 1000) / 10 : null,
      issues, streams: { total: streams.length, bad: streams.filter((s) => { const st = text(s.status, 20); return st !== '' && st !== 'ok'; }).length },
    };
  });
  const groups = (['old', 'new', 'other'] as const).map((server) => ({ server, title: QC_GROUP_TITLE[server], markets: rows.filter((r) => r.server === server) })).filter((g) => g.markets.length > 0);
  const procs = objs(data.procs).slice(0, 60);
  const procName = (p: Record<string, unknown>): string => text(p.name, 40) || text(p.proc, 40) || '이름 모름';
  return {
    ok: true, why: null, at, ageMin, stale, word, tone, summary: text(data.summary, 200),
    issues: objs(data.open_issues).slice(0, 40).map((i) => ({ text: plainIssue(text(i.text, 240)) || '내용 없음', since: text(i.since_kst, 40) || null, alerted: typeof i.alerted === 'boolean' ? i.alerted : null })),
    groups,
    totals: { markets: rows.length, okMarkets: rows.filter((r) => r.tone === 'ok').length, symbols: rows.reduce((a, r) => a + (r.now ?? 0), 0), listed: rows.reduce((a, r) => a + (r.listed ?? 0), 0) },
    procs: {
      total: procs.length, running: procs.filter((p) => p.active === 'active').length,
      notRunning: procs.filter((p) => p.active !== 'active').map(procName),
      restarted: procs.filter((p) => (num(p.n_restarts) ?? 0) > 0).map((p) => `${procName(p)} ${fmtInt(num(p.n_restarts)!)}회`),
    },
    hosts: { old: hostOf(data.collector_sys), new: hostOf(isObj(data.collector_sys) ? data.collector_sys.obx : null) },
  };
}

const strip = (s: string): string => s.replace(/`/g, '').replace(/\*\*/g, '').replace(/\[(검증|추론)[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
const qbkOf = (s: string): string => { const m = s.match(/\/mnt\/(qbk\d)/); return m ? m[1]! : '백업 디스크'; };
/** One progress line of the offload script → plain Korean (unknown wording stays as written). */
export function plainOffloadLine(raw: string): { text: string; tone: QcTone } {
  let s = strip(raw).replace(/\bpid=\d+\s*/g, '');
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^=== MASTER START ===\s*before:\s*(.*)$/))) return { text: `정리 시작 · 시작 전 ${m[1]!.trim()}`, tone: 'none' };
  if ((m = s.match(/^=== MASTER DONE ===\s*after:\s*(.*)$/))) return { text: `한 바퀴 끝 · 지금 ${m[1]!.trim()}`, tone: 'ok' };
  if ((m = s.match(/^(.+?)\s+verify FAILED diffs=(\d+)\s*->\s*(?:source\s+)?kept/i))) return { text: `${m[1]} 체크섬 확인 실패 (다른 파일 ${fmtInt(Number(m[2]))}개) → 원본은 그대로 둠`, tone: 'bad' };
  if ((m = s.match(/^(.+?):\s*source replaced by symlink\s*->\s*(\S+),\s*original deleted;?\s*(.*)$/i))) return { text: `${m[1]} → ${qbkOf(m[2]!)} 로 옮기고 원본 지움${m[3] ? ` · ${m[3].trim()}` : ''}`, tone: 'ok' };
  if ((m = s.match(/^(.+?):\s*(\d+)\s*files replaced by symlinks/i))) return { text: `${m[1]}: 파일 ${m[2]}개 백업 디스크로 옮김`, tone: 'ok' };
  if ((m = s.match(/^(.+?)\s+not verified/i))) return { text: `${m[1]} 확인 안 됨 — 원본 그대로`, tone: 'warn' };
  if ((m = s.match(/^stage ([A-Z]) done:?\s*(.*)$/i))) return { text: `${m[1]}단계 끝${m[2] ? ` · ${m[2]}` : ''}`, tone: 'ok' };
  if ((m = s.match(/^stage ([A-Z]):\s*(.*)$/i))) s = `${m[1]}단계 · ${m[2]}`;
  s = s.replace(/waiting for (.+?) copy/i, '$1 복사 기다리는 중').replace(/waiting (.+?) copy/i, '$1 복사 기다리는 중')
    .replace(/(.+?) copy ended; final sync pass/i, '$1 복사 끝 · 마지막 맞추기').replace(/checksum verify (.+)/i, '$1 체크섬 확인 중')
    .replace(/(.+?) copy resumed/i, '$1 복사 다시 시작').replace(/^copy (.+)$/i, '$1 복사 중').replace(/\bcopy\b/i, '복사')
    .replace(/verify(\d)\/(\d) finished/i, '확인 $1·$2 끝').replace(/mtime\s*<=\s*(\S+?)(?=[)\s,]|$)/g, '$1 이전 수정분').replace(/\s*->\s*/g, ' → ');
  return { text: s, tone: 'none' };
}

const emptyOffload = (why: string): QcOffload => ({ ok: false, why, at: null, title: '디스크 정리', started: '', before: [], log: [], after: [], counts: { moved: 0, failed: 0 }, done: false, sections: [] });

/** Pure: the offload markdown → the view. */
export function offloadView(md: string | null, mtimeMs: number | null): QcOffload {
  if (md === null) return emptyOffload('아직 자료 없음 — Quant 가 디스크 정리 기록을 쓰면 여기에 나와요.');
  const lines = md.split(/\r?\n/).slice(0, 2000);
  const title = strip((lines.find((l) => /^#\s/.test(l)) ?? '# 디스크 정리').replace(/^#\s*/, '')).replace(/오프로드/g, '정리 (백업 디스크로 옮기기)');
  const startLine = lines.find((l) => /^시작:/.test(l.trim()));
  const started = startLine ? strip(startLine).split(/[.。]\s/)[0]!.replace(/^시작:\s*/, '') : '';
  // sections by ## heading
  const secs: { heading: string; lines: string[] }[] = [];
  let cur: { heading: string; lines: string[] } | null = null;
  for (const l of lines) {
    if (/^##\s/.test(l)) { cur = { heading: strip(l.replace(/^##\s*/, '')), lines: [] }; secs.push(cur); continue; }
    if (cur && l.trim()) cur.lines.push(l);
  }
  const beforeSec = secs.find((s) => /시작 전/.test(s.heading));
  const before = (beforeSec?.lines ?? []).filter((l) => /^\|/.test(l) && !/^\|\s*-/.test(l) && !/디스크\s*\|/.test(l)).map((l) => l.split('|').map((c) => strip(c))).filter((c) => c.length >= 6 && c[1]).map((c) => ({ disk: c[1]!, pct: c[5] ?? '', free: c[4] ?? '' }));
  // progress: every "- HH:MM text" line anywhere (the script appends below other sections)
  const logRaw = lines.map((l) => l.match(/^\s*-\s*(\d{1,2}:\d{2})\s+(.+)$/)).filter((m): m is RegExpMatchArray => m !== null);
  const log: QcOffloadLine[] = logRaw.map((m) => ({ at: m[1]!, ...plainOffloadLine(m[2]!) })).reverse().slice(0, 60);
  const lastAfter = [...logRaw].reverse().map((m) => m[2]!).find((t) => /\/mnt\/\S+=\d+%/.test(t)) ?? '';
  const after = [...lastAfter.matchAll(/(\/mnt\/\S+?)=(\d+)%/g)].map((m) => ({ disk: m[1]!, pct: Number(m[2]) }));
  const counts = { moved: logRaw.filter((m) => /replaced by symlink/i.test(m[2]!)).length, failed: logRaw.filter((m) => /verify FAILED/i.test(m[2]!)).length };
  const done = logRaw.length > 0 && /MASTER DONE/.test(logRaw[logRaw.length - 1]![2]!);
  const sections = secs.filter((s) => s !== beforeSec && !/진행 로그/.test(s.heading) && s.lines.some((l) => !/^\s*-\s*\d{1,2}:\d{2}\s/.test(l)))
    .slice(0, 20).map((s) => ({ heading: s.heading, lines: s.lines.filter((l) => !/^\s*-\s*\d{1,2}:\d{2}\s/.test(l) && !/^\|\s*-/.test(l)).slice(0, 40).map((l) => strip(l.replace(/^\s*[-*]\s+/, '• ').replace(/^\|/, '').replace(/\|$/, '').replace(/\s*\|\s*/g, ' · '))).filter(Boolean) }));
  return { ok: true, why: null, at: mtimeMs ? new Date(mtimeMs).toISOString() : null, title, started, before, log, after, counts, done, sections };
}

const pct1 = (v: unknown): string | null => { const n = num(v); return n === null ? null : `${(Math.abs(n) <= 1 ? n * 100 : n).toFixed(1)}%`; };
const won = (v: unknown): string | null => { const n = num(v); return n === null ? null : `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmtInt(Math.abs(n))}원`; };
const firstSentence = (s: string): string => { const t = s.replace(/…$/, '').trim(); const m = t.match(/^(.+?(?:다|요|음|함|됨|없음)[.。])\s/); return (m ? m[1]! : t).slice(0, 220); };
const jobName = (t: string, id: string): string => (t.replace(/\s*\((?:\d{4}-\d{2}-\d{2})[^)]*\)\s*$/, '').trim() || id).slice(0, 120);

const emptyIoc = (why: string): QcIoc => ({ ok: false, why, at: null, stale: false, oneLine: '', target: null, latest: [], jobs: [], trial: [] });

/** Pure: the Quant status feed → the IOC live-grading view. */
export function iocView(data: unknown, now: number): QcIoc {
  if (data === null || data === undefined) return emptyIoc('아직 자료 없음 — Quant 상태 피드가 없어요.');
  if (!isObj(data)) return emptyIoc('자료 모양이 달라서 읽지 못했어요.');
  const dwf = isObj(data.dwf) ? data.dwf : {};
  const at = toIso(dwf.asof) ?? toIso(data.generated_at);
  const ageMin = minutesAgo(at, now);
  const latest = isObj(dwf.latest) ? dwf.latest : {};
  const win = text(latest.window, 20) || '200ms';
  const rows: QcIoc['latest'] = [];
  if (pct1(latest.hit_pct)) rows.push({ label: '맞힌 비율', value: pct1(latest.hit_pct)!, note: text(latest.hit_def, 200) || `신호가 뜬 뒤 ${win} 안에 같은 방향 첫 주문이 나온 비율` });
  if (pct1(latest.catch_pct)) rows.push({ label: '잡은 비율', value: pct1(latest.catch_pct)!, note: text(latest.catch_def, 200) || `실제 첫 주문 가운데 그 신호가 ${win} 전에 있었던 비율` });
  if (pct1(latest.gap_fire_pct)) rows.push({ label: '갭 5bp 이상일 때 주문', value: pct1(latest.gap_fire_pct)!, note: pct1(latest.gap_fire_random_pct) ? `무작위로 쏘면 ${pct1(latest.gap_fire_random_pct)}` : '' });
  const t = isObj(dwf.target_50) ? dwf.target_50 : null;
  const jobs: QcIocJob[] = objs(data.jobs).filter((j) => j.kind === 'IOC' && /실시간|채점|live/i.test(`${text(j.title)} ${text(j.id)}`)).slice(0, 12).map((j) => {
    const alive = j.alive === true;
    return {
      name: jobName(text(j.title, 200), text(j.id, 80)),
      grader: alive ? '채점 돌아가는 중' : j.alive === false ? '채점 멈춤' : '채점 상태 모름', graderTone: (alive ? 'ok' : j.alive === false ? 'warn' : 'none') as QcTone,
      state: text(j.state, 30) || '모름', at: toIso(j.updated_at ?? j.report_at), conclusion: firstSentence(text(j.summary, 600)) || '결론 문장 없음',
    };
  }).sort((a, b) => (b.at ? Date.parse(b.at) : 0) - (a.at ? Date.parse(a.at) : 0));
  const live = isObj(dwf.ioc_live) ? dwf.ioc_live : {};
  const trial: QcIoc['trial'] = [];
  if (won(live.today_flow)) trial.push({ label: '최근 시험', value: won(live.today_flow)!, note: [text(live.today_period, 60).replace(/:\d{2}(?=\s|$)/g, ''), num(live.today_fills) === null ? '' : `${fmtInt(num(live.today_fills)!)}건`].filter(Boolean).join(' · ') });
  if (won(live.pnl ?? live.flow)) trial.push({ label: '지난 시험', value: won(live.pnl ?? live.flow)!, note: [text(live.period, 60).replace(/:\d{2}(?=\s|$)/g, ''), num(live.fills) === null ? '' : `${fmtInt(num(live.fills)!)}건`].filter(Boolean).join(' · ') });
  if (!rows.length && !jobs.length && !t) return { ...emptyIoc('Quant 상태 피드에 IOC 채점 값이 아직 없어요.'), at };
  return {
    ok: true, why: null, at, stale: ageMin === null || ageMin > QC_STATUS_STALE_MIN,
    oneLine: text(dwf.one_liner, 300), target: t ? { word: text(t.status, 40) || '모름', note: text(t.note, 400) } : null,
    latest: rows, jobs, trial,
  };
}

async function readJson(deps: HubDeps, rel: string): Promise<unknown> {
  try {
    const raw = await deps.readText(path.join(deps.home, rel));
    return raw !== null && raw.length <= MAX_BYTES ? JSON.parse(raw) as unknown : null;
  } catch { return null; }
}

/** Reads the three files fresh each call (they change every few minutes). Never throws, never writes. */
export async function readQuantCollect(deps: HubDeps, now: number): Promise<QuantCollectView> {
  const offFile = path.join(deps.home, QC_OFFLOAD_FILE);
  const [dq, status, md, mtime] = await Promise.all([
    readJson(deps, QC_QUALITY_FILE), readJson(deps, QC_STATUS_FILE),
    deps.readText(offFile).then((s) => (s !== null && s.length <= MAX_BYTES ? s : null)).catch(() => null),
    deps.fileMtime(offFile).catch(() => null),
  ]);
  return { quality: qualityView(dq, now), offload: offloadView(md, mtime), ioc: iocView(status, now) };
}
