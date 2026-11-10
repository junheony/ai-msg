import type { HubMode } from '../../../shared/hub-types';
import { say, sayOrNull } from '../../../shared/human-text';
import { plain } from '../plain';
import { STATE_LABEL } from '../modes';
import { relTime } from '../time';
import { modeName } from './Approvals';
import type { ApprovalItem, ControlsState, EngineState, RunItem } from './types';

/**
 * 추천 다음 작업: what the hub would do next, each from a fact it can point at, nothing invented. No fact, no card.
 *
 * Two lanes. `go` is reading, drafting and internal work — one press starts it (an agent told to look and draft only,
 * or a report to read). `ask` is anything that leaves the building or changes what runs (merge, deploy, restart, a
 * real trade, an outside message, a setting) — it only ever leads to the 승인함, where the owner decides behind a
 * confirm. Nothing here runs an `ask` action, and Trading/QUANT never get a card at all.
 */
export type Lane = 'go' | 'ask';

export type RecAction =
  | { kind: 'launch'; mode: string; title: string; brief: string }
  | { kind: 'rerun'; runId: string; avoid: EngineState['quota'] | null }
  | { kind: 'report'; runId: string }
  | { kind: 'approval'; approvalId: string };

export interface Rec {
  /** Stable per subject, so 보류 sticks to it. */
  id: string;
  /** Changes when the facts do: a held card comes back when its evidence changes. */
  sig: string;
  lane: Lane;
  tone: 'bad' | 'warn' | 'info';
  mode: string;
  who: string;
  title: string;
  /** 근거: the facts the card stands on, as read. */
  why: string[];
  /** What pressing 진행 does, in the owner's words. */
  plan: string[];
  action: RecAction;
}

/** A launched job from a card that is younger than this keeps that mode from getting another one. */
export const RECENT_RUN_MS = 6 * 3600_000;
const STALE_RUN_MS = 3 * 86_400_000;
const DONE_FRESH_MS = 86_400_000;

const KIND_TITLE: Record<ApprovalItem['kind'], string> = { 'pr-merge': 'PR 머지 결정', deploy: '배포 결정', generic: '요청 결정' };
/** A run's line for a card: the server's words (human.ts), else its title with the agent tokens taken out. */
const runTitle = (r: RunItem, mode: string) => say(r.humanTitle ?? r.title, modeName(mode));
const clip = (t: string, n = 140) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const ts = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);
const runTime = (r: RunItem) => { const t = ts(r.endedAt ?? r.updatedAt ?? r.startedAt); return Number.isFinite(t) ? t : 0; };

function approvalRec(a: ApprovalItem, now: number): Rec {
  // who filed it, branches, targets and versions are for agents (승인함's 자세히(에이전트용)); the card says when and how big
  const why = [`${relTime(a.createdAt, now)} 요청`];
  if (a.pr) {
    const parts = [a.pr.files !== undefined ? `파일 ${a.pr.files}` : null, a.pr.additions !== undefined ? `+${a.pr.additions}` : null, a.pr.deletions !== undefined ? `−${a.pr.deletions}` : null].filter(Boolean);
    if (parts.length) why.push(parts.join(' · '));
  }
  const said = sayOrNull(a.humanSummary) ?? (a.detail ? sayOrNull(clip(a.detail.replace(/\s+/g, ' ').trim())) : null);
  if (said) why.push(said);
  return {
    id: `appr:${a.id}`, sig: a.id, lane: 'ask', tone: a.kind === 'generic' ? 'warn' : 'bad', mode: a.mode, who: modeName(a.mode), title: `${KIND_TITLE[a.kind]} · ${say(a.humanTitle ?? a.title, modeName(a.mode))}`, why,
    plan: ['승인함에서 한 번 더 확인한 뒤에만 실행', a.hook ? `승인하면 ${a.kind === 'deploy' ? '배포' : '머지'}가 시작돼요` : '결정은 기록으로 남아요'],
    action: { kind: 'approval', approvalId: a.id },
  };
}

/** The brief an investigation card launches: the facts as read, look and draft only, anything risky goes to 승인함. */
export function investigateBrief(m: HubMode, alerts: HubMode['alerts'], now: number): string {
  return [
    `# ${m.name} 점검`,
    '',
    `허브가 ${new Date(now).toISOString()} 에 읽은 상태:`,
    `- 상태: ${STATE_LABEL[m.state]}${m.stateLabel ? ` (${m.stateLabel})` : ''}`,
    ...alerts.map((a) => `- 알림: ${a.text}${a.hint ? ` (권장: ${a.hint})` : ''}${a.at ? ` · ${a.at}` : ''}`),
    `- 마지막 활동: ${m.lastActivity ?? '기록 없음'}`,
    '',
    '할 일:',
    '1. 위 알림의 원인을 읽기만으로 찾는다 (로그, 상태 파일, 최근 변경).',
    '2. 원인과 근거를 REPORT.md 맨 위에 쉬운 한국어로 정리한다. 확인하지 못한 것은 확인하지 못했다고 쓴다.',
    '3. 고칠 방법이 보이면 새 브랜치에 초안으로만 만든다.',
    '4. 머지, 배포, 서비스 재시작, 외부 발송, 설정 변경은 하지 않는다. 필요하면 승인 요청으로 남긴다.',
  ].join('\n');
}

