import { describe, expect, it } from 'vitest';
import type { HubSection } from '../../shared/hub-types';
import type { HubDeps } from './shared';
import { EVENT_GROUP, LAST_GOOD_MS, SIM_BADGE, VOLMAX_FILE, VOLMAX_FILE_V1, readVolmax, volmaxSections as rawSections, type VolmaxRead } from './quantVolmax';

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
/** The paper numbers now sit in one folded 모의 group: unwrap it so `top` = the 갈래별 요약, `rest` = 계정별 상세 둘 + 기록·상태, `headline` = the group's paper line. */
const flat = (r: VolmaxRead): VolmaxRead => {
  const g = r.top[0];
  if (g?.kind !== 'group') throw new Error('not a group');
  return { ...r, top: g.sections.slice(0, 1), rest: [...g.sections.slice(1), ...r.rest], headline: g.lead ?? '' };
};
const volmaxSections = (...a: Parameters<typeof rawSections>): VolmaxRead => flat(rawSections(...a));
const tableOf = (s: HubSection | undefined) => (s?.kind === 'table' ? s : (() => { throw new Error('not a table'); })());

describe('빗썸 수수료 이벤트 섹션', () => {
  it('모의 숫자는 접힌 묶음 하나에: 회색 배지 「모의 · 실돈 아님」, 계정별 상세 둘도 그 안, 페이지 헤드라인은 Han 실계좌', () => {
    const r = rawSections({ ...data([acct(1, 1e9)]), han: { mode: '실주문 LIVE', real_money: true, dryrun: false, session_pnl_krw: 100, inventory_mtm_krw: 19, today_pnl_krw: 119, today_volume_krw: 2e8, week_volume_krw: 2e8, generated_at: '2026-11-12T15:59:30+09:00' } }, NOW);
    expect(r.top).toHaveLength(1);
    expect(r.top[0]).toMatchObject({ kind: 'group', title: EVENT_GROUP, badge: SIM_BADGE, sim: true, open: false });
    const g = r.top[0]!.kind === 'group' ? r.top[0]! : null;
    expect(g!.sections.map((x) => x.title)).toEqual(['갈래별 요약', '계정별 상세 · 손익 (계정 1개)', '계정별 상세 · 주 거래대금']);
    expect(g!.lead).toContain('모의 손실');
    expect(r.headline).toBe('실계좌 Han 오늘 +119원 · 거래대금 200,000,000원 · 5억 하한 40.0% 채움');
    expect(r.headline).not.toMatch(/모의|복귀|신규 API|수수료 가정/);
    expect(r.rest.map((x) => x.kind)).toEqual(['log', 'kv']);
  });

  it('맨 위는 표 한 장(갈래당 한 줄 + 전체 합계). 접힌 상세·로그·상태는 rest, 카드 격자·현황판 없음', () => {
    const r = volmaxSections(data([acct(1, 1_500_000_000)]), NOW);
    expect(r.top.map((s) => s.kind)).toEqual(['table']);
    expect(r.rest.map((s) => s.kind)).toEqual(['table', 'table', 'log', 'kv']);
    expect([...r.top, ...r.rest].some((s) => s.kind === 'cards' || s.kind === 'board')).toBe(false);
    expect(r.rest.every((s) => s.open === false)).toBe(true);
    const t = tableOf(r.top[0]);
    expect(t.columns).toEqual(['갈래', '상태', '오늘 거래대금', '주 거래대금'.replace('주', '주 누적'), '오늘 손익', '오렌지 예상일']); // 목표(100억) 대비 % 는 뺌 (합계가 200% 를 넘어 실적처럼 읽힘)
    expect(t.rows[0]).toEqual(['복귀 메이저', '정상', '—', '1,500,000,000원', '−12,000원', '—']);
    expect(t.rows.at(-1)).toEqual(['전체 합계', '정상', '—', '1,500,000,000원', '−12,000원', '']);
    expect(t.sum).toEqual([1]);
    expect(t.lead).toContain('비트코인 · 이더리움 · 리플 · 솔라나 (4종목 모두 사용)');
    expect(t.lead).toContain('10,000,000,000원');
  });

  it('정하실 일은 실거래 시작 하나뿐 — 서면 확인·종목 선택은 자료에 남아 있어도 나오지 않는다 (잔고 조회 문구는 설정값)', () => {
    const r = volmaxSections(data([acct(1, 1e8)]), NOW);
    expect(r.decision).toBe('정하실 일 없음'); // 실거래 시작(판돈 입금) 결정은 11/14 Han 가동으로 끝남
    const j = JSON.stringify([r.top, r.rest, r.decision]);
    expect(j).not.toContain('서면');
    expect(j).not.toContain('계정 수');
    expect(j).not.toContain('IOC');
  });

  it('갈래별 한 줄: 오늘 거래대금·오렌지 예상일은 자료(today_volume_krw, orange_eta)가 있을 때만 값, 없으면 —', () => {
    const r = volmaxSections(data([
      acct(1, 2e9, { track: 'major_return', today_volume_krw: 3e8, orange_eta: '2026-11-15' }), acct(2, 1e9, { track: 'major_return', today_volume_krw: 1e8, orange_eta: '2026-11-17' }),
      acct(3, 5e8, { track: 'new_api' }), acct(4, 3e9, { track: 'owner_hft' }),
    ]), NOW);
    const t = tableOf(r.top[0]);
    expect(t.rows.map((x) => x[0])).toEqual(['복귀 메이저', '신규 API', '수수료 가정 테스트(실돈 아님)', '전체 합계']);
    expect(t.rows[0]).toEqual(['복귀 메이저', '정상', '400,000,000원', '3,000,000,000원', '−36,000원', '11/15']);
    expect(t.rows[1]![2]).toBe('—'); // no today_volume on a 신규 API account, but others have it → that row sums to nothing
    expect(t.rows[1]![5]).toBe('—');
  });

  it('오렌지 예상일: 계정에 없으면 key_numbers 의 「N주차 오렌지」 날짜를 N번째 갈래에 (최단)으로', () => {
    const d = data([acct(1, 1e8, { track: 'major_return' }), acct(2, 1e8, { track: 'new_api' })]);
    d.strategy.key_numbers = [{ label: '1주차 오렌지 최단 도달', value: '2026-11-15 (가정)' }, { label: '솔라나 하루 거래대금', value: '10.0억원' }];
    const t = tableOf(volmaxSections(d, NOW).top[0]);
    expect(t.rows[0]![5]).toBe('11/15 (최단)');
    expect(t.rows[1]![5]).toBe('—');
    expect(JSON.stringify(volmaxSections(d, NOW))).not.toContain('솔라나 하루 거래대금'); // the number wall is gone
  });

  it('헤드라인은 표와 같은 값에서: 수익 갈래·손실 갈래의 오늘 손익이 표의 오늘 손익 칸과 같다', () => {
    const accounts = [
      acct(1, 7e8, { track: 'major_return', today_pnl_krw: 20_000 }), acct(2, 4e8, { track: 'new_api', today_pnl_krw: 10_000 }), acct(3, 2e9, { track: 'owner_hft', today_pnl_krw: -50_000 }),
    ];
    const r = volmaxSections(data(accounts), NOW);
    expect(r.headline).toBe('복귀 메이저·신규 API는 오늘 모의 수익(+20,000원, +10,000원), 수수료 가정 테스트(실돈 아님)는 오늘 모의 손실(−50,000원)입니다');
    const t = tableOf(r.top[0]);
    for (const row of t.rows.slice(0, 3)) expect(r.headline).toContain(row[4]!); // 헤드라인 숫자 = 표 칸
    expect(t.rows.at(-1)![3]).toBe('3,100,000,000원'); // headline-side set and table total are the same accounts
    expect(r.accounts).toBe(3);
  });

  it('계정 수에 맞춰 행이 늘고, 접힌 상세의 합계는 표 행을 더한 값과 같으며, id·경로는 나오지 않는다', () => {
    const r = volmaxSections(data([1, 2, 3, 4, 5].map((n) => acct(n, n * 1e8))), NOW);
    const [pnl, vol] = r.rest as [HubSection, HubSection];
    expect(tableOf(pnl).rows).toHaveLength(5 + 2); // 5 accounts + 갈래 합계 + 전체 합계
    expect(tableOf(pnl).lead).toContain('오늘 손익 −180,000원'); // −(12+24+36+48+60) 천원
    expect(tableOf(r.top[0]).rows.at(-1)![4]).toBe('−180,000원');
    expect(tableOf(vol).lead).toContain('이번 주 거래대금 1,500,000,000원');
    expect(r.accounts).toBe(5);
    const j = JSON.stringify([r.top, r.rest]);
    expect(j).not.toMatch(/"P\d"|\bP[1-5]\b/);
    expect(j).not.toContain('/home/');
  });

  it('정지 계정은 상세 표에 이유를 같이 보여 주고 정지 개수를 합계에 센다', () => {
    const r = volmaxSections(data([acct(1, 1e8, { status: '정지', status_reason: '하루 손실 한도에 닿았습니다' }), acct(2, 1e8)]), NOW);
    const t = tableOf(r.rest[0]);
    expect(t.rows[0]![2]).toBe('정지 — 하루 손실 한도에 닿았습니다');
    expect(t.lead).toContain('정지 1 · 대기 0 · 쉼 0');
    expect(tableOf(r.top[0]).rows[0]![1]).toBe('정지 1 · 정상 1');
  });

  it('상태 정보는 쉬운 말로 — 코인 이름은 한글, 주문 횟수는 모의라고 밝힌다', () => {
    const h = volmaxSections(data([acct(1, 1e8)]), NOW).rest.at(-1)!;
    expect(h.kind === 'kv' && h.rows).toContainEqual(['빗썸 호가 마지막 수신', '솔라나 0.2초']);
    expect(h.kind === 'kv' && h.rows).toContainEqual(['맞체결 막은 횟수', '2회']);
    expect(h.note).toContain('실제 주문이 아닙니다');
  });

  it('10분 넘게 갱신 안 되면 헤드라인과 표에 지난 값 표시, 계정이 없으면 글 한 줄', () => {
    const d = { ...data([]), generated_at: '2026-11-12T10:00:00+09:00' };
    const r = volmaxSections(d, NOW);
    expect(r.top[0]!.kind).toBe('text'); // no accounts yet
    expect(r.headline).toContain('갱신 안 됨');
    const t = tableOf(volmaxSections({ ...data([acct(1, 1e8)]), generated_at: '2026-11-12T10:00:00+09:00' }, NOW).top[0]);
    expect(t.note).toContain('갱신 안 됨');
  });

  it('파일이 없거나 깨지면 데이터 준비 중 한 칸, 던지지 않는다', async () => {
    for (const raw of [null, '{broken', '[]']) {
      const r = flat(await readVolmax(deps(raw), NOW));
      expect(r.top).toHaveLength(1);
      expect(r.rest).toHaveLength(0);
      expect(JSON.stringify(r.top)).toContain('데이터 준비 중');
      expect(JSON.stringify(r.top)).toContain('모의 운용 · 실제 주문 없음');
    }
  });

  it('호출할 때마다 파일을 새로 읽는다', async () => {
    let raw = JSON.stringify(data([acct(1, 1e8)]));
    const d = { readText: async () => raw, home: '/home/max' } as unknown as HubDeps;
    expect((await readVolmax(d, NOW)).accounts).toBe(1);
    raw = JSON.stringify(data([acct(1, 1e8), acct(2, 2e8)]));
    expect((await readVolmax(d, NOW)).accounts).toBe(2);
  });

  it('갈래: track 값을 화면 글자로, 알려진 track 은 파일의 track_label 보다 앞, 모르는 값은 track_label 의 숫자 뗀 이름 또는 —', () => {
    const r = volmaxSections(data([
      acct(1, 1e8, { track: 'major_return' }), acct(2, 1e8, { track: 'new_api' }), acct(3, 1e8, { track: 'owner_hft' }),
      acct(4, 1e8, { track: 'owner_hft', track_label: '3 본인 블랙' }), acct(5, 1e8, { track: 'major_event' }), acct(6, 1e8, { track: 7 }), acct(7, 1e8, { track: 'toString' }), acct(8, 1e8, { track: undefined }),
      acct(9, 1e8, { track: 'x', track_label: '4 신규 실험' }),
    ]), NOW);
    const rows = tableOf(r.rest[0]).rows.filter((x) => !x[0]!.endsWith('합계'));
    expect(rows.map((x) => x[1])).toEqual(['복귀 메이저', '신규 API', '수수료 가정 테스트(실돈 아님)', '수수료 가정 테스트(실돈 아님)', '—', '—', '—', '—', '신규 실험']);
  });

  it('상세 표: 갈래별로 묶고 갈래마다 합계 줄, 마지막에 전체 합계 — 맨 위 표의 전체 합계와 같은 숫자', () => {
    const r = volmaxSections(data([
      acct(1, 3e8, { track: 'owner_hft', week_pnl_krw: -7 }), acct(2, 1e8, { track: 'major_return' }), acct(3, 2e8, { track: 'major_return', week_target_krw: null }), acct(4, 5e8, { track: 'new_api', week_target_krw: null, week_progress: null }),
    ]), NOW);
    const p = tableOf(r.rest[0]), v = tableOf(r.rest[1]);
    expect(p.rows.map((x) => x[0])).toEqual(['페이퍼 2 (솔라나)', '페이퍼 3 (솔라나)', '복귀 메이저 합계', '페이퍼 4 (솔라나)', '신규 API 합계', '페이퍼 1 (솔라나)', '수수료 가정 테스트(실돈 아님) 합계', '전체 합계']);
    expect(p.sum).toEqual([2, 4, 6, 7]);
    expect(p.rows[7]![3]).toBe('−120,000원');
    expect(tableOf(r.top[0]).rows.at(-1)![4]).toBe(p.rows[7]![3]);
    expect(v.rows[2]).toEqual(['복귀 메이저 합계', '', '300,000,000원 / 20,000,000,000원', '1.5%', '', '', '전환 중']);
    expect(v.rows[7]![2]).toBe('1,100,000,000원 / 40,000,000,000원');
    expect(tableOf(r.top[0]).rows.at(-1)![3]).toBe(v.rows[7]![2]!.split(' / ')[0]);
  });

  it('종목은 계정의 symbols 그대로 (상세 표) — 비트코인·이더리움·리플·솔라나 전부, 없으면 —', () => {
    const r = volmaxSections(data([acct(1, 1e8, { symbols: ['BTC', 'ETH', 'XRP', 'SOL'] }), acct(2, 1e8, { symbols: undefined }), acct(3, 1e8, { symbols: ['DOGE'] })]), NOW);
    const rows = tableOf(r.rest[0]).rows;
    expect(rows[0]![5]).toBe('비트코인 · 이더리움 · 리플 · 솔라나');
    expect(rows[1]![5]).toBe('—');
    expect(rows[2]![5]).toBe('DOGE');
  });

  it('폰 접힘: 맨 위 표는 갈래·주 누적·오늘 손익만 남기고 합계 줄은 접지 않는다', () => {
    const r = volmaxSections(data([acct(1, 1e8)]), NOW);
    const t = tableOf(r.top[0]);
    expect(t.fold!.map((i) => t.columns[i])).toEqual(['갈래', '주 누적 거래대금', '오늘 손익']);
    expect(t.sum!.map((i) => t.rows[i]![0])).toEqual(['전체 합계']);
    expect(t.strong!.map((i) => t.columns[i])).toEqual(['주 누적 거래대금', '오늘 손익']);
  });

  it('2판이 있으면 2판만 읽고(옛 자료 표시 없음), 2판이 없거나 깨졌으면 1판을 옛 자료로', async () => {
    const v2 = JSON.stringify(data([acct(1, 1e8)]));
    const v1 = JSON.stringify({ ...data([acct(9, 2e8, { track: undefined, symbols: undefined })]), schema_version: 1 });
    const ok = flat(await readVolmax(deps(v2, v1), NOW));
    expect(ok.accounts).toBe(1);
    expect(JSON.stringify([ok.top, ok.rest, ok.headline])).not.toContain('옛 자료');
    for (const bad of [null, '{broken', '[]', JSON.stringify({ schema_version: 1 })]) {
      const r = flat(await readVolmax(deps(bad, v1), NOW));
      expect(r.headline).toContain('옛 자료');
      expect(tableOf(r.rest[0]).rows[0]![1]).toBe('—');
    }
  });

  it('주 거래대금 표: 목표는 계정마다 100억(자료의 옛 50억 week_target_krw 는 안 씀), 열 이름·진행·합계 목표', () => {
    const r = volmaxSections(data([acct(1, 1e9), acct(2, 2e9, { week_target_krw: 5e9 })]), NOW);
    const v = tableOf(r.rest[1]);
    expect(v.columns[2]).toBe('이번 주 거래대금 / 목표(100억)');
    expect(v.rows[0]![2]).toBe('1,000,000,000원 / 10,000,000,000원');
    expect(v.rows[1]![2]).toBe('2,000,000,000원 / 10,000,000,000원');
    expect(v.rows[1]![3]).toBe('20.0%');
    expect(v.rows.at(-1)![2]).toBe('3,000,000,000원 / 20,000,000,000원');
    expect(v.lead).toContain('목표 20,000,000,000원');
  });

  it('strategy.orange_goal_krw 가 있으면 그 값이 목표', () => {
    const d = data([acct(1, 1e9)]);
    (d.strategy as Record<string, unknown>).orange_goal_krw = 2e10;
    expect(tableOf(volmaxSections(d, NOW).rest[1]).rows[0]![2]).toBe('1,000,000,000원 / 20,000,000,000원');
  });

  it('종목별 거래대금: week_volume_by_symbol(객체·배열 둘 다)이 있으면 4종목 분해, 없으면 「전환 중」', () => {
    const r = volmaxSections(data([
      acct(1, 1e9, { week_volume_by_symbol: { BTC: 4e8, ETH: 3e8, SOL: 3e8 } }),
      acct(2, 1e9, { week_volume_by_symbol: [{ symbol: 'XRP', volume_krw: 1e9 }] }), acct(3, 1e9),
    ]), NOW);
    const v = tableOf(r.rest[1]);
    const last = v.columns.length - 1;
    expect(v.columns[last]).toBe('종목별 거래대금 (이번 주)');
    expect(v.rows[0]![last]).toBe('비트코인 400,000,000원 · 이더리움 300,000,000원 · 리플 없음 · 솔라나 300,000,000원');
    expect(v.rows[1]![last]).toBe('비트코인 없음 · 이더리움 없음 · 리플 1,000,000,000원 · 솔라나 없음');
    expect(v.rows[2]![last]).toBe('전환 중');
    expect(v.rows.at(-1)![last]).toBe('전환 중');
    const all = tableOf(volmaxSections(data([acct(1, 1e9, { week_volume_by_symbol: { BTC: 1e9 } }), acct(2, 1e9, { week_volume_by_symbol: { BTC: 5e8, SOL: 5e8 } })]), NOW).rest[1]);
    expect(all.rows.at(-1)![all.columns.length - 1]).toBe('비트코인 1,500,000,000원 · 이더리움 0원 · 리플 0원 · 솔라나 500,000,000원');
  });

  it('이번 달 거래대금: 모든 계정에서 이번 주와 같으면 열을 숨기고 「12월 적용 기준」, 다르면 보인다', () => {
    const same = tableOf(volmaxSections(data([acct(1, 1e9)]), NOW).rest[1]);
    expect(same.columns).not.toContain('이번 달 거래대금');
    expect(same.lead).toContain('12월 적용 기준');
    const diff = tableOf(volmaxSections(data([acct(1, 1e9, { month_volume_krw: 4e9 })]), NOW).rest[1]);
    expect(diff.columns).toContain('이번 달 거래대금');
    expect(diff.rows[0]![4]).toBe('4,000,000,000원');
    expect(diff.lead).not.toContain('12월');
  });

  it('재고 → 순포지션: 라벨과 한 줄 설명(시작 보유 대비 증감, 보유 전체 평가액 아님), 합계는 표와 같은 값', () => {
    const r = volmaxSections(data([acct(1, 1e9, { inventory_krw_total: -7_090_000, inventory: [{ symbol: 'SOL', krw: -7_090_000 }] })]), NOW);
    const p = tableOf(r.rest[0]);
    expect(p.columns[6]).toBe('순포지션 (코인별, 원화)');
    expect(p.tips?.[6]).toContain('보유 코인 전체 평가액이 아님');
    expect(p.lead).toContain('순포지션 −7,090,000원');
    expect(p.rows.at(-1)![6]).toBe('−7,090,000원');
    expect(JSON.stringify(r.rest)).not.toContain('재고');
  });

  it('갈래: 실제 2판 필드(track + track_label)가 오면 모든 행의 갈래 칸이 채워진다', () => {
    const r = volmaxSections(data([
      acct(1, 1e8, { track: 'major_return', track_label: '1 복귀 메이저' }), acct(2, 1e8, { track: 'new_api', track_label: '2 신규 API' }), acct(3, 1e8, { track: 'owner_hft', track_label: '3 본인 블랙' }),
    ]), NOW);
    for (const t of [tableOf(r.rest[0]), tableOf(r.rest[1])]) expect(t.rows.filter((x) => !x[0]!.endsWith('합계')).map((x) => x[1])).toEqual(['복귀 메이저', '신규 API', '수수료 가정 테스트(실돈 아님)']);
  });
});

