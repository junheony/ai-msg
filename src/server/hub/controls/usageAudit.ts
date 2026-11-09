/**
 * 사용량 감사 (weekly): what the bots and the server spend, and what could stop. It reads — never changes — Claude a/b/c
 * and Codex usage (the usage-deck snapshot and token index), hermes sessions, MSG sessions, ~/jobs, systemd --user
 * timers and services, processes a finished job left listening, and ai-msg worktrees; then proposes for each item
 * 유지 / 축소 / 정지 / 삭제 with a reason and an expected saving. Stopping and deleting stay the owner's: the result is a
 * wiki page (~/wiki/log/usage-audit/) and one 승인함 draft. Protected units and ports (guard.ts) are always 유지.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PROTECTED_PORTS } from './guard';
import type { RunItem } from './jobs';

export type Verdict = '유지' | '축소' | '정지' | '삭제';
export type AuditArea = 'Claude' | 'Codex' | 'hermes' | 'MSG 세션' | '잡' | '타이머' | '서비스' | '프로세스' | '워크트리' | '중복';

export interface AuditItem { area: AuditArea; name: string; verdict: Verdict; why: string; saving: string; protected?: boolean; /** for sorting: rough weekly cost removed (larger = more) */ weight: number }

/** Never proposed for 정지/삭제: the owner's live trading and the agents' own runtime (00-start-here-rules). */
export const PROTECTED_UNIT = /^(?:cblabx-|trading-status|go-live-status|hermes-|nexus-engine|ai-msg\.service)/;

/* ───────── facts (what the collectors bring) ───────── */

export interface SeatFact { id: string; weeklyPct: number | null; fablePct: number | null; /** output tokens by model, last 7 days */ out: Record<string, number>; msgs: number }
export interface TimerFact { timer: string; service: string; everySec: number | null; calendar: boolean; result: string; exitStatus: number | null; cpuSec: number | null; exec: string; execMissing: boolean; lastAt: string | null }
export interface FailedUnitFact { unit: string; desc: string }
export interface SessionFact { id: string; title: string; pinned: boolean; lastTurnAt: string | null }
export interface ListenFact { pid: number; port: number; cmd: string; cwd: string | null; rssMb: number | null }
export interface WorktreeFact { path: string; branch: string; merged: boolean; lastCommitAt: string | null; sizeMb: number | null; /** uncommitted changes, or a file touched in the last day: someone is still in it */ busy?: boolean }

export interface AuditFacts {
  now: number;
  seats: SeatFact[];
  codexWeeklyPct: number | null;
  codexOut: number;
  hermesSessions7d: number;
  hermesLastAt?: string | null;
  timers: TimerFact[];
  failed: FailedUnitFact[];
  sessions: SessionFact[];
  runs: RunItem[];
  listens: ListenFact[];
  worktrees: WorktreeFact[];
}

