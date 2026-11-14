/** 홈 > 지금 맨 위 계산(homeNow) — 할 일 순서 · 헤드라인 숫자와 목록이 같은 집합 · 실제 자료로만 트리거 · 숫자마다 '그래서'. */
import { describe, expect, it } from 'vitest';
import type { NexusAction, NexusHome } from '../../shared/hub-types';
import { NEXT_MAX, nowPlan, nowTriggers, soWhats, waitHeadline } from './homeNow';

const T = Date.parse('2026-11-15T03:00:00Z'); // 12:00 KST
const iso = (minAgo: number) => new Date(T - minAgo * 60_000).toISOString();
const act = (o: Partial<NexusAction>): NexusAction => ({ id: 'x', kind: 'ops', source: 'ops', verdict: '', tone: 'warn', title: '', action: '', href: null, nums: [], detail: '', fold: null, ...o });

const desk = act({ id: 'ops:desk:kr_bottom_rule_fix', verdict: '결정 필요', title: "승인 · 덤핑·점화 채점기 통과 기준에 '비용 뒤 순수익>0'을 추가할까", href: '/?hub=nexus&nx=/desk', detail: '2026-09-29부터 47일 대기' });
const key = act({ id: 'ops:키:빗썸', verdict: '결정 필요', title: '키 · 실전 준비 다음 단계: 빗썸 키 점검', href: '/?hub=nexus&nx=/exec', detail: '거래 키 2/7 · 인증 2 · 거래가능 0' });
const crime = (sym: string, pct: number) => act({ id: `cex:${sym}`, kind: 'wallet', source: 'crime_cex', verdict: '숏 검토', title: `${sym} 팀·MM → CEX (insider)`, action: '페이퍼 발화 — /crime 에서 숏·헤지 판단. 주문 안 나감.', href: `/?hub=nexus&nx=/crime&sym=${sym}`, nums: ['누적$ 합계 $1', `공급% 최대 ${pct}%`, '건수 1'] });
const broken = act({ id: 'as:dex', source: 'alert_broken', verdict: '알람 깨짐', tone: 'bad', title: 'DEX 풀 철수', fold: 'fix' });
const watch = act({ id: 'krg:GAME2', kind: 'trade', source: 'kr_gap', verdict: '관찰', tone: 'info', title: 'GAME2 업비트 → 빗썸 · 재고형', action: '실행 기준(순 5%·깊이 $300·3회 연속) 미달 — 지켜만 본다', href: '/?hub=nexus&nx=/arb', nums: ['순 +81bp', '갭 5회 중앙 +123bp'] });

function home(over: Partial<NexusHome> = {}): NexusHome {
  return {
    ts: iso(1), late: false,
    head: { armed_n: 0, kill: false, gap_age_s: 6, failed_nexus: 1, failed_all: 3 },
    actions: [broken, crime('ELSA', 0.94), crime('ARIA', 5.17), crime('FET', 0.7), desk, key, watch],
    near: [], funnel: { total: 187, route: 80, ident: 10, depth: 5, net: 2, pass: 0 },
    listing: { ok: true, age_s: 10, n_seen: 366, upcoming: 0, pending: 0, recent: [{ ex: 'upbit', sym: 'SANC', kind: '신규상장', network: 'Solana', notice_ts: iso(3000), open_ts: iso(2900), hedge_perp: '없음', m10: 2, m30: 0 }] },
    look: {
      opp: { text: '검증된 신호 2개 — 단기 충격', sub: '지난 7일 21건 중 62% 맞음 · 1천 달러당 중앙 +$41.85 (모의) · 국내갭 지금 통과 0/187', level: 'go' },
      risks: [],
      live: { done: 11, total: 28, owner: 5, next: { group: '전략별 페이퍼 성적', text: 'T2 그림자 게이트 통과', note: '121/30 사이클 (불합격)' }, file: '~/wiki/goals/nexus-live-ready.md', asof: '2026-11-10 23:40' },
    },
    week: {
      days: [{ d: '2026-11-14', hit: 20, miss: 15, wait: 30, sigUsd: -60, ddariUsd: null, ddariN: 0, ddariFixed: 0 }, { d: '2026-11-15', hit: 7, miss: 8, wait: 7, sigUsd: -38.77, ddariUsd: null, ddariN: 0, ddariFixed: 0 }],
      families: ['단기 충격'], sig7: -98.77, ddari7: -130.9,
      ddari: { day: '2026-11-10', usd: -130.9, n: 3, ledgerUsd: -5089.2, fixed: 1, rule: null }, asof: '2026-11-15 11:59',
    },
    panel: { engineMode: '모의 실행' },
    ...over,
  } as NexusHome;
}