export interface RecInput { modes: HubMode[]; ctl: ControlsState; runs: RunItem[] | null; now: number }

/** Every card the facts support, 승인 필요 first, then the worst first. */
export function recommend({ modes, ctl, runs, now }: RecInput): Rec[] {
  const out: Rec[] = [];
  const open = (mode: string) => !!ctl.modes[mode] && !ctl.modes[mode]!.locked;

  for (const a of ctl.approvals.pending) if (!a.locked && open(a.mode)) out.push(approvalRec(a, now));

  const allRuns = runs ?? [];
  for (const m of modes) {
    if (m.state !== 'down' && m.state !== 'warn') continue;
    if (!open(m.id)) continue;
    const alerts = m.alerts.filter((a) => a.level === 'bad' || a.level === 'warn');
    if (alerts.length === 0) continue; // a state word alone is not a reason to start anything
    if (allRuns.some((r) => r.mode === m.id && (r.alive || now - runTime(r) < RECENT_RUN_MS))) continue;
    const top = alerts.slice(0, 3);
    out.push({
      id: `mode:${m.id}`, sig: top.map((a) => a.text).join('|'), lane: 'go', tone: m.state === 'down' ? 'bad' : 'warn', mode: m.id, who: m.name,
      title: `${say(plain(top[0]!.text), m.name)} — 원인 조사`,
      why: [`${STATE_LABEL[m.state]} · 마지막 활동 ${relTime(m.lastActivity, now)}`, ...top.map((a) => `${say(plain(a.text), m.name)}${a.at ? ` · ${relTime(a.at, now)}` : ''}`)],
      plan: ['읽기만 해서 원인 정리', '고칠 안은 초안으로', '재시작·배포는 승인함으로'],
      action: { kind: 'launch', mode: m.id, title: `${m.id} 점검`, brief: investigateBrief(m, top, now) },
    });
  }

  for (const r of allRuns) {
    if (r.alive || r.locked || (r.mode && !open(r.mode))) continue;
    const age = now - runTime(r);
    if (age > STALE_RUN_MS) continue;
    const newer = allRuns.some((x) => x !== r && x.title === r.title && x.mode === r.mode && runTime(x) > runTime(r));
    if (newer) continue;
    const mode = r.mode ?? 'msg';
    const ended = `${relTime(r.endedAt ?? r.updatedAt, now)} 멈춤`;
    if (r.limitHit && r.launchedByMsg) {
      const quota = ctl.engines.find((e) => e.id === r.engine)?.quota ?? null;
      out.push({
        id: `rerun:${r.id}`, sig: r.updatedAt, lane: 'go', tone: 'warn', mode, who: modeName(mode), title: `${runTitle(r, mode)} — 이어서 하기`,
        why: [`사용 한도에 걸려 ${ended}`, ...(r.status ? [r.status] : [])],
        plan: ['같은 일을 다른 계정으로 다시 시작', '결과는 보고서로'],
        action: { kind: 'rerun', runId: r.id, avoid: quota },
      });
    } else if (r.statusKind === 'blocked' && r.hasReport) {
      out.push({
        id: `report:${r.id}`, sig: r.updatedAt, lane: 'go', tone: 'warn', mode, who: modeName(mode), title: `${runTitle(r, mode)} — 막힌 이유 읽기`,
        why: [r.status ?? 'BLOCKED', ended],
        plan: ['보고서에서 막힌 곳 확인'],
        action: { kind: 'report', runId: r.id },
      });
    } else if (r.statusKind === 'done' && r.hasReport && age < DONE_FRESH_MS) {
      out.push({
        id: `report:${r.id}`, sig: r.updatedAt, lane: 'go', tone: 'info', mode, who: modeName(mode), title: `${runTitle(r, mode)} — 결과 확인`,
        why: [`끝남 · ${relTime(r.endedAt ?? r.updatedAt, now)}`],
        plan: ['보고서에서 결과 확인'],
        action: { kind: 'report', runId: r.id },
      });
    }
  }

  const rank = (x: Rec) => (x.lane === 'ask' ? 0 : 3) + (x.tone === 'bad' ? 0 : x.tone === 'warn' ? 1 : 2);
  return out.map((x, i) => [x, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([x]) => x);
}

/** The engine a card runs on: the suggested one if it is free, else any free one, never one in `avoid`'s quota. */
export function pickEngine(ctl: ControlsState, avoid: EngineState['quota'] | null = null): EngineState | null {
  const ok = ctl.engines.filter((e) => e.available && e.quota !== avoid);
  return ok.find((e) => e.id === ctl.suggested) ?? ok[0] ?? null;
}

/** When the soonest limited engine comes back (for a card that cannot start yet), or null. */
export function soonestBack(ctl: ControlsState): string | null {
  const t = ctl.engines.map((e) => e.limitedUntil).filter((x): x is string => !!x).sort()[0];
  return t ?? null;
}
