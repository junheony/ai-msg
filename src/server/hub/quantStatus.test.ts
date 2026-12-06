import { describe, expect, it } from 'vitest';
import type { HubCardItem, HubSection } from '../../shared/hub-types';
import { QUANT_COLLECTORS_FILE, QUANT_DATA_QUALITY_FILE, QUANT_STATUS_FILE, dataQualitySection, dataQualitySections, dqSinceKst, quantStatusSections, readQuantStatus } from './quantStatus';
import type { HubDeps } from './shared';

const GEN = Date.parse('2026-11-20T01:50:15+09:00');
const HOME = '/home/q';

/** Shaped like the live feed at 11/20 01:50 (trimmed): Han with no fill baseline, 천억 with an unsplit part, OKX in USD. */
function feed(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    generated_at: '2026-11-20T01:50:15+09:00',
    engines: {
      han: {
        id: 'han', name: 'Han', venue: '빗썸', currency: 'KRW', alive: true, state: '살아 있음', mode: '실주문 LIVE (real money)', kpi_age_s: 50,
        today: { pnl: -2877, trading: -243, inventory_reval: -2634, unsplit: null, fills: null, volume: 47551900, fills_note: '자정 직후 기준값 없음' },
        total: { since: '2026-11-17T09:00:00+09:00', pnl: -151234, trading: -40000, inventory_reval: -111234, fills: 9000 },
        limits: { day_loss: 300000 }, loss_pct: { day: 1.0 },
        inventory: [{ symbol: 'XRP', qty: 1200.5, value: 4200000, base_value: 4300000, limit: 5000000 }],
        loop: { last_change: '스프레드 2틱 → 3틱' },
      },
      cheon: {
        id: 'cheon', name: '천억', venue: '빗썸', currency: 'KRW', alive: true, state: '살아 있음', mode: '실주문',
        today: { pnl: -342.86, trading: 0.000002, inventory_reval: 7.78, unsplit: -350.65, fills: 142, volume: 1242028.9, split_note: '11/20 01:48 이전 −351원은 분리 전' },
        total: { pnl: -1000, trading: -400, inventory_reval: -600, fills: 500 }, inventory: [],
      },
      okx: {
        id: 'okx', name: 'OKX', venue: 'OKX', currency: 'USD', alive: false, state: '멈춤', ok: true,
        today: { pnl: -10.4666, trading: 0.735, inventory_reval: -11.2016, fills: 721, volume: 5832.27 },
        total: { pnl: 12.5, trading: 20, inventory_reval: -7.5, fills: 3000 }, inventory: [{ symbol: 'BTC', qty: 0.0123, value: 1100.4 }],
      },
    },
    issues: [],
    jobs: [
      { id: 'ioc-1', kind: 'IOC', title: '빗썸 IOC 트리거', state: '진행 중', alive: true, progress: '선행신호 검증', updated_at: '2026-11-20T01:40:00+09:00' },
      { id: 'r-1', kind: '연구', title: '스프레드 연구', state: '끝남', progress: '보고서 완료', updated_at: '2026-11-20T01:45:00+09:00' },
    ],
    work_log: { recent: [{ ts: '2026-11-20T01:49:00+09:00', engine: 'Han', what: '스프레드 조정', progress: '3틱 적용', source: 'loop' }] },
    ...over,
  };
}

const cardsOf = (secs: HubSection[]): HubCardItem[] => { const c = secs.find(s => s.title === '계정 손익 상세') ?? secs[0]!; if (c.kind !== 'cards') throw new Error(`not cards: ${c.kind}`); return c.items; };
const row = (c: HubCardItem, label: string): string | undefined => c.rows?.find((r) => r.label === label)?.value;

function deps(files: Record<string, string>, reads: string[] = []): HubDeps {
  return {
    fetchJson: async () => { throw new Error('no net'); }, latestRender: async () => null, countEntries: async () => null, gitLastCommit: async () => null,
    readText: async (f) => { reads.push(f); return files[f.slice(HOME.length + 1)] ?? null; },
    readTail: async () => null, listDir: async () => null, fileMtime: async () => null, systemdShow: async () => null,
    now: () => GEN, self: () => ({ uptimeMs: 1, sessions: 0, activeTurns: 0 }), host: 'h', home: HOME,
  };
}

