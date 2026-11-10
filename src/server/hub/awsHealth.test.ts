import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cookieValueFor } from '../auth';
import { createRequestHandler, type HttpDeps } from '../http';
import { AWS_HEALTH_CACHE_MS, AWS_HEALTH_MAX_BYTES, AWS_HEALTH_OLD_S, AWS_HEALTH_PREFIX, AWS_HEALTH_RETRY_MS, AWS_HEALTH_STALE_S, AwsHealthValidationError, cleanText, createAwsHealthService, freshnessOf, sanitizeValue, serveAwsHealth, validateSnapshot } from './awsHealth';
import { SECRET_FIELD_RE } from './shared';

/** ★예시★ a nexus-aws-health/1 snapshot in the producer's shape (values invented; the live file is never read by tests). */
const T0 = Date.parse('2026-11-09T06:35:17+09:00');
const metric = (value: unknown, o: Record<string, unknown> = {}) => ({ value, unit: null, as_of_utc: '2026-11-08T21:34:52Z', as_of_kst: '2026-11-09T06:34:52+09:00', source: 'statvfs(/data) on collector (df only)', error: null, ...o });
const SNAP = {
  schema: 'nexus-aws-health/1', generated_utc: '2026-11-08T21:35:17Z', generated_kst: '2026-11-09T06:35:17+09:00', read_only: true,
  hosts: { collector: 'AWS order-book collector (label)', 'eth-node': 'AWS ETH node (label)', api_key: 'sk-nope' },
  metrics: {
    'collector.disk.data': metric({ size_gib: 1999, used_gib: 443.4, avail_gib: 1555.6, used_pct: 22.2 }, { unit: 'GiB,%' }),
    'collector.channels': metric([{ key: 'upbit/orderbook', file_lag_s: 4.8, stream_max_last_age_s: 556.2, stream_reconnects: 1987, error: null }, { key: 'binance_spot/aggTrade', file_lag_s: 37.2, stream_max_last_age_s: null }]),
    'eth-node.rpc.self_rpc_working': metric(true, { source: 'eth_chainId via ssh -L' }),
    'eth-node.head_age_s': metric(7, { unit: 's' }),
    'bsc-node.syncing': metric({ syncing: true, currentBlock: 125209392, stages: { Headers: 130739567 } }),
    'bsc-node.head_age_s': metric(3266979, { unit: 's' }),
    'nexus.consumption.verdict': metric({ self_nodes_rpc: 'PROVEN (own-node-tagged calls)', collector_data: 'PROVEN', note: { evidence: ['see /home/max/.local/state/x.json', 'host 10.0.3.44:8545 token=abc123'] } }),
    'nexus.config.rpc_own_env': metric({ NEXUS_RPC_ETH: 'set', NEXUS_RPC_SECRET: 'nope', wallet: '0xabc' }, { note: 'from /home/max/arbitrage-nexus/.env (names only)' }),
    'collector.reachable': metric(true, { error: 'ssh: timeout' }),
    'bad.metric': 'junk',
    'no.value': { unit: 's' },
    'with.password': metric('x'),
  },
};
const SNAP_TEXT = JSON.stringify(SNAP);

