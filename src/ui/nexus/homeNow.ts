/**
 * 홈 > 지금 의 맨 위 — 「지금 뭐 해?」에 한 번에 답하는 순수 계산(오너 2026-11-15 "그래서 뭐 하라는건지 모르겠어").
 * 할 일 하나(주 행동) · 그다음 2~3개 · 할 일이 없으면 다음 트리거. 화면(HomeNow.tsx)은 모양만, 테스트는 homeNow.test.ts.
 *
 * 할 일 후보 순서(위가 먼저):
 *  1. KILL 스위치 · 엔진 응답 없음 · 대시보드 홈 계산 멈춤 — 아래 숫자를 믿을 수 없으니 먼저 본다.
 *  2. 지금 실행 가능한 갭(국내갭 깔때기 통과) — 수수료·깊이 뒤 통과한 것만.
 *  3. 허브 승인함(이 모드, 24시간 안, 여기서 정할 수 있는 것) — 묶어서 한 줄.
 *  4. 정하실 일(대시보드 '결정 필요') — 오래 기다린 순서. 책상 결정은 버튼으로 바로 답한다.
 *  5. 위험 알림(빨강) · 팀·MM 지갑 → 거래소(크라임) 묶음 · 라이브 준비 다음 항목.
 * 고장 유닛 · 깨진 알람은 후보가 아니다(시스템 탭 몫, 2026-11-10 오너 원칙). 크라임 묶음은 '살펴보기'까지만 —
 * 폭로·입금이 곧 숏은 아니다(crime-trading-framework). 새 매매 신호는 만들지 않는다: 문장은 이미 있는 자료를 옮길 뿐.
 *
 * 다음 트리거는 실제 자료에서만: 상장 개장 시각(확인), 예정 상장 수, 국내갭 관찰 경로(실행 기준과 지금 값), 채점 대기 건수.
 * 시각을 모르면 '시각 모름' — 추정 시각을 지어내지 않는다. 하나도 없으면 null(화면: '다음 트리거를 아직 계산하지 못함').
 */
import type { NexusAction, NexusHome } from '../../shared/hub-types';
import { ageOf, kstDay, ms, usd } from '../hub/nexusFmt';
import { DESK_CHOICES, deskIdOfAction } from './desk/deskChoices';
import { md, weekCounts, type Evidence } from './homeHero';
import { HOME_STALE_MS, homeAgeMs, splitActions } from './homeVerdict';

export type NowTone = 'bad' | 'warn' | 'go' | 'info';
/** 누르면 하는 일: 화면 열기(link) · 접힌 승인함 펼치기(approve) · 책상 결정 버튼(desk) · 봇에게 맡기기(live). */
export type NowCtaKind = 'link' | 'approve' | 'desk' | 'live';
export interface NowItem {
  id: string;
  tone: NowTone;
  /** 무엇을 할지 한 문장. */
  title: string;
  /** 근거 한 줄. */
  why: string;
  ev: Evidence;
  cta: { kind: NowCtaKind; label: string; href: string | null };
  /** 책상 결정이면 그 id(버튼은 화면이 TabChoice 로). */
  deskId?: string;
}
export interface NowTrigger {
  id: string;
  /** 무엇이 오면 움직이는지. */
  text: string;
  /** "11/15 13:00" · "시각 모름". */
  when: string;
  /** 시각을 아는 트리거의 그 시각(ms) — 정렬용. */
  at: number | null;
  ev: Evidence;
  href: string | null;
}
export interface NowPlan {
  /** 할 일 전부(순위대로). 헤드라인 숫자 = items.length — 주 행동 + 다음 + 나머지가 같은 집합. */
  items: NowItem[];
  primary: NowItem | null;
  /** 주 행동 다음 2~3개. */
  next: NowItem[];
  /** 위 넷에 못 든 할 일 수(할 일 전체 링크로). */
  rest: number;
  triggers: NowTrigger[];
}
/** 허브 승인함에서 넘겨받는 것(화면이 shortTitle 로 다듬은 제목). */
export interface NowApproval { id: string; title: string }

export const NEXT_MAX = 3;

const DAYS_RE = /(\d+)일 대기/;
/** 대시보드 제목 머리('승인 · ', '키 · ')를 뗀 문장. */
const bare = (t: string): string => t.replace(/^(승인|키|결정)\s*·\s*/, '').trim();
const waitDays = (a: NexusAction): number | null => { const m = DAYS_RE.exec(a.detail); return m ? Number(m[1]) : null; };

