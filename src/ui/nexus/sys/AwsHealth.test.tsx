// @vitest-environment jsdom
/** AWS 수집기·노드 구획 — 화면 상태 검사. 응답은 ★예시★ 고정값; 어떤 원격 호출도 없고 fetch 는 허브 주소 하나만 받는다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AwsHealthView, AwsMetric } from '../../../shared/aws-health-types';
import { AWS_HEALTH_URL, AwsHealth } from './AwsHealth';

const M = (value: unknown, o: Partial<AwsMetric> = {}): AwsMetric => ({ value, unit: null, as_of_utc: '2026-11-08T21:34:52Z', as_of_kst: '2026-11-09T06:34:52+09:00', source: '★예시★ source', error: null, ...o });
const VIEW: AwsHealthView = {
  ready: true, generated_age_s: 300, freshness: 'fresh', stale_after_s: 900, old_after_s: 21600,
  snapshot: {
    schema: 'nexus-aws-health/1', generated_utc: '2026-11-08T21:35:17Z', generated_kst: '2026-11-09T06:35:17+09:00', read_only: true,
    hosts: { collector: 'AWS order-book collector (label)' },
    metrics: {
      'collector.reachable': M(true), 'collector.disk.data': M({ used_pct: 22.2, used_gib: 443.4, size_gib: 1999 }), 'collector.units.active_collectors': M(['a', 'b', 'c', 'd', 'e', 'f']), 'collector.units.inactive_collectors': M(['g', 'h']),
      'collector.exchanges.coverage': M({ binance_spot: { service: 'active', health_age_s: 9.3, quiet_streams_n: 0, stuck_streams: [], msgs_per_s: 1858 } }),
      'collector.channels': M([{ name: 'upbit/orderbook', file_lag_s: 4.8, stream_max_last_age_s: 556.2, stream_reconnects: 1987 }, { name: 'okx_spot/trades', file_lag_s: 4.5, stream_max_last_age_s: 0.4 }, { name: 'binance_spot/_events', file_lag_s: 1792.8, stream_max_last_age_s: null, in_progress: false }, { name: 'gate_spot/trades', file_lag_s: 280, stream_max_last_age_s: 10 }]),
      'collector.known_gaps': M({ quiet_streams: { upbit: ['usdt-orderbook#27', 'usdt-orderbook#27', 'btc-trade#11'] } }),
      'eth-node.reachable': M(true), 'eth-node.rpc.self_rpc_working': M(true), 'eth-node.syncing': M(false), 'eth-node.head_age_s': M(7, { unit: 's' }), 'eth-node.head_block': M(26372859),
      'base-node.rpc.self_rpc_working': M(true, { error: 'ssh: connect timed out' }),
      'bsc-node.rpc.self_rpc_working': M(true), 'bsc-node.syncing': M({ syncing: true, stages: { Headers: 130739567 } }), 'bsc-node.head_age_s': M(3266979), 'bsc-node.disk.data2': M({ used_pct: 82.7, used_gib: 1600, size_gib: 1935 }),
      'nexus.consumption.verdict': M({ self_nodes_rpc: 'PROVEN (★예시★ own-node-tagged calls)', collector_data: 'PATH UP (★예시★)' }),
      'nexus.rpc.own_node_health_state': M({ age_s: 243, profile: 'own', chains: { bsc: { own_ok: false, why: 'own 미설정', own_err: 'own 미설정(env NEXUS_RPC_BSC)' } } }),
      'nexus.local.ssh_tunnel_procs_to_aws_hosts': M(2),
      'weird.key': M('x'),
    },
  },
  producer: { mode: 'scheduled', scheduled: true, note: '자동' }, file: { name: 'snapshot.json', dir: 'jobs/nexus-aws-health-20261109', mtime_utc: '2026-11-08T21:35:17Z', bytes: 75657 },
  cache: { at_utc: '2026-11-08T21:40:00Z', ttl_s: 60, stale: false, error: null }, counts: { metrics: 19, errored: 1, dropped: 0 }, error: null, server_now_utc: '2026-11-08T21:40:17Z',
};
const res = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300, json: async () => body }) as unknown as Response;

afterEach(() => cleanup());

describe('AwsHealth 화면', () => {
  it('정상: 봉투(신선) · 수집기 가동/정지 · 노드 3줄 판정(live/unknown-오류/syncing) · 디스크 82.7% 경고 · PROVEN/PATH UP · 구획 밖 키 · 허브 주소 하나만 GET', async () => {
    const f = vi.fn(async () => res(200, VIEW));
    render(<AwsHealth pollMs={0} fetchFn={f as unknown as typeof fetch} />);
    await waitFor(() => expect(screen.getByTestId('aws-envelope').getAttribute('data-freshness')).toBe('fresh'));
    expect(screen.getByTestId('aws-envelope').textContent).toMatch(/관측 5분 전 · 관측 11-09 06:35:17 KST · 자동 수집\(collect\.sh, 5분마다\)/);
    expect(screen.getByTestId('aws-collector').textContent).toMatch(/6개 가동 · 2개 정지/);
    expect(screen.getByTestId('aws-node-eth-node').getAttribute('data-status')).toBe('live');
    expect(screen.getByTestId('aws-node-base-node').getAttribute('data-status')).toBe('unknown');
    expect(screen.getByTestId('aws-node-base-node').textContent).toMatch(/RPC 확인 오류: ssh: connect timed out/);
    expect(screen.getByTestId('aws-node-bsc-node').getAttribute('data-status')).toBe('syncing');
    expect(screen.getByTestId('aws-node-bsc-node').textContent).toMatch(/82\.7%/);
    expect(screen.getByTestId('aws-nexus').textContent).toMatch(/PROVEN/); expect(screen.getByTestId('aws-nexus').textContent).toMatch(/PATH UP/);
    expect(screen.getByTestId('aws-nexus').textContent).toMatch(/own 미설정\(env NEXUS_RPC_BSC\)/);
    expect(screen.getByTestId('aws-health').textContent).toMatch(/구획 밖 키 1개: weird\.key/);
    expect(screen.getByTestId('aws-health').textContent).toMatch(/실시간 1 · 대기 1 · 일부 심볼 조용 1 · 지연 1/);
    // 채널: 살펴볼 행(지연·일부 심볼 조용)만 바로 보이고, 실시간·이벤트 대기 행은 접힌 표 안
    const att = screen.getByTestId('aws-channels-attention');
    const st = (t: HTMLElement) => Object.fromEntries([...t.querySelectorAll('tr[data-channel]')].map((r) => [r.getAttribute('data-channel'), r.getAttribute('data-status')]));
    expect(st(att)).toEqual({ 'gate_spot/trades': 'lagging', 'upbit/orderbook': 'quiet' });
    expect(att.textContent).toMatch(/업비트 · 호가일부 심볼 조용조용한 묶음 1개: USDT 마켓 27번 묶음/);
    const live = screen.getByTestId('aws-channels-live'); expect(st(live)).toEqual({ 'binance_spot/_events': 'idle', 'okx_spot/trades': 'live' }); expect(live.closest('details')!.open).toBe(false);
    expect(live.textContent).toMatch(/바이낸스 현물 · 이벤트\(상장·공지\)대기/);
    expect(live.closest('details')!.querySelector('summary')!.textContent).toMatch(/정상 채널 2개 펼치기 \(실시간 1 · 이벤트 대기 1\)/);
    // 채널 표에 영어 키·변수명을 그대로 내보내지 않는다(이름 원문은 title 속성에만)
    for (const t of [att, live]) expect(t.textContent).not.toMatch(/_events|upbit\/|okx_spot|in_progress|stream_|file_lag/);
    const calls = f.mock.calls as unknown as [string, RequestInit][];
    expect(f).toHaveBeenCalledTimes(1); expect(calls[0]![0]).toBe(AWS_HEALTH_URL);
    expect(calls[0]![1].credentials).toBe('same-origin');
    // 다시 묻기 = 같은 허브 주소 한 번 더 (SSH/S3 아님)
    fireEvent.click(screen.getByTestId('aws-refresh'));
    await waitFor(() => expect(f).toHaveBeenCalledTimes(2));
    expect(calls[1]![0]).toBe(AWS_HEALTH_URL);
  });
  it('404: 어댑터 미배포 띠, 어떤 상태도 그리지 않는다', async () => {
    render(<AwsHealth pollMs={0} fetchFn={(async () => res(404, { error: 'not found' })) as unknown as typeof fetch} />);
    await waitFor(() => expect(screen.getByTestId('aws-adapter-missing')).toBeTruthy());
    expect(screen.getByTestId('aws-adapter-missing').textContent).toMatch(/어댑터 미배포/);
    expect(screen.queryByTestId('aws-nodes')).toBeNull();
  });
  it('401 로그인 필요 · 네트워크 실패는 "불러오기 실패"', async () => {
    render(<AwsHealth pollMs={0} fetchFn={(async () => res(401, {})) as unknown as typeof fetch} />);
    await waitFor(() => expect(screen.getByTestId('aws-adapter-missing').textContent).toMatch(/로그인 필요/));
    cleanup();
    render(<AwsHealth pollMs={0} fetchFn={(async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch} />);
    await waitFor(() => expect(screen.getByTestId('aws-adapter-missing').textContent).toMatch(/불러오기 실패 · fetch failed/));
  });
  it('스냅샷 없음(ready=false): 이유·파일·생산자 글자, 표 없음', async () => {
    const v: AwsHealthView = { ...VIEW, ready: false, snapshot: null, freshness: 'none', generated_age_s: null, error: '스냅샷 파일 없음', cache: { ...VIEW.cache, stale: true, error: '스냅샷 파일 없음' } };
    render(<AwsHealth pollMs={0} fetchFn={(async () => res(200, v)) as unknown as typeof fetch} />);
    await waitFor(() => expect(screen.getByTestId('aws-no-snapshot')).toBeTruthy());
    expect(screen.getByTestId('aws-no-snapshot').textContent).toMatch(/스냅샷 파일 없음 · 파일 jobs\/nexus-aws-health-20261109\/snapshot\.json/);
    expect(screen.queryByTestId('aws-nodes')).toBeNull();
  });
  it('오래됨 + 캐시 오류: 경고 띠에 둘 다, 값은 마지막 좋은 것', async () => {
    const v: AwsHealthView = { ...VIEW, freshness: 'stale', generated_age_s: 4000, cache: { ...VIEW.cache, stale: true, error: '지원하지 않는 스키마: other/9' } };
    render(<AwsHealth pollMs={0} fetchFn={(async () => res(200, v)) as unknown as typeof fetch} />);
    await waitFor(() => expect(screen.getByTestId('aws-envelope').getAttribute('data-freshness')).toBe('stale'));
    const t = screen.getByTestId('aws-envelope').textContent ?? '';
    expect(t).toMatch(/오래된 관측 · 1시간 6분 전/); expect(t).toMatch(/최근 다시 읽기 실패: 지원하지 않는 스키마: other\/9 — 마지막 좋은 값 표시/);
    expect(screen.getByTestId('aws-node-eth-node').getAttribute('data-status')).toBe('live');
  });
});