function svc(files: Record<string, string | Error>, nowRef: { t: number }, mtimeMs = T0 - 1000) {
  const readFile = vi.fn(async (p: string) => { const v = files[p]; if (v === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); if (v instanceof Error) throw v; return v; });
  const stat = vi.fn(async (p: string) => { const v = files[p]; if (v === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return { size: typeof v === 'string' ? Buffer.byteLength(v) : 1, mtimeMs }; });
  const service = createAwsHealthService({ file: '/home/max/jobs/nexus-aws-health-20261109/snapshot.json', readFile, stat, now: () => nowRef.t });
  return { service, readFile, stat };
}

describe('aws-health 어댑터 · 스냅샷 정화', () => {
  it('유효한 스냅샷: 비밀 이름 필드 삭제 · 채널 key → name · 홈 경로·IP·토큰 가림 · 잘못된 metric 은 버린다', () => {
    const { snapshot, dropped } = validateSnapshot(SNAP);
    expect(snapshot.schema).toBe('nexus-aws-health/1');
    expect(snapshot.hosts).toEqual({ collector: 'AWS order-book collector (label)', 'eth-node': 'AWS ETH node (label)' }); // 비밀 이름 필드(api_key)는 hosts 에서도 버린다
    const ch = snapshot.metrics['collector.channels']!.value as Record<string, unknown>[];
    expect(ch[0]).toMatchObject({ name: 'upbit/orderbook', file_lag_s: 4.8, stream_max_last_age_s: 556.2 });
    expect(ch[0]).not.toHaveProperty('key');
    const env = snapshot.metrics['nexus.config.rpc_own_env']!.value as Record<string, unknown>;
    expect(env).toEqual({ NEXUS_RPC_ETH: 'set' });
    expect(snapshot.metrics['nexus.config.rpc_own_env']!.note).toBe('from … (names only)');
    const note = (snapshot.metrics['nexus.consumption.verdict']!.value as { note: { evidence: string[] } }).note.evidence;
    expect(note[0]).toBe('see …');
    expect(note[1]).toBe('host [ip]:8545 token=[가림]');
    expect(snapshot.metrics['collector.reachable']!.error).toBe('ssh: timeout');
    expect(Object.keys(snapshot.metrics)).not.toContain('bad.metric');
    expect(Object.keys(snapshot.metrics)).not.toContain('no.value');
    expect(Object.keys(snapshot.metrics)).not.toContain('with.password');
    expect(dropped).toBe(3);
    expect(JSON.stringify(snapshot)).not.toMatch(/\/home\/max|10\.0\.3\.44|abc123|0xabc|nope/);
  });
  it('다른 스키마·객체 아님·generated_utc 없음·metrics 없음은 거부', () => {
    expect(() => validateSnapshot({ ...SNAP, schema: 'nexus-aws-health/2' })).toThrow(AwsHealthValidationError);
    expect(() => validateSnapshot({ ...SNAP, schema: 'nexus-aws-health/2' })).toThrow(/지원하지 않는 스키마: nexus-aws-health\/2/);
    expect(() => validateSnapshot([1])).toThrow(/객체가 아님/);
    expect(() => validateSnapshot({ ...SNAP, generated_utc: 'yesterday' })).toThrow(/generated_utc/);
    expect(() => validateSnapshot({ ...SNAP, metrics: [] })).toThrow(/metrics/);
  });
  it('값 정화: 깊이·배열·키 수 제한, 비유한수 → null, 127.0.0.1 은 남긴다', () => {
    let deep: unknown = 1; for (let i = 0; i < 10; i++) deep = { a: deep };
    expect(JSON.stringify(sanitizeValue(deep))).toBe('{"a":{"a":{"a":{"a":{"a":{"a":null}}}}}}');
    expect((sanitizeValue(Array.from({ length: 500 }, (_, i) => i)) as unknown[]).length).toBe(200);
    expect(Object.keys(sanitizeValue(Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`k${i}`, i]))) as object).length).toBe(100);
    expect(sanitizeValue(Number.NaN)).toBeNull();
    expect(cleanText('listen 127.0.0.1:8545 and 0.0.0.0:80 not 192.168.0.9')).toBe('listen 127.0.0.1:8545 and 0.0.0.0:80 not [ip]');
    expect(cleanText('x'.repeat(1000)).length).toBe(400);
  });
  it('신선도: 15분 안 fresh · 6시간 안 stale · 그 뒤 old · 없음 none', () => {
    expect(freshnessOf(0)).toBe('fresh'); expect(freshnessOf(AWS_HEALTH_STALE_S)).toBe('fresh'); expect(freshnessOf(AWS_HEALTH_STALE_S + 1)).toBe('stale');
    expect(freshnessOf(AWS_HEALTH_OLD_S)).toBe('stale'); expect(freshnessOf(AWS_HEALTH_OLD_S + 1)).toBe('old'); expect(freshnessOf(null)).toBe('none');
  });
});

