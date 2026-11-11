/**
 * QUANT 탭의 두 표 (owner 2026-11-11: "카드 격자 말고 현황판 + 진행 기록 표"):
 *  - 전략 현황판: one line per strategy — stage, newest conclusion, 1–2 numbers (with a 지난 값 mark once a day old),
 *    next step, what the owner has to decide.
 *  - 진행 기록: one line per job, newest first, the running ones in their own group on top; a row unfolds to its details.
 * Both read the job feed (quantAgents.ts) and the G1 reading; nothing is invented — a strategy with no job on record says so.
 */
import type { HubSection } from '../../shared/hub-types';
import { CONCLUSION_TONE, OWNER_STEP, type Conclusion } from './quantCardText';
import type { AgentCards, AgentJob } from './quantAgents';
import { kstStamp } from './quantResearch';
import { DAY_MS } from './shared';
import { isAgentText } from '../../shared/human-text';

type Tone = 'ok' | 'warn' | 'bad' | 'info';
export type BoardRow = Extract<HubSection, { kind: 'board' }>['rows'][number];
type LogRow = Extract<HubSection, { kind: 'log' }>['rows'][number];

/** The G1 result and what the board needs of it (quant.ts g1Outcome). */
export interface G1Facts { pass: boolean | null; chip: string; reasons: string[]; next: string; at: string | null }

const DECISIVE: Conclusion[] = ['찾음', '못 찾음', '통과', '실패', '일부만'];
const endIso = (j: AgentJob): string | null => kstStamp(j.end ?? j.start);
const endMs = (j: AgentJob): number => { const t = endIso(j); return t === null ? 0 : Date.parse(t); };
const mmdd = (iso: string | null): string => (iso ? new Date(Date.parse(iso) + 9 * 3_600_000).toISOString().slice(5, 10) : '');
const hhmm = (iso: string | null): string => (iso ? new Date(Date.parse(iso) + 9 * 3_600_000).toISOString().slice(11, 16) : '');
const newestFirst = (a: AgentJob, b: AgentJob): number => endMs(b) - endMs(a);
/** A value older than a day says so, with its date. */
const stale = (iso: string | null, now: number): string | undefined => (iso !== null && now - Date.parse(iso) > DAY_MS ? `지난 값 (${mmdd(iso)})` : undefined);

const jobs = (c: AgentCards): AgentJob[] => (c.feed ? c.feed.groups.flatMap((g) => g.items) : []);
const live = (j: AgentJob): boolean => !j.superseded || j.superseded.kind !== 'discarded';

/** First text without a trailing dot, so `A — B` lines read evenly. */
const noDot = (s: string): string => s.replace(/[.。]+$/, '');

export interface BoardInputs { cards: AgentCards; g1: G1Facts | null; now: number }

/** The paper shadow runs when a job of the last 3 days says so in its next step (the report is the source; no process is probed). */
export const shadowRunning = (c: AgentCards, now: number): boolean => jobs(c).some((j) => live(j) && j.status === '완료' && /가동 중/.test(j.plain?.next ?? '') && now - endMs(j) < 3 * DAY_MS);