const fmtTok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const homeOf = (p: string) => /^\/home\/[^/]+|^\/root/.exec(p)?.[0] ?? '';
const days = (now: number, iso: string | null) => (iso ? (now - Date.parse(iso)) / 86400_000 : Infinity);
const TRADING_WORD = /trad|deposit|balance|copy|dex|onchain|gap|pump|ignition|perp|arb|slot|kongi|robinhood/i;
const isProtectedUnit = (u: string) => PROTECTED_UNIT.test(u);
const normTitle = (t: string) => t.toLowerCase().replace(/^(?:brief|다음 작업)\s*[—:-]\s*/g, '').replace(/[0-9]{6,}|\(\d+\)|[-_]\d+$/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The proposals, most saving first. Pure. */
export function auditItems(f: AuditFacts): AuditItem[] {
  const out: AuditItem[] = [];
  const add = (i: AuditItem) => out.push(i);

  // Claude seats: a seat near its week shifts work away; Opus/Fable output that the router would give Sonnet is the saving
  for (const s of f.seats) {
    const total = Object.values(s.out).reduce((a, b) => a + b, 0);
    const big = (s.out.opus ?? 0) + (s.out.fable ?? 0);
    const share = total ? big / total : 0;
    if ((s.weeklyPct ?? 0) >= 80) add({ area: 'Claude', name: `계정 ${s.id}`, verdict: '축소', why: `주간 ${s.weeklyPct}% — 이 좌석으로 가는 루프·잡을 다른 좌석으로 (claude-pick 가 고르는 기준에 맡기고 고정 배정 빼기)`, saving: `한도 도달 전 ${Math.max(0, 100 - (s.weeklyPct ?? 0))}% 여유 확보`, weight: 50 });
    if ((s.fablePct ?? 0) >= 95) add({ area: 'Claude', name: `계정 ${s.id} Fable`, verdict: '축소', why: `Fable 주간 ${s.fablePct}% (한도) — Fable 은 디자인 작업만(라우터 규칙), 나머지는 Opus/Sonnet`, saving: 'Fable 한도 초과로 인한 실패·대기 없앰', weight: 40 });
    if (total > 0 && share >= 0.6) add({ area: 'Claude', name: `계정 ${s.id} 모델 배분`, verdict: '축소', why: `7일 출력 ${fmtTok(total)} 중 Opus·Fable ${Math.round(share * 100)}% — 코드 소규모·운영·리서치는 라우터가 Sonnet 으로 보냄`, saving: `Opus·Fable 출력 ${fmtTok(big)} 중 일부(운영·리서치 몫)를 Sonnet 으로 (추정)`, weight: 30 + Math.round(share * 10) });
    if ((s.weeklyPct ?? 100) < 30 && total > 0) add({ area: 'Claude', name: `계정 ${s.id}`, verdict: '유지', why: `주간 ${s.weeklyPct}%로 여유 — 다른 좌석이 차면 여기로`, saving: '—', weight: 1 });
  }
  if (f.codexWeeklyPct !== null) {
    add(f.codexWeeklyPct < 30
      ? { area: 'Codex', name: 'Codex (Hermes 와 공유)', verdict: '유지', why: `주간 ${f.codexWeeklyPct}%, 7일 출력 ${fmtTok(f.codexOut)} — 여유가 큼. 교차 리뷰·라우터 판정(hermes)을 여기로 돌려 Claude 를 아낀다`, saving: 'Claude 쪽 리뷰 토큰을 Codex 로 이동', weight: 5 }
      : { area: 'Codex', name: 'Codex (Hermes 와 공유)', verdict: f.codexWeeklyPct >= 80 ? '축소' : '유지', why: `주간 ${f.codexWeeklyPct}%`, saving: '—', weight: 5 });
  }
  add({ area: 'hermes', name: 'hermes 세션', verdict: '유지', why: `7일 새 세션 ${f.hermesSessions7d}개${f.hermesLastAt ? ` (마지막 ${f.hermesLastAt.slice(0, 10)})` : ''} · hermes-* 서비스는 보호 대상`, saving: '—', protected: true, weight: 0 });

  // timers: failing ones, ones whose script is gone, every-minute ones that do nothing useful (fail) — protected are kept
  const runsPerDay = (t: TimerFact) => (t.everySec ? Math.round(86400 / t.everySec) : t.calendar ? 1 : 0);
  const byExec = new Map<string, TimerFact[]>();
  for (const t of f.timers) {
    if (t.exec) (byExec.get(t.exec) ?? byExec.set(t.exec, []).get(t.exec)!).push(t);
    const prot = isProtectedUnit(t.timer) || isProtectedUnit(t.service);
    const rpd = runsPerDay(t);
    const cpuDay = t.cpuSec !== null ? t.cpuSec * rpd : null;
    const cost = `하루 ${rpd}회${cpuDay !== null ? ` · CPU 약 ${cpuDay >= 60 ? `${(cpuDay / 60).toFixed(0)}분` : `${cpuDay.toFixed(0)}초`}/일` : ''}`;
    if (prot) { if (t.result !== 'success') add({ area: '타이머', name: t.timer, verdict: '유지', why: `보호 대상 (결과 ${t.result}) — 오너만 판단`, saving: '—', protected: true, weight: 0 }); continue; }
    if (t.execMissing) add({ area: '타이머', name: t.timer, verdict: '정지', why: `실행할 스크립트가 없음 (${t.exec.slice(0, 80)}) — 매번 실패만 함`, saving: cost, weight: 20 + Math.min(20, rpd / 72) });
    else if (t.result !== 'success' && t.result !== 'unknown') add({ area: '타이머', name: t.timer, verdict: '정지', why: `마지막 실행 실패 (${t.result}, 종료 ${t.exitStatus ?? '?'}) — 고칠 때까지 멈춤`, saving: cost, weight: 15 + Math.min(20, rpd / 72) });
    else if (rpd >= 1440 && (cpuDay ?? 0) >= 600) add({ area: '타이머', name: t.timer, verdict: '축소', why: `1분마다 실행, CPU 하루 ${((cpuDay ?? 0) / 60).toFixed(0)}분 — 5분 간격으로${TRADING_WORD.test(t.timer) ? ' (트레이딩 감시일 수 있음 — 신호가 늦어져도 되는지 오너 판단)' : ''}`, saving: `CPU 약 ${(((cpuDay ?? 0) * 0.8) / 60).toFixed(0)}분/일`, weight: 10 + Math.min(20, (cpuDay ?? 0) / 600) });
  }
  for (const [exec, list] of byExec) {
    if (list.length < 2 || list.every((t) => isProtectedUnit(t.timer))) continue;
    add({ area: '중복', name: list.map((t) => t.timer).join(', '), verdict: '축소', why: `같은 명령을 타이머 ${list.length}개가 돌림 (${exec.slice(0, 80)})`, saving: `${list.length - 1}개 정지 시 하루 ${list.slice(1).reduce((a, t) => a + runsPerDay(t), 0)}회 줄어듦`, weight: 18 });
  }
  for (const u of f.failed) {
    if (isProtectedUnit(u.unit) || !u.unit.endsWith('.service')) continue;
    const oneOff = /20\d{6}/.test(u.unit);
    add({ area: '서비스', name: u.unit, verdict: oneOff ? '삭제' : '정지', why: oneOff ? `날짜 붙은 일회성 유닛이 실패 상태로 남음 (${u.desc.slice(0, 60)}) — 유닛 파일 정리` : `실패 상태 (${u.desc.slice(0, 60)}) — 원인 확인 전까지 disable`, saving: oneOff ? 'systemctl 목록·실패 알림 소음 제거' : '재시도 실패 반복 제거', weight: oneOff ? 6 : 8 });
  }

  // MSG sessions
  for (const s of f.sessions) {
    const idle = days(f.now, s.lastTurnAt);
    if (s.pinned && idle >= 7) add({ area: 'MSG 세션', name: `${s.title} · ${s.id.slice(0, 8)}`, verdict: '축소', why: `고정 세션인데 ${Number.isFinite(idle) ? `${Math.floor(idle)}일` : '기록 없이'} 대화 없음 — 고정 해제 또는 그록봇 레지스트리에서 '봇만'으로`, saving: '터미널 레일 1칸, 매 부팅 세션 복원 비용', weight: 3 });
  }

  // jobs: leftover processes, abandoned folders, the same brief run again and again
  for (const r of f.runs) {
    if (r.alive && !r.live && r.stalled) {
      const pids = r.pids.filter((p) => p.alive);
      add({ area: '프로세스', name: `${r.name} PID ${pids.map((p) => p.pid).join(',')}`, verdict: '정지', why: r.stalled === 'reported' ? `잡은 ${r.status ?? '끝'} 인데 프로세스가 남음` : '로그가 멈춘 채 프로세스가 남음 (멈춘 작업)', saving: '메모리·포트 반환', weight: 25 });
    }
    if (r.root === 'jobs' && !r.alive && !r.hasReport && days(f.now, r.movedAt ?? r.updatedAt) >= 3) add({ area: '잡', name: r.path, verdict: '삭제', why: `보고서 없이 ${Math.floor(days(f.now, r.movedAt ?? r.updatedAt))}일 멈춤 — 끝나지 않은 잡. 보관(압축) 후 삭제`, saving: '"시간이 새는 곳" 목록에서 빠짐', weight: 2 });
  }
  const groups = new Map<string, RunItem[]>();
  for (const r of f.runs) {
    if (r.root !== 'jobs' || days(f.now, r.startedAt ?? r.updatedAt) > 7) continue;
    const k = normTitle(r.title);
    if (k.length >= 6) (groups.get(k) ?? groups.set(k, []).get(k)!).push(r);
  }
  for (const [, list] of groups) {
    if (list.length < 3) continue;
    const done = list.filter((r) => r.statusKind === 'done').length;
    add({ area: '중복', name: `"${list[0]!.title.slice(0, 50)}" ×${list.length}`, verdict: '축소', why: `7일 안에 같은 브리프로 ${list.length}번 실행 (완료 ${done}) — 다시 돌리기 전에 앞선 REPORT 를 이어 받는 다음 작업으로`, saving: `잡 ${list.length - 1}건 분량의 토큰`, weight: 12 + list.length });
  }

  // listeners a job folder or a merged worktree left
  for (const l of f.listens) {
    if (PROTECTED_PORTS.includes(l.port)) continue;
    const fromJob = l.cwd && /\/jobs\/|\/ai-msg-[\w-]+|\/qa-\d{8}/.test(l.cwd);
    const wt = l.cwd ? f.worktrees.find((w) => l.cwd === w.path || l.cwd!.startsWith(w.path + '/')) : undefined;
    const owner = l.cwd ? f.runs.find((r) => { const abs = r.path.startsWith('~/') ? `${homeOf(l.cwd!)}/${r.path.slice(2)}` : r.path; return l.cwd === abs || l.cwd!.startsWith(abs + '/'); }) : undefined;
    if (owner && (owner.live || owner.working)) continue;
    if (wt?.busy) continue;
    if (wt?.merged || (fromJob && !wt)) add({ area: '프로세스', name: `:${l.port} PID ${l.pid}`, verdict: '정지', why: `${wt?.merged ? `머지된 워크트리 ${path.basename(wt.path)}` : '잡 폴더'}에서 띄운 서버가 남음 (${l.cmd.slice(0, 60)})`, saving: l.rssMb !== null ? `메모리 ${l.rssMb}MB` : '메모리·포트 반환', weight: 10 + Math.min(20, (l.rssMb ?? 0) / 50) });
  }

  // worktrees merged into main: their folder (node_modules) is the disk saving
  for (const w of f.worktrees) {
    if (w.busy) add({ area: '워크트리', name: path.basename(w.path), verdict: '유지', why: `${w.branch} 에서 작업 중 (커밋 안 한 변경 또는 하루 안에 바뀐 파일)`, saving: '—', weight: 0 });
    else if (w.merged) add({ area: '워크트리', name: path.basename(w.path), verdict: '삭제', why: `${w.branch} 는 main 에 머지됨 — git worktree remove`, saving: w.sizeMb !== null ? `디스크 ${w.sizeMb >= 1024 ? `${(w.sizeMb / 1024).toFixed(1)}GB` : `${w.sizeMb}MB`}` : '디스크', weight: 4 + Math.min(20, (w.sizeMb ?? 0) / 200) });
    else if (days(f.now, w.lastCommitAt) >= 7) add({ area: '워크트리', name: path.basename(w.path), verdict: '축소', why: `${w.branch} 머지 안 됨, 마지막 커밋 ${Math.floor(days(f.now, w.lastCommitAt))}일 전 — 이어갈지 버릴지 정하기`, saving: w.sizeMb !== null ? `버리면 디스크 ${w.sizeMb}MB` : '—', weight: 2 });
  }
  return out.sort((a, b) => b.weight - a.weight);
}

const ORDER: Verdict[] = ['정지', '삭제', '축소', '유지'];

/** The wiki page. */
export function auditMarkdown(items: AuditItem[], f: AuditFacts, day: string): string {
  const n = (v: Verdict) => items.filter((i) => i.verdict === v).length;
  const L = [
    `updated: ${day}, source: scripts/msg-usage-audit.ts (usage-deck 스냅샷·토큰 인덱스, ~/.hermes/sessions, MSG session-state/pins, ~/jobs, systemctl --user, ss, git worktree). 읽기만 함. 시크릿 없음.`,
    '',
    `# 사용량 감사 — ${day}`,
    '',
    `제안 ${items.length}건: 정지 ${n('정지')} · 삭제 ${n('삭제')} · 축소 ${n('축소')} · 유지 ${n('유지')}. **실제 정지·삭제는 하지 않았다** (승인함 초안).`,
    `대상: Claude 좌석 ${f.seats.length} · 타이머 ${f.timers.length} · 실패 유닛 ${f.failed.length} · MSG 세션 ${f.sessions.length} · 잡 ${f.runs.filter((r) => r.root === 'jobs').length} · 남은 리스너 ${f.listens.length} · ai-msg 워크트리 ${f.worktrees.length}.`,
    '',
    '## 좌석 사용 (7일)',
    '| 좌석 | 주간 | Fable | 출력 토큰 (모델별) |',
    '|---|---:|---:|---|',
    ...f.seats.map((s) => `| Claude ${s.id} | ${s.weeklyPct ?? '—'}% | ${s.fablePct ?? '—'}% | ${Object.entries(s.out).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([m, v]) => `${m} ${fmtTok(v)}`).join(' · ') || '—'} |`),
    `| Codex | ${f.codexWeeklyPct ?? '—'}% | — | gpt ${fmtTok(f.codexOut)} |`,
    '',
  ];
  for (const v of ORDER) {
    const list = items.filter((i) => i.verdict === v);
    if (!list.length) continue;
    L.push(`## ${v} (${list.length})`, '| 영역 | 항목 | 이유 | 예상 절감 |', '|---|---|---|---|');
    for (const i of list.slice(0, 60)) L.push(`| ${i.area} | ${i.name.replace(/\|/g, '/')} | ${i.why.replace(/\|/g, '/')}${i.protected ? ' (보호)' : ''} | ${i.saving.replace(/\|/g, '/')} |`);
    if (list.length > 60) L.push(`| … | 외 ${list.length - 60}건 | | |`);
    L.push('');
  }
  L.push('## 실행하려면 (오너 승인 후, 사람이 직접)', '- 타이머 정지: `systemctl --user disable --now <이름>.timer`', '- 워크트리 삭제: `git -C ~/ai-msg worktree remove <경로>`', '- 남은 프로세스: 허브 실행 관리 → 해당 잡 → 멈춤', '');
  return L.join('\n');
}

/* ───────── collectors (read-only) ───────── */

const run = (cmd: string, args: string[], timeout = 20_000): Promise<string> => new Promise((resolve) => {
  execFile(cmd, args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (_e, stdout) => resolve(String(stdout ?? '')));
});
const readJson = async (f: string): Promise<unknown> => { try { return JSON.parse(await fs.readFile(f, 'utf8')) as unknown; } catch { return null; } };

/** "1min", "5min 30s", "1h", "2d" → seconds. */
export function parseSpan(s: string): number | null {
  let total = 0; let any = false;
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s*(ms|us|w|d|h|min|s)\b/g)) {
    const n = Number(m[1]); any = true;
    total += m[2] === 'w' ? n * 604800 : m[2] === 'd' ? n * 86400 : m[2] === 'h' ? n * 3600 : m[2] === 'min' ? n * 60 : m[2] === 's' ? n : 0;
  }
  return any && total > 0 ? total : null;
}