describe('aws-health 어댑터 · 캐시·오류', () => {
  it('정상 읽기: ready · 나이 · 파일 메타(홈 경로 없음) · 1분 안 재읽기 없음 · 설정된 경로만 읽는다', async () => {
    const now = { t: T0 + 120_000 };
    const { service, readFile, stat } = svc({ '/home/max/jobs/nexus-aws-health-20261109/snapshot.json': SNAP_TEXT }, now);
    const v = await service.get();
    expect(v.ready).toBe(true); expect(v.error).toBeNull(); expect(v.cache.error).toBeNull(); expect(v.cache.stale).toBe(false);
    expect(v.generated_age_s).toBe(120); expect(v.freshness).toBe('fresh');
    expect(v.file).toEqual({ name: 'snapshot.json', dir: 'jobs/nexus-aws-health-20261109', mtime_utc: new Date(T0 - 1000).toISOString(), bytes: Buffer.byteLength(SNAP_TEXT) });
    expect(v.counts).toEqual({ metrics: 9, errored: 1, dropped: 3 });
    expect(v.producer).toMatchObject({ mode: 'scheduled', scheduled: true });
    expect(v.cache.ttl_s).toBe(AWS_HEALTH_CACHE_MS / 1000);
    now.t += 30_000; await service.get(); await service.get();
    expect(readFile).toHaveBeenCalledTimes(1);
    now.t += AWS_HEALTH_CACHE_MS; await service.get();
    expect(readFile).toHaveBeenCalledTimes(2);
    for (const c of [...readFile.mock.calls, ...stat.mock.calls]) expect(c[0]).toBe('/home/max/jobs/nexus-aws-health-20261109/snapshot.json');
  });
  it('파일 없음: ready=false · 이유 · 30초 뒤 재시도', async () => {
    const now = { t: T0 };
    const { service, readFile } = svc({}, now);
    const v = await service.get();
    expect(v.ready).toBe(false); expect(v.snapshot).toBeNull(); expect(v.error).toBe('스냅샷 파일 없음'); expect(v.cache.error).toBe('스냅샷 파일 없음'); expect(v.freshness).toBe('none');
    now.t += 1000; await service.get(); expect(readFile).toHaveBeenCalledTimes(0); // stat failed first, no read; the failure is answered from memory
    now.t += AWS_HEALTH_RETRY_MS; await service.get();
    expect(await service.get()).toMatchObject({ ready: false });
  });
  it('좋은 값 뒤 깨진 JSON / 다른 스키마: 마지막 좋은 값 유지 + cache.error · 나이는 계속 흐른다', async () => {
    const now = { t: T0 };
    const files: Record<string, string> = { '/home/max/jobs/nexus-aws-health-20261109/snapshot.json': SNAP_TEXT };
    const { service } = svc(files, now);
    expect((await service.get()).ready).toBe(true);
    files['/home/max/jobs/nexus-aws-health-20261109/snapshot.json'] = '{ not json';
    now.t += AWS_HEALTH_CACHE_MS + 1;
    let v = await service.get();
    expect(v.ready).toBe(true); expect(v.snapshot?.generated_utc).toBe('2026-11-08T21:35:17Z'); expect(v.cache.stale).toBe(true); expect(v.cache.error).toBe('JSON 해석 실패'); expect(v.error).toBeNull();
    files['/home/max/jobs/nexus-aws-health-20261109/snapshot.json'] = JSON.stringify({ ...SNAP, schema: 'other/9' });
    now.t += AWS_HEALTH_RETRY_MS + 1;
    v = await service.get();
    expect(v.cache.error).toBe('지원하지 않는 스키마: other/9'); expect(v.ready).toBe(true);
    now.t = T0 + (AWS_HEALTH_STALE_S + 5) * 1000;
    v = await service.get(); expect(v.freshness).toBe('stale'); expect(v.generated_age_s).toBe(AWS_HEALTH_STALE_S + 5);
    now.t = T0 + (AWS_HEALTH_OLD_S + 5) * 1000;
    v = await service.get(); expect(v.freshness).toBe('old');
  });
  it('너무 큰 파일은 읽지 않고 거부한다', async () => {
    const now = { t: T0 };
    const readFile = vi.fn(async () => SNAP_TEXT);
    const stat = vi.fn(async () => ({ size: AWS_HEALTH_MAX_BYTES + 1, mtimeMs: T0 }));
    const service = createAwsHealthService({ file: '/x/snapshot.json', readFile, stat, now: () => now.t });
    const v = await service.get();
    expect(v.ready).toBe(false); expect(v.error).toMatch(/너무 큼/); expect(readFile).not.toHaveBeenCalled();
  });
});

