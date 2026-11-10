import { describe, expect, it } from 'vitest';
import type { NexusHome } from '../../shared/hub-types';
import { banOf, nexusLook } from './nexusLook';

const NOW = Date.parse('2026-11-10T14:40:00Z'); // 23:40 KST
const base = (over: Partial<NexusHome> = {}): NexusHome => ({
  ts: null, late: false, head: { armed_n: 0, kill: false, gap_age_s: 6, failed_nexus: 5, failed_all: 18 },
  actions: [
    { id: 'u1', kind: 'ops', source: 'ops', verdict: '고장', tone: 'bad', title: '고장 · smallcap-universe.service 실패', action: '', href: '/sys', nums: [], detail: '소형캡 유니버스', fold: 'fix' },
    { id: 'b1', kind: 'ops', source: 'alert_broken', verdict: '고장', tone: 'bad', title: '팀 지갑→CEX(보유 코인) — 7일 진짜 4/13', action: '', href: null, nums: [], detail: '방향 틀림', fold: 'fix' },
  ],
  near: [], funnel: { total: 232, route: null, ident: null, depth: null, net: null, pass: 0 }, best_24h: null, ops: [],
  kr: { ok: true, age_s: 1, fresh: true, min_net: 5, best_net: 0.19, best_sym: 'SLX' },
  listing: { ok: true, age_s: 1, n_seen: 1, upcoming: 0, pending: 0, recent: [] },
  market: { btc: { v: null, px: null }, alt: { v: null, n: null }, kimp: { v: null, n: null }, pulse_age_s: null, blocked: null },
  peg: { bank: null, upbit_usdt: null, age_s: null, tprem: null }, halts: [],
  flows: { ok: true, kol_ok: true, kol_age_s: 1, persons24: 0, usd24: 0, feed: [], coins: [], deposits_hidden_n: null, deposits_min_usd: null },
  score: { ok: true, age_s: 1, rows: [] }, today: { real: [], armed_n: 0, day_start: null },
  band: { t0: null, t1: null, now: null, bin_s: null, bins: [], bins_age_s: null }, tabs: [],
  summary: { listings: 0, ddari_pnl_usd: -110.05, ddari_realized_usd: -110.05, ddari_unrealized_usd: null, ddari_label: '실현 $-110.1 (시가 보정)', ddari_ledger_usd: -5089.23, ddari_note: 'bithumb HYPE 안 판 66.4개를 원장이 0원으로 침(시가 $4979)', alerts_important: 0, system_issues: 5 },
  activity: [],
  panel: {
    engineMode: '모의 실행', engineNote: '돌아가고 있음', scanNote: '', crimeDriving: [], crimeWaiting: [], signalFirst: [], small: [],
    asof: { signalFirst: '2026-11-10T14:30:00.000Z', board: '2026-11-10T09:16:33.000Z', small: '2026-11-10T09:16:33.000Z', book: '2026-11-06T08:34:00.000Z' },
    opps: [{ name: '급락 감시', hit_pct: 59.1, med_usd_1k: 9.96, n: 22, verdict: '검증됨' }], oppsAsof: '2026-11-10 23:10', lab: [], labN: 0, strategies: [],
  },
  ...over,
});
const CHECK = `채점: 2026-11-10 23:40 KST
## 한도
- [x] 삼중 잠금 — ok
- [ ] 첫 라이브 설정 파일 — 초안
## 오너 전용
- [ ] 거래 키 입력 (오너)
`;

describe('nexusLook — 오늘 볼 것 3개', () => {
  it('기회: 검증된 신호(지난 성적)와 국내갭 지금 통과를 한 줄에 다른 말로', () => {
    const l = nexusLook(base(), { now: NOW, ban: null, checklist: null, checklistFile: 'f' });
    expect(l.opp.text).toBe('검증된 신호 1개 — 급락 감시');
    expect(l.opp.sub).toContain('지난 7일 22건 중 59% 맞음');
    expect(l.opp.sub).toContain('+$9.96');
    expect(l.opp.sub).toContain('국내갭 지금 통과 0/232');
    expect(l.opp.level).toBe('go');
  });

  it('위험: 바이낸스 차단 · 신호판 낡음 · 따리 정산 오류 — 원인과 근거가 붙고, 유닛 고장·깨진 알람은 넣지 않는다(시스템 탭 몫)', () => {
    const ban = { code: 418, host: 'fapi.binance.com', until: NOW / 1000 + 3600 };
    const l = nexusLook(base(), { now: NOW, ban, checklist: null, checklistFile: 'f' });
    expect(l.risks.map((r) => r.id)).toEqual(['nexus:binance-ban', 'nexus:board-stale', 'nexus:ddari-settle']);
    expect(l.risks[0]!.text).toContain('00:40에 다시');
    expect(l.risks[0]!.text).not.toMatch(/IP 차단/);
    expect(l.risks[0]!.cause).toContain('IP');
    expect(l.risks[1]!.text).toContain('5시간 낡음 (마지막 18:16)');
    expect(l.risks[1]!.cause).toContain('바이낸스 차단');
    expect(l.risks[2]!.text).toContain('시가로 바로잡은 값 −$110');
    expect(JSON.stringify(l.risks[2])).not.toContain('5,089');
    expect(l.risks.every((r) => r.cause && r.source)).toBe(true);
    expect(JSON.stringify(l.risks)).not.toMatch(/smallcap-universe|7일 진짜/);
  });

  it('차단이 끝났거나 표식이 없으면 차단 알림은 없다', () => {
    expect(banOf({ code: 418, until: NOW / 1000 - 1 }, NOW)).toBeNull();
    expect(banOf(null, NOW)).toBeNull();
    const fresh = base({ panel: { ...base().panel!, asof: { signalFirst: null, board: new Date(NOW - 60_000).toISOString(), small: null, book: null } }, summary: { ...base().summary, ddari_note: null } });
    expect(nexusLook(fresh, { now: NOW, ban: null, checklist: null, checklistFile: 'f' }).risks).toEqual([]);
  });

  it('라이브 준비: 체크리스트를 그대로 세고, 다음 항목은 오너 전용 구역을 건너뛴다', () => {
    const l = nexusLook(base(), { now: NOW, ban: null, checklist: CHECK, checklistFile: '~/wiki/goals/nexus-live-ready.md' });
    expect(l.live).toEqual({ done: 1, total: 3, owner: 1, next: { group: '한도', text: '첫 라이브 설정 파일', note: '초안' }, file: '~/wiki/goals/nexus-live-ready.md', asof: '2026-11-10 23:40' });
    expect(nexusLook(base(), { now: NOW, ban: null, checklist: null, checklistFile: 'f' }).live).toBeNull();
  });
});