function iocRow({ cards, now }: BoardInputs): BoardRow {
  const shadowAlive = shadowRunning(cards, now);
  const ioc = jobs(cards).filter((j) => j.plain?.strategy?.includes('빗썸 IOC') && j.stream === 'IOC 연구' && live(j));
  const running = ioc.filter((j) => j.status === '진행중');
  const done = ioc.filter((j) => j.status === '완료' && j.plain && DECISIVE.includes(j.plain.conclusion)).sort(newestFirst);
  const [a, b] = done;
  const stage = shadowAlive ? '종이 섀도 가동 중 — 실시간 검증 단계 (주문 없음, 보고서 기준)' : running.length ? `연구 진행 중 (${running.length}건)` : a ? '분석 끝 — 다음 단계 대기' : '기록 없음';
  const tone: Tone = shadowAlive ? 'info' : a ? CONCLUSION_TONE[a.plain!.conclusion] : 'info';
  const said = (j: AgentJob): string => `${j.plain!.title} — ${noDot(j.plain!.line ?? j.plain!.conclusion)}.`;
  const numbers = [a, b].flatMap((j) => (j?.plain?.numbers[0] ? [{ text: j.plain.numbers[0], ...(stale(endIso(j), now) ? { stale: stale(endIso(j), now)! } : {}) }] : []));
  const decides = ioc.filter((j) => j.status === '완료' && now - endMs(j) < 3 * DAY_MS && j.plain?.decide && j.plain.decide !== '없음').sort(newestFirst);
  const nextJob = [...running, ...done].find((j) => j.plain?.next);
  return {
    name: '빗썸 IOC', stage, tone,
    conclusion: a ? [said(a), ...(b ? [`앞서: ${said(b)}`] : [])].join('\n') : '이 전략의 끝난 분석 기록이 없습니다.',
    numbers, next: a || nextJob ? (nextJob?.plain?.next ?? a?.plain?.next ?? '보고서에 적힌 다음 할 일 없음') : '정해진 것 없음',
    decide: decides[0]?.plain?.decide ?? '없음',
  };
}

function g1g2Row({ cards, g1, now }: BoardInputs): BoardRow {
  const g2 = jobs(cards).find((j) => /g2-paper|G2 PAPER/i.test(`${j.id} ${j.name}`));
  const g2On = g2?.status === '진행중';
  const stage = g2On ? `G1 끝(${g1?.chip ?? '결과 확인 필요'}) → G2 진행 중` : g1 ? `G1 끝 (${g1.chip})` : 'G1 자료 없음';
  const g2Line = g2?.plain?.line ?? null;
  const timeout = g1?.reasons.map((r) => /시간초과 청산 ([\d.]+)%/.exec(r)).find(Boolean) ?? null;
  const g2Tune = g2Line ? /시간초과 청산 ([\d.]+)%\(기준 ([\d%]+ 이하)\)/.exec(g2Line) : null;
  const numbers = [
    ...(timeout ? [{ text: `G1 시간초과 청산 ${timeout[1]}% (기준 15% 이하)`, ...(stale(g1?.at ?? null, now) ? { stale: stale(g1!.at, now)! } : {}) }] : []),
    ...(g2Tune ? [{ text: `G2 튜닝 구간 시간초과 청산 ${g2Tune[1]}% (기준 ${g2Tune[2]})` }] : []),
  ];
  const when = g2Line ? /판정은 ([\d/]+ [\d:]+) KST/.exec(g2Line)?.[1] : null;
  return {
    name: 'G1 · G2 페이퍼', stage, tone: g1?.pass === false ? 'warn' : g1?.pass ? 'ok' : 'info',
    conclusion: [g1 ? `G1: ${noDot(g1.reasons[1] ?? g1.reasons[0] ?? g1.chip)} — ${g1.chip}.` : '', g2On && g2Line ? `G2: ${noDot(g2Line)}.` : ''].filter(Boolean).join('\n') || '결과 자료 없음',
    numbers: numbers.slice(0, 2), next: g2On ? `${when ? `${when} KST 이후 ` : ''}G2 최종 판정 (한 번만)` : g1?.next ?? '정해진 것 없음', decide: '없음',
  };
}

/** The newest job of a strategy by what it says (name, what it did, its result). */
const latestBy = (cards: AgentCards, re: RegExp): AgentJob | null => jobs(cards).filter((j) => live(j) && j.status !== '진행중' && re.test(`${j.name} ${j.what} ${j.result}`)).sort(newestFirst)[0] ?? null;