describe('quantStatusSections (Quant 피드 → QUANT 탭 맨 위)', () => {
  it('세 엔진 카드 · 확인할 일 · 잡 · 재고 · 작업 기록(맨 아래 접힘) 순서, 엔진은 피드에 있는 것만', () => {
    const r = quantStatusSections(feed(), GEN + 3 * 60_000);
    expect(r.missing).toBeNull();
    expect(r.stale).toBe(false);
    expect(r.ageMin).toBe(3);
    expect(r.sections.map((s) => s.title)).toEqual(['우리 계정 3개', 'AWS 수집 상태', '계정 손익 상세', '확인할 일 0건', '연구 작업 2개 · 진행 중 1', '재고 — 코인 2개', '작업 기록 — 최신순 1건']);
    expect(r.sections.find((s) => s.title.startsWith('작업 기록'))!.open).toBe(false);
    expect(cardsOf(r.sections).map((c) => c.title)).toEqual(['한 · 빗썸', '천억 · 빗썸', 'OKX · OKX']);
    const two = feed(); delete (two.engines as Record<string, unknown>).cheon;
    expect(cardsOf(quantStatusSections(two, GEN).sections).map((c) => c.title)).toEqual(['한 · 빗썸', '천억 · —', 'OKX · OKX']); // 빠진 엔진은 확인 불가로 유지
  });

  it('매매와 재고평가는 따로, 분리 전 금액이 있으면 그 줄도 (원 · 정수)', () => {
    const [han, cheon] = cardsOf(quantStatusSections(feed(), GEN).sections);
    expect(row(han!, '오늘 손익')).toBe('−2,877원');
    expect(row(han!, '오늘 · 매매')).toBe('−243원');
    expect(row(han!, '오늘 · 재고평가')).toBe('−2,634원');
    expect(row(han!, '오늘 · 분리 전')).toBeUndefined();
    expect(row(han!, '누적 손익 (메이커만, 11-17 09:00부터)')).toBe('−151,234원');
    expect(row(cheon!, '오늘 · 분리 전')).toBe('−351원');
    expect(row(cheon!, '오늘 · 매매')).toBe('0원');
    expect(cheon!.note).toContain('11/20 01:48 이전 −351원은 분리 전');
    expect(han!.note).toContain('자동 조정: 스프레드 2틱 → 3틱');
  });

  it('3열(매매 수수료 전 · 재고평가 · 수수료) + 재고평가 제외 부호는 피드에 값이 있을 때만, 합이 손익과 같다', () => {
    const f = feed();
    const eng = f.engines as Record<string, Record<string, Record<string, unknown>>>;
    eng.han!.today = { ...eng.han!.today!, fees: null, fees_signed: null, trading_gross: null, ex_reval: null, ex_reval_sign: null };
    eng.han!.total = { pnl: 15812, trading: 48283, inventory_reval: -32233, fees: 917.8, fees_signed: -917.8, trading_gross: 49200.8, ex_reval: 48283, ex_reval_sign: '+', residual: -238, since: '2026-11-14T17:52:10+09:00', fills: 99537 };
    const [han, cheon] = cardsOf(quantStatusSections(f, GEN).sections);
    expect(row(han!, '누적 · 매매(수수료 전)')).toBe('+49,201원');
    expect(row(han!, '누적 · 재고평가')).toBe('−32,233원');
    expect(row(han!, '누적 · 수수료')).toBe('−918원');
    expect(row(han!, '누적 · 기타(입출금 평가 등)')).toBe('−238원');
    expect(row(han!, '누적 · 재고평가 제외')).toBe('+48,283원 (+)');
    expect(49200.8 - 32233 - 917.8 - 238).toBeCloseTo(15812, 6); // 항등
    // 오늘 수수료 없음 → 0 이 아니라 확인 불가, 매매는 '수수료 후'로 명시, 제외 부호 줄 없음
    expect(row(han!, '오늘 · 수수료')).toBe('확인 불가'); // money() 의 값 없음 표기(기존 규칙)
    expect(row(han!, '오늘 · 매매(수수료 후)')).toBe('−243원');
    expect(row(han!, '오늘 · 매매(수수료 전)')).toBeUndefined();
    expect(row(han!, '오늘 · 재고평가 제외')).toBeUndefined();
    // 옛 피드(fees_signed 키 없음)는 그대로 — 새 줄을 지어내지 않는다
    expect(row(cheon!, '오늘 · 수수료')).toBeUndefined();
    expect(row(cheon!, '오늘 · 재고평가 제외')).toBeUndefined();
  });

  it('교정 전 엔진은 「체결 모델 교정」 줄(미교정)을 단다 — 피드에 있을 때만', () => {
    const f = feed();
    (f.engines as Record<string, Record<string, unknown>>).cheon!.calibration = { status: '미교정(부분)', text: '리플레이가 라이브보다 +11.9bp 낙관' };
    const [han, cheon] = cardsOf(quantStatusSections(f, GEN).sections);
    expect(row(cheon!, '체결 모델 교정')).toBe('미교정(부분) — 리플레이가 라이브보다 +11.9bp 낙관');
    expect(row(han!, '체결 모델 교정')).toBeUndefined();
  });

  it('체결 수가 없으면 0 이 아니라 「확인 불가 — 사유」', () => {
    const [han, cheon] = cardsOf(quantStatusSections(feed(), GEN).sections);
    expect(row(han!, '오늘 체결')).toBe('확인 불가 — 자정 직후 기준값 없음');
    expect(row(cheon!, '오늘 체결')).toBe('142건');
  });

  it('통화는 피드에서: OKX 는 $ 와 센트', () => {
    const okx = cardsOf(quantStatusSections(feed(), GEN).sections)[2]!;
    expect(row(okx, '오늘 손익')).toBe('−$10.47');
    expect(row(okx, '오늘 · 매매')).toBe('+$0.74');
    expect(row(okx, '오늘 거래대금')).toBe('$5832.27');
    expect(okx.badge).toBe('멈춤');
    expect(okx.badgeTone).toBe('bad'); // alive false
  });

  it('30분 넘게 묵으면 숫자는 그대로, 「31분 전 · 30분 넘게 갱신 안 됨」', () => {
    const r = quantStatusSections(feed(), GEN + 31 * 60_000);
    expect(r.stale).toBe(true);
    expect(r.missing).toBeNull();
    expect(r.headline).toMatch(/^계정 상태 31분 전 · 30분 넘게 갱신 안 됨 · /);
    expect(r.sections[0]!.note).toContain('31분 전 · 30분 넘게 갱신 안 됨');
    expect(row(cardsOf(r.sections)[0]!, '오늘 손익')).toBe('−2,877원');
  });

  it('헤드라인의 확인할 일 수 = 목록 줄 수 (stop → bad, warn → warn)', () => {
    const r = quantStatusSections(feed({ issues: [{ engine: 'Han', level: 'stop', text: '일 한도 80%' }, { engine: 'OKX', level: 'warn', text: '지표 늦음' }] }), GEN);
    const list = r.sections.find(s => s.kind === 'list')!;
    if (list.kind !== 'list') throw new Error(list.kind);
    expect(r.issues).toBe(2);
    expect(list.title).toBe(`확인할 일 ${list.items.length}건`);
    expect(r.headline).toMatch(new RegExp(`확인할 일 ${list.items.length}건$`));
    expect(list.items.map((i) => i.level)).toEqual(['bad', 'warn']);
    const none = quantStatusSections(feed(), GEN).sections.find(s => s.kind === 'list')!;
    expect(none).toMatchObject({ title: '확인할 일 0건', items: [{ text: '확인할 일 없음', level: 'ok' }] });
  });

  it('헤드라인: 나이 · 엔진별 상태와 오늘 손익(엔진 통화) · 확인할 일', () => {
    expect(quantStatusSections(feed(), GEN + 2 * 60_000).headline).toBe('계정 상태 2분 전 · 한 살아 있음 오늘 −2,877원 · 천억 살아 있음 오늘 −343원 · OKX 멈춤 오늘 −$10.47 · 확인할 일 0건');
  });

  it('Han mode 가 실주문이면 real', () => {
    expect(quantStatusSections(feed(), GEN).real).toBe(true);
    const paper = feed(); ((paper.engines as Record<string, Record<string, unknown>>).han!).mode = '모의 실주문(전송 안 함)';
    expect(quantStatusSections(paper, GEN).real).toBe(false);
  });

  it('잡 표: 진행 중이 먼저, 작업 기록은 무엇을 · 어디까지', () => {
    const secs = quantStatusSections(feed(), GEN).sections;
    const jobs = secs.find((s) => s.title.startsWith('연구 작업'))!;
    const log = secs.find((s) => s.title.startsWith('작업 기록'))!;
    if (jobs.kind !== 'table' || log.kind !== 'table') throw new Error('table');
    expect(jobs.rows.map((r) => r[0])).toEqual(['즉시 체결 시험', '연구']);
    expect(log.columns).toEqual(['시각', '엔진', '무엇을', '어디까지', '출처']);
    expect(log.rows[0]).toEqual(['11-20 01:49', '한', '스프레드 조정', '3틱 적용', '자동 점검']);
  });

  it('형식이 다르면 숫자 없이 「자료 없음」', () => {
    const r = quantStatusSections(feed({ schema_version: 2 }), GEN);
    expect(r.missing).toContain('지원하지 않는 자료 형식');
    expect(r.sections[0]).toMatchObject({ kind: 'cards', title: '우리 계정 3개' });
    expect(cardsOf(r.sections)).toHaveLength(3);
    expect(cardsOf(r.sections).every(c => row(c, '오늘 손익') === '확인 불가')).toBe(true);
    expect(r.headline).toMatch(/^계정 상태 확인 불가 · /);
  });
});

