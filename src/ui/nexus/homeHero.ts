/**
 * NEXUS 홈 첫 화면(오너 2026-11-11 "글자만 빽빽, 차트 없음, 이게 메인 맞아?")의 순수 계산 — 판정 옆 숫자 세 칸, 7일 차트, 거래소 유입 막대.
 * 화면(HomeHero.tsx)은 모양만. 확인 / 추정 / 미확인 은 여기서 정한다:
 *  - 확인: 채점이 끝난 신호, 정정 없이 정산된 모의 판, 체인에서 본 거래소 입금.
 *  - 추정: 시가로 바로잡은 모의 정산(안 판 잔량을 시가로 평가), 감시 지갑(KOL) 주인 추정.
 *  - 미확인: 채점 대기, 자료 없음.
 */
import type { NexusWalletRow, NexusWeek, NexusWeekDay } from '../../shared/hub-types';

export type Evidence = '확인' | '추정' | '미확인';
export const EV_CLS: Record<Evidence, string> = { 확인: 'ev-ok', 추정: 'ev-est', 미확인: 'ev-un' };

/** "11/10" — 차트 축과 칸 제목. */
export const md = (d: string): string => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 7일 합: 진짜 / 허수·애매 / 대기. */
export function weekCounts(w: NexusWeek): { hit: number; miss: number; wait: number } {
  return w.days.reduce((s, d) => ({ hit: s.hit + d.hit, miss: s.miss + d.miss, wait: s.wait + d.wait }), { hit: 0, miss: 0, wait: 0 });
}

/** 따리 마지막 정산 하루의 근거: 시가로 바로잡은 판이 하나라도 있으면 추정, 아니면 확인. */
export const ddariEvidence = (w: NexusWeek | null | undefined): Evidence => (!w?.ddari ? '미확인' : w.ddari.fixed > 0 ? '추정' : '확인');

/** 한 날의 모의 손익 두 줄(신호 1천 달러/카드, 따리) — 둘 다 없으면 null. */
export const dayPnl = (d: NexusWeekDay): number | null => (d.sigUsd === null && d.ddariUsd === null ? null : (d.sigUsd ?? 0) + (d.ddariUsd ?? 0));

export interface Inflow { sym: string; usd: number; n: number; venues: string[]; ev: Evidence; kinds: string[] }

/**
 * 거래소로 들어간 돈(지갑 흐름 12시간 피드)을 종목별로 합쳐 큰 순서 n개. 입금(deposit)은 체인에서 본 것이라 확인,
 * 감시 지갑(kol)·팀 지갑(team)은 지갑 주인을 추정한 것이라 추정 — 한 종목에 둘이 섞이면 추정(약한 쪽).
 */
export function inflowTop(feed: NexusWalletRow[], n = 6): { rows: Inflow[]; total: number; rest: number } {
  const by = new Map<string, Inflow>();
  for (const f of feed) {
    if (!f.sym || typeof f.usd !== 'number' || !Number.isFinite(f.usd) || f.usd <= 0) continue;
    const r = by.get(f.sym) ?? { sym: f.sym, usd: 0, n: 0, venues: [], ev: '확인' as Evidence, kinds: [] };
    r.usd += f.usd; r.n++;
    if (f.venue && !r.venues.includes(f.venue)) r.venues.push(f.venue);
    if (!r.kinds.includes(f.kind)) r.kinds.push(f.kind);
    if (f.kind !== 'deposit') r.ev = '추정';
    by.set(f.sym, r);
  }
  const all = [...by.values()].sort((a, b) => b.usd - a.usd);
  return { rows: all.slice(0, n), total: all.reduce((s, r) => s + r.usd, 0), rest: Math.max(0, all.length - n) };
}
