import { describe, expect, it } from 'vitest';
import type { HubSection } from '../../shared/hub-types';
import type { HubDeps } from './shared';
import { VOLMAX_FILE, VOLMAX_FILE_V1, readVolmax, volmaxSections } from './quantVolmax';

const NOW = Date.parse('2026-11-12T07:00:00Z');
const acct = (n: number, week: number, over: Record<string, unknown> = {}) => ({
  id: `P${n}`, name: `페이퍼 ${n} (솔라나)`, mode: '페이퍼', week_volume_krw: week, week_target_krw: 5e9, week_progress: week / 5e9, maker_share: 0.9,
  month_volume_krw: week, grade: { current: '일반', to_purple_krw: Math.max(0, 1e9 - week), to_orange_krw: 1e10 - week },
  today_pnl_krw: -12_000 * n, week_pnl_krw: 5_000, inventory: [{ symbol: 'SOL', krw: 3_000_000 }, { symbol: 'BTC', krw: 0 }], inventory_krw_total: 3_000_000,
  status: '정상', status_reason: '', track: 'major_return', symbols: ['ETH', 'SOL'], friend_overlap_krw: 0, friend_overlap_share: 0, ...over,
});
const data = (accounts: unknown[]) => ({
  schema_version: 2, generated_at: '2026-11-12T15:59:30+09:00', mode: '페이퍼(실주문 없음)',
  strategy: {
    name: '메이저 4종 무료 수수료 거래량 전략', stage: '페이퍼 운영 (실주문 없음)', headline: '답: 최우선 호가에 양쪽 지정가를 거는 방식이 가장 낫습니다.',
    owner_decisions: ['빗썸에 서면 확인', '실거래 승인: 계정 수'], key_numbers: [{ label: '솔라나 하루 거래대금', value: '10.0억원' }, { label: '맞체결 막은 횟수', value: '0회' }],
    next_step: '1주 동안 페이퍼만 돌립니다.', updated_at: '2026-11-12T15:59:00+09:00',
  },
  totals: { accounts: accounts.length },
  accounts,
  log: [{ ts: '2026-11-12T14:00:00+09:00', text: '엔진 시작' }, { ts: '2026-11-12T15:00:00+09:00', text: '손실 한도 점검 통과 /home/max/x' }],
  health: { engine_up_minutes: 12.4, feed_age_s: { bithumb_book_age_s: { SOL: 0.2 }, bithumb_trade_age_s: { SOL: 3.1 }, binance_age_s: 0.1 }, orders: { SOL: { new: 5, cancel: 4, ioc: 0, reject: 0, ratelimited: 0 } }, selftrade_skips: 2 },
});
const deps = (raw: string | null, v1: string | null = null): HubDeps => ({ readText: async (f: string) => (f.endsWith(VOLMAX_FILE) ? raw : f.endsWith(VOLMAX_FILE_V1) ? v1 : null), home: '/home/max' }) as unknown as HubDeps;
const tableOf = (s: HubSection | undefined) => (s?.kind === 'table' ? s : (() => { throw new Error('not a table'); })());