describe('owner live summary', () => {
  it('shows exactly three account tiles and preserves missing, zero and separate trial PnL', () => {
    const f = feed();
    const engines = f.engines as Record<string, Record<string, unknown>>;
    engines.han!.ioc_test = { today_flow: 123.4 };
    engines.cheon!.today = { pnl: 0 };
    delete engines.okx;
    const result = quantStatusSections(f, GEN);
    const summary = result.sections[0]!;
    if (summary.kind !== 'cards') throw new Error('cards');
    expect(summary.title).toBe(`우리 계정 ${summary.items.length}개`);
    expect(summary.items.map(c => c.title)).toEqual(['한', '천억', 'OKX']);
    expect(summary.items.map(c => row(c, '오늘 손익'))).toEqual(['−2,877원', '0원', '확인 불가']);
    expect(row(summary.items[0]!, '오늘 시험 손익')).toBe('+123원');
    expect(row(summary.items[0]!, '누적 손익 · 시험 제외')).toBe('−151,234원');
    expect(summary.items[0]!.sub).toContain('실계좌 · 읽기 전용');
    expect(summary.items[2]!.sub).toContain('거래 방식 확인 불가 · PAPER ONLY');
    expect(summary.items[2]!.badge).toBe('확인 불가');
    expect(row(summary.items[2]!, '보유 재고')).toBe('확인 불가');
    expect(row(cardsOf(result.sections)[2]!, '재고')).toBe('확인 불가');
    expect(result.sections.slice(2).every(s => s.open === false)).toBe(true);
  });

  it('does not present old engine observations as current running state or dry-run as real money', () => {
    const f = feed();
    const engines = f.engines as Record<string, Record<string, unknown>>;
    engines.han!.kpi_age_s = 1900;
    engines.han!.dryrun = true;
    engines.cheon!.updated_at = new Date(GEN - 31 * 60_000).toISOString();
    const summary = quantStatusSections(f, GEN).sections[0]!;
    if (summary.kind !== 'cards') throw new Error('cards');
    expect(summary.items[0]!.badge).toBe('이전 상태 · 돌아가는 중');
    expect(summary.items[1]!.badge).toBe('이전 상태 · 돌아가는 중');
    expect(summary.items[0]!.badgeTone).toBe('warn');
    expect(summary.items[0]!.sub).toContain('PAPER ONLY');
    expect(quantStatusSections(f, GEN).real).toBe(false);
  });

  it('does not claim healthy operation when the current engine collection failed', () => {
    const f = feed();
    (f.engines as Record<string, Record<string, unknown>>).han!.ok = false;
    const summary = quantStatusSections(f, GEN).sections[0]!;
    if (summary.kind !== 'cards') throw new Error('cards');
    expect(summary.items[0]!.badge).toBe('상태 확인 불가');
    expect(summary.items[0]!.badgeTone).toBe('warn');
    expect(summary.items[0]!.sub).toContain('수집 실패');
  });

  it('AWS tiles use the worst AWS stream and exclude healthy local mirrors and process-only records', () => {
    const result = quantStatusSections(feed(), GEN, { generated_at: new Date(GEN).toISOString(), rows: [
      { venue: 'bithumb', host: 'ob-collector-1', stream: 'book', status: 'ok', last_update: new Date(GEN).toISOString() },
      { venue: 'bithumb', host: 'ob-collector-1', stream: 'trade', status: 'dead' },
      { venue: 'bithumb', host: 'local', stream: 'book', status: 'ok' },
      { venue: 'upbit', host: 'local', stream: 'book', status: 'ok' },
      { venue: 'okx', host: 'ob-collector-1', stream: 'process', status: 'ok' },
    ] });
    const aws = result.sections[1]!;
    if (aws.kind !== 'cards') throw new Error('cards');
    expect(aws.items.map(c => c.badge)).toEqual(['멈춤', '확인 불가', '확인 불가', '확인 불가']);
    expect(aws.items.every(c => row(c, '오늘 빠진 시간') === '확인 불가')).toBe(true);
  });
});