describe('nowPlan — 지금 할 일', () => {
  it('실데이터 모양: 오래 기다린 책상 결정이 1번, 다음은 키 결정 · 크라임 묶음 · 라이브 준비 — 고장 알람은 후보 아님', () => {
    const p = nowPlan(home(), [], T);
    expect(p.primary?.id).toBe('ops:desk:kr_bottom_rule_fix');
    expect(p.primary?.title).toBe("정하기: 덤핑·점화 채점기 통과 기준에 '비용 뒤 순수익>0'을 추가할까");
    expect(p.primary?.why).toContain('47일째 답을 기다림');
    expect(p.primary?.cta.kind).toBe('desk');
    expect(p.next.map((i) => i.id)).toEqual(['ops:키:빗썸', 'crime_cex', 'live-ready']);
    expect(p.items.some((i) => i.id === 'as:dex')).toBe(false);
  });

  it('헤드라인 숫자(items.length)는 주 행동 + 다음 + 나머지와 같은 집합 — 겹치거나 빠지는 것 없음', () => {
    const many = [desk, key, ...['A', 'B'].map((s, i) => act({ id: `d${s}`, verdict: '결정 필요', title: `결정 ${s}`, detail: `${i + 1}일 대기` }))];
    for (const h of [home(), home({ actions: [] , look: undefined }), home({ actions: many, head: { armed_n: 0, kill: true, gap_age_s: 1, failed_nexus: 0, failed_all: 0 } })]) {
      for (const ap of [[], [{ id: 'r1', title: '배포 승인' }], [{ id: 'r1', title: '배포 승인' }, { id: 'r2', title: '머지 승인' }]]) {
        const p = nowPlan(h, ap, T);
        const listed = [p.primary, ...p.next].filter(Boolean).map((i) => i!.id);
        expect(listed.length + p.rest).toBe(p.items.length);
        expect(new Set(listed).size).toBe(listed.length);
        expect(listed).toEqual(p.items.slice(0, listed.length).map((i) => i.id));
        expect(p.next.length).toBeLessThanOrEqual(NEXT_MAX);
      }
    }
  });

  it('순서: KILL → 엔진 응답 없음 → 홈 멈춤 → 통과한 갭 → 허브 승인 → 정하실 일', () => {
    const h = home({ head: { armed_n: 0, kill: true, gap_age_s: 1, failed_nexus: 0, failed_all: 0 }, panel: undefined, ts: iso(60), funnel: { total: 10, route: 1, ident: 1, depth: 1, net: 1, pass: 2 } });
    const p = nowPlan(h, [{ id: 'r1', title: '배포 승인' }], T);
    expect(p.items.slice(0, 6).map((i) => i.id)).toEqual(['kill', 'engine', 'stale', 'gap', 'approvals', 'ops:desk:kr_bottom_rule_fix']);
    expect(p.items[0]!.tone).toBe('bad');
    expect(p.items.find((i) => i.id === 'approvals')!.title).toBe('승인하기: 배포 승인');
    expect(p.items.find((i) => i.id === 'gap')!.cta.href).toBe('/arb');
  });

  it('크라임 묶음: 공급 대비 큰 순서, 이 코인 보기 = 가장 큰 것, 근거는 추정 — 숏이라고 말하지 않는다', () => {
    const c = nowPlan(home(), [], T).items.find((i) => i.id === 'crime_cex')!;
    expect(c.title).toBe('팀·MM 지갑이 거래소로 보낸 코인 3개 살펴보기');
    expect(c.why).toMatch(/^ARIA · ELSA · FET · 가장 큰 건 ARIA 공급의 5.17%/);
    expect(c.cta).toEqual({ kind: 'link', label: '이 코인 보기', href: '/?hub=nexus&nx=/crime&sym=ARIA' });
    expect(c.ev).toBe('추정');
    expect(`${c.title} ${c.why}`).not.toMatch(/숏/);
  });
});