/** `systemctl show a b c -p …` → one record per unit. */
export function parseShow(text: string): Record<string, string>[] {
  return text.split(/\n\s*\n/).map((block) => {
    const o: Record<string, string> = {};
    for (const line of block.split('\n')) { const i = line.indexOf('='); if (i > 0) { const k = line.slice(0, i); o[k] = o[k] ? `${o[k]}\n${line.slice(i + 1)}` : line.slice(i + 1); } }
    return o;
  }).filter((o) => o.Id);
}

export async function collectTimers(): Promise<TimerFact[]> {
  let list: { unit: string; activates: string; last: number }[] = [];
  try { list = JSON.parse(await run('systemctl', ['--user', 'list-timers', '--all', '--output=json'])) as typeof list; } catch { return []; }
  const out: TimerFact[] = [];
  for (let i = 0; i < list.length; i += 60) {
    const chunk = list.slice(i, i + 60);
    const timers = parseShow(await run('systemctl', ['--user', 'show', ...chunk.map((t) => t.unit), '-p', 'Id,TimersMonotonic,TimersCalendar', '--no-pager']));
    const svcs = parseShow(await run('systemctl', ['--user', 'show', ...chunk.map((t) => t.activates), '-p', 'Id,Result,ExecMainStatus,ExecStart,CPUUsageNSec', '--no-pager']));
    for (const t of chunk) {
      const tm = timers.find((x) => x.Id === t.unit) ?? {};
      const sv = svcs.find((x) => x.Id === t.activates) ?? {};
      const every = /OnUnitActiveUSec=([^;]+)/.exec(tm.TimersMonotonic ?? '')?.[1] ?? /OnUnitInactiveUSec=([^;]+)/.exec(tm.TimersMonotonic ?? '')?.[1];
      // argv runs up to systemd's next field (an `sh -c '…; …'` has its own semicolons)
      const argv = /argv\[\]=(.*?) ; ignore_errors=/.exec(sv.ExecStart ?? '')?.[1]?.trim() ?? '';
      const exe = /path=([^ ;]+)/.exec(sv.ExecStart ?? '')?.[1] ?? '';
      // the script a python/node/bash timer runs is its first absolute path argument after the interpreter
      const script = argv.split(/\s+/).slice(1).map((a) => a.replace(/^['"]|['";]$/g, '')).find((a) => a.startsWith('/') && /\.(?:py|sh|js|mjs|cjs|ts)$/.test(a)) ?? '';
      const missing = async (f: string) => !!f && f.startsWith('/') && !(await fs.access(f).then(() => true, () => false));
      const cpu = Number(sv.CPUUsageNSec);
      out.push({
        timer: t.unit, service: t.activates, everySec: every ? parseSpan(every) : null, calendar: !!tm.TimersCalendar,
        result: sv.Result || 'unknown', exitStatus: sv.ExecMainStatus ? Number(sv.ExecMainStatus) : null,
        cpuSec: Number.isFinite(cpu) && cpu > 0 && cpu < 1e15 ? cpu / 1e9 : null,
        exec: argv, execMissing: (await missing(exe)) || (await missing(script)), lastAt: t.last ? new Date(t.last / 1000).toISOString() : null,
      });
    }
  }
  return out;
}

export async function collectFailed(): Promise<FailedUnitFact[]> {
  const t = await run('systemctl', ['--user', 'list-units', '--state=failed', '--no-legend', '--plain']);
  return t.split('\n').filter(Boolean).map((l) => { const [unit, , , , ...d] = l.trim().split(/\s+/); return { unit: unit!, desc: d.join(' ') }; });
}

/** usage-deck's state.json (weekly %) + usage-index-v2.json buckets (`day|acct|model` → [in, out, cacheR, cacheW, msgs]). */
export async function collectSeats(home: string, now: number): Promise<{ seats: SeatFact[]; codexWeeklyPct: number | null; codexOut: number }> {
  const st = (await readJson(path.join(home, '.local', 'state', 'usage-deck', 'state.json'))) as { providers?: Record<string, { cards?: { id?: string; status?: string; rows?: { label?: string; used?: number; cap?: number }[] }[] }> } | null;
  const idx = (await readJson(path.join(home, '.config', 'deck', 'usage-index-v2.json'))) as { buckets?: Record<string, number[]> } | null;
  const since = new Date(now - 7 * 86400_000 + 9 * 3600_000).toISOString().slice(0, 10);
  const out: Record<string, Record<string, number>> = {};
  const msgs: Record<string, number> = {};
  for (const [k, v] of Object.entries(idx?.buckets ?? {})) {
    const [day, acct, model] = k.split('|');
    if (!day || !acct || !model || day < since || acct === 'all') continue;
    (out[acct] ??= {})[model] = ((out[acct] ??= {})[model] ?? 0) + (v[1] ?? 0);
    msgs[acct] = (msgs[acct] ?? 0) + (v[4] ?? 0);
  }
  const pct = (rows: { label?: string; used?: number; cap?: number }[] | undefined, re: RegExp) => { const r = rows?.find((x) => re.test(x.label ?? '')); return r && typeof r.used === 'number' && r.cap ? Math.round((r.used / r.cap) * 100) : null; };
  const name: Record<string, string> = { 'claude:main': 'a', 'claude:second': 'b', 'claude:third': 'c' };
  const seats = (st?.providers?.claude?.cards ?? []).filter((c) => c.id && name[c.id]).map((c) => {
    const id = name[c.id!]!;
    return { id, weeklyPct: pct(c.rows, /^weekly/i), fablePct: pct(c.rows, /^fable/i), out: out[id] ?? {}, msgs: msgs[id] ?? 0 };
  });
  const codex = st?.providers?.codex?.cards?.[0];
  return { seats, codexWeeklyPct: pct(codex?.rows, /^weekly/i), codexOut: Object.values(out.codex ?? {}).reduce((a, b) => a + b, 0) };
}

export async function collectHermes(home: string, now: number): Promise<{ hermesSessions7d: number; hermesLastAt: string | null }> {
  const dir = path.join(home, '.hermes', 'sessions');
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  let n = 0; let last = 0;
  for (const f of names) { const s = await fs.stat(path.join(dir, f)).catch(() => null); if (!s) continue; last = Math.max(last, s.mtimeMs); if (now - s.mtimeMs < 7 * 86400_000) n++; }
  return { hermesSessions7d: n, hermesLastAt: last ? new Date(last).toISOString() : null };
}

export async function collectSessions(home: string): Promise<SessionFact[]> {
  const st = ((await readJson(path.join(home, '.config', 'deck', 'session-state.json'))) ?? {}) as Record<string, { lastTurnAtMs?: number }>;
  const meta = ((await readJson(path.join(home, '.config', 'deck', 'session-meta.json'))) ?? {}) as { titles?: Record<string, string> };
  const pins = new Set(((await readJson(path.join(home, '.config', 'deck', 'pins.json'))) ?? []) as string[]);
  const ids = new Set([...Object.keys(st), ...pins]);
  return [...ids].map((id) => ({ id, title: meta.titles?.[id] ?? id.slice(0, 8), pinned: pins.has(id), lastTurnAt: st[id]?.lastTurnAtMs ? new Date(st[id]!.lastTurnAtMs!).toISOString() : null }));
}

/** Listening TCP sockets with their process, its cwd and RSS (`ss -ltnpH`, /proc). */
export async function collectListens(): Promise<ListenFact[]> {
  const out: ListenFact[] = [];
  for (const line of (await run('ss', ['-ltnpH'])).split('\n')) {
    const port = Number(/:(\d+)\s/.exec(line)?.[1]);
    const m = /users:\(\("([^"]+)",pid=(\d+)/.exec(line);
    if (!m || !port) continue;
    const pid = Number(m[2]);
    if (out.some((o) => o.pid === pid && o.port === port)) continue;
    const cwd = await fs.readlink(`/proc/${pid}/cwd`).catch(() => null);
    const cmd = (await fs.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => m[1]!)).replace(/\0/g, ' ').trim();
    const rss = /VmRSS:\s+(\d+)\s+kB/.exec(await fs.readFile(`/proc/${pid}/status`, 'utf8').catch(() => ''));
    out.push({ pid, port, cmd, cwd, rssMb: rss ? Math.round(Number(rss[1]) / 1024) : null });
  }
  return out;
}

/** ai-msg's linked worktrees: merged into main or not, last commit, size (du, bounded). */
export async function collectWorktrees(repo: string): Promise<WorktreeFact[]> {
  const t = await run('git', ['-C', repo, 'worktree', 'list', '--porcelain']);
  const out: WorktreeFact[] = [];
  for (const block of t.split('\n\n')) {
    const wt = /^worktree (.+)$/m.exec(block)?.[1];
    const br = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
    if (!wt || !br || wt === repo || br === 'main') continue;
    const ahead = (await run('git', ['-C', repo, 'rev-list', '--count', `main..${br}`])).trim();
    const last = (await run('git', ['-C', repo, 'log', '-1', '--format=%cI', br])).trim() || null;
    const du = /^(\d+)/.exec(await run('du', ['-sm', wt], 60_000));
    const dirty = (await run('git', ['-C', wt, 'status', '--porcelain', '--untracked-files=no'])).trim() !== '';
    const recent = (await run('find', [wt, '-path', `${wt}/node_modules`, '-prune', '-o', '-path', `${wt}/.git`, '-prune', '-o', '-type', 'f', '-mmin', '-1440', '-print', '-quit'], 30_000)).trim() !== '';
    out.push({ path: wt, branch: br, merged: ahead === '0', lastCommitAt: last, sizeMb: du ? Number(du[1]) : null, busy: dirty || recent });
  }
  return out;
}

export function auditPaths(root: string) {
  const dir = path.join(root, 'usage-audit');
  return { dir, latest: path.join(dir, 'latest.json') };
}

const kstDay = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);

export interface UsageAuditDeps {
  home: string;
  /** `~/.msg` */
  root: string;
  now?: () => number;
  runs: () => Promise<RunItem[]>;
  approvals: { request(o: { title: string; detail: string; from: string; mode?: string }): Promise<string> };
  /** The facts; default = the live collectors. Tests pass their own. */
  facts?: (runs: RunItem[], now: number) => Promise<AuditFacts>;
}

export async function collectFacts(home: string, runs: RunItem[], now: number): Promise<AuditFacts> {
  const [seat, hermes, timers, failed, sessions, listens, worktrees] = await Promise.all([
    collectSeats(home, now), collectHermes(home, now), collectTimers(), collectFailed(), collectSessions(home), collectListens(), collectWorktrees(path.join(home, 'ai-msg')),
  ]);
  return { now, ...seat, ...hermes, timers, failed, sessions, runs, listens, worktrees };
}

/** The weekly run: facts → proposals → wiki page + one 승인함 draft + latest.json. Changes nothing else. */
export function createUsageAudit(d: UsageAuditDeps) {
  const p = auditPaths(d.root);
  const now = d.now ?? Date.now;
  return {
    paths: p,
    async run(o: { dry?: boolean; wikiDir?: string } = {}): Promise<{ items: AuditItem[]; file: string | null; approval: string | null; line: string }> {
      const t = now();
      const facts = await (d.facts ?? ((r, n) => collectFacts(d.home, r, n)))(await d.runs(), t);
      const items = auditItems(facts);
      const day = kstDay(t);
      const n = (v: Verdict) => items.filter((i) => i.verdict === v).length;
      const line = `사용량 감사 ${day.slice(5)}: 정지 ${n('정지')} · 삭제 ${n('삭제')} · 축소 ${n('축소')} 제안 (실행 안 함, 승인함)`;
      if (o.dry) return { items, file: null, approval: null, line };
      const dir = o.wikiDir ?? path.join(d.home, 'wiki', 'log', 'usage-audit');
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, `${day}.md`);
      await fs.writeFile(file, auditMarkdown(items, facts, day));
      const rel = file.startsWith(d.home + '/') ? `~/${file.slice(d.home.length + 1)}` : file;
      const top = items.filter((i) => i.verdict !== '유지').slice(0, 12).map((i) => `- [${i.verdict}] ${i.area} ${i.name} — ${i.why} (절감: ${i.saving})`);
      const approval = await d.approvals.request({
        title: `사용량 감사 ${day}: 정지 ${n('정지')} · 삭제 ${n('삭제')} · 축소 ${n('축소')}`, from: 'msg-usage-audit', mode: 'msg',
        detail: [`감사는 제안만 합니다 — 아무것도 멈추거나 지우지 않았습니다. 전체 목록: ${rel}`, '', ...top, items.length > top.length ? `…외 ${items.length - top.length}건 (위키 참고)` : ''].join('\n').trim(),
      }).catch(() => null);
      await fs.mkdir(p.dir, { recursive: true, mode: 0o700 });
      await fs.writeFile(p.latest, JSON.stringify({ at: new Date(t).toISOString(), line, path: rel }, null, 2) + '\n', { mode: 0o600 });
      return { items, file, approval, line };
    },
    async headline(): Promise<{ at: string; line: string; path: string } | null> {
      try { return JSON.parse(await fs.readFile(p.latest, 'utf8')) as { at: string; line: string; path: string }; } catch { return null; }
    },
  };
}