describe('readQuantStatus', () => {
  it('파일이 없으면 「자료 없음」, 깨진 JSON 도 「자료 없음」 (던지지 않음)', async () => {
    expect((await readQuantStatus(deps({}), GEN)).headline).toBe('계정 상태 확인 불가 · 상태 자료를 읽지 못했습니다');
    const broken = await readQuantStatus(deps({ [QUANT_STATUS_FILE]: '{"schema_version": 1, "engines": ' }), GEN);
    expect(broken.missing).toBe('상태 자료를 읽지 못했습니다');
    expect(broken.sections[0]).toMatchObject({ kind: 'cards', note: expect.stringContaining('확인 불가') });
  });

  it('요청마다 파일을 새로 읽는다 (캐시 없음): 바뀐 내용이 바로 보인다', async () => {
    const files: Record<string, string> = { [QUANT_STATUS_FILE]: JSON.stringify(feed()) };
    const reads: string[] = [];
    const d = deps(files, reads);
    const a = await readQuantStatus(d, GEN);
    files[QUANT_STATUS_FILE] = JSON.stringify(feed({ issues: [{ engine: 'Han', level: 'warn', text: 'x' }] }));
    const b = await readQuantStatus(d, GEN);
    expect(reads).toEqual([
      `${HOME}/${QUANT_STATUS_FILE}`, `${HOME}/${QUANT_COLLECTORS_FILE}`, `${HOME}/${QUANT_DATA_QUALITY_FILE}`,
      `${HOME}/${QUANT_STATUS_FILE}`, `${HOME}/${QUANT_COLLECTORS_FILE}`, `${HOME}/${QUANT_DATA_QUALITY_FILE}`,
    ]);
    expect([a.issues, b.issues]).toEqual([0, 1]);
  });

  it('collectors.json 이 있으면 작업 기록 바로 위에 수집 상태 표(접힘), 이슈는 확인할 일에 합친다', async () => {
    const files: Record<string, string> = {
      [QUANT_STATUS_FILE]: JSON.stringify(feed()),
      [QUANT_COLLECTORS_FILE]: JSON.stringify({
        schema_version: 1,
        generated_at: '2026-11-20T01:49:00+09:00',
        summary: { ok: 2, quiet: 1, stale: 1, dead: 0, loop: 0, unknown: 0 },
        rows: [
          { venue: 'upbit', stream: 'orderbook', host: 'ob-collector', last_update: '2026-11-20T01:48:50+09:00', lag_s: 10, status: 'ok' },
          { venue: 'bithumb', stream: 'orderbook', host: 'ob-collector', last_update: '2026-11-20T01:20:00+09:00', lag_s: 1740, status: 'quiet', note: '정기점검' },
          { venue: 'TEST', stream: 'stale-sim', host: 'linux', last_update: '2026-11-20T01:35:00+09:00', lag_s: 900, status: 'stale', note: '모의 지연' },
        ],
        issues: [{ engine: '수집', level: 'warn', text: 'TEST/stale-sim @linux stale, 900초 지연', key: 'linux:TEST:stale-sim:stale' }],
      }),
    };
    const r = await readQuantStatus(deps(files), GEN);
    expect(r.sections[0]!.title).toBe('우리 계정 3개');
    const collect = r.sections.find((s) => s.title.startsWith('수집 상태'));
    expect(collect).toBeTruthy();
    expect(collect!.kind).toBe('table');
    expect(collect!.open).toBe(false);
    if (collect!.kind !== 'table') throw new Error('table');
    expect(collect!.columns).toEqual(['거래소·스트림', '호스트', '마지막 갱신', '지연', '상태']);
    expect(collect!.rows[0]![0]).toBe('upbit / orderbook');
    expect(r.sections.map((s) => s.title).slice(-2)).toEqual(['수집 상태 2정상 · 1점검중 · 1지연 · 0중단', '작업 기록 — 최신순 1건']);
    expect(r.issues).toBe(1);
    const list = r.sections.find((s) => s.kind === 'list' && s.title.startsWith('확인할 일'));
    if (!list || list.kind !== 'list') throw new Error('no issue list');
    expect(list.items[0]!.text).toContain('수집');
  });

  it('collectors.json 이 없으면 수집 상태 섹션을 만들지 않는다', async () => {
    const r = await readQuantStatus(deps({ [QUANT_STATUS_FILE]: JSON.stringify(feed()) }), GEN);
    expect(r.sections.map((s) => s.title)[0]).toBe('우리 계정 3개');
    expect(r.sections.some((s) => s.title.startsWith('수집 상태'))).toBe(false);
  });

  it('dwf 가 있으면 디떱봇 퀀트 현황이 맨 위, 한은 메이커만·지난 시험·오늘 시험을 나눠 쓰고, 작업 기록은 맨 아래 접힘', () => {
    const f = feed({
      dwf: {
        one_liner: 'E1 11/07 R .563 / P .220',
        scoring: '라벨 = 첫 즉시체결 주문과, 50ms 안에 체결된 지정가. 적중 = 신호 후 200ms.',
        latest: { gap_fire_pct: 61.4, gap_fire_random_pct: 8.1, gap_note: '갭이 5bp 이상일 때 주문이 나온 비율. 같은 상황에서 무작위로 쏘면 나오는 비율과 비교.', hit_pct: 12.6, catch_pct: 50.2, hit_def: '신호가 뜬 뒤 200ms 안에 같은 방향 첫 주문이 나온 비율', catch_def: '실제 첫 주문 가운데, 그 신호가 200ms 전에 있었던 비율' },
        c3: { val_1107: { R: 0.563, P: 0.212 }, val_1111_12: { R: 0.551, P: 0.156 } },
        e_best: { val_1107: { name: 'E2', R: 0.379, P: 0.413 }, val_1111_12: { name: 'E2', R: 0.223, P: 0.309 } },
        f_best: { val_1107: { name: 'F4', R: 0.159, P: 0.503 }, val_1111_12: { name: 'F4', R: 0.104, P: 0.362 } },
        target_50: { status: '아직 못 닫음', note: 'F4가 11/07만 50%를 찍고 11/11–12에서 떨어짐' },
        han_maker: { pnl: 28455.6, definition: '모니터 자산손익에서 IOC KRW 흐름을 뺀 값' },
        ioc_live: { pnl: 11195.4, flow: 11195.4, fills: 207, period: '2026-11-30 04:45:32 ~ 2026-12-01 17:57:09', closed_pnl: -1968.262, leftover_pnl: 13163.662, today_flow: -196.017, today_period: '2026-12-04 01:12:15 ~ 2026-12-04 11:53:40', today_fills: 32 },
        shadow: { running_c3: true, fires: 14594, c3_pass: 1732, note: '주문 없음' },
        next_steps: ['체결 매칭', 'holdout 미사용'],
      },
      engines: {
        ...(feed().engines as Record<string, unknown>),
        han: {
          ...(feed().engines as Record<string, Record<string, unknown>>).han,
          total: { since: '2026-11-14T17:52:10+09:00', pnl: 28455.6, trading: 57114, inventory_reval: -27277, fills: 194000, split_note: 'Han 메이커만 = split_v2 han_only_pnl_since_live_start' },
          ioc_test: { pnl: 11195.4, flow: 11195.4, inv_mid: 0, fills: 207, period: '2026-11-30 04:45:32 ~ 2026-12-01 17:57:09', closed_pnl: -1968.262, leftover_pnl: 13163.662, today_flow: -196.017, today_period: '2026-12-04 01:12:15 ~ 2026-12-04 11:53:40', today_fills: 32, tune: '오늘 11:03 시작, 매수 24건 중 11건 체결, 왕복 손익 −104원, 재고 없음, 직전 매수 결과를 확인하지 못해 새 주문을 멈춤 · 시작 후 30분 −23.15원' },
        },
        okx: {
          ...(feed().engines as Record<string, Record<string, unknown>>).okx,
          inventory_stale: true,
          inventory_asof: '2026-11-20T22:47:28+09:00',
          inventory_note: '11/20 22:47 마지막 스냅샷. 11/27 전액 출금 이후 거래소에서 재확인하지 않음.',
        },
      },
    });
    const r = quantStatusSections(f, GEN);
    const dwf = r.sections.find(s => s.title === '디떱봇 퀀트 현황');
    expect(dwf!.title).toBe('디떱봇 퀀트 현황');
    expect(dwf!.kind).toBe('table');
    expect(dwf!.open).toBe(false);
    if (dwf!.kind !== 'table') throw new Error('table');
    expect(dwf!.rows[0]).toEqual(['최신 · 갭 5bp 이상일 때 주문', '61.4% (무작위 8.1%)', '갭이 5bp 이상일 때 주문이 나온 비율. 같은 상황에서 무작위로 쏘면 나오는 비율과 비교.']);
    expect(dwf!.rows.some((row) => row[0] === '맞힌 비율 50% 목표' && row[1] === '아직 못 닫음')).toBe(true);
    expect(dwf!.rows.some((row) => row[0] === '종이 신호 (주문 없음)' && String(row[1]).includes('실행 중'))).toBe(true);
    expect(r.sections.map((s) => s.title).at(-1)).toBe('작업 기록 — 최신순 1건');
    const cards = r.sections.find((s) => s.title === '계정 손익 상세');
    if (!cards || cards.kind !== 'cards') throw new Error('no cards');
    const han = cards.items[0]!;
    expect(row(han, '누적 손익 (메이커만, 11-14 17:52부터)')).toBe('+28,456원');
    expect(row(han, '지난 시험 손익')).toBe('+11,195원 · 11/30 04:45–12/1 17:57 · 207건 · 시험 중 왕복 −1,968원, 나중에 판 재고 +13,164원 (평균 매입가)');
    expect(row(han, '오늘 시험 손익')).toBe('−196원 · 12/4 01:12–11:53 · 32건');
    expect(row(han, '지금 튜닝')).toContain('오늘 11:03 시작');
    expect(han.note ?? '').not.toMatch(/IOC|out_live|split_v2|coid/i);
    const dwfRows = dwf!.kind === 'table' ? dwf!.rows : [];
    expect(dwfRows.some((row) => row[0] === '한 메이커만 손익' && row[1] === '+28,456원')).toBe(true);
    expect(dwfRows.some((row) => row[0] === '지난 시험 손익' && row[1] === '+11,195원' && String(row[2]).includes('시험 중 왕복 −1,968원') && String(row[2]).includes('나중에 판 재고 +13,164원'))).toBe(true);
    expect(dwfRows.some((row) => row[0] === '오늘 시험 손익' && row[1] === '−196원' && String(row[2]).includes('12/4 01:12–11:53') && String(row[2]).includes('32건'))).toBe(true);
    expect(dwfRows.some((row) => row[0] === '최신 · 맞힌 비율' && row[1] === '12.6%' && String(row[2]).includes('200ms'))).toBe(true);
    expect(dwfRows.some((row) => row[0] === '최신 · 잡은 비율' && row[1] === '50.2%')).toBe(true);
    expect(dwfRows.some((row) => row[0] === '이전 검증 11/07 · 기본 규칙' && String(row[1]).includes('잡은 비율 56.3%') && String(row[1]).includes('맞힌 비율 21.2%'))).toBe(true);
    expect(dwfRows.every((row) => !/C3|E2_TKyf|F4_E2|R \.|P \./.test(String(row[0]) + String(row[1])))).toBe(true);
    expect(dwfRows.some((row) => row[0] === 'IOC 라이브 시험' || row[0] === 'IOC 시험 손익')).toBe(false);
    const okx = cards.items[2]!;
    expect(row(okx, '재고')).toContain('11/27 전액 출금');
  });

});