describe('nowTriggers — 다음 트리거는 실제 자료에서만', () => {
  it('지난 상장은 빼고, 예정이 없으면 "새 상장 공지 (시각 모름)", 관찰 경로는 실행 기준과 지금 값, 채점 대기 건수', () => {
    const t = nowTriggers(home(), T);
    expect(t.map((x) => x.id)).toEqual(['listing:next', 'gap:krg:GAME2', 'score-wait']);
    expect(t.every((x) => x.when === '시각 모름' && x.at === null)).toBe(true);
    expect(t[1]!.text).toBe('GAME2 업비트 → 빗썸 갭이 실행 기준(순 5%)을 넘으면 — 지금 순 +81bp');
    expect(t[2]!.text).toContain('채점 대기 37건');
  });

  it('개장 시각을 아는 상장이 맨 앞(확인), 시각 없는 예정은 그 수만큼', () => {
    const h = home();
    const t = nowTriggers(home({ listing: { ...h.listing, upcoming: 2, recent: [{ ...h.listing.recent[0]!, sym: 'NEW', open_ts: iso(-90) }] } }), T);
    expect(t[0]).toMatchObject({ id: 'listing:upbit:NEW', when: '13:30', ev: '확인' });
    expect(t[1]).toMatchObject({ id: 'listing:upcoming', text: '예정 상장 1건 개장', when: '시각 모름' });
    expect(waitHeadline(t[0])).toBe('지금은 대기 — 다음 트리거: NEW 상장 개장 (13:30)');
  });

  it('자료가 없으면 빈 목록 → "다음 트리거를 아직 계산하지 못함"', () => {
    const h = home({ actions: [], week: null, listing: { ...home().listing, ok: false, recent: [] } });
    expect(nowTriggers(h, T)).toEqual([]);
    expect(waitHeadline(undefined)).toBe('지금은 대기 — 다음 트리거를 아직 계산하지 못함');
  });
});

describe('soWhats — 숫자마다 원인 한 줄 + 그래서 한 줄', () => {
  it('따리: 시가로 바로잡은 판이 있으면 추정 + 원장 값, 지난 날이면 "그 뒤로 정산 없음 — 새 상장이 열려야"', () => {
    const [dd, sig, opp] = soWhats(home(), T);
    expect(dd).toMatchObject({ label: '따리 모의 손익 · 11/10', value: '−$131', ev: '추정', tone: 'neg' });
    expect(dd!.cause).toBe('3판 정산 · 원장 합 −$5.1K은 1판이 안 판 코인을 값에 안 넣은 것 — 시가로 바로잡은 값');
    expect(dd!.fix).toBe('11/10 뒤로 정산된 판 없음 — 다음 판은 새 상장이 열려야 생김 (예정 0건)');
    expect(sig!.cause).toContain('맞은 게 더 많은데 합은 손해');
    expect(sig!.fix).toContain('손실이 큰 신호');
    expect(opp!.cause).not.toContain('0/187');
    expect(opp!.fix).toContain('지금 통과한 갭은 0');
  });

  it('자료가 없으면 미측정 · 아직 연결 안 됨 — 0 이나 가짜 값으로 채우지 않는다', () => {
    const [dd, sig, opp] = soWhats(home({ week: null, look: undefined }), T);
    expect(dd!.value).toBe('미측정');
    expect(sig!.value).toBe('미측정');
    expect(opp!.value).toBe('아직 연결 안 됨');
  });
});