function okxRow({ cards, now }: BoardInputs): BoardRow {
  const j = latestBy(cards, /OKX[^\n]*(?:메이커|호가 제공)|(?:메이커|호가 제공)[^\n]*OKX/);
  if (!j?.plain) return { name: 'OKX 메이킹', stage: '기록 없음', tone: 'info', conclusion: '작업 기록에서 OKX 메이킹 분석을 찾지 못했습니다.', numbers: [], next: '정해진 것 없음', decide: '없음' };
  const p = j.plain;
  const pass = /HOLDOUT PASS (\d+)개\((\d+)%\)/.exec(j.result);
  const pnl = /합계 순손익 ([−-]?\$?[\d,]+)/.exec(j.result);
  const at = stale(endIso(j), now);
  const numbers = [
    ...(pass ? [{ text: `검증 구간 합격 ${pass[1]}개 (${pass[2]}%, 기준 50% 이상)`, ...(at ? { stale: at } : {}) }] : []),
    ...(pnl ? [{ text: `합계 순손익 ${pnl[1]!.replace('-', '−')}${/\$/.test(pnl[1]!) ? '' : ' 달러'}`.replace('$', '') + (/\$/.test(pnl[1]!) ? ' 달러' : ''), ...(at ? { stale: at } : {}) }] : []),
  ].slice(0, 2);
  return {
    name: 'OKX 메이킹', stage: `분석 끝 (${p.conclusion}) — 진행 중인 작업 없음`, tone: CONCLUSION_TONE[p.conclusion],
    conclusion: `${p.title} — ${noDot(p.line ?? p.conclusion)}.`, numbers: numbers.length ? numbers : p.numbers.slice(0, 2).map((text) => ({ text, ...(at ? { stale: at } : {}) })),
    next: p.next ?? '정해진 것 없음', decide: '없음',
  };
}

function perpRow({ cards }: BoardInputs): BoardRow {
  const j = latestBy(cards, /퍼프[^\n]*아비트|perp[^\n]*arb|펀딩[^\n]*아비트/i);
  if (!j?.plain) return { name: '퍼프 아비트라지', stage: '기록 없음', tone: 'info', conclusion: '이 탭이 읽는 작업 기록에 퍼프 아비트라지 분석이 없습니다.', numbers: [], next: '정해진 것 없음', decide: '없음' };
  const p = j.plain;
  return { name: '퍼프 아비트라지', stage: `분석 끝 (${p.conclusion})`, tone: CONCLUSION_TONE[p.conclusion], conclusion: `${p.title} — ${noDot(p.line ?? p.conclusion)}.`, numbers: p.numbers.slice(0, 2).map((text) => ({ text })), next: p.next ?? '정해진 것 없음', decide: p.decide ?? '없음' };
}

/** 전략 현황판. */
export function boardSection(i: BoardInputs): HubSection {
  const rows = [iocRow(i), g1g2Row(i), okxRow(i), perpRow(i)];
  return { kind: 'board', title: '전략 현황판', open: true, rows, note: '전략마다 한 줄 · 하루 넘은 숫자는 “지난 값” 표시 · 실주문 없음' };
}
/** What the owner has to decide, for the line under the headline. */
export const ownerDecisions = (b: HubSection): string[] => (b.kind === 'board' ? b.rows.filter((r) => r.decide !== '없음').map((r) => `${r.name}: ${r.decide}`) : []);

const RESULT_LABEL: Partial<Record<Conclusion, string>> = { 완료: '완료 (결론 없음)' };