/** 정하실 일 한 건 → 할 일. 책상 결정은 그 자리 버튼, 나머지는 그 화면을 연다. */
function decideItem(a: NexusAction): NowItem {
  const desk = deskIdOfAction(a.id);
  const known = desk && DESK_CHOICES[desk] ? desk : undefined;
  const q = bare(a.title);
  const d = waitDays(a);
  const isKey = /^키\s*·/.test(a.title);
  const why = isKey
    ? [a.detail, '실전 자동 실행을 쓸 때만 필요 — 수동 매매만이면 안 함'].filter(Boolean).join(' · ')
    : [d !== null ? `${d}일째 답을 기다림` : a.detail, known ? '고르면 책상에 그대로 기록' : ''].filter(Boolean).join(' · ');
  return {
    id: a.id, tone: 'warn', ev: '확인',
    title: isKey ? `${q.replace(/^실전 준비 다음 단계:\s*/, '')} 할지 정하기` : `정하기: ${q}`,
    why: why || '대시보드 결정 대기',
    cta: known ? { kind: 'desk', label: '바로 고르기', href: a.href } : { kind: 'link', label: isKey ? '키 화면 열기' : '열어서 정하기', href: a.href },
    ...(known ? { deskId: known } : {}),
  };
}

const supplyPct = (a: NexusAction): number => { const n = a.nums.find((x) => /공급%/.test(x)); const m = n ? /([\d.]+)%/.exec(n) : null; return m ? Number(m[1]) : 0; };
const symOf = (a: NexusAction): string => /^(\S+)/.exec(a.title)?.[1] ?? a.title;

/** 팀·MM 지갑 → 거래소(크라임) 카드 묶음 한 줄 — 공급 대비 큰 순서. 판단은 크라임 화면에서, 주문은 안 나간다. */
function crimeItem(cards: NexusAction[]): NowItem | null {
  if (cards.length === 0) return null;
  const by = [...cards].sort((a, b) => supplyPct(b) - supplyPct(a));
  const top = by[0]!;
  const names = by.slice(0, 3).map(symOf).join(' · ') + (by.length > 3 ? ` 외 ${by.length - 3}` : '');
  const pct = supplyPct(top);
  return {
    id: 'crime_cex', tone: 'warn', ev: '추정',
    title: `팀·MM 지갑이 거래소로 보낸 코인 ${by.length}개 살펴보기`,
    why: `${names}${pct > 0 ? ` · 가장 큰 건 ${symOf(top)} 공급의 ${pct}%` : ''} · 지갑 주인은 추정, 주문은 안 나감`,
    cta: { kind: 'link', label: '이 코인 보기', href: top.href },
  };
}

/** 할 일 후보 전부(순위대로). */
export function nowItems(home: NexusHome, approvals: NowApproval[], now: number): NowItem[] {
  const out: NowItem[] = [];
  const age = homeAgeMs(home, now);
  if (home.head.kill === true) out.push({ id: 'kill', tone: 'bad', ev: '확인', title: 'KILL 스위치가 켜져 있다 — 엔진 자동 실행 멈춤', why: '엔진 상태 · 리스크·킬스위치', cta: { kind: 'link', label: '시스템에서 확인', href: '/sys' } });
  if (!home.panel) out.push({ id: 'engine', tone: 'bad', ev: '확인', title: '엔진이 응답하지 않는다', why: '엔진 상태 응답 없음 — 아래 엔진 숫자는 비어 있음', cta: { kind: 'link', label: '시스템에서 확인', href: '/sys' } });
  if (age !== null && age > HOME_STALE_MS) {
    out.push({ id: 'stale', tone: 'warn', ev: '확인', title: `대시보드 홈 계산이 ${kstDay(home.ts, now)} 에 멈췄다 (${ageOf(home.ts, now)})`, why: '시장 한 줄 · 할 일 · 지갑 흐름은 그때 값 — 엔진·검증 파일은 따로 읽어 최신', cta: { kind: 'link', label: '시스템에서 보기', href: '/sys' } });
  }
  const pass = home.funnel.pass ?? 0;
  if (pass > 0) out.push({ id: 'gap', tone: 'go', ev: '확인', title: `지금 실행 가능한 갭 ${pass}건 보기`, why: `국내갭 깔때기 통과 ${pass}${home.funnel.total != null ? `/${home.funnel.total}` : ''} — 수수료·깊이 뒤`, cta: { kind: 'link', label: '갭 보기', href: '/arb' } });
  if (approvals.length > 0) {
    out.push({
      id: 'approvals', tone: 'warn', ev: '확인',
      title: approvals.length === 1 ? `승인하기: ${approvals[0]!.title}` : `승인 요청 ${approvals.length}건 정하기`,
      why: approvals.length === 1 ? '봇이 이 승인을 기다림' : approvals.slice(0, 2).map((a) => a.title).join(' · ') + (approvals.length > 2 ? ` 외 ${approvals.length - 2}` : ''),
      cta: { kind: 'approve', label: '승인하기', href: null },
    });
  }
  const { decide, open } = splitActions(home.actions);
  // 오래 기다린 결정이 먼저, 키 결정(실전을 원할 때만 필요)은 뒤.
  const decideSorted = [...decide].sort((a, b) => Number(/^키\s*·/.test(a.title)) - Number(/^키\s*·/.test(b.title)) || (waitDays(b) ?? -1) - (waitDays(a) ?? -1));
  out.push(...decideSorted.map(decideItem));
  for (const r of home.look?.risks ?? []) if (r.level === 'bad') out.push({ id: `risk:${r.id}`, tone: 'bad', ev: '확인', title: r.text, why: r.cause, cta: { kind: 'link', label: '원인 보기', href: '/sys' } });
  const crime = crimeItem(open.filter((a) => a.source === 'crime_cex'));
  if (crime) out.push(crime);
  const live = home.look?.live;
  if (live?.next) {
    const failed = /불합격/.test(live.next.note ?? '');
    out.push({
      id: 'live-ready', tone: 'info', ev: '확인',
      title: `라이브 준비 다음: ${live.next.text}`,
      why: `준비 ${live.done}/${live.total}${failed ? ' · 지난 채점 불합격' : ''}${live.asof ? ` · ${live.asof.slice(5, 16).replace('-', '/')} 채점` : ''} — 실거래·키·입금은 안 함`,
      cta: { kind: 'live', label: '봇에게 맡기기', href: null },
    });
  }
  return out;
}

