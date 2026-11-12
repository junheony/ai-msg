/** AWS 수집기·노드 셀 규칙 — ★예시★ 고정값(라이브 스냅샷은 읽지 않는다). 규칙은 METRICS-CONTRACT.md 의 문턱 그대로. */
import { describe, expect, it } from 'vitest';
import type { AwsHealthView, AwsMetric } from '../../../shared/aws-health-types';
import { cell, channelKind, channelStatus, channelSummary, channelTitle, channelsTone, collectorView, quietFor, diskFmt, envelope, fmtAge, nexusView, nodeRows, nodeStatus, syncingOf, unclaimedKeys, verdictOf , clockFmt, systemFmt, uploadTimerFmt, retentionFmt, dailyFmt, latencyFmt, servicesFmt, unitsFmt, tunnelRpcFmt, meterFmt, sampleFmt, envFmt, haltSourcesFmt } from './awsHealth';

const M = (value: unknown, o: Partial<AwsMetric> = {}): AwsMetric => ({ value, unit: null, as_of_utc: '2026-11-08T21:34:52Z', as_of_kst: '2026-11-09T06:34:52+09:00', source: '★예시★ source', error: null, ...o });

describe('셀 규칙', () => {
  it('없음 · 오류 · 값', () => {
    const m = { 'a.x': M(5), 'a.err': M(5, { error: 'ssh: timeout' }), 'a.null': M(null) };
    expect(cell(m, 'a.none', 'L')).toMatchObject({ text: '없음', tone: 'dim', present: false });
    expect(cell(m, 'a.err', 'L')).toMatchObject({ text: '오류', tone: 'bad', error: 'ssh: timeout', present: true });
    expect(cell(m, 'a.null', 'L')).toMatchObject({ text: '없음', tone: 'dim', present: true });
    expect(cell(m, 'a.x', 'L', (v) => ({ text: `${v}!`, tone: 'ok' }))).toMatchObject({ text: '5!', tone: 'ok', asOf: '2026-11-08T21:34:52Z', source: '★예시★ source' });
  });
  it('디스크 80% 경고 · 90% 위험 · 나이 글자', () => {
    expect(diskFmt({ used_pct: 22.2, used_gib: 443.4, size_gib: 1999 })).toEqual({ text: '22.2% · 443/1,999 GiB', tone: 'ok' });
    expect(diskFmt({ used_pct: 82.7 }).tone).toBe('warn'); expect(diskFmt({ used_pct: 91 }).tone).toBe('bad'); expect(diskFmt('x').tone).toBe('dim');
    expect(fmtAge(7)).toBe('7초'); expect(fmtAge(688.7)).toBe('11분'); expect(fmtAge(3266979)).toBe('37.8일'); expect(fmtAge(5400)).toBe('1시간 30분'); expect(fmtAge(null)).toBe('—');
  });
  it('시세 채널: 파일 <60 ∧ 스트림 ≤300 → 실시간 · 파일 <60 인데 스트림만 낡음 → 일부 심볼 조용 · ≥3600 멈춤 · 그 외 지연 · 오류/없음 모름', () => {
    expect(channelStatus(4.8, 556.2, null)).toBe('quiet');
    expect(channelStatus(3.1, 211013.7, null)).toBe('quiet'); // upbit/trade 2026-11-13 실관측 모양: 파일은 3초 전, 일부 심볼만 2일 조용
    expect(channelStatus(120, 556.2, null)).toBe('lagging'); // 파일 자체가 늦으면 조용이 아니라 지연
    expect(channelStatus(4000, 556.2, null)).toBe('stopped');
    expect(channelStatus(37.2, null, null)).toBe('live');
    expect(channelStatus(4.5, 0.4, null)).toBe('live');
    expect(channelStatus(280, 10, null)).toBe('lagging');
    expect(channelStatus(4000, null, null)).toBe('stopped');
    expect(channelStatus(null, null, null)).toBe('unknown');
    expect(channelStatus(1, 1, 'boom')).toBe('unknown');
  });
  it('이벤트 채널(_events): ≤12h 대기 · ≤24h 주의 · >24h 멈춤 — 시세 문턱(60초/1시간)을 쓰지 않는다', () => {
    expect(channelKind('binance_spot/_events')).toBe('events'); expect(channelKind('upbit/trade')).toBe('price');
    expect(channelStatus(1792.8, null, null, 'events')).toBe('idle'); // 2026-11-12 저녁 '지연'으로 보이던 모양
    expect(channelStatus(22487.6, null, null, 'events')).toBe('idle'); // 6.2시간 — 이전 규칙으론 '멈춤'
    expect(channelStatus(12 * 3600, null, null, 'events')).toBe('idle');
    expect(channelStatus(12 * 3600 + 1, null, null, 'events')).toBe('caution');
    expect(channelStatus(24 * 3600, null, null, 'events')).toBe('caution');
    expect(channelStatus(24 * 3600 + 1, null, null, 'events')).toBe('stopped');
    expect(channelStatus(null, null, null, 'events')).toBe('unknown');
    expect(channelStatus(5, null, 'boom', 'events')).toBe('unknown');
  });
  it('이벤트 채널은 in_progress=false 여도 멈춤이 아니다 · 조용한 묶음 목록 · 요약 글자 = 표 행 수', () => {
    const m = {
      'collector.channels': M([
        { name: 'gate_usdt_futures/_events', file_lag_s: 22487.6, in_progress: false },
        { name: 'okx_swap/_events', file_lag_s: 50000, in_progress: true },
        { name: 'bithumb/_events', file_lag_s: 90000, in_progress: false },
        { name: 'upbit/trade', file_lag_s: 2.6, stream_max_last_age_s: 210713.6, in_progress: true },
        { name: 'okx_spot/trades', file_lag_s: 3.3, stream_max_last_age_s: 531.3, in_progress: true },
        { name: 'okx_spot/books', file_lag_s: 0.4, stream_max_last_age_s: 2.1, in_progress: true },
      ]),
      'collector.known_gaps': M({ quiet_streams: { upbit: ['usdt-trade#28', 'usdt-trade#28', 'btc-ticker#36', 'btc-trade#11'] } }),
    };
    const c = collectorView(m);
    const by = Object.fromEntries(c.channels.map((r) => [r.name, r]));
    expect(by['gate_usdt_futures/_events']!).toMatchObject({ status: 'idle', tone: 'ok', kind: 'events', title: '게이트 선물 · 이벤트(상장·공지)' });
    expect(by['okx_swap/_events']!.status).toBe('caution');
    expect(by['bithumb/_events']!.status).toBe('stopped');
    expect(by['upbit/trade']!).toMatchObject({ status: 'quiet', tone: 'warn', quiet: ['USDT 마켓 28번 묶음', 'BTC 마켓 11번 묶음'] });
    expect(by['okx_spot/trades']!).toMatchObject({ status: 'quiet', quiet: [] }); // 목록이 없는 거래소 — 지어내지 않는다
    expect(by['okx_spot/books']!.status).toBe('live');
    expect(c.channels.map((r) => r.status)).toEqual(['stopped', 'caution', 'quiet', 'quiet', 'idle', 'live']);
    expect(c.channelCounts).toEqual({ stopped: 1, unknown: 0, lagging: 0, caution: 1, quiet: 2, idle: 1, live: 1 });
    expect(channelSummary(c.channelCounts)).toBe('실시간 1 · 대기 1 · 일부 심볼 조용 2 · 주의 1 · 멈춤 1');
    // 헤드라인 숫자 = 표 행: 요약의 각 숫자가 그 상태 행 수와 같다
    for (const [s, n] of Object.entries(c.channelCounts)) expect(c.channels.filter((r) => r.status === s).length).toBe(n);
    expect(Object.values(c.channelCounts).reduce((a, b) => a + b, 0)).toBe(c.channels.length);
    expect(channelsTone(c.channelCounts, c.channels.length)).toBe('bad');
    expect(channelsTone({ ...c.channelCounts, stopped: 0, caution: 0, quiet: 0 }, 2)).toBe('ok');
  });
  it('채널 이름 → 사람 글자 · 조용한 묶음 매칭은 같은 스트림만', () => {
    expect(channelTitle('upbit/orderbook')).toBe('업비트 · 호가'); expect(channelTitle('okx_swap/trades-all')).toBe('OKX 선물 · 체결(전체)'); expect(channelTitle('new_ex/foo')).toBe('new_ex · foo');
    expect(quietFor('upbit/ticker', { upbit: ['btc-ticker#36', 'usdt-trade#28', 'junk', 5] })).toEqual(['BTC 마켓 36번 묶음']);
    expect(quietFor('okx_spot/trades', { okx: ['usdt-trades#1'] })).toEqual(['USDT 마켓 1번 묶음']);
  });
});