function logRow(j: AgentJob, now: number): LogRow {
  const p = j.plain!;
  const sup = j.superseded;
  const label = sup?.kind === 'discarded' ? '폐기됨' : p.conclusion;
  const account = j.account.split(/\s*·\s*/).filter((w) => !isAgentText(w)).join(' · ');
  const who = `${j.agent === '미확인' ? '' : j.agent}${account && account !== '미확인' ? ` · 계정 ${account}` : ''}`.replace(/^ · /, '') || '미확인';
  const when = (t: string): string => (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(t) ? t.slice(5) : t);
  const owner = !!p.next && OWNER_STEP.test(p.next);
  const detail: LogRow['detail'] = [
    { label: '무엇을 확인했나', value: p.checked },
    { label: '결과', value: sup?.kind === 'discarded' ? `폐기됨 — ${sup.reason || '정정됨'}${sup.byTitle ? ` (「${sup.byTitle}」 참고)` : ''}` : p.line ? `${label} — ${p.line}` : label },
    ...(sup?.kind === 'history' ? [{ label: '참고', value: `당시 결과입니다.${sup.byTitle ? ` 최신: 「${sup.byTitle}」${sup.byConclusion ? ` — ${sup.byConclusion}` : ''}` : ''}` }] : []),
    ...(p.numbers.length && sup?.kind !== 'discarded' ? [{ label: '핵심 숫자', value: p.numbers.join('\n') }] : []),
    ...(p.strategy ? [{ label: '어느 전략', value: p.strategy }] : []),
    { label: '다음 할 일', value: sup ? '최신 결과를 따릅니다' : p.next ? (owner ? `${p.next} — 오너 승인 필요` : p.next) : p.conclusion === '진행 중' ? '끝나면 결과를 보고 정합니다' : '보고서에 적혀 있지 않음' },
    ...(p.decide && p.decide !== '없음' ? [{ label: '오너가 정할 것', value: p.decide }] : []),
    { label: '누가 · 언제', value: `${who} · ${when(j.start)} → ${j.end === null ? '진행 중' : when(j.end)} (KST)` },
    { label: '근거', value: j.evidence === '미확인' ? '작업 보고서 없음 — 작업 기록의 상태만 확인' : `작업 보고서에 적힌 내용 · ${j.status === '진행중' ? '진행 중이라 보고서 아직 없음' : '보고서 있음'}` },
  ];
  const t = j.status === '진행중' ? kstStamp(j.start) : endIso(j);
  return {
    at: `${mmdd(t)} ${hhmm(t)}`.trim() || '시각 미상', title: p.title, result: RESULT_LABEL[p.conclusion] ?? label, tone: sup?.kind === 'discarded' ? 'bad' : CONCLUSION_TONE[p.conclusion],
    numbers: sup?.kind === 'discarded' ? [] : p.numbers.slice(0, 2), running: j.status === '진행중', detail: stale(t, now) && j.status === '진행중' ? detail : detail,
  };
}

/** How many of the newest finished jobs stay open; the older ones fold into 이전 기록. */
export const LOG_RECENT = 40;

/** 진행 기록: running first, then finished newest first; the older ones in a second, folded table. */
export function logSections(c: AgentCards, now: number): HubSection[] {
  if (!c.feed) return [{ kind: 'text', title: '진행 기록', open: true, body: `작업 기록 자료 없음 (${c.reason ?? '파일 없음'}) — 10분마다 도는 기록 갱신이 멈췄는지 확인.` }];
  const all = jobs(c).filter((j) => j.plain);
  const running = all.filter((j) => j.status === '진행중').sort(newestFirst);
  const finished = all.filter((j) => j.status !== '진행중').sort(newestFirst);
  const seen = new Map<string, number>();
  for (const j of [...running, ...finished]) seen.set(j.plain!.title, (seen.get(j.plain!.title) ?? 0) + 1);
  // a title that two tasks share gets its time, so every row reads as its own task
  const row = (j: AgentJob): LogRow => { const r = logRow(j, now); return seen.get(r.title)! > 1 ? { ...r, title: `${r.title} (${r.at})` } : r; };
  const top = [...running, ...finished.slice(0, LOG_RECENT)].map(row);
  const rest = finished.slice(LOG_RECENT).map(row);
  const out: HubSection[] = [{ kind: 'log', title: '진행 기록', open: true, rows: top, note: `지금 돌고 있는 ${running.length}건이 맨 위 · 줄을 누르면 상세 · 최신순` }];
  if (rest.length) out.push({ kind: 'log', title: '이전 기록', open: false, rows: rest, note: `${LOG_RECENT}건보다 오래된 작업 · 최신순` });
  return out;
}
