/**
 * NEXUS 홈 '오늘 볼 것 3개' (오너 2026-11-10 "그래서 넥서스에서 뭘 보라는건데"): 돈 될 기회 · 위험 알림 · 라이브 준비.
 * Pure over what the collector already read (`home`) plus three small read-only files the caller passes in:
 * the Binance ban marker smallcap_collect writes on HTTP 418/429, the 라이브 준비 checklist, and nothing else.
 * Every risk says its cause in plain words and where the evidence is — the UI adds 원인 보기 · 수리 맡기기.
 */
import type { NexusHome, NexusLook, NexusRisk } from '../../shared/hub-types';
import { parseLaunch } from '../../shared/launch-checklist';
import { isObj, num, scrub } from './shared';

/** A data source older than this is called 낡음 on the home (the collectors cycle in minutes). */
export const LOOK_STALE_MS = 60 * 60_000;

const usd = (v: number): string => `${v < 0 ? '−' : ''}$${Math.round(Math.abs(v)).toLocaleString('en-US')}`;
const hhmm = (iso: string): string => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(11, 16);
const hoursAgo = (iso: string, now: number): string => {
  const h = (now - Date.parse(iso)) / 3600_000;
  return h >= 48 ? `${Math.round(h / 24)}일` : h >= 1 ? `${Math.round(h)}시간` : `${Math.max(1, Math.round(h * 60))}분`;
};

/** The ban marker ({code, host, until}) while it still holds; else null. */
export function banOf(raw: unknown, now: number): { code: number; host: string; until: string } | null {
  if (!isObj(raw)) return null;
  const until = num(raw.until);
  if (until === null || until * 1000 <= now) return null;
  return { code: num(raw.code) ?? 418, host: scrub(raw.host, 60) || 'fapi.binance.com', until: new Date(until * 1000).toISOString() };
}

export function nexusLook(home: NexusHome, o: { now: number; ban: unknown; checklist: string | null; checklistFile: string }): NexusLook {
  const { now } = o;
  const p = home.panel;

  // 1. 돈 될 기회 — 검증된 신호(지난 성적)와 지금 국내갭 깔때기를 다른 말로.
  const opps = [...(p?.opps ?? [])].sort((a, b) => (b.med_usd_1k ?? -1e9) - (a.med_usd_1k ?? -1e9));
  const best = opps[0];
  const pass = home.funnel.pass;
  const funnel = pass === null ? '국내갭 깔때기 미측정' : `국내갭 지금 통과 ${pass}${home.funnel.total !== null ? `/${home.funnel.total}` : ''}`;
  const opp: NexusLook['opp'] = best
    ? {
        text: `검증된 신호 ${opps.length}개 — ${best.name}`,
        sub: [
          best.hit_pct !== null ? `지난 7일 ${best.n ?? '?'}건 중 ${Math.round(best.hit_pct)}% 맞음` : null,
          best.med_usd_1k !== null ? `1천 달러당 중앙 ${best.med_usd_1k >= 0 ? '+' : '−'}$${Math.abs(best.med_usd_1k).toFixed(2)} (모의)` : null,
          funnel,
        ].filter(Boolean).join(' · '),
        level: (best.med_usd_1k ?? 0) > 0 ? 'go' : 'info',
      }
    : { text: '검증된 신호 없음', sub: funnel, level: 'info' };

  // 2. 위험 알림 — 원인과 근거가 있는 것만, 같은 일을 두 줄로 쓰지 않는다.
  const risks: NexusRisk[] = [];
  const ban = banOf(o.ban, now);
  if (ban) {
    risks.push({
      id: 'nexus:binance-ban', level: 'bad',
      text: `바이낸스 시세 잠시 쉼 — ${hhmm(ban.until)}에 다시 받아요`,
      cause: `바이낸스 선물이 이 서버 IP를 잠시 막았어요. 서버의 수집기 여러 개가 ${ban.host} 를 너무 자주 불러 HTTP ${ban.code}(IP 차단)를 받았어요. 차단 중에 계속 부르면 차단이 길어져요. 소형주 수집기는 이제 차단이 풀릴 때까지 쉬지만, 다른 수집기는 아직 계속 불러요.`,
      source: '~/.local/state/smallcap_watch/ban.json', at: null,
    });
  }
  const board = p?.asof?.board ?? p?.asof?.small ?? null;
  if (board && now - Date.parse(board) > LOOK_STALE_MS) {
    risks.push({
      id: 'nexus:board-stale', level: 'warn',
      text: `신호판·소형주 자료 ${hoursAgo(board, now)} 낡음 (마지막 ${hhmm(board)})`,
      cause: ban ? '소형주 수집기가 바이낸스 차단으로 멈춰서 신호판이 그 시각에 멈춰 있어요. 차단이 풀리면 다시 채워져요.' : '소형주 수집기(smallcap-collect)가 새 판을 쓰지 않고 있어요.',
      source: '~/.local/state/smallcap_watch/top.json', at: board,
    });
  }
  // 유닛 고장·깨진 알람은 여기 넣지 않는다 — 서버 잡/점검 실패는 홈에 펼치지 않는다(2026-11-10 오너 원칙, homeVerdict.ts). 홈에는 '시스템 탭' 한 줄만.
  const s = home.summary;
  if (s?.ddari_note && s.ddari_ledger_usd !== null && s.ddari_ledger_usd !== undefined) {
    risks.push({
      id: 'nexus:ddari-settle', level: 'warn',
      // 원장 숫자(낡은 0원 정산 합)는 홈에 다시 띄우지 않는다(2026-11-11 오너) — 시가로 바로잡은 값만.
      text: `따리 모의 손익은 시가로 바로잡은 값 ${usd(s.ddari_realized_usd ?? 0)}`,
      cause: `${s.ddari_note}. 원장은 그대로 두고 화면 숫자만 시가로 바로잡아요(listing_hedged plays_correction).`,
      source: '~/.local/state/listing_hedged.db (읽기만)', at: null,
    });
  }

  // 3. 라이브 준비 — 체크리스트 그대로 센다(오너 전용 구역은 따로).
  let live: NexusLook['live'] = null;
  if (o.checklist !== null) {
    const c = parseLaunch(o.checklist);
    const asof = /채점:\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2})/.exec(o.checklist)?.[1] ?? null;
    const owner = c.items.filter((i) => !i.done && /오너/.test(i.group)).length;
    const next = c.items.find((i) => !i.done && !/오너/.test(i.group)) ?? null;
    live = c.total ? { done: c.done, total: c.total, owner, next: next ? { group: next.group, text: next.text, note: next.note } : null, file: o.checklistFile, asof } : null;
  }
  return { opp, risks, live };
}