describe('노드 판정', () => {
  const base = (host: string, o: Record<string, AwsMetric>) => ({ [`${host}.reachable`]: M(true), [`${host}.rpc.self_rpc_working`]: M(true), [`${host}.syncing`]: M(false), [`${host}.head_age_s`]: M(7), ...o });
  it('live · syncing(객체) · stalled · down(rpc) · down(host) · unknown(오류/없음)', () => {
    expect(nodeStatus(base('eth-node', {}), 'eth-node')).toMatchObject({ status: 'live' });
    expect(nodeStatus(base('bsc-node', { 'bsc-node.syncing': M({ syncing: true, currentBlock: 1, stages: { Headers: 9 } }), 'bsc-node.head_age_s': M(3266979) }), 'bsc-node').status).toBe('syncing');
    expect(nodeStatus(base('eth-node', { 'eth-node.head_age_s': M(61) }), 'eth-node')).toMatchObject({ status: 'stalled' });
    expect(nodeStatus(base('eth-node', { 'eth-node.rpc.self_rpc_working': M(false) }), 'eth-node')).toMatchObject({ status: 'down', why: '자기 RPC 응답 없음' });
    expect(nodeStatus(base('eth-node', { 'eth-node.reachable': M(false) }), 'eth-node').status).toBe('down');
    expect(nodeStatus(base('eth-node', { 'eth-node.rpc.self_rpc_working': M(true, { error: 'ssh timeout' }) }), 'eth-node')).toMatchObject({ status: 'unknown', why: 'RPC 확인 오류: ssh timeout' });
    expect(nodeStatus({}, 'base-node')).toMatchObject({ status: 'unknown', why: expect.stringMatching(/자기 RPC 관측 없음/) });
    // 공개 RPC 가 닿아도(reference) 자기 RPC 가 없으면 live 가 아니다
    expect(nodeStatus({ 'bsc-node.reference.public_head': M(130_000_000), 'bsc-node.head_age_s': M(1) }, 'bsc-node').status).toBe('unknown');
  });
  it('syncingOf · 3 노드 줄에 단계·간격', () => {
    expect(syncingOf(true)).toBe(true); expect(syncingOf(false)).toBe(false); expect(syncingOf({ currentBlock: 1 })).toBe(true); expect(syncingOf('x')).toBeNull();
    const rows = nodeRows(base('bsc-node', { 'bsc-node.syncing': M({ syncing: true, stages: { Headers: 130, Execution: 128 } }), 'bsc-node.gap_blocks': M({ rpc_tip_vs_public: 7256115 }), 'bsc-node.disk.data2': M({ used_pct: 82.7, used_gib: 1, size_gib: 2 }) }));
    expect(rows.map((r) => r.label)).toEqual(['ETH', 'Base', 'BSC']);
    expect(rows[0]!.status).toBe('unknown');
    const bsc = rows[2]!;
    expect(bsc.status).toBe('syncing'); expect(bsc.syncStages).toEqual([{ stage: 'Execution', block: 128 }, { stage: 'Headers', block: 130 }]); expect(bsc.gap).toEqual({ rpc_tip_vs_public: 7256115 });
    expect(bsc.cells.find((c) => c.key === 'bsc-node.disk.data2')).toMatchObject({ tone: 'warn' });
    expect(bsc.evidence.every((c) => c.key.startsWith('bsc-node.'))).toBe(true);
  });
});