const WHEN_UNKNOWN = '시각 모름';
const NET_RE = /^순\s*([+-]?[\d,.]+)bp$/;
const MIN_RE = /순\s*([\d.]+)%/;

/** 할 일이 없어도(있어도) 다음에 움직일 것 — 실제 자료에서만. 시각 아는 것(가까운 순) → 모르는 것. */
export function nowTriggers(home: NexusHome, now: number): NowTrigger[] {
  const out: NowTrigger[] = [];
  const L = home.listing;
  for (const r of L.recent) {
    const t = ms(r.open_ts);
    if (t !== null && t > now) out.push({ id: `listing:${r.ex}:${r.sym}`, text: `${r.sym} 상장 개장 — 따리 모의 판이 열림`, when: kstDay(r.open_ts, now), at: t, ev: '확인', href: '/listing' });
  }
  const timed = out.length;
  if ((L.upcoming ?? 0) > timed) out.push({ id: 'listing:upcoming', text: `예정 상장 ${L.upcoming! - timed}건 개장`, when: WHEN_UNKNOWN, at: null, ev: '확인', href: '/listing' });
  else if (L.ok !== false && (L.upcoming ?? 0) === 0 && timed === 0) out.push({ id: 'listing:next', text: '새 상장 공지 — 오면 따리 모의 판이 열림', when: WHEN_UNKNOWN, at: null, ev: '확인', href: '/listing' });
  for (const a of home.actions) {
    if (a.source !== 'kr_gap' || /결정/.test(a.verdict)) continue;
    const net = a.nums.map((n) => NET_RE.exec(n)).find(Boolean);
    const min = MIN_RE.exec(a.action);
    const route = a.title.replace(/\s*·.*$/, '');
    out.push({ id: `gap:${a.id}`, text: `${route} 갭이 실행 기준${min ? `(순 ${min[1]}%)` : ''}을 넘으면${net ? ` — 지금 순 ${net[1]}bp` : ''}`, when: WHEN_UNKNOWN, at: null, ev: '확인', href: a.href });
  }
  const w = home.week;
  if (w) {
    const c = weekCounts(w);
    if (c.wait > 0) out.push({ id: 'score-wait', text: `검증된 신호 채점 대기 ${c.wait}건 — 결과가 나오면 7일 성적이 바뀜`, when: WHEN_UNKNOWN, at: null, ev: '확인', href: '/alerts' });
  }
  return out.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
}

export function nowPlan(home: NexusHome, approvals: NowApproval[], now: number): NowPlan {
  const items = nowItems(home, approvals, now);
  return { items, primary: items[0] ?? null, next: items.slice(1, 1 + NEXT_MAX), rest: Math.max(0, items.length - 1 - NEXT_MAX), triggers: nowTriggers(home, now) };
}

