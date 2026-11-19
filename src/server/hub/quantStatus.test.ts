import { describe, expect, it } from 'vitest';
import type { HubCardItem, HubSection } from '../../shared/hub-types';
import { QUANT_STATUS_FILE, quantStatusSections, readQuantStatus } from './quantStatus';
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

const cardsOf = (secs: HubSection[]): HubCardItem[] => { const c = secs[0]!; if (c.kind !== 'cards') throw new Error(`not cards: ${c.kind}`); return c.items; };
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
  it('세 엔진 카드 · 확인할 일 · 작업 기록 · 잡 · 재고 순서, 엔진은 피드에 있는 것만', () => {
    const r = quantStatusSections(feed(), GEN + 3 * 60_000);
    expect(r.missing).toBeNull();
    expect(r.stale).toBe(false);
    expect(r.ageMin).toBe(3);
    expect(r.sections.map((s) => s.title)).toEqual(['엔진 3개 — 지금 상태', '확인할 일 0건', '작업 기록 — 최신순 1건', '연구 · 작업 잡 2개 (IOC 1 · 진행 중 1)', '재고 — 코인 2개']);
    expect(cardsOf(r.sections).map((c) => c.title)).toEqual(['Han · 빗썸', '천억 · 빗썸', 'OKX · OKX']);
    const two = feed(); delete (two.engines as Record<string, unknown>).cheon;
    expect(cardsOf(quantStatusSections(two, GEN).sections).map((c) => c.title)).toEqual(['Han · 빗썸', 'OKX · OKX']); // 없는 엔진을 지어내지 않는다
  });

  it('매매와 재고평가는 따로, 분리 전 금액이 있으면 그 줄도 (원 · 정수)', () => {
    const [han, cheon] = cardsOf(quantStatusSections(feed(), GEN).sections);
    expect(row(han!, '오늘 손익')).toBe('−2,877원');
    expect(row(han!, '오늘 · 매매')).toBe('−243원');
    expect(row(han!, '오늘 · 재고평가')).toBe('−2,634원');
    expect(row(han!, '오늘 · 분리 전')).toBeUndefined();
    expect(row(han!, '누적 손익 (11-17 09:00부터)')).toBe('−151,234원');
    expect(row(cheon!, '오늘 · 분리 전')).toBe('−351원');
    expect(row(cheon!, '오늘 · 매매')).toBe('0원');
    expect(cheon!.note).toContain('11/20 01:48 이전 −351원은 분리 전');
    expect(han!.note).toContain('자동 조정: 스프레드 2틱 → 3틱');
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
    expect(r.headline).toMatch(/^Quant 상태 31분 전 · 30분 넘게 갱신 안 됨 · /);
    expect(r.sections[0]!.note).toContain('31분 전 · 30분 넘게 갱신 안 됨');
    expect(row(cardsOf(r.sections)[0]!, '오늘 손익')).toBe('−2,877원');
  });

  it('헤드라인의 확인할 일 수 = 목록 줄 수 (stop → bad, warn → warn)', () => {
    const r = quantStatusSections(feed({ issues: [{ engine: 'Han', level: 'stop', text: '일 한도 80%' }, { engine: 'OKX', level: 'warn', text: '지표 늦음' }] }), GEN);
    const list = r.sections[1]!;
    if (list.kind !== 'list') throw new Error(list.kind);
    expect(r.issues).toBe(2);
    expect(list.title).toBe(`확인할 일 ${list.items.length}건`);
    expect(r.headline).toMatch(new RegExp(`확인할 일 ${list.items.length}건$`));
    expect(list.items.map((i) => i.level)).toEqual(['bad', 'warn']);
    const none = quantStatusSections(feed(), GEN).sections[1]!;
    expect(none).toMatchObject({ title: '확인할 일 0건', items: [{ text: '확인할 일 없음', level: 'ok' }] });
  });

  it('헤드라인: 나이 · 엔진별 상태와 오늘 손익(엔진 통화) · 확인할 일', () => {
    expect(quantStatusSections(feed(), GEN + 2 * 60_000).headline).toBe('Quant 상태 2분 전 · Han 살아 있음 오늘 −2,877원 · 천억 살아 있음 오늘 −343원 · OKX 멈춤 오늘 −$10.47 · 확인할 일 0건');
  });

  it('Han mode 가 실주문이면 real', () => {
    expect(quantStatusSections(feed(), GEN).real).toBe(true);
    const paper = feed(); ((paper.engines as Record<string, Record<string, unknown>>).han!).mode = '모의 실주문(전송 안 함)';
    expect(quantStatusSections(paper, GEN).real).toBe(false);
  });

  it('잡 표: 진행 중이 먼저, 작업 기록은 무엇을 · 어디까지', () => {
    const secs = quantStatusSections(feed(), GEN).sections;
    const jobs = secs[3]!, log = secs[2]!;
    if (jobs.kind !== 'table' || log.kind !== 'table') throw new Error('table');
    expect(jobs.rows.map((r) => r[0])).toEqual(['IOC', '연구']);
    expect(log.columns).toEqual(['시각', '엔진', '무엇을', '어디까지', '출처']);
    expect(log.rows[0]).toEqual(['11-20 01:49', 'Han', '스프레드 조정', '3틱 적용', 'loop']);
  });

  it('형식이 다르면 숫자 없이 「자료 없음」', () => {
    const r = quantStatusSections(feed({ schema_version: 2 }), GEN);
    expect(r.missing).toContain('schema_version 2');
    expect(r.sections).toEqual([expect.objectContaining({ kind: 'text', title: '엔진 상태', body: expect.stringContaining('자료 없음') })]);
    expect(r.headline).toMatch(/^Quant 상태 자료 없음 — /);
  });
});

describe('readQuantStatus', () => {
  it('파일이 없으면 「자료 없음」, 깨진 JSON 도 「자료 없음」 (던지지 않음)', async () => {
    expect((await readQuantStatus(deps({}), GEN)).headline).toBe('Quant 상태 자료 없음 — 피드 파일이 없거나 읽지 못했습니다');
    const broken = await readQuantStatus(deps({ [QUANT_STATUS_FILE]: '{"schema_version": 1, "engines": ' }), GEN);
    expect(broken.missing).toBe('피드 파일이 없거나 읽지 못했습니다');
    expect(broken.sections[0]).toMatchObject({ kind: 'text', body: expect.stringContaining('자료 없음') });
  });

  it('요청마다 파일을 새로 읽는다 (캐시 없음): 바뀐 내용이 바로 보인다', async () => {
    const files: Record<string, string> = { [QUANT_STATUS_FILE]: JSON.stringify(feed()) };
    const reads: string[] = [];
    const d = deps(files, reads);
    const a = await readQuantStatus(d, GEN);
    files[QUANT_STATUS_FILE] = JSON.stringify(feed({ issues: [{ engine: 'Han', level: 'warn', text: 'x' }] }));
    const b = await readQuantStatus(d, GEN);
    expect(reads).toEqual([`${HOME}/${QUANT_STATUS_FILE}`, `${HOME}/${QUANT_STATUS_FILE}`]);
    expect([a.issues, b.issues]).toEqual([0, 1]);
  });
});
