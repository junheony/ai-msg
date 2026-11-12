import { describe, expect, it } from 'vitest';
import type { HubSection } from '../../shared/hub-types';
import type { HubDeps } from './shared';
import { VOLMAX_FILE, readVolmax, volmaxSections } from './quantVolmax';

const NOW = Date.parse('2026-11-12T07:00:00Z');
const acct = (n: number, week: number, over: Record<string, unknown> = {}) => ({
  id: `P${n}`, name: `페이퍼 ${n} (솔라나)`, mode: '페이퍼', week_volume_krw: week, week_target_krw: 5e9, week_progress: week / 5e9, maker_share: 0.9,
  month_volume_krw: week, grade: { current: '일반', to_purple_krw: Math.max(0, 1e9 - week), to_orange_krw: 1e10 - week },
  today_pnl_krw: -12_000 * n, week_pnl_krw: 5_000, inventory: [{ symbol: 'SOL', krw: 3_000_000 }, { symbol: 'BTC', krw: 0 }], inventory_krw_total: 3_000_000,
  status: '정상', status_reason: '', ...over,
});
const data = (accounts: unknown[]) => ({
  schema_version: 1, generated_at: '2026-11-12T15:59:30+09:00', mode: '페이퍼(실주문 없음)',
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
const deps = (raw: string | null): HubDeps => ({ readText: async (f: string) => (f.endsWith(VOLMAX_FILE) ? raw : null), home: '/home/max' }) as unknown as HubDeps;
const tableOf = (s: HubSection | undefined) => (s?.kind === 'table' ? s : (() => { throw new Error('not a table'); })());

describe('빗썸 메이저 수수료 이벤트 섹션', () => {
  it('상태판 → 계정 표 → 접힌 로그 → 접힌 상태 정보, 카드 격자 없음', () => {
    const r = volmaxSections(data([acct(1, 1_500_000_000)]), NOW);
    expect(r.sections.map((s) => s.kind)).toEqual(['board', 'table', 'log', 'kv']);
    expect(r.sections.some((s) => s.kind === 'cards')).toBe(false);
    const [b, t, l, h] = r.sections as [HubSection, HubSection, HubSection, HubSection];
    expect(b.kind === 'board' && b.note).toContain('모의 운용 · 실제 주문 없음');
    expect(b.kind === 'board' && b.rows[0]).toMatchObject({ stage: '페이퍼 운영 (실주문 없음) · 갱신 11-12 15:59', next: '1주 동안 페이퍼만 돌립니다.', decide: '빗썸에 서면 확인\n실거래 승인: 계정 수' });
    expect(b.kind === 'board' && b.decideFirst).toBe(true);
    expect(b.kind === 'board' && b.rows[0]!.numbers.map((x) => x.text)).toEqual(['솔라나 하루 거래대금 10.0억원', '맞체결 막은 횟수 0회']);
    expect(tableOf(t).columns).toEqual(['계정', '갈래', '상태', '이번 주 거래대금 / 목표(50억)', '이번 달 거래대금', '퍼플까지', '오렌지까지', '오늘 손익', '이번 주 손익', '재고 (코인별, 원화)', '메이커 비중']);
    expect(tableOf(t).rows[0]).toEqual(['페이퍼 1 (솔라나)', '—', '정상', '15억 / 50억 (30%)', '15억', '달성', '85억 남음', '−1만원', '+5,000원', 'SOL +300만원', '90%']);
    expect(l.open).toBe(false);
    expect(h.open).toBe(false);
    expect(l.kind === 'log' && l.rows.map((x) => x.title)).toEqual(['손실 한도 점검 통과 …', '엔진 시작']);
    expect(r.decision).toBe('빗썸 수수료 이벤트: 빗썸에 서면 확인 외 1건');
  });

  it('계정 수에 맞춰 표 행이 늘고, 합계는 표 행을 더한 값과 같으며, id·경로는 나오지 않는다', () => {
    const r = volmaxSections(data([1, 2, 3, 4, 5].map((n) => acct(n, n * 1e8))), NOW);
    const t = tableOf(r.sections[1]);
    expect(t.rows).toHaveLength(5);
    expect(t.lead).toContain('이번 주 거래대금 15억'); // n × 1억, n=1..5
    expect(t.lead).toContain('오늘 손익 −18만원'); // −(12+24+36+48+60) 천원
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
    const h = volmaxSections(data([acct(1, 1e8)]), NOW).sections[3]!;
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

  it('갈래 열: track 필드를 화면 문구로, 없거나 모르는 값은 —', () => {
    const r = volmaxSections(data([
      acct(1, 1e8, { track: 'major_event' }), acct(2, 1e8, { track: 'newuser_api' }), acct(3, 1e8, { track: 'own_hft' }),
      acct(4, 1e8), acct(5, 1e8, { track: 'major_return' }), acct(6, 1e8, { track: 7 }), acct(7, 1e8, { track: 'toString' }),
    ]), NOW);
    expect(tableOf(r.sections[1]).rows.map((x) => x[1])).toEqual(['복귀 메이저', '신규 API', '본인 HFT', '—', '—', '—', '—']);
  });

  it('폰 접힘: 계정·상태·진행·오늘 손익만 남기도록 표시', () => {
    const t = tableOf(volmaxSections(data([acct(1, 1e8)]), NOW).sections[1]);
    expect(t.fold!.map((i) => t.columns[i])).toEqual(['계정', '상태', '이번 주 거래대금 / 목표(50억)', '오늘 손익']);
  });
});