/** 대기 헤드라인: 「지금은 대기 — 다음 트리거: X (시각)」, 트리거가 없으면 계산 못 함. */
export const waitHeadline = (t: NowTrigger | undefined): string => (t ? `지금은 대기 — 다음 트리거: ${t.text.replace(/\s+—.*$/, '')} (${t.when})` : '지금은 대기 — 다음 트리거를 아직 계산하지 못함');

/* ───────── 숫자마다 '그래서' — 원인 한 줄 + 고칠 것 한 줄 ───────── */

export interface SoWhat { id: string; label: string; value: string; tone: 'pos' | 'neg' | ''; ev: Evidence; cause: string; fix: string; href: string }
const toneOf = (v: number | null | undefined): SoWhat['tone'] => (v == null ? '' : v > 0 ? 'pos' : v < 0 ? 'neg' : '');

export function soWhats(home: NexusHome, now: number): SoWhat[] {
  const out: SoWhat[] = [];
  const w = home.week ?? null;
  const dd = w?.ddari ?? null;
  const today = new Date(now + 9 * 3600_000).toISOString().slice(0, 10);
  if (dd) {
    const fixed = dd.fixed > 0;
    const old = dd.day < today;
    const up = home.listing.upcoming ?? 0;
    out.push({
      id: 'ddari', label: `따리 모의 손익 · ${md(dd.day)}`, value: usd(dd.usd), tone: toneOf(dd.usd), ev: fixed ? '추정' : '확인',
      cause: fixed ? `${dd.n}판 정산 · 원장 합 ${usd(dd.ledgerUsd)}은 ${dd.fixed}판이 안 판 코인을 값에 안 넣은 것 — 시가로 바로잡은 값` : `${dd.n}판 정산 · 원장 그대로`,
      fix: old ? `${md(dd.day)} 뒤로 정산된 판 없음 — 다음 판은 새 상장이 열려야 생김 (예정 ${up}건)` : `오늘 정산 ${dd.n}판 — 판별 내역은 모의 손익에서`,
      href: '/paper-pnl',
    });
  } else {
    out.push({ id: 'ddari', label: '따리 모의 손익', value: '미측정', tone: '', ev: '미확인', cause: '7일 안에 정산된 판 없음', fix: '새 상장이 열려야 판이 생김', href: '/paper-pnl' });
  }
  if (w && w.sig7 != null) {
    const c = weekCounts(w);
    const more = c.hit > c.miss;
    out.push({
      id: 'sig', label: '검증된 신호 7일', value: usd(w.sig7), tone: toneOf(w.sig7), ev: c.hit + c.miss > 0 ? '확인' : '미확인',
      cause: `진짜 ${c.hit} · 허수 ${c.miss} (신호마다 1천 달러 모의)${w.sig7 < 0 && more ? ' — 맞은 게 더 많은데 합은 손해: 틀린 판 손실이 더 큼' : w.sig7 < 0 ? ' — 틀린 게 더 많음' : ''}`,
      fix: w.sig7 < 0 ? '신호별 성적에서 손실이 큰 신호를 골라 기준을 다시 봐야 함' : '지금 기준 유지 — 성적표에서 신호별로 확인',
      href: '/alerts',
    });
  } else {
    out.push({ id: 'sig', label: '검증된 신호 7일', value: '미측정', tone: '', ev: '미확인', cause: '7일 채점 자료 없음', fix: '채점 원장이 비었는지 시스템에서 확인', href: '/alerts' });
  }
  const opp = home.look?.opp;
  const pass = home.funnel.pass ?? 0;
  if (opp) {
    out.push({
      id: 'opp', label: '돈 될 기회', value: opp.text, tone: '', ev: opp.level === 'go' ? '확인' : '미확인',
      // 깔때기 통과 수는 아래 '고칠 것' 줄이 말한다 — 같은 숫자 두 번 금지
      cause: opp.sub.replace(/\s*·\s*국내갭[^·]*$/, '') || opp.sub,
      fix: pass > 0 ? `국내갭 ${pass}건이 지금 통과 — 갭 화면에서 실행 여부 판단` : '지금 통과한 갭은 0 — 실행할 건 없고 신호는 모의로 계속 채점',
      href: '/arb',
    });
  } else {
    out.push({ id: 'opp', label: '돈 될 기회', value: '아직 연결 안 됨', tone: '', ev: '미확인', cause: '검증 파일을 못 읽음', fix: '시스템에서 검증 파일 상태 확인', href: '/sys' });
  }
  return out;
}