describe('실계좌 머리가 깜박이지 않게 (파일을 다시 쓰는 순간)', () => {
  it('한 번 못 읽으면 3분 안에서는 직전 자료로 그리고, 그보다 오래되면 「수집 전」으로 돌아간다', async () => {
    const han = { mode: '실주문 LIVE', real_money: true, dryrun: false, status: '정상', today_pnl_krw: 119, generated_at: '2026-11-12T15:59:30+09:00' };
    let raw: string | null = JSON.stringify({ ...data([acct(1, 1e9)]), han });
    const d = { readText: async () => raw, home: '/home/max' } as unknown as HubDeps;
    const first = await readVolmax(d, NOW);
    expect(first.live[0]).toMatchObject({ kind: 'live', real: true });
    raw = '{"schema_version": 2, "han": {'; // 쓰는 도중의 반쪽 파일
    const blink = await readVolmax(d, NOW + 5_000);
    expect(blink.live[0]).toMatchObject({ kind: 'live', real: true });
    expect(blink.accounts).toBe(1);
    raw = null;
    const gone = await readVolmax(d, NOW + LAST_GOOD_MS + 1);
    expect(gone.live[0]).toMatchObject({ kind: 'live', real: false });
    expect(gone.accounts).toBe(0);
    // 모의 엔진이 han 없이 같은 파일을 다시 써도 3분 안에서는 직전 han 으로 (12KB/22KB 번갈아 쓰기)
    raw = JSON.stringify({ ...data([acct(1, 1e9)]), han });
    await readVolmax(d, NOW + 400_000);
    raw = JSON.stringify(data([acct(1, 1e9), acct(2, 1e9)]));
    const paperOnly = await readVolmax(d, NOW + 460_000);
    expect(paperOnly.live[0]).toMatchObject({ kind: 'live', real: true });
    expect(paperOnly.accounts).toBe(2); // 모의 숫자는 새 파일 그대로
    expect((await readVolmax(d, NOW + 400_000 + LAST_GOOD_MS + 1)).live[0]).toMatchObject({ kind: 'live', real: false });
    // 다른 deps(다른 서버 · 테스트)에는 새지 않는다
    expect((await readVolmax({ readText: async () => null, home: '/x' } as unknown as HubDeps, NOW)).accounts).toBe(0);
  });
});
