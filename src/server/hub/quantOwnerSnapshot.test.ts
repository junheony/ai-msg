import { describe, expect, it } from 'vitest';
import type { HubSection } from '../../shared/hub-types';
import { ownerSnapshotSections } from './quantOwnerSnapshot';

const NOW = Date.parse('2026-12-06T17:30:00+09:00');
const AT = new Date(NOW).toISOString();
const engine = (key = 'han', extra: Record<string, unknown> = {}) => ({ key, state: '돌아가는 중', source_ok: true, state_observed_at: AT, last_heartbeat_at: AT, mode: 'live', today: 12, today_date_kst: '2026-12-06', today_observed_at: AT, total: 200, pnl_basis: key === 'han' ? 'maker_only' : 'as_reported', ...extra });
const fallback: HubSection[] = [{ kind: 'cards', title: '우리 계정 3개', items: [{ title: '한', sub: 'PAPER ONLY', badge: '돌아가는 중', rows: [{ label: '오늘 시험 손익', value: '−777원' }] }] }];
const snapshot = (items = [engine()], more: Record<string, unknown>[] = []) => ({ schema_version: 2, source_observed_at: AT, tabs: [{ tab: 'now', sections: [{ id: 'engines', kind: 'engine_cards', asof: AT, summary_ko: '계정 설명\n숨길 줄', items }, ...more] }] });
const convert = (snap: unknown) => ownerSnapshotSections(snap, NOW, fallback, () => ({ kind: 'text', title: '친구', body: '친구', note: '관측 설명' }))!;
const accounts = (snap: unknown) => {
  const section = convert(snap).sections[0]!;
  if (section.kind !== 'cards') throw new Error('cards');
  return section.items;
};

