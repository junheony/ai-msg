import { describe, expect, it } from 'vitest';
import { awsCards, healthCard, scannerCard, watcherCard } from './sysOverview';
import { channelSummary, collectorView } from './awsHealth';

describe('한눈에 카드 셈(기존 응답 그대로)', () => {
  it('스캐너: 가동 N/M · 멈춤·늦음·꺼짐·뒷단 어긋남', () => {
    const c = scannerCard([{ enabled: true, running: true, health: 'ok' }, { enabled: true, running: true, health: 'stale' }, { enabled: false, running: false, health: 'never_ran' }], { counts: { drift: 4 } }, null);
    expect(c.value).toBe('가동 2/3'); expect(c.sub).toBe('멈춤 1 · 늦음 1 · 꺼짐 1 · 뒷단 어긋남 4'); expect(c.tone).toBe('warn'); expect(c.href).toBe('/scanners');
    expect(scannerCard(null, null, 'boom').tone).toBe('bad');
  });
  it('감시기: N개 중 n 정상 · 멈춤 이름', () => {
    const c = watcherCard([{ label: 'a', status: 'fresh' }, { label: 'b', status: 'stale' }], null);
    expect(c.value).toBe('2개 중 1 정상'); expect(c.sub).toContain('b'); expect(c.tone).toBe('bad'); expect(c.href).toBe('/exec#watchers');
  });
  it('화면 건강: 살펴볼 것 = 비어+못 닿음+느림+오래됨 · 점검 x/y', () => {
    const c = healthCard([{ state: 'live' }, { state: 'empty' }, { state: 'slow' }, { state: 'unreachable' }], null, 42, 44);
    expect(c.value).toBe('살펴볼 것 3'); expect(c.sub).toBe('값 있음 1 · 비어 1 · 못 닿음 1 · 느림 1 · 오래됨 0 · 점검 42/44'); expect(c.tone).toBe('bad');
  });
  it('AWS: 스냅샷 없으면 두 카드 다 못 닿음/불러오는 중', () => {
    const cs = awsCards(null, null);
    expect(cs.map((c) => c.key)).toEqual(['nodes', 'ch']); expect(cs[0]!.value).toBe('…');
    expect(awsCards(null, 'x')[1]!.tone).toBe('bad');
  });
  it('AWS 수집 채널 카드: 이벤트 채널은 대기, 조용한 심볼은 따로 — 구획 알약과 같은 요약 글자', () => {
    const M = (value: unknown) => ({ value, unit: null, as_of_utc: '2026-11-12T17:36:56Z', as_of_kst: null, source: 's', error: null });
    const metrics = { 'collector.channels': M([{ name: 'binance_spot/_events', file_lag_s: 1792.8, in_progress: false }, { name: 'upbit/trade', file_lag_s: 2.6, stream_max_last_age_s: 210713.6 }, { name: 'okx_spot/books', file_lag_s: 0.4, stream_max_last_age_s: 2.1 }]) };
    const v = { ready: true, freshness: 'fresh', snapshot: { metrics } } as unknown as Parameters<typeof awsCards>[0];
    const ch = awsCards(v, null)[1]!;
    expect(ch.value).toBe(channelSummary(collectorView(metrics as never).channelCounts));
    expect(ch.value).toBe('실시간 1 · 대기 1 · 일부 심볼 조용 1'); expect(ch.value).not.toMatch(/멈춤|지연/); expect(ch.tone).toBe('warn');
  });
});