describe('수집기 · NEXUS · 봉투', () => {
  it('거래소 표 · 채널 정렬(멈춤 먼저) · 틈 · 멈춘 거래소', () => {
    const m = {
      'collector.exchanges.coverage': M({ binance_spot: { service: 'active', health_age_s: 9.3, quiet_streams_n: 0, stuck_streams: [], msgs_per_s: 1858, universe_symbols: { spot: 565 } }, upbit: { service: 'active', health_age_s: 12, quiet_streams_n: 3, stuck_streams: [] }, gate: { service: 'inactive/dead', health_age_s: 99999 }, bybit: { service: 'active', health_age_s: 700 } }),
      'collector.channels': M([{ name: 'okx_spot/trades', file_lag_s: 4.5, stream_max_last_age_s: 0.4 }, { name: 'upbit/orderbook', file_lag_s: 4.8, stream_max_last_age_s: 556.2, stream_reconnects: 1987 }, { name: 'gate_spot/trades', file_lag_s: 90000, stream_max_last_age_s: null }, 'junk']),
      'collector.known_gaps': M({ high_reconnects: [{ name: 'upbit/orderbook', reconnects: 1987 }], stream_max_last_age_gt_300s: [{ name: 'upbit/orderbook', age_s: 556.2 }] }),
      'collector.exchanges.stale_or_stopped': M(['gate_spot', 'gate_usdt_futures']),
      'collector.units.active_collectors': M(['a', 'b']), 'collector.units.inactive_collectors': M(['c']),
      'collector.disk.data': M({ used_pct: 22.2, used_gib: 443.4, size_gib: 1999 }),
      'collector.s3.upload_db': M({ rows: 9113, verified: 9113, unverified: 0, last_upload_age_s: 688.7, sum_size_gib: 606.2 }),
      'collector.health.status_age_s': M(200),
    };
    const c = collectorView(m);
    expect(c.exchanges.map((e) => [e.name, e.tone])).toEqual([['binance_spot', 'ok'], ['upbit', 'warn'], ['gate', 'bad'], ['bybit', 'warn']]);
    expect(c.exchanges[3]!.why).toMatch(/health 파일 11분 전/);
    expect(c.channels.map((r) => r.status)).toEqual(['stopped', 'quiet', 'live']);
    expect(c.channelCounts).toEqual({ live: 1, lagging: 0, stopped: 1, unknown: 0, idle: 0, caution: 0, quiet: 1 });
    expect(c.gaps.stoppedExchanges).toEqual(['gate_spot', 'gate_usdt_futures']);
    expect(c.gaps.highReconnects[0]).toEqual({ name: 'upbit/orderbook', reconnects: 1987 });
    expect(c.tiles.find((t) => t.key === 'collector.units.active_collectors')).toMatchObject({ text: '2개 가동 · 1개 정지', tone: 'warn' });
    expect(c.tiles.find((t) => t.key === 'collector.health.status_age_s')).toMatchObject({ tone: 'warn' }); // >180s 멈춤 의심
    expect(c.storage.find((t) => t.key === 'collector.s3.upload_db')).toMatchObject({ text: '9,113행 · 검증 표시 9,113 · 마지막 11분 전 · 606 GiB', tone: 'ok' });
    expect(c.tiles.find((t) => t.key === 'collector.reachable')).toMatchObject({ text: '없음', present: false });
  });
  it('NEXUS 판정 글자: PROVEN/PATH UP/NOT PROVEN/모름 · 게이트 체인 · 오류면 값 무시', () => {
    expect(verdictOf('PROVEN (own-node calls)')).toMatchObject({ kind: 'PROVEN', tone: 'ok' });
    expect(verdictOf('PATH UP (tunnel ok, no consumer)')).toMatchObject({ kind: 'PATH UP', tone: 'warn' });
    expect(verdictOf('NOT PROVEN')).toMatchObject({ kind: 'NOT PROVEN', tone: 'bad' });
    expect(verdictOf(null)).toMatchObject({ kind: 'unknown', tone: 'dim' });
    const n = nexusView({
      'nexus.consumption.verdict': M({ self_nodes_rpc: 'PROVEN (x)', collector_data: 'PATH UP', note: 'A health probe is not consumption evidence.' }),
      'nexus.rpc.own_node_health_state': M({ age_s: 243, profile: 'own', chains: { base: { own_ok: true, why: 'own 사용', own_err: 'None', public_head: 100, own: { head: 98, lag: 2, ms: 89, client: 'reth' } }, bsc: { own_ok: false, why: 'own 미설정', own_err: 'own 미설정(env NEXUS_RPC_BSC)' } } }),
      'nexus.local.ssh_tunnel_procs_to_aws_hosts': M(2),
    });
    expect(n.verdictNodes).toMatchObject({ kind: 'PROVEN', present: true }); expect(n.verdictCollector.kind).toBe('PATH UP'); expect(n.verdictNote).toMatch(/not consumption evidence/);
    expect(n.chains).toEqual([{ chain: 'base', ownOk: true, why: 'own 사용', lag: 2, head: 98, publicHead: 100, ms: 89, client: 'reth', err: null }, { chain: 'bsc', ownOk: false, why: 'own 미설정', lag: null, head: null, publicHead: null, ms: null, client: null, err: 'own 미설정(env NEXUS_RPC_BSC)' }]);
    expect(n.gateAgeS).toBe(243);
    expect(n.cells.find((c) => c.key === 'nexus.local.ssh_tunnel_procs_to_aws_hosts')).toMatchObject({ text: '2개' });
    const e = nexusView({ 'nexus.consumption.verdict': M({ self_nodes_rpc: 'PROVEN' }, { error: 'gate unreadable' }) });
    expect(e.verdictNodes).toMatchObject({ kind: 'unknown', error: 'gate unreadable' });
  });
  it('봉투: fresh/stale/old/none 글자와 색 · 캐시 오류는 따로', () => {
    const view = (o: Partial<AwsHealthView>): AwsHealthView => ({ ready: true, snapshot: { schema: 'nexus-aws-health/1', generated_utc: '2026-11-08T21:35:17Z', generated_kst: null, read_only: true, hosts: {}, metrics: {} }, generated_age_s: 120, freshness: 'fresh', stale_after_s: 900, old_after_s: 21600, producer: { mode: 'manual', scheduled: false, note: 'n' }, file: { name: 'snapshot.json', dir: 'jobs/x', mtime_utc: null, bytes: 1 }, cache: { at_utc: '2026-11-08T22:00:00Z', ttl_s: 60, stale: false, error: null }, counts: { metrics: 0, errored: 0, dropped: 0 }, error: null, server_now_utc: '2026-11-08T22:00:00Z', ...o });
    expect(envelope(view({}))).toMatchObject({ tone: 'ok', title: '관측 2분 전', generatedKst: '11-09 06:35:17', cacheError: null });
    expect(envelope(view({ freshness: 'stale', generated_age_s: 4000 }))).toMatchObject({ tone: 'warn', title: '오래된 관측 · 1시간 6분 전' });
    expect(envelope(view({ freshness: 'old', generated_age_s: 90000 })).tone).toBe('bad');
    expect(envelope(view({ ready: false, snapshot: null, freshness: 'none', generated_age_s: null, error: '스냅샷 파일 없음' }))).toMatchObject({ tone: 'bad', title: '스냅샷 없음', detail: '스냅샷 파일 없음' });
    expect(envelope(view({ cache: { at_utc: null, ttl_s: 60, stale: true, error: 'JSON 해석 실패' } })).cacheError).toBe('최근 다시 읽기 실패: JSON 해석 실패 — 마지막 좋은 값 표시');
    expect(envelope(view({ ready: false, error: 'JSON 해석 실패', cache: { at_utc: null, ttl_s: 60, stale: true, error: 'JSON 해석 실패' } })).cacheError).toBe('최근 다시 읽기 실패: JSON 해석 실패 — 보여줄 마지막 좋은 값 없음');
    expect(unclaimedKeys({ schema: 's', generated_utc: 'x', generated_kst: null, read_only: true, hosts: {}, metrics: { 'collector.a': M(1), 'zzz.b': M(1) } })).toEqual(['zzz.b']);
  });

  it('저장소·시스템 셀 포매터: journal/정책/일별/시계/CPU 를 한 줄 글로, JSON 그대로 노출 안 함', () => {
    const t = uploadTimerFmt({ last_uploaded_line: '2026-11-08T21:23:24+00:00 <host> python[671932]: 2026-11-08T21:23:24Z uploaded 42', last_pruned_line: '2026-11-08T21:23:25+00:00 <host> python[671932]: 2026-11-08T21:23:25Z pruned 35 disk% 22.2', last_finished_line: '2026-11-08T21:23:25+00:00 <host> systemd[1]: Finished obc-upload.service - obc obc-upload.', fail_lines_3h: 0, service_state_now: 'inactive' });
    expect(t).toEqual({ text: '마지막 완료 11-09 06:23:25 KST · 올림 42 · 지움 35 (disk 22.2%) · 3h 실패 0 · 지금 inactive(oneshot·타이머 대기)', tone: 'ok' });
    expect(uploadTimerFmt({ fail_lines_3h: 2, service_state_now: 'failed' })).toEqual({ text: '완료 시각 없음 · 3h 실패 2 · 지금 failed', tone: 'bad' });
    expect(uploadTimerFmt('x').tone).toBe('dim');
    expect(retentionFmt({ keep_days: 7, rule: 'long rule…', timer: 'obc-upload.timer hourly :07 UTC', s3_lifecycle: 'Glacier IR after 30 days (wiki)' })).toEqual({ text: '로컬 7일 보관(S3 재검증 뒤 삭제) · obc-upload.timer hourly :07 UTC · S3: Glacier IR after 30 days (wiki)', tone: 'dim' });
    expect(dailyFmt({ day: '2026-11-07', generated: '2026-11-08T00:15:00.243602Z', per_exchange: { a: 1, b: 2 } })).toEqual({ text: '2026-11-07 묶음 · 생성 11-08 09:15:00 KST · 거래소 2곳', tone: 'dim' });
    expect(clockFmt('System time     : 0.000000559 seconds slow of NTP time\nLeap status     : Normal')).toEqual({ text: 'NTP 와 0.6µs 느림 · leap Normal', tone: 'ok' });
    expect(clockFmt('System time     : 2.5 seconds fast of NTP time\nLeap status     : Not synchronised')).toEqual({ text: 'NTP 와 2.50s 빠름 · leap Not', tone: 'warn' });
    expect(clockFmt('garbage').tone).toBe('dim');
    expect(systemFmt({ cpu_pct: 44.4, cpu_avg_15m: 51.2, load: [0.6, 1, 1.4], mem_used_pct: 46.8 })).toEqual({ text: 'CPU 44% (15분 51%) · 메모리 47%', tone: 'ok' });
    expect(systemFmt({ cpu_pct: 20, mem_used_pct: 91 }).tone).toBe('warn');
    expect(systemFmt({ cpu_pct: 97, cpu_avg_15m: 96 }).tone).toBe('bad');
    expect(systemFmt(null).tone).toBe('dim');
  });

  it('노드·NEXUS 셀 포매터: 지연 객체·서비스·터널 유닛(기록만)·터널 RPC·rpc_meter·표본·env 이름만·정지 감시 소스', () => {
    expect(latencyFmt({ web3_clientVersion: 28.8, eth_chainId: 0.4, eth_blockNumber: 0.3 })).toEqual({ text: '최대 28.8ms(web3_clientVersion) · 중앙값 0.4ms · 3개 메서드', tone: 'ok' });
    expect(latencyFmt({ a: 1500, b: 2 }).tone).toBe('warn'); expect(latencyFmt(42)).toEqual({ text: '42 ms', tone: 'ok' });
    expect(servicesFmt({ 'erigon.service': 'active/running since Sat 2026-10-31 07:11:16 UTC' })).toEqual({ text: 'active 1/1: erigon', tone: 'ok' });
    expect(servicesFmt({ 'a.service': 'active/running', 'b.service': 'inactive/dead' })).toEqual({ text: 'active 1/2: a · 아님: b(inactive/dead)', tone: 'warn' });
    expect(unitsFmt({ 'nexus-node-tunnel-base-mac': 'active/enabled/Mon', 'nexus-node-tunnel-base': 'inactive/disabled/' })).toEqual({ text: '활성 1/2: nexus-node-tunnel-base-mac', tone: 'dim' });
    expect(tunnelRpcFmt({ '18545': { open: true, eth_chainId: 1, eth_blockNumber: 26372879, eth_blockNumber_ms: 26 }, '28545': { open: false } })).toEqual({ text: '18545 열림 chain 1 머리 26,372,879 26ms · 28545 닫힘', tone: 'warn' });
    expect(meterFmt({ by_chain: { base: { calls: 6831, fail: 3735 }, 'base+own': { calls: 138, fail: 0 } }, n_procs: 27, own_tagged_1h: { 'base+own': { calls: 138, fail: 0 } } })).toEqual({ text: '24h 호출 6,969 · 실패 3,735 · own 태그 138 · 프로세스 27 · own 1h: base+own 138', tone: 'ok' });
    expect(meterFmt({ by_chain: { base: { calls: 1, fail: 0 } } })).toEqual({ text: '24h 호출 1 · 실패 0 · own 태그 0 · own 1h 없음', tone: 'warn' });
    expect(sampleFmt({ duration_s: 20, interval_s: 0.5, samples: 35, hits_by_port_script: {}, probe_scripts_excluded_from_verdict: ['rpc.py'] })).toEqual({ text: '20초 창 · 표본 35 · 소비 적중 없음(표본 창 안 관측 없음) · 제외 rpc.py', tone: 'dim' });
    expect(envFmt({ exists: true, vars: ['NEXUS_RPC_ETH', 'NEXUS_RPC_BASE'], nonempty_vars: ['NEXUS_RPC_ETH', 'NEXUS_RPC_BASE'] })).toEqual({ text: '설정 2/2: ETH, BASE (이름만)', tone: 'ok' });
    expect(envFmt({ exists: false }).text).toBe('파일 없음');
    expect(haltSourcesFmt({ srcs: ['blastapi', 'official'], local_src_present: false, last: { status: 'live', h: 54916349, n_ok: 2 } })).toEqual({ text: '소스 2(blastapi, official) · 자체 소스 없음 · 마지막 live h 54,916,349 (2/2 ok)', tone: 'ok' });
    // 어떤 포매터도 비밀 값을 만들 수 없다 — env 는 이름만 받는다(값 필드가 와도 무시)
    expect(envFmt({ exists: true, vars: ['NEXUS_RPC_ETH'], nonempty_vars: ['NEXUS_RPC_ETH'], NEXUS_RPC_ETH: 'http://secret' }).text).not.toMatch(/secret/);
  });
});