describe('owner snapshot schema 2', () => {
  it('uses engine KST day, not fresh section asof, for old PnL and handles the KST midnight boundary', () => {
    const result = accounts(snapshot([engine(), engine('cheon', { today_date_kst: '2026-11-21', today: -123 }), engine('okx', { today_date_kst: '2026-11-20', today: 0 })]));
    expect(result[0]?.rows[0]).toEqual({ label: '오늘 손익', value: '+12원', status: 'ok' });
    expect(result[1]?.rows[0]).toEqual({ label: '마지막 기록 2026-11-21', value: '−123원', status: 'bad' });
    expect(result[2]?.rows[0]).toEqual({ label: '마지막 기록 2026-11-20', value: '$0' });
    const atMidnight = ownerSnapshotSections(snapshot(), Date.parse('2026-12-05T15:00:00Z'), [], () => ({ kind: 'text', title: '', body: '' }))!;
    expect(JSON.stringify(atMidnight.sections[0])).toContain('오늘 손익');
  });

  it('maps explicit trial interval and historical PnL without status.json fallback', () => {
    const result = accounts(snapshot([engine('han', { trial: { today_pnl: -947, historical_pnl: -6521, currency: 'KRW', from: '2026-12-04T01:12:15+09:00', to: '2026-12-04T21:37:35+09:00' } })]))[0]!;
    expect(result.rows[2]).toEqual({ label: '시험 구간 12/4 01:12–21:37', value: '−947원', status: 'bad' });
    expect(result.rows.at(-1)).toMatchObject({ label: '지난 시험 손익', value: '−6,521원' });
    expect(result.rows.findIndex(row => row.label === '지난 시험 손익')).toBeGreaterThan(2);
    expect(JSON.stringify(result)).not.toMatch(/오늘 시험 손익|777/);
    expect(result.detail).toContain('메이커만');
    expect(result.detail).toContain('손익 관측 12-06 17:30');
    for (const trial of [undefined, null, { today_pnl: null, from: AT, to: AT }, { today_pnl: -947, from: null, to: AT }, { today_pnl: -947, from: AT, to: null }]) {
      expect(accounts(snapshot([engine('han', { trial })]))[0]!.rows.some(row => /시험 구간|오늘 시험/.test(row.label))).toBe(false);
    }
  });

  it('uses authoritative live/paper modes and treats failed or stale heartbeat evidence conservatively', () => {
    const result = accounts(snapshot([
      engine('han', { source_ok: false, missing_reason_ko: '원천 읽기 실패\n상세' }),
      engine('cheon', { mode: 'paper', last_heartbeat_at: '2026-11-21T00:00:00+09:00' }),
      engine('okx', { mode: 'unknown', state_observed_at: null }),
    ]));
    expect(result[0]).toMatchObject({ badge: '확인 불가', badgeTone: 'warn', sub: '실계좌 · 읽기 전용', note: '원천 읽기 실패' });
    expect(result[1]).toMatchObject({ badge: '이전 상태 · 돌아가는 중', badgeTone: 'warn', sub: 'PAPER ONLY · 읽기 전용' });
    expect(result[2]?.badge).toBe('이전 상태 · 돌아가는 중');
    expect(result[2]?.sub).toContain('PAPER ONLY');
    expect(accounts(snapshot())[0]?.badge).toBe('돌아가는 중');
    expect(accounts(snapshot([engine('han', { intentional_stop: true })]))[0]?.badge).toBe('의도적 정지');
    expect(accounts(snapshot([engine('han', { last_heartbeat_at: null })]))[0]?.badgeTone).toBe('warn');
  });

  it('distinguishes unmeasured gap from measured zero and preserves missing archive measurements', () => {
    const sections = convert(snapshot([], [
      { id: 'aws', kind: 'table', rows: [null, 0, 7200].map((gap, i) => ({ exchange: String(i), today_gap_seconds: gap, gap: '공백 없음', state: '정상', status: 'ok' })) },
      { id: 'archive_nodes', kind: 'table', rows: [{ chain: 'ETH', lag_blocks: null, disk_used_pct: null, lag: '0', disk: '0%' }, { chain: 'SOL', lag_blocks: 0, disk_used_pct: 0 }] },
    ])).sections;
    expect(sections[1]).toMatchObject({ kind: 'cards', items: [{ rows: [{}, { value: '측정 불가' }] }, { rows: [{}, { value: '공백 없음' }] }, { rows: [{}, { value: '2시간' }] }] });
    expect(sections[2]).toMatchObject({ kind: 'cards', items: [{ rows: [{ value: '—' }, { value: '—' }] }, { rows: [{ value: '0블록' }, { value: '0%' }] }] });
  });

  it('rejects missing result values, maps interval and one Korean note, and exposes pending identifiers/status/date', () => {
    const sections = convert(snapshot([], [
      { id: 'today_results', kind: 'tiles', summary_ko: '결과 한 줄\n두 줄', items: [
        { label: '실패', value: 999, missing: true, note_ko: '읽을 수 없음\n자세한 설명', note: 'old', period_from: '2026-12-04T01:12:15+09:00', period_to: '2026-12-04T21:37:35+09:00' },
        { label: '없음', value: null }, { label: '측정 0', value: 0, fmt: 'int', note: '호환 설명' },
      ] },
      { id: 'pending_decisions', kind: 'table', columns: ['item'], rows: [{ id: 'layout', item: 'old', label_ko: '레이아웃', status: 'pending', updated_at: AT }, { id: 'done', label_ko: '완료', status: 'resolved', status_ko: '처리됨', updated_at: AT }] },
      { id: 'friends', kind: 'friends', summary_ko: '친구 한 줄' },
    ])).sections;
    expect(sections[1]).toMatchObject({ kind: 'kvgrid', note: '결과 한 줄', rows: [{ value: '읽기 실패', status: 'warn', sub: '구간 12/4 01:12–21:37', desc: '읽을 수 없음' }, { value: '읽기 실패' }, { value: '0', desc: '호환 설명' }] });
    expect(sections[2]).toMatchObject({ kind: 'table', columns: ['ID', '결정', '상태', '갱신 시각'], rows: [['layout', '레이아웃', '대기', '12-06 17:30'], ['done', '완료', '처리됨', '12-06 17:30']] });
    expect(sections[3]?.note).toBe('친구 한 줄 · 관측 설명');
  });

  it('accepts metadata on the now tab, and does not treat generated_at as an observation', () => {
    const { schema_version, source_observed_at, ...base } = snapshot();
    const tabMetadata = { ...base, tabs: [{ ...base.tabs[0], schema_version, source_observed_at }] };
    expect(convert(tabMetadata).sections[0]?.note).toBe('계정 설명 · 관측 12-06 17:30');
    expect(accounts(tabMetadata)[0]?.sub).toBe('실계좌 · 읽기 전용');
    const noAsOf = { schema_version: 2, generated_at: AT, tabs: [{ tab: 'now', sections: [{ id: 'engines', kind: 'engine_cards', items: [engine()] }] }] };
    expect(convert(noAsOf).sections[0]?.note).toBe('관측 시각 확인 불가');
    const staleRoot = { ...snapshot(), source_observed_at: '2026-12-01T00:00:00+09:00' };
    expect(accounts(staleRoot)[0]?.badgeTone).toBe('warn');
    expect(convert(staleRoot).sections[0]?.note).toContain('이전 자료');
    const unknownSource = snapshot();
    Object.assign(unknownSource.tabs[0]!.sections[0]!, { source_observed_at: null });
    expect(accounts(unknownSource)[0]?.badgeTone).toBe('warn');
    expect(convert(unknownSource).sections[0]?.note).toContain('관측 시각 확인 불가');
  });

  it.each([undefined, 1])('preserves v1 or absent-schema mappings (%s)', version => {
    const snap = { ...snapshot([engine('han', { state_ok: true })], [{ id: 'aws', kind: 'table', rows: [{ exchange: 'old', gap: '옛 공백', today_gap_seconds: 0 }] }]), schema_version: version };
    expect(accounts(snap)[0]).toMatchObject({ sub: 'PAPER ONLY', badge: '돌아가는 중' });
    expect(accounts(snap)[0]?.rows).toContainEqual({ label: '오늘 시험 손익', value: '−777원', status: 'bad' });
    expect(convert(snap).sections[1]).toMatchObject({ kind: 'cards', items: [{ rows: [{}, { value: '옛 공백' }] }] });
  });
});

  it('AWS 수집 상태: 12줄(비트겟 현물·선물 포함)을 자르지 않고 모두 보여요', () => {
    const names = ['바이낸스 현물', '바이낸스 선물', '바이비트 현물', '바이비트 선물', 'OKX 현물', 'OKX 선물', '코인베이스', '업비트', '빗썸', '게이트', '비트겟 현물', '비트겟 선물'];
    const rows = names.map((exchange) => ({ exchange, state: '정상', status: 'ok', last: '방금', today_gap_seconds: 0 }));
    const { sections, past } = convert(snapshot([engine()], [{ id: 'aws', kind: 'table', asof: AT, rows }]));
    const aws = [...sections, ...past].find((x) => x.title === 'AWS 수집 상태');
    if (!aws || aws.kind !== 'cards') throw new Error('aws cards');
    expect(aws.items).toHaveLength(12);
    expect(aws.items.map((x) => x.title).slice(-2)).toEqual(['비트겟 현물', '비트겟 선물']);
  });