describe('dataQualitySections (QUANT 탭 수집 품질 카드, Quant schema)', () => {
  const dq = {
    generated_kst: '2026-12-04T21:20:41+09:00',
    overall: 'breach',
    summary: '수집 이상 4건',
    collector_sys: { disk_free_gb: 1440.9, disk_pct: 32.9, mem_avail_mb: 13848, load1: 2.884765625 },
    procs: [
      { proc: 'bithumb', name: '빗썸', active: 'active', pid: 3028170, n_restarts: 0, since: 'Fri 2026-12-04 06:47:26 UTC' },
      { proc: 'gate', name: 'Gate', active: 'failed', pid: null, n_restarts: 2, since: null },
    ],
    markets: [
      { id: 'binance_spot', name: '바이낸스 현물', mode: 'listing', status: 'ok', issues: [], streams: [{ key: 'binance_spot/trade', status: 'ok', msgs_per_min: 100 }], symbols: { now: 573, universe: 573, subscribed_min: 573, expected: 536, ratio: 1.069, exchange_lists: 536 } },
      { id: 'bitget_spot', name: 'Bitget 현물', mode: 'highwater', status: 'breach', issues: ['Bitget 현물: 받는 코인이 54개야 (기준 78개)'], streams: [{ key: 'bitget_spot/trades', status: 'ok' }, { key: 'bitget_spot/book', status: 'stale' }], symbols: { now: 54, universe: 54, subscribed_min: 54, expected: 78, ratio: 0.692, exchange_lists: 3582 } },
      { id: 'orphan', name: '빈 시장', mode: 'listing', status: null, issues: null, streams: null, symbols: {} },
    ],
    open_issues: [
      { text: 'Bitget 현물: 받는 코인이 54개야 (기준 78개)', since_kst: '12-04 21:10', alerted: true },
      { text: 'Gate 현물: 받는 코인이 52개야 (기준 72개)', since_kst: '12-04 21:10', alerted: false },
    ],
    alerts_sent_this_run: [],
    thresholds: { coverage_ratio_listing: 0.97, coverage_ratio_highwater: 0.9, volume_vs_baseline: 0.5, gap_alert_s: 20, confirm_runs: 2, volume_confirm_runs: 3 },
    runtime_s: 0.9,
  };

  it('no file yet → a plain empty state, not an empty table', () => {
    const secs = dataQualitySections(null, GEN);
    expect(secs).toHaveLength(1);
    expect(secs[0]).toMatchObject({ kind: 'text', title: '수집 품질 (오더북 판매용)' });
    expect((secs[0] as { body: string }).body).toContain('아직 자료가 없어요');
  });
  it('wrong shape or an empty object → says so, never invents rows', () => {
    expect((dataQualitySections('x', GEN)[0] as { body: string }).body).toContain('읽지 못했어요');
    expect((dataQualitySections({ exchanges: [] }, GEN)[0] as { body: string }).body).toContain('비어 있어요');
  });
  it('official schema: heading, collector, thresholds, coverage vs mode threshold, issues, procs (KST, 0 restarts is 0)', () => {
    const secs = dataQualitySections(dq, Date.parse('2026-12-04T21:25:41+09:00'));
    const head = secs[0]!;
    expect(head.kind).toBe('kv');
    expect(head.title).toBe('수집 품질 (오더북 판매용) · 기준 미달 · 수집 이상 4건');
    const kv = Object.fromEntries((head as { rows: [string, string][] }).rows);
    expect(kv['점검 시각']).toBe('12-04 21:20 · 5분 전');
    expect(kv['한줄']).toBe('수집 이상 4건');
    expect(kv['수집기 디스크']).toBe('32.9% 사용 · 남은 1,441GB');
    expect(kv['수집기 메모리']).toBe('남은 13.8GB');
    expect(kv['수집기 부하']).toBe('2.9');
    expect(kv['기준']).toBe('상장 97.0% · 최고 기록 90.0% · 거래량 50.0% · 끊김 20초 · 확인 2번 · 거래량 확인 3번');
    expect(kv['이번 점검 알림']).toBe('없음');
    expect(kv['점검에 걸린 시간']).toBe('0.9초');

    const issues = secs.find((x) => x.kind === 'list') as { title: string; items: { text: string; hint?: string; at?: string }[] };
    expect(issues.title).toBe('열린 문제 2건');
    expect(issues.items[0]).toMatchObject({ text: 'Bitget 현물: 받는 코인이 54개야 (기준 78개)', hint: '알림 보냄', at: '12-04 21:10' });
    expect(issues.items[1]).toMatchObject({ hint: '아직 알림 안 보냄' });

    const markets = secs.find((x) => x.kind === 'table' && x.title.startsWith('시장 커버리지')) as { rows: string[][] };
    expect(markets.rows).toHaveLength(3);
    expect(markets.rows[0]).toEqual(['바이낸스 현물', '정상', '573 / 536 · 106.9% (기준 97.0%)', '상장 기준', '1개 정상', '—']);
    expect(markets.rows[1]![0]).toBe('Bitget 현물');
    expect(markets.rows[1]![1]).toBe('기준 미달');
    expect(markets.rows[1]![2]).toBe('54 / 78 · 69.2% (기준 90.0%) · 상장 3,582개');
    expect(markets.rows[1]![3]).toBe('최고 기록 기준');
    expect(markets.rows[1]![4]).toBe('1개 이상 · bitget_spot/book');
    expect(markets.rows[1]![5]).toContain('받는 코인이 54개야');
    expect(markets.rows[2]).toEqual(['빈 시장', '—', '—', '상장 기준', '—', '—']);

    const procs = secs.find((x) => x.kind === 'table' && x.title.startsWith('수집 프로세스')) as { rows: string[][] };
    expect(procs.rows[0]).toEqual(['빗썸', '돌아가고 있어요', '0회', '12-04 15:47', '3,028,170']);
    expect(procs.rows[1]).toEqual(['Gate', '실패했어요', '2회', '—', '—']);
  });
  it('dqSinceKst converts systemd UTC, leaves empty as —, and a stale file is marked', () => {
    expect(dqSinceKst('Fri 2026-12-04 06:47:26 UTC')).toBe('12-04 15:47');
    expect(dqSinceKst(null)).toBe('—');
    const stale = dataQualitySections(dq, Date.parse('2026-12-04T21:40:41+09:00'));
    expect(stale[0]!.title).toContain('자료가 오래됐어요');
  });
  it('is only added when asked for, and readQuantStatus always asks', async () => {
    expect(quantStatusSections(feed(), GEN).sections.some((x) => x.title.startsWith('수집 품질'))).toBe(false);
    expect(quantStatusSections(feed(), GEN, undefined, null).sections.some((x) => x.title.startsWith('수집 품질'))).toBe(true);
    expect(quantStatusSections(feed(), GEN, undefined, dq).sections.some((x) => x.title.startsWith('시장 커버리지'))).toBe(true);
  });
  it('dataQualitySection still returns the heading (empty state or kv)', () => {
    expect(dataQualitySection(null, GEN).kind).toBe('text');
    expect(dataQualitySection(dq, Date.parse('2026-12-04T21:25:41+09:00')).kind).toBe('kv');
  });
});
