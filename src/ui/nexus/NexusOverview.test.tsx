// @vitest-environment jsdom
/** 홈 > 지금 요약(NexusOverview) — 908fad9 NexusHome.test 의 이식. 링크는 네이티브(`/?hub=nexus&nx=…`), 멈춤·낡음·검증 0건 문구 그대로. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { HubMode, NexusHome } from '../../shared/hub-types';
import { CtlProvider, type CtlContext } from '../hub/controls/context';
import type { CtlApi } from '../hub/controls/api';
import { NexusOverview, ageOf, dashPath, kstDay, secAgo, usd } from './NexusOverview';

const T = Date.parse('2026-10-30T13:00:00Z'); // 22:00 KST
const iso = (minAgo: number) => new Date(T - minAgo * 60_000).toISOString();

function home(over: Partial<NexusHome> = {}): NexusHome {
  return {
    ts: iso(0.5), late: false,
    head: { armed_n: 0, kill: false, gap_age_s: 6, failed_nexus: 4, failed_all: 14 },
    actions: [
      { id: 'a1', kind: 'gap', source: 'kr_gap', verdict: '근접', tone: 'warn', title: 'WIF 업비트→빗썸', action: '문턱 아래 — 보기만', href: '/arb', nums: ['+14bp', '깊이 $3K'], detail: '', fold: null },
      { id: 'a2', kind: 'ops', source: 'alert_broken', verdict: '고장', tone: 'bad', title: 'NEXUS 유닛 실패 4', action: '/sys 에서 확인', href: '/?hub=nexus&nx=%2Fsys', nums: [], detail: 'nexus-kol.service', fold: 'fix' },
    ],
    near: [],
    funnel: { total: 183, route: 83, ident: 14, depth: 11, net: 75, pass: 0 },
    best_24h: 'BOB 빗썸→게이트 +863bp · 10-30 20:43',
    ops: [{ tone: 'warn', cat: '수집', title: 'KOL 수집 느림', detail: '88초', ts: iso(3), href: '/sys' }],
    kr: { ok: true, age_s: 12, fresh: true, min_net: 5, best_net: 0.14, best_sym: 'WIF' },
    listing: { ok: true, age_s: 40, n_seen: 334, upcoming: 1, pending: 0, recent: [{ ex: 'upbit', sym: 'ABC', kind: 'KRW', network: 'SOL', notice_ts: iso(120), open_ts: iso(-60), hedge_perp: 'binance', m10: null, m30: null }] },
    market: { btc: { v: -5.0, px: 77253 }, alt: { v: -6.5, n: 679 }, kimp: { v: 0.051, n: 164 }, pulse_age_s: 20, blocked: null, blocked_n: { upbit: 42, bithumb: 57 } },
    peg: { bank: 1355.4, upbit_usdt: 1365, age_s: 39, tprem: 0.52 },
    halts: [],
    flows: { ok: true, kol_ok: true, kol_age_s: 88, persons24: 47, usd24: 1_234_000, feed: [{ t: iso(10), kind: 'kol', who: '감시 지갑 A', sym: 'ETH', usd: 125_000, venue: 'upbit', kr: true }], coins: [{ sym: 'ETH', persons: 3, usd: 300_000 }], deposits_hidden_n: 2, deposits_min_usd: 50_000 },
    score: { ok: true, age_s: 811, rows: [{ sig: 'kr_gap', name: '국내↔국내 갭(kr_gap)', hit: 3, scored: 10, hit_pct: 30, med_usd_1k: -0.4, verdict: '허수', policy: 'ledger_only' }] },
    today: { real: [], armed_n: 0, day_start: iso(600) },
    band: { t0: iso(720), t1: iso(0), now: iso(0), bin_s: 600, bins: [{ t: iso(600), max: 0.4, sym: 'WIF', buy: 'upbit', sell: 'bithumb' }], bins_age_s: 30 },
    tabs: [{ label: '지금', href: '/?hub=nexus&nx=/' }],
    summary: { listings: 2, ddari_pnl_usd: 0, ddari_realized_usd: 0, ddari_unrealized_usd: null, ddari_label: '실현 $+0.0 · 미실현 $0.0', alerts_important: 14, system_issues: 4 },
    activity: [{ ts: iso(30), cat: 'team', tone: 'warn', venue: '빗썸', coin: 'GSTOCK', title: '팀 지갑 → 거래소', summary: '$42K', href: '/coins/team', confirmed: false }, { ts: iso(40), cat: 'ops', tone: 'bad', venue: '', coin: '', title: '유닛 실패 nexus-kol', summary: '', href: null }],
    panel: {
      engineMode: '모의 실행', engineNote: '돌아가고 있음', scanNote: '스캔 7초마다', crimeDriving: [{ sym: 'GSTOCK', px: 0.0421, ret1h: 1.2, ret24h: 18.4, stage: '운전 중', target1: 0.05, target2: null, invalid: 0.038, why: '거래량 3배' }],
      crimeWaiting: [], signalFirst: [{ sym: 'ABC', label: '우리가 먼저', ret1h: 0.4, ret24h: 2, why: '' }], small: [], opps: [], oppsAsof: '2026-10-29 21:40', lab: [], labN: 152,
      strategies: [{ id: 's1', name: '국내갭', running: true, lastAgo: '7초 전', staleLook: false, signals: 12, execs: 0 }, { id: 's2', name: '상장따리', running: false, lastAgo: '', staleLook: false, signals: 0, execs: 0 }],
    },
    ...over,
  };
}

function mode(nexus: NexusHome | undefined = home(), over: Partial<HubMode> = {}): HubMode {
  return {
    id: 'nexus', name: 'NEXUS', state: 'warn', lastActivity: iso(0.5), metrics: {}, links: [], sources: [{ name: 'engine', ok: true, ms: 23 }], tag: null,
    alerts: [{ level: 'warn', text: 'NEXUS 유닛 실패 4 (전체 14)', at: iso(2), hint: '/sys 에서 어떤 유닛인지 확인' }],
    page: {
      headline: '모의 실행 · 전략 29개 중 실행 1', decision: '고장 유닛 4개부터 본다',
      kpis: [{ label: '할 일', value: '2', status: 'warn', hint: '고장·알람 1' }, { label: '국내갭 최고', value: '+14', unit: 'bp', status: 'ok' }],
      sections: [
        { kind: 'table', title: '전략', columns: ['이름', '상태'], rows: [['국내갭', '실행'], ['상장따리', '중지']] },
        { kind: 'kv', title: '리스크·킬스위치', rows: [['KILL', '꺼짐'], ['무장', '0']] },
      ],
    },
    nexus,
    ...over,
  } as HubMode;
}

afterEach(cleanup);

describe('NexusOverview — 홈 > 지금 요약', () => {
  it('지금 볼 것 · KPI · 바로가기 · 주의 가 nxo- 이름으로 먼저 오고, 그 다음 시장 → 오늘 요약 → 코인 관측 → …', () => {
    render(<NexusOverview mode={mode()} now={T} />);
    expect(screen.getByTestId('nx-ov-lead').textContent).toContain('모의 실행 · 전략 29개 중 실행 1');
    expect(screen.getByTestId('nx-ov-lead').textContent).toContain('다음 결정');
    // '할 일' 칸은 승인 한 줄과 겹쳐 홈에서 뺐다(2026-11-11); 고장 주의는 시스템 탭의 접힌 '자기수리 · 루프'로
    expect(screen.getByTestId('nx-ov-kpis').querySelectorAll('.nxo-kpi').length).toBe(1);
    expect(screen.queryByTestId('nx-ov-att')).toBeNull();
    const order = Array.from(document.querySelectorAll('[data-testid^="nx-"]')).map((e) => e.getAttribute('data-testid'));
    const idx = (t: string) => order.indexOf(t);
    expect(idx('nx-ov-lead')).toBeLessThan(idx('nx-approve'));
    expect(idx('nx-approve')).toBeLessThan(idx('nx-charts'));
    expect(idx('nx-charts')).toBeLessThan(idx('nx-ov-kpis'));
    expect(idx('nx-ov-lead')).toBeLessThan(idx('nx-fresh'));
    expect(idx('nx-market')).toBeLessThan(idx('nx-summary'));
    expect(idx('nx-summary')).toBeLessThan(idx('nx-coins'));
    // 바로가기(코인 작업대 먼저)는 KPI 바로 아래로 올라왔다 — 아래에 또 두지 않는다
    expect(idx('nx-ov-kpis')).toBeLessThan(idx('nx-links'));
    expect(screen.getAllByTestId('nx-links')).toHaveLength(1);
    expect(screen.getByTestId('nx-links').querySelector('a')?.getAttribute('data-nx-href')).toBe('/coins');
    expect(idx('nx-activity')).toBeLessThan(idx('nx-ov-sec-table'));
    // 허브 공용 클래스(.sec/.kpi/.lead/.att)는 대시보드 CSS 와 충돌하므로 여기 없다
    expect(document.querySelector('.nx-ov .sec, .nx-ov .kpi, .nx-ov .lead, .nx-ov .att')).toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('코인 관측: 크라임 추정·우리 신호·소형주를 한 섹션에 한 코인 한 줄로 — 따로 된 크라임/소형주 없음, 버튼은 필터뿐, 말은 "추정 (입증 아님)"', () => {
    const h = home();
    h.panel = {
      ...h.panel!,
      crimeDriving: [{ sym: 'BIRB', px: 0.11, ret1h: 0.8, ret24h: 28.7, stage: '⑤조정', target1: 0.12, target2: 0.20, invalid: 0.06, why: '하루 +28.8%' }],
      crimeWaiting: [{ sym: 'MPLX', px: 1, ret1h: null, ret24h: 0.5, stage: '대기', target1: null, target2: null, invalid: null, why: '아직 대기' }],
      signalFirst: [{ sym: 'GWEI', label: '활동증가', ret1h: 0.1, ret24h: -3, why: '' }],
      small: [{ sym: 'UAI', stage: '매매 금지', card: '가격 급등', ret1h: 23.3, ret24h: 104 }],
    };
    render(<NexusOverview mode={mode(h)} now={T} />);
    const coins = screen.getByTestId('nx-coins');
    for (const w of ['BIRB', '⑤조정', 'GWEI', 'UAI', '매매 금지', '입증 아님', 'FDV']) expect(coins.textContent).toContain(w);
    expect(coins.textContent).not.toMatch(/입증됨|크라임 확정|검증됨/); // never "crime proven"; FDV is named only to say it is NOT shown
    expect(screen.queryByTestId('nx-crime')).toBeNull();
    expect(screen.queryByTestId('nx-small')).toBeNull();
    // default filter 활성 hides the 대기 row; 전체 shows it. The filters are the only buttons in the section.
    expect(coins.textContent).not.toContain('MPLX');
    expect(coins.querySelectorAll('button').length).toBe(7);
    fireEvent.click(screen.getByTestId('nx-cv-f-all'));
    expect(screen.getByTestId('nx-coins').textContent).toContain('MPLX');
    expect(screen.getByTestId('nx-cv-MPLX').textContent).toContain('대기');
    // 크라임 전체 / 소형주 전체: native links inside the hub, never the :3005 host or a new tab
    const ext = Array.from(coins.querySelectorAll('.nxo-sh a.nx-ext'));
    expect(ext[0]!.getAttribute('data-nx-href')).toBe('/crime');
    expect(ext[0]!.getAttribute('target')).toBeNull();
    expect(ext[1]!.getAttribute('data-nx-href')).toBe('/smallcap');
  });

  it('시장 한 줄: 값·단위·출처, 24h 최고는 "원시 갭 · 검증 아님"', () => {
    render(<NexusOverview mode={mode()} now={T} />);
    const m = screen.getByTestId('nx-market').textContent!;
    expect(m).toContain('BTC$77,253');
    expect(m).toContain('−5.0% 24h');
    expect(m).toContain('알트 679종');
    expect(m).toContain('테더김프');
    expect(m).toContain('막힘업비트 42 · 빗썸 57');
    expect(m).toContain('원시 갭 · 검증 아님');
    expect(m).toContain('WIF');
  });

  it('멈춤·낡음 표시는 지우지 않는다(펄스 >300s, 페그 >300s, 국내갭 fresh=false, KOL >900s)', () => {
    const h = home();
    h.market.pulse_age_s = 900; h.peg.age_s = 1200; h.kr.fresh = false; h.kr.age_s = 1800; h.flows.kol_age_s = 2000;
    render(<NexusOverview mode={mode(h)} now={T} />);
    const m = screen.getByTestId('nx-market').textContent!;
    expect(m).toContain('멈춤 15분 전');
    expect(m).toContain('멈춤 20분 전');
    expect(m).toContain('자료 낡음 30분 전');
    expect(screen.getByTestId('nx-flows').textContent).toContain('KOL 멈춤 33분 전');
  });

  it('검증된 신호: 검증 파일 0건 + 깔때기 통과 0 → "검증된 신호 없음" 과 경고, 초록 수익 주장 없음; 요약 칸은 원시/검증 을 가른다', () => {
    render(<NexusOverview mode={mode()} now={T} />);
    const o = screen.getByTestId('nx-opps').textContent!;
    expect(o).toContain('검증된 신호 없음');
    expect(o).toContain('국내갭 깔때기를 지금 통과한 건 0');
    expect(o).toContain('2026-10-29 21:40 채점');
    expect(o).not.toContain('갭 기회'); // 검증된 가족은 갭만이 아니다(급락 감시 등) — '갭 기회'라 부르지 않는다
    const s = screen.getByTestId('nx-summary').textContent!;
    expect(s).toContain('검증된 신호0개');
    expect(s).toContain('국내갭 지금 통과 0');
    expect(s).toContain('원시 신호 · 검증 아님');
    expect(s).toContain('오늘 00:00부터 · 모의 · 실거래 없음');
    expect(screen.getByTestId('nx-band').textContent).toContain("오늘 '진짜'로 채점된 따리 없음");
    expect(screen.getByTestId('nx-todo').textContent).toContain('통과 0 — 지금 실행 가능한 갭은 없다');
  });

  it('성적표 판정: 허수 → 빨강 클래스, 된다 → 초록 클래스', () => {
    const h = home();
    h.score.rows.push({ sig: 'listing', name: '상장(listing)', hit: 8, scored: 10, hit_pct: 80, med_usd_1k: 2.1, verdict: '된다', policy: 'alert' });
    render(<NexusOverview mode={mode(h)} now={T} />);
    const tds = Array.from(screen.getByTestId('nx-score').querySelectorAll('td'));
    expect(tds.find((t) => t.textContent === '허수')?.className).toBe('nxo-bad');
    expect(tds.find((t) => t.textContent === '된다')?.className).toBe('nxo-ok');
  });

  it('링크는 전부 허브 안(네이티브) — /?hub=nexus&nx=…, 바깥 origin·:3005·새 탭 없음; 서버 href 도 대시보드 길로 통일', () => {
    render(<NexusOverview mode={mode()} now={T} />);
    const links = Array.from(document.querySelectorAll('a[href]')) as HTMLAnchorElement[];
    expect(links.length).toBeGreaterThan(8);
    for (const a of links) {
      const href = a.getAttribute('href')!;
      if (href.startsWith('/?hub=trading#entry=')) continue; // 타점(트레이딩룸) 링크 — 허브 안 다른 모드, 종목만 싣는다
      expect(href.startsWith('/?')).toBe(true);
      expect(href).toContain('nx=');
      expect(href).not.toContain('3005');
      expect(a.getAttribute('target')).toBeNull();
    }
    expect(links.find((a) => a.textContent?.startsWith('크라임 전체'))?.getAttribute('data-nx-href')).toBe('/crime');
    expect(links.find((a) => a.textContent?.startsWith('크라임 페이지'))?.getAttribute('data-nx-href')).toBe('/crime?sym=GSTOCK');
    expect(dashPath('/?hub=nexus&nx=%2Fsys')).toBe('/sys');
    expect(dashPath('/?hub=nexus&nx=/coins/team&sym=GSTOCK')).toBe('/coins/team?sym=GSTOCK');
    expect(dashPath('http://max-linuxserver.tail88e649.ts.net:3005/crime')).toBeNull();
    expect(dashPath('/arb')).toBe('/arb');
  });

  it('서버 묶음(전략 표 · 리스크 kv)은 그려지고, 전체 보기와 받은편지함 원본은 접혀 있다', () => {
    render(<NexusOverview mode={mode()} now={T} />);
    expect(screen.getByTestId('nx-ov-sec-table').textContent).toContain('상장따리');
    expect(screen.getByTestId('nx-ov-sec-kv').textContent).toContain('KILL꺼짐');
    const full = screen.getByTestId('nx-ov-full') as HTMLDetailsElement;
    expect(full.open).toBe(false);
    expect(full.textContent).toContain('할 일');
    expect(full.textContent).toContain('운영 메모');
    expect((screen.getByTestId('nx-ov-inbox') as HTMLDetailsElement).open).toBe(false);
    // 고장 카드(고칠 것)는 홈 할 일에서 빠진다 — 시스템 탭 접힌 줄로. 장애 활동은 접힘 안
    expect(screen.getByTestId('nx-todo').textContent).not.toContain('고칠 것');
    expect(screen.getByTestId('nx-activity').textContent).toContain('장애 1건, 펼치기');
    expect(screen.getByTestId('nx-activity').textContent).toContain('미확정');
  });

  it('데이터 나이: 지연이면 warn 알약과 무엇이 늦는지', () => {
    render(<NexusOverview mode={mode(home({ late: true, late_what: ['kol', 'band'] }))} now={T} />);
    const f = screen.getByTestId('nx-fresh');
    expect(f.textContent).toContain('데이터 30초 전 · 지연');
    expect(f.textContent).toContain('kol, band 불러오는 중');
    expect(f.querySelector('.nx-fr-st.warn')).not.toBeNull();
  });

  it('mode.nexus 가 없으면 빈 상태를 말하고 허브 리드·주의는 그대로', () => {
    render(<NexusOverview mode={mode(home(), { nexus: undefined })} now={T} />);
    expect(screen.getByTestId('nx-ov-nohome').textContent).toContain('대시보드 요약을 아직 못 받았어요');
    expect(screen.getByTestId('nx-ov-lead')).toBeTruthy();
    expect(screen.queryByTestId('nx-market')).toBeNull();
    expect(screen.queryByTestId('nx-ov-full')).toBeNull();
  });

  it('helpers', () => {
    expect(ageOf(iso(0.5), T)).toBe('30초 전');
    expect(ageOf(iso(5), T)).toBe('5분 전');
    expect(ageOf(null, T)).toBe('시각 모름');
    expect(secAgo(null)).toBe('나이 모름');
    expect(secAgo(90)).toBe('90초 전');
    expect(secAgo(7200)).toBe('2.0시간 전');
    expect(kstDay(iso(0), T)).toBe('22:00');
    expect(kstDay(iso(60 * 24), T)).toBe('어제 22:00');
    expect(usd(1_234_000)).toBe('$1.2M');
    expect(usd(-45_000)).toBe('−$45K');
    expect(usd(12.345)).toBe('$12.3');
  });
});

describe('NexusOverview — 2026-11-10 다듬기', () => {
  it('할 일이 없으면 죽은 헤드라인 대신 대기 + 다음 트리거(실제 상장 개장 시각) — 유닛 고장은 할 일 후보가 아니다(시스템 탭)', () => {
    render(<NexusOverview mode={mode()} now={T} />);
    // 예전 '지켜보는 날 — 지금 바로 실행할 갭은 없어요' 같은 죽은 문장 금지(2026-11-15)
    expect(document.body.textContent).not.toContain('지켜보는 날');
    expect(document.body.textContent).not.toContain('실행할 갭은 없어요');
    expect(screen.getByTestId('nx-verdict').textContent).toBe('지금은 대기 — 다음 트리거: ABC 상장 개장 (23:00)');
    const lead = screen.getByTestId('nx-ov-lead');
    expect(screen.getByTestId('nx-now').className).toContain('t-wait');
    const shown = (el: Element) => { const c = el.cloneNode(true) as Element; c.querySelectorAll('details').forEach((d) => d.remove()); return c.textContent ?? ''; }; // 접힌 '원문'(서버 문구)은 빼고
    expect(shown(lead)).not.toMatch(/고장|실패/);
    expect(lead.querySelectorAll('.nxo-cta')).toHaveLength(0);
    expect(lead.querySelector('details')?.textContent).toContain('모의 실행 · 전략 29개 중 실행 1');
    // 나머지 트리거(국내갭 관찰 경로)는 아래 줄에, 시각을 모르면 '시각 모름'
    expect(within(screen.getByTestId('nx-triggers')).getByText(/WIF 업비트→빗썸 갭이 실행 기준/).closest('li')!.textContent).toContain('시각 모름');
    // 홈 어디에도 고장 줄·수리 목록이 펼쳐져 있지 않다
    expect(screen.queryByTestId('nx-att-sys')).toBeNull();
    expect(document.body.textContent).not.toContain('원인 찾아 고치기');
  });

  it('트리거 자료가 하나도 없으면 "다음 트리거를 아직 계산하지 못함" — 시각을 지어내지 않는다', () => {
    const h = home();
    render(<NexusOverview mode={mode(home({ actions: h.actions.filter((a) => a.source !== 'kr_gap'), listing: { ...h.listing, ok: false, upcoming: 0, recent: [] } }))} now={T} />);
    expect(screen.getByTestId('nx-verdict').textContent).toBe('지금은 대기 — 다음 트리거를 아직 계산하지 못함');
    expect(screen.queryByTestId('nx-triggers')).toBeNull();
  });

  it('정하실 일은 맨 위 지금 할 일 — 접힌 승인 한 줄은 같은 건을 되풀이하지 않고 "맨 위에" 라고만', () => {
    const decide = { id: 'd1', kind: 'ops', source: 'ops', verdict: '결정 필요', tone: 'warn', title: '키 · 실전 준비 다음 단계: 빗썸 키 점검', action: '', href: '/?hub=nexus&nx=/exec', nums: [], detail: '거래 키 2/7 · 거래가능 0', fold: null };
    const h = home();
    render(<NexusOverview mode={mode(home({ actions: [...h.actions, decide] }))} now={T} />);
    expect(screen.getByTestId('nx-verdict').textContent).toBe('빗썸 키 점검 할지 정하기');
    expect(screen.getByTestId('nx-now').textContent).toContain('거래 키 2/7 · 거래가능 0');
    expect(screen.getByTestId('nx-now').querySelector('.nxh-ev')?.textContent).toBe('확인');
    expect(within(screen.getByTestId('nx-now')).getByText('키 화면 열기').closest('a')?.getAttribute('href')).toContain('nx=/exec');
    const more = screen.getByTestId('nx-more') as HTMLDetailsElement;
    expect(more.open).toBe(false);
    const line = screen.getByTestId('nx-approve');
    expect(more.contains(line)).toBe(true);
    expect(within(line).getByTestId('approval-strip').textContent).toMatch(/^승인 1건정하실 일 1 · 할 일 1/);
    expect(screen.getAllByTestId('approval-inbox')).toHaveLength(1);
    expect(within(line).getByTestId('nx-decide').textContent).toContain("정하실 일 1건은 맨 위 '지금 할 일'에");
    // 화면에서 한 번만(접힌 '전체 보기' 원본 목록은 그대로 둔다 — 지우지 않고 옮기기만)
    const c = screen.getByTestId('nexus-overview').cloneNode(true) as Element;
    c.querySelector('[data-testid="nx-ov-full"]')!.remove();
    expect(c.textContent!.match(/빗썸 키 점검/g)).toHaveLength(1);
  });

  it('정하실 일이 책상 결정(ops:desk:<id>)이면 그 자리에서 버튼으로 — 책상과 같은 키, 할 일 카드는 버튼 쪽을 가리킨다', () => {
    const desk = { id: 'ops:desk:kr_bottom_rule_fix', kind: 'ops', source: 'ops', verdict: '결정 필요', tone: 'warn', title: "승인 · 덤핑·점화 채점기 통과 기준에 '비용 뒤 순수익>0'을 추가할까", action: '아래 선택지 중 하나를 누르면 그 답으로 기록된다.', href: '/desk', nums: [], detail: '2026-09-29부터 42일 대기', fold: null };
    const tabDecide = vi.fn(async () => ({ say: 'ok' }));
    const api = { tab: vi.fn(async () => ({ mode: 'nexus', now: '', recs: [], auto: [], timeline: [], score: null, acts: [], decisions: {}, held: [], by: 'rule', locked: false })), tabDecide } as unknown as CtlApi;
    const ctl: CtlContext = { feed: { api, state: null, runs: [], error: null, refresh: () => {} }, compose: () => {} };
    const h = home();
    render(<CtlProvider value={ctl}><NexusOverview mode={mode(home({ actions: [...h.actions, desk] }))} now={T} /></CtlProvider>);
    const box = screen.getByTestId('nx-now');
    expect(screen.getByTestId('nx-verdict').textContent).toBe("정하기: 덤핑·점화 채점기 통과 기준에 '비용 뒤 순수익>0'을 추가할까");
    expect(box.textContent).toContain('42일째 답을 기다림');
    expect(box.querySelector('[data-tab-choice="nexus:desk:kr_bottom_rule_fix"]')).toBeTruthy();
    // 접힌 승인 한 줄에는 같은 버튼이 또 없다
    expect(screen.getByTestId('nx-decide').querySelector('[data-tab-choice]')).toBeNull();
    expect([...box.querySelectorAll('button[data-choice]')].map((b) => b.getAttribute('data-choice'))).toEqual(['추가한다', '표시만 따로 단다', '그대로 둔다']);
    expect(document.body.textContent).not.toContain('아래 선택지 중 하나를 누르면');
  });

  it('홈 스냅샷이 30분 넘게 늙으면 멈춤이 지금 할 일 1번(주황 한 곳) + 나머지는 작은 지연 배지 + 시장 흐림 — 빨강 없음', () => {
    const { container } = render(<NexusOverview mode={mode(home({ ts: iso(17 * 60) }))} now={T} />);
    expect(screen.getByTestId('nx-verdict').textContent).toContain('대시보드 홈 계산이 05:00 에 멈췄다 (17시간 전)');
    const now = screen.getByTestId('nx-now');
    expect(now.className).toContain('t-warn');
    expect(now.className).not.toContain('bad');
    expect(now.querySelector('.nxo-cta')?.textContent).toContain('시스템에서 보기');
    const fresh = screen.getByTestId('nx-fresh');
    expect(fresh.querySelector('.nx-lag')?.textContent).toBe('지연');
    expect(fresh.querySelector('.nx-fr-st.bad')).toBeNull();
    expect(fresh.className).not.toContain('stale');
    expect(screen.getByTestId('nx-market').className).toContain('stale');
    expect(container.querySelectorAll('[data-testid="nx-verdict"]')).toHaveLength(1);
  });

  it('홈 스냅샷이 신선해지면 지연 배너·배지가 저절로 사라진다', () => {
    const { container } = render(<NexusOverview mode={mode(home({ ts: iso(1) }))} now={T} />);
    expect(screen.getByTestId('nx-verdict').textContent).not.toContain('멈췄다');
    expect(container.querySelector('.nx-lag')).toBeNull();
    expect(container.querySelector('.nxo-tag.t-지연')).toBeNull();
    expect(screen.getByTestId('nx-market').className).not.toContain('stale');
  });

  it('KPI: 빈 값 → 미측정, 신호/체결 → 모의, 손익·포지션 → 실전 계좌 한 칸', () => {
    const m = mode();
    m.page!.kpis = [
      { label: '할 일', value: '2', status: 'warn', hint: '고장·알람 1' }, { label: '국내갭 최고', value: '—', status: 'info' },
      { label: '전략 실행', value: '17/29', status: 'ok' }, { label: '신호 / 체결', value: '1,379 / 823' },
      { label: '일간 손익', value: '$0.00', status: 'ok' }, { label: '열린 포지션', value: '0', status: 'info' },
    ];
    render(<NexusOverview mode={m} now={T} />);
    const k = screen.getByTestId('nx-ov-kpis');
    const t = k.textContent!;
    expect(k.querySelectorAll('.nxo-kpi')).toHaveLength(4); // '할 일' 은 승인 한 줄로
    expect(t).toContain('국내갭 최고미측정');
    expect(t).not.toContain('—');
    expect(t).toContain('신호 / 모의 체결모의');
    expect(t).toContain('실전 계좌모의거래 없음');
    expect(t).toContain('일간 손익 $0.00 · 열린 포지션 0');
    expect(t).not.toContain('할 일');
    expect(t).not.toContain('고칠 것');
  });

  it('오늘 요약은 확인 · 추정 · 기록 세 묶음, 추정은 쌓은 막대', () => {
    render(<NexusOverview mode={mode()} now={T} />);
    const s = screen.getByTestId('nx-summary');
    expect(s.querySelectorAll('.nx-sum-g')).toHaveLength(3);
    expect(s.querySelector('.g-est .nx-stack')?.getAttribute('aria-label')).toBe('운전 추정 1 · 대기 0 · 우리 신호 먼저 1');
  });

  it('코인 관측: 8종만 펼치고 나머지는 더 보기, 가격 없으면 미측정', () => {
    const h = home();
    h.panel!.signalFirst = Array.from({ length: 12 }, (_, i) => ({ sym: `C${i}`, label: '우리가 먼저', ret1h: null, ret24h: i, why: '' }));
    render(<NexusOverview mode={mode(h)} now={T} />);
    const c = screen.getByTestId('nx-coins');
    expect(c.querySelectorAll('details.nx-cv')).toHaveLength(8);
    expect(c.textContent).toContain('가격 미측정');
    fireEvent.click(screen.getByTestId('nx-cv-more'));
    expect(c.querySelectorAll('details.nx-cv')).toHaveLength(13);
  });

  it('kstDay 는 월/일 순서 (en-GB 일/월 아님)', () => {
    expect(kstDay('2026-11-06T08:34:00Z', Date.parse('2026-11-10T00:00:00Z'))).toBe('11/06 17:34');
  });
});

describe('NexusOverview — 오늘 볼 것 3개 (2026-11-10 무결성)', () => {
  const look = {
    opp: { text: '검증된 신호 1개 — 급락 감시', sub: '지난 7일 22건 중 59% 맞음 · 국내갭 지금 통과 0/232', level: 'go' as const },
    risks: [{ id: 'nexus:binance-ban', level: 'bad' as const, text: '바이낸스 선물 IP 차단 — 00:45까지 시세 수집 멈춤', cause: '수집기 여러 개가 너무 자주 불러 418', source: '~/.local/state/smallcap_watch/ban.json', at: null }],
    live: { done: 10, total: 28, owner: 5, next: { group: '전략별 페이퍼 성적', text: '따리 모의 정산 고치기', note: '미매도분 시가 평가' }, file: '~/wiki/goals/nexus-live-ready.md', asof: '2026-11-10 23:40' },
  };
  it('빨간 위험은 지금 할 일, 기회는 숫자 칸(그래서 한 줄), 위험 알림·라이브 준비 원본은 접힌 칸 — 지금 할 일 → 숫자 → 접힌 칸 순서', () => {
    render(<NexusOverview mode={mode(home({ look }))} now={T} />);
    const lead = screen.getByTestId('nx-ov-lead');
    expect(screen.getByTestId('nx-verdict').textContent).toBe('바이낸스 선물 IP 차단 — 00:45까지 시세 수집 멈춤');
    expect(within(screen.getByTestId('nx-next')).getByText('라이브 준비 다음: 따리 모의 정산 고치기')).toBeTruthy();
    const nums = screen.getByTestId('nx-sowhat');
    expect(lead.nextElementSibling).toBe(nums);
    // 핵심 숫자는 하나(검증된 신호 7일)만 강조, 확인·추정은 숫자 뒤 글자
    expect([...nums.querySelectorAll('.hnw-v.core')].map((e) => e.closest('[data-testid]')?.getAttribute('data-testid'))).toEqual(['nx-hero-sig']);
    expect(nums.querySelectorAll('.hnw-vl .nxh-ev').length).toBe(nums.querySelectorAll('.nxh-ev').length);
    expect(nums.nextElementSibling).toBe(screen.getByTestId('nx-more'));
    const opp = within(nums).getByTestId('nx-look-opp');
    expect(opp.textContent).toContain('검증된 신호 1개 — 급락 감시');
    expect(opp.textContent).toContain('지난 7일 22건 중 59% 맞음');
    expect(opp.textContent).not.toContain('0/232'); // 통과 수는 '그래서' 줄 한 곳만
    expect(opp.querySelector('.hnw-fix')?.textContent).toContain('지금 통과한 갭은 0');
    const risk = screen.getByTestId('nx-look-risk') as HTMLDetailsElement;
    expect(risk.tagName).toBe('DETAILS');
    expect(risk.open).toBe(false);
    expect(risk.querySelector('summary')!.textContent).toContain('위험 알림 1');
    expect(risk.querySelector('details.nxl-why summary')?.textContent).toBe('원인 보기');
    expect(risk.querySelector('details.nxl-why')?.textContent).toContain('ban.json');
    const live = screen.getByTestId('nx-look-live');
    expect(live.textContent).toContain('36%');
    expect(live.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe('10');
    expect(live.textContent).toContain('따리 모의 정산 고치기');
    expect(live.querySelector('details.nxl-why')?.textContent).toContain('오너 몫 5개');
  });

  it('코인 판독은 고유 종목 수 — 대기와 신호 먼저에 같이 있는 코인은 한 번만', () => {
    const h = home();
    const dup = { sym: 'ABC', px: null, ret1h: null, ret24h: null, stage: '대기', target1: null, target2: null, invalid: null, why: '' };
    render(<NexusOverview mode={mode(home({ panel: { ...h.panel!, crimeWaiting: [dup] } }))} now={T} />);
    const s = screen.getByTestId('nx-summary').textContent!;
    expect(s).toContain('코인 판독 2종');
    expect(s).toContain('겹침 1 뺌');
  });
});

describe('최근 실패한 유닛 (r11)', () => {
  it('새것부터 3개만, 고장·실패 줄만', async () => {
    const { recentFailedUnits } = await import('./NexusOverview');
    const op = (title: string, ts: string | null, cat = '고장') => ({ tone: 'bad', cat, title, detail: '원인', ts, href: null });
    const got = recentFailedUnits([op('a.service 실패', '2026-12-08T01:00:00Z'), op('b.service 실패', '2026-12-08T03:00:00Z'), op('KOL 수집 느림', '2026-12-08T04:00:00Z', '수집'), op('c.service 실패', '2026-12-08T02:00:00Z'), op('d.service 실패', null)]);
    expect(got.map((o) => o.title)).toEqual(['b.service 실패', 'c.service 실패', 'a.service 실패']);
    expect(recentFailedUnits(undefined)).toEqual([]);
  });
});

describe('r13 — 히어로 유닛 실패 숫자', () => {
  it('「NEXUS 유닛 실패 9」 의 9 만 별도 칸(nxo-fail-n)으로 싸고 글은 그대로', async () => {
    const { failHeadline } = await import('./NexusOverview');
    const { container } = render(<p>{failHeadline('NEXUS 유닛 실패 9')}</p>);
    const n = container.querySelector('.nxo-fail-n');
    expect(n?.textContent).toBe('9');
    expect(container.textContent).toBe('NEXUS 유닛 실패 9');
  });
  it('다른 헤드라인은 싸지 않는다', async () => {
    const { failHeadline } = await import('./NexusOverview');
    expect(failHeadline('지금 조용함')).toBe('지금 조용함');
  });
});

describe('r13b — 히어로 왼쪽 막대가 머리 배지를 따른다', () => {
  it('배지가 주의(유닛 실패 ≥1, 상태 ok)면 막대 클래스 warn, 실패 0이면 ok', async () => {
    const { leadBarClass } = await import('./NexusOverview');
    const { calmNexusMode } = await import('../hub/nexusCalm');
    const warn = calmNexusMode(mode(undefined, { state: 'ok', nexus: undefined, alerts: [{ level: 'info', text: 'NEXUS 유닛 실패 4 (전체 14)', at: iso(2) }] } as Partial<HubMode>));
    expect(leadBarClass(warn)).toBe('warn');
    expect(leadBarClass(mode(undefined, { state: 'ok', nexus: undefined, alerts: [] }))).toBe('ok');
    expect(leadBarClass(mode(undefined, { state: 'down', nexus: undefined, alerts: [] }))).toBe('bad');
  });
  it('홈 자료 없는 히어로(nxo-lead)에 warn 클래스가 실제로 붙고, 막대 색은 --hub-warn', () => {
    const m = mode(undefined, { state: 'ok', nexus: undefined, alerts: [{ level: 'info', text: 'NEXUS 유닛 실패 4 (전체 14)', at: iso(2) }] } as Partial<HubMode>);
    const { container } = render(<NexusOverview mode={m} now={Date.parse(iso(0))} />);
    expect(container.querySelector('[data-testid="nx-ov-lead"]')?.className).toContain('warn');
  });
});