function fakeRes() {
  const headers: Record<string, string> = {}; let status = 0; let body = '';
  const res = {
    setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = v; },
    writeHead: (s: number, h?: Record<string, string | number>) => { status = s; for (const [k, v] of Object.entries(h ?? {})) headers[k.toLowerCase()] = String(v); return res; },
    end: (t?: string) => { body = t ?? ''; },
  } as unknown as ServerResponse;
  return { res, get status() { return status; }, get headers() { return headers; }, get body() { return body; } };
}

describe('aws-health 어댑터 · HTTP', () => {
  it('GET 200 · private max-age=15 · 본문에서 비밀 이름 필드 한 번 더 제거', async () => {
    const now = { t: T0 };
    const { service } = svc({ '/home/max/jobs/nexus-aws-health-20261109/snapshot.json': SNAP_TEXT }, now);
    const r = fakeRes();
    await serveAwsHealth(service, 'GET', r.res);
    expect(r.status).toBe(200); expect(r.headers['cache-control']).toBe('private, max-age=15');
    const body = JSON.parse(r.body);
    expect(body.ready).toBe(true); expect(body.snapshot.hosts).toEqual({ collector: 'AWS order-book collector (label)', 'eth-node': 'AWS ETH node (label)' });
    const walk = (v: unknown, p = ''): void => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { expect(SECRET_FIELD_RE.test(k), `${p}.${k}`).toBe(false); walk(x, `${p}.${k}`); } };
    walk(body);
    expect(r.body).not.toMatch(/\/home\/max|10\.0\.3\.44|abc123/);
  });
  it('POST 405 allow GET', async () => {
    const { service } = svc({}, { t: T0 });
    const r = fakeRes();
    await serveAwsHealth(service, 'POST', r.res);
    expect(r.status).toBe(405); expect(r.headers.allow).toBe('GET');
  });
  it('서비스가 던지면 503, 경로 없는 오류 글자', async () => {
    const r = fakeRes();
    await serveAwsHealth({ get: async () => { throw Object.assign(new Error('EACCES: /home/max/x'), { code: 'EACCES' }); } }, 'GET', r.res);
    expect(r.status).toBe(503); expect(JSON.parse(r.body)).toEqual({ error: '스냅샷 읽기 권한 없음' });
  });
});

describe('aws-health 라우트', () => {
  const TOKEN = 'test-token-aws';
  afterEach(() => vi.restoreAllMocks());
  const handle = (deps: Partial<HttpDeps>, path: string, method = 'GET', cookie?: string) => new Promise<{ status: number; body: string }>((resolve) => {
    const r = fakeRes();
    const req = { method, url: path, headers: { host: '127.0.0.1', ...(cookie ? { cookie } : {}) }, socket: { remoteAddress: '127.0.0.1' }, on: () => undefined } as unknown as IncomingMessage;
    const origEnd = r.res.end.bind(r.res);
    (r.res as unknown as { end: (t?: string) => void }).end = (t?: string) => { origEnd(t); resolve({ status: r.status, body: r.body }); };
    void createRequestHandler({ token: TOKEN, ...deps } as HttpDeps)(req, r.res);
  });
  it('어댑터 없으면 404 · 쿠키 없으면 401 · 있으면 200 (요청으로 파일 경로를 바꿀 수 없다)', async () => {
    const { service, readFile } = svc({ '/home/max/jobs/nexus-aws-health-20261109/snapshot.json': SNAP_TEXT }, { t: T0 });
    const cookie = `deck_session=${cookieValueFor(TOKEN)}`;
    const none = await handle({ hub: {} as HttpDeps['hub'] }, AWS_HEALTH_PREFIX, 'GET', cookie);
    expect(none.status).toBe(404);
    const anon = await handle({ hub: { awsHealth: service } as unknown as HttpDeps['hub'] }, AWS_HEALTH_PREFIX, 'GET');
    expect(anon.status).toBe(401);
    const ok = await handle({ hub: { awsHealth: service } as unknown as HttpDeps['hub'] }, `${AWS_HEALTH_PREFIX}?file=/etc/passwd`, 'GET', cookie);
    expect(ok.status).toBe(200); expect(JSON.parse(ok.body).ready).toBe(true);
    for (const c of readFile.mock.calls) expect(c[0]).toBe('/home/max/jobs/nexus-aws-health-20261109/snapshot.json');
  });
});