describe('빗썸 메이저 수수료 이벤트 섹션', () => {
  it('상태판 → 표 두 장(손익 · 주 거래대금) → 접힌 로그 → 접힌 상태 정보, 카드 격자 없음', () => {
    const r = volmaxSections(data([acct(1, 1_500_000_000)]), NOW);
    expect(r.sections.map((s) => s.kind)).toEqual(['board', 'table', 'table', 'log', 'kv']);
    expect(r.sections.some((s) => s.kind === 'cards')).toBe(false);
    const [b, t, v, l, h] = r.sections as [HubSection, HubSection, HubSection, HubSection, HubSection];
    expect(b.kind === 'board' && b.note).toContain('모의 운용 · 실제 주문 없음');
    expect(b.kind === 'board' && b.rows[0]).toMatchObject({ stage: '페이퍼 운영 (실주문 없음) · 갱신 11-12 15:59', next: '1주 동안 페이퍼만 돌립니다.', decide: '빗썸에 서면 확인\n실거래 승인: 계정 수' });
    expect(b.kind === 'board' && b.decideFirst).toBe(true);
    expect(b.kind === 'board' && b.rows[0]!.numbers.map((x) => x.text)).toEqual(['솔라나 하루 거래대금 10.0억원', '맞체결 막은 횟수 0회']);
    expect(tableOf(t).columns).toEqual(['계정', '갈래', '상태', '오늘 손익', '이번 주 손익', '종목', '재고 (코인별, 원화)', '메이커 비중', '친구와 겹친 거래대금', '친구와 겹친 비율']);
    expect(tableOf(t).rows[0]).toEqual(['페이퍼 1 (솔라나)', '복귀 메이저', '정상', '−12,000원', '+5,000원', '이더리움 · 솔라나', '솔라나 +3,000,000원', '90%', '0원', '0.0%']);
    expect(tableOf(v).columns).toEqual(['계정', '갈래', '이번 주 거래대금', '이번 주 목표', '진행', '이번 달 거래대금', '퍼플까지', '오렌지까지']);
    expect(tableOf(v).rows[0]).toEqual(['페이퍼 1 (솔라나)', '복귀 메이저', '1,500,000,000원', '5,000,000,000원', '30.0%', '1,500,000,000원', '달성', '8,500,000,000원 남음']);
    expect(l.open).toBe(false);
    expect(h.open).toBe(false);
    expect(l.kind === 'log' && l.rows.map((x) => x.title)).toEqual(['손실 한도 점검 통과 …', '엔진 시작']);
    expect(r.decision).toBe('빗썸 수수료 이벤트: 빗썸에 서면 확인 외 1건');
  });

  it('계정 수에 맞춰 표 행이 늘고, 합계는 표 행을 더한 값과 같으며, id·경로는 나오지 않는다', () => {
    const r = volmaxSections(data([1, 2, 3, 4, 5].map((n) => acct(n, n * 1e8))), NOW);
    const t = tableOf(r.sections[1]);
        expect(t.rows).toHaveLength(5 + 2); // 5 accounts + 갈래 합계 + 전체 합계
    expect(t.lead).toContain('오늘 손익 −180,000원'); // −(12+24+36+48+60) 천원
    expect(tableOf(r.sections[2]).lead).toContain('이번 주 거래대금 1,500,000,000원'); // n × 1억, n=1..5
    expect(r.accounts).toBe(5);
    const j = JSON.stringify(r.sections);
    expect(j).not.toMatch(/"P\d"|\bP[1-5]\b/);
    expect(j).not.toContain('/home/');
  });

  it('정지 계정은 이유를 같이 보여 주고 정지 개수를 합계에 센다', () => {
    const r = volmaxSections(data([acct(1, 1e8, { status: '정지', status_reason: '하루 손실 한도에 닿았습니다' }), acct(2, 1e8)]), NOW);
    const t = tableOf(r.sections[1]);
    expect(t.rows[0]![2]).toBe('정지 — 하루 손실 한도에 닿았습니다');
    expect(t.lead).toContain('정지 1 · 대기 0 · 쉼 0');
  });

  it('상태 정보는 쉬운 말로 — 코인 이름은 한글, 주문 횟수는 모의라고 밝힌다', () => {
    const h = volmaxSections(data([acct(1, 1e8)]), NOW).sections[4]!;
    expect(h.kind === 'kv' && h.rows).toContainEqual(['빗썸 호가 마지막 수신', '솔라나 0.2초']);
    expect(h.kind === 'kv' && h.rows).toContainEqual(['맞체결 막은 횟수', '2회']);
    expect(h.note).toContain('실제 주문이 아닙니다');
  });

  it('정하실 일이 없으면 줄을 숨기고, 대기·쉼 개수도 합계에 센다', () => {
    const d = data([acct(1, 1e8, { status: '대기' }), acct(2, 1e8, { status: '쉼' })]);
    d.strategy.owner_decisions = [];
    const r = volmaxSections(d, NOW);
    expect(r.sections[0]!.kind === 'board' && r.sections[0]!.rows[0]!.decide).toBe('');
    expect(r.decision).toBeNull();
    expect(tableOf(r.sections[1]).lead).toContain('정지 0 · 대기 1 · 쉼 1');
  });

  it('10분 넘게 갱신 안 되면 지난 값으로 표시', () => {
    const d = { ...data([]), generated_at: '2026-11-12T10:00:00+09:00' };
    const r = volmaxSections(d, NOW);
    const b = r.sections[0]!;
    expect(b.kind === 'board' && b.rows[0]!.numbers[0]!.stale).toContain('지난 값');
    expect(r.sections[1]!.kind).toBe('text'); // no accounts yet
    expect(b.kind === 'board' && b.note).toContain('갱신 안 됨');
    expect(b.kind === 'board' && b.rows[0]!.stage).toContain('갱신 안 됨');
  });

  it('파일이 없거나 깨지면 데이터 준비 중 한 칸, 던지지 않는다', async () => {
    for (const raw of [null, '{broken', '[]']) {
      const r = await readVolmax(deps(raw), NOW);
      expect(r.sections).toHaveLength(1);
      expect(JSON.stringify(r.sections)).toContain('데이터 준비 중');
      expect(JSON.stringify(r.sections)).toContain('모의 운용 · 실제 주문 없음');
    }
  });

  it('호출할 때마다 파일을 새로 읽는다', async () => {
    let raw = JSON.stringify(data([acct(1, 1e8)]));
    const d = { readText: async () => raw, home: '/home/max' } as unknown as HubDeps;
    expect((await readVolmax(d, NOW)).accounts).toBe(1);
    raw = JSON.stringify(data([acct(1, 1e8), acct(2, 2e8)]));
    expect((await readVolmax(d, NOW)).accounts).toBe(2);
  });

  it('갈래: track 값을 화면 글자로, track_label 이 있으면 그것을 먼저, 모르는 값은 —', () => {
    const r = volmaxSections(data([
      acct(1, 1e8, { track: 'major_return' }), acct(2, 1e8, { track: 'new_api' }), acct(3, 1e8, { track: 'owner_hft' }),
      acct(4, 1e8, { track: 'owner_hft', track_label: '3 본인 블랙' }), acct(5, 1e8, { track: 'major_event' }), acct(6, 1e8, { track: 7 }), acct(7, 1e8, { track: 'toString' }), acct(8, 1e8, { track: undefined }),
    ]), NOW);
    const rows = tableOf(r.sections[1]).rows.filter((x) => !x[0]!.endsWith('합계'));
    expect(rows.map((x) => x[1])).toEqual(['복귀 메이저', '신규 API', '본인 HFT', '3 본인 블랙', '—', '—', '—', '—']);
  });

  it('갈래별로 묶고 갈래마다 합계 줄, 마지막에 전체 합계 — 합계는 보이는 행의 합이며 헤드라인과 같다', () => {
    const r = volmaxSections(data([
      acct(1, 3e8, { track: 'owner_hft', week_pnl_krw: -7 }), acct(2, 1e8, { track: 'major_return' }), acct(3, 2e8, { track: 'major_return', week_target_krw: null }), acct(4, 5e8, { track: 'new_api', week_target_krw: null, week_progress: null }),
    ]), NOW);
    const p = tableOf(r.sections[1]), v = tableOf(r.sections[2]);
    expect(p.rows.map((x) => x[0])).toEqual(['페이퍼 2 (솔라나)', '페이퍼 3 (솔라나)', '복귀 메이저 합계', '페이퍼 4 (솔라나)', '신규 API 합계', '페이퍼 1 (솔라나)', '본인 HFT 합계', '전체 합계']);
    expect(p.sum).toEqual([2, 4, 6, 7]);
    expect(p.rows[2]).toEqual(['복귀 메이저 합계', '', '계정 2개', '−60,000원', '+10,000원', '', '+6,000,000원', '', '0원', '']);
    expect(p.rows[7]![3]).toBe('−120,000원'); // −(12+24+36+48) 천원, same number as the headline
    expect(p.lead).toContain('오늘 손익 −120,000원');
    expect(v.rows.map((x) => x[0])).toEqual(p.rows.map((x) => x[0]));
    expect(v.rows[2]).toEqual(['복귀 메이저 합계', '', '300,000,000원', '—', '—', '300,000,000원', '', '']); // one of the two has no 목표 → no 합계 목표
    expect(v.rows[6]).toEqual(['본인 HFT 합계', '', '300,000,000원', '5,000,000,000원', '6.0%', '300,000,000원', '', '']);
    expect(v.rows[3]!.slice(3, 5)).toEqual(['목표 없음', '—']);
    expect(v.rows[7]![2]).toBe('1,100,000,000원');
    expect(v.lead).toContain('1,100,000,000원');
  });

  it('실제 2판 모양: 헤드라인 숫자(totals)와 표의 전체 합계가 같다', () => {
    const accounts = [
      acct(1, 733_119_899, { track: 'major_return', track_label: '1 복귀 메이저', today_pnl_krw: 14_708, inventory_krw_total: 2_172_372 }),
      acct(2, 389_708_483, { track: 'new_api', track_label: '2 신규 API', week_target_krw: null, week_progress: null, today_pnl_krw: -25_616, inventory_krw_total: 6_508_301 }),
      acct(3, 2_042_000_830, { track: 'owner_hft', track_label: '3 본인 블랙', today_pnl_krw: -129_140, inventory_krw_total: 2_383_892, symbols: ['BTC', 'ETH', 'SOL'] }),
    ];
    const d = { ...data(accounts), totals: { accounts: 3, week_volume_krw: 3_164_829_212, today_pnl_krw: -140_048, inventory_krw_total: 11_064_565 } };
    const r = volmaxSections(d, NOW);
    const p = tableOf(r.sections[1]), v = tableOf(r.sections[2]);
    expect(p.rows.at(-1)![3]).toBe('−140,048원');
    expect(v.rows.at(-1)![2]).toBe('3,164,829,212원');
    expect(p.rows.at(-1)![6]).toBe('+11,064,565원');
    expect(p.rows.at(-1)![2]).toBe(`계정 ${d.totals.accounts}개`);
  });

  it('종목은 계정의 symbols 그대로 — 비트코인·이더리움·리플·솔라나 4개 전부, 없으면 —', () => {
    const r = volmaxSections(data([acct(1, 1e8, { symbols: ['BTC', 'ETH', 'XRP', 'SOL'] }), acct(2, 1e8, { symbols: undefined }), acct(3, 1e8, { symbols: ['DOGE'] })]), NOW);
    const rows = tableOf(r.sections[1]).rows;
    expect(rows[0]![5]).toBe('비트코인 · 이더리움 · 리플 · 솔라나');
    expect(rows[1]![5]).toBe('—');
    expect(rows[2]![5]).toBe('DOGE');
  });

  it('친구와 겹친 거래대금·비율은 숫자로만 (원 단위 쉼표, %), 경고 문구 없음', () => {
    const r = volmaxSections(data([acct(1, 1e8, { friend_overlap_krw: 1_234_567, friend_overlap_share: 0.0123 }), acct(2, 1e8, { friend_overlap_krw: undefined, friend_overlap_share: undefined })]), NOW);
    const rows = tableOf(r.sections[1]).rows;
    expect(rows[0]!.slice(8)).toEqual(['1,234,567원', '1.2%']);
    expect(rows[1]!.slice(8)).toEqual(['—', '—']);
    expect(JSON.stringify(r.sections)).not.toMatch(/주의|경고|위험/);
  });

  it('폰 접힘: 계정·상태·손익 / 계정·거래대금·진행만 남기고 합계 줄은 접지 않는다', () => {
    const r = volmaxSections(data([acct(1, 1e8)]), NOW);
    const p = tableOf(r.sections[1]), v = tableOf(r.sections[2]);
    expect(p.fold!.map((i) => p.columns[i])).toEqual(['계정', '상태', '오늘 손익']);
    expect(v.fold!.map((i) => v.columns[i])).toEqual(['계정', '이번 주 거래대금', '진행']);
    expect(p.sum!.map((i) => p.rows[i]![0])).toEqual(['복귀 메이저 합계', '전체 합계']);
  });

  it('2판이 있으면 2판만 읽고(옛 자료 표시 없음), 2판이 없거나 깨졌으면 1판을 옛 자료로', async () => {
    const v2 = JSON.stringify(data([acct(1, 1e8)]));
    const v1 = JSON.stringify({ ...data([acct(9, 2e8, { track: undefined, symbols: undefined })]), schema_version: 1 });
    const ok = await readVolmax(deps(v2, v1), NOW);
    expect(ok.accounts).toBe(1);
    expect(JSON.stringify(ok.sections)).not.toContain('옛 자료');
    for (const bad of [null, '{broken', '[]', JSON.stringify({ schema_version: 1 })]) {
      const r = await readVolmax(deps(bad, v1), NOW);
      expect(JSON.stringify(r.sections)).toContain('옛 자료');
      expect(tableOf(r.sections[1]).rows[0]![1]).toBe('—');
    }
  });
});
