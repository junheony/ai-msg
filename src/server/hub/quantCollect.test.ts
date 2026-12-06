import { describe, expect, it } from 'vitest';
import { iocView, offloadView, plainOffloadLine, qualityView, readQuantCollect, serverOf, QC_OFFLOAD_FILE, QC_QUALITY_FILE, QC_STATUS_FILE } from './quantCollect';
import type { HubDeps } from './shared';

const NOW = Date.parse('2026-12-06T19:25:00+09:00');
const dq = {
  generated_kst: '2026-12-06T19:20:56+09:00', overall: 'breach', summary: '수집 이상 2건',
  collector_sys: { disk_free_gb: 1335.5, disk_pct: 37.8, mem_avail_mb: 12075, load1: 3.1, obx: { disk_free_gb: 1628.3, disk_pct: 25.9, mem_avail_mb: 26895, load1: 2.7 } },
  procs: [{ proc: 'bithumb', name: '빗썸', active: 'active', n_restarts: 0 }, { proc: 'gatex', name: 'Gate(신서버)', active: 'failed', n_restarts: 2 }],
  markets: [
    { id: 'binance_spot', name: '바이낸스 현물', status: 'ok', issues: [], streams: [{ status: 'ok' }], symbols: { now: 578, expected: 536, exchange_lists: 536 } },
    { id: 'deribit', name: 'Deribit', status: 'breach', issues: ['Deribit book: 연결 32/63개만 붙어 있어'], streams: [{ status: 'breach' }, { status: 'ok' }], symbols: { now: 6500, expected: 5827, exchange_lists: 5827 } },
    { id: 'gatex_spot', name: 'Gate 현물(전체)', status: 'ok', issues: [], streams: [], symbols: { now: 1986, exchange_lists: 1986 } },
    { id: 'kucoin_spot', name: 'KuCoin 현물', status: 'warn', issues: [], streams: [], symbols: { now: 900, exchange_lists: 975 } },
  ],
  open_issues: [{ text: 'Deribit book: 연결 32/63개만 붙어 있어', since_kst: '12-05 18:00', alerted: true }],
};

describe('qualityView (오더북 수집 품질)', () => {
  it('splits old/new servers, keeps open issues first, plain words only', () => {
    const v = qualityView(dq, NOW);
    expect(v.ok).toBe(true);
    // survives the hub's secret-name filter (no field named like "key")
    expect(JSON.stringify(v)).not.toMatch(/"[^"]*(key|token|secret|seed)[^"]*":/i);
    expect([v.word, v.tone, v.stale]).toEqual(['기준 미달', 'bad', false]);
    expect(v.issues[0]).toEqual({ text: 'Deribit 호가: 연결 32/63개만 붙어 있어', since: '12-05 18:00', alerted: true });
    expect(v.groups.map((g) => [g.title, g.markets.map((m) => m.name)])).toEqual([
      ['기존 수집 서버', ['바이낸스 현물', 'Deribit']],
      ['새 수집 서버', ['Gate 현물(전체)', 'KuCoin 현물']],
    ]);
    const kucoin = v.groups[1]!.markets[1]!;
    expect([kucoin.now, kucoin.listed, kucoin.pct, kucoin.word]).toEqual([900, 975, 92.3, '주의']);
    expect(v.groups[0]!.markets[1]!.streams).toEqual({ total: 2, bad: 1 });
    expect(v.totals).toEqual({ markets: 4, okMarkets: 2, symbols: 578 + 6500 + 1986 + 900, listed: 536 + 5827 + 1986 + 975 });
    expect(v.procs).toEqual({ total: 2, running: 1, notRunning: ['Gate(신서버)'], restarted: ['Gate(신서버) 2회'] });
    expect(v.hosts.old).toEqual({ cpuPct: null, load1: 3.1, memAvailGb: 12.1, diskPct: 37.8, diskFreeGb: 1335.5 });
    expect(v.hosts.new?.memAvailGb).toBe(26.9);
    expect(JSON.stringify(v)).not.toMatch(/data_quality|\.json|collector_sys|open_issues/);
  });
  it('missing / broken / old file say so instead of drawing healthy rows', () => {
    expect(qualityView(null, NOW)).toMatchObject({ ok: false, why: expect.stringContaining('아직 자료 없음'), groups: [] });
    expect(qualityView('x', NOW).ok).toBe(false);
    expect(qualityView(dq, Date.parse('2026-12-06T19:45:00+09:00')).stale).toBe(true);
  });
  it('serverOf knows both collectors', () => {
    expect(['upbit', 'bithumb', 'bybit_linear', 'hyperliquid', 'coinone', 'okx_swap'].map(serverOf)).toEqual(Array(6).fill('old'));
    expect(['htx_swap', 'kraken_futures', 'mexc_futures', 'coinbase', 'bitgetx_futures', 'gatex_futures', 'bybitx_spot', 'bybitx_linear'].map(serverOf)).toEqual(Array(8).fill('new'));
    expect(serverOf('okx_spot')).toBe('old');
    expect(serverOf('something')).toBe('other');
  });
});

const MD = `# 디스크 오프로드 2026-12-04 (KST)

시작: 2026-12-04 21:16 KST. 권한: pt1216u. 방식: rsync

## 시작 전 사용량 (21:02 KST, [검증])

| 디스크 | 크기 | 사용 | 여유 | 사용률 | 75% 목표까지 |
|---|---|---|---|---|---|
| /mnt/data | 1.8T | 1.7T | 103G | 95% | 약 350G 비우기 |
| /mnt/data2 | 1.8T | 1.7T | 148G | 92% | 약 300G 비우기 |

## 건드리지 않은 것 (이유)

- \`/mnt/data/sr-l2-collector\` 61G: 수집 중

## 진행 로그 (자동, offload_master_20261204.sh)
- 22:44 === MASTER START pid=2589020 === before: /mnt/data=84% /mnt/data2=94%
- 23:33 ioc-trigger-20261128: source replaced by symlink -> /mnt/qbk2/offload-20261204/p2/x, original deleted; /mnt/data=77% /mnt/data2=94%
- 01:43 mac_archive verify FAILED diffs=2670149 -> source kept
- 21:08 === MASTER DONE === after: /mnt/data=77% /mnt/data2=95%
`;

describe('offloadView (디스크 정리)', () => {
  it('reads before table, newest-first log in plain Korean, last usage and counts', () => {
    const o = offloadView(MD, Date.parse('2026-12-05T21:08:00+09:00'));
    expect(o.ok).toBe(true);
    expect(o.title).toBe('디스크 정리 (백업 디스크로 옮기기) 2026-12-04 (KST)');
    expect(o.started).toBe('2026-12-04 21:16 KST');
    expect(o.before).toEqual([{ disk: '/mnt/data', pct: '95%', free: '103G' }, { disk: '/mnt/data2', pct: '92%', free: '148G' }]);
    expect(o.log.map((l) => l.at)).toEqual(['21:08', '01:43', '23:33', '22:44']);
    expect(o.log[0]).toEqual({ at: '21:08', text: '한 바퀴 끝 · 지금 /mnt/data=77% /mnt/data2=95%', tone: 'ok' });
    expect(o.log[1]!.text).toBe('mac_archive 체크섬 확인 실패 (다른 파일 2,670,149개) → 원본은 그대로 둠');
    expect(o.log[2]!.text).toMatch(/^ioc-trigger-20261128 → qbk2 로 옮기고 원본 지움/);
    expect(o.after).toEqual([{ disk: '/mnt/data', pct: 77 }, { disk: '/mnt/data2', pct: 95 }]);
    expect(o.counts).toEqual({ moved: 1, failed: 1 });
    expect(o.done).toBe(true);
    expect(o.sections.map((s) => s.heading)).toEqual(['건드리지 않은 것 (이유)']);
    expect(o.sections[0]!.lines[0]).toBe('• /mnt/data/sr-l2-collector 61G: 수집 중');
    expect(JSON.stringify(o)).not.toMatch(/pid=|offload_master|\.sh\b/);
  });
  it('a missing document is 「아직 자료 없음」', () => {
    expect(offloadView(null, null)).toMatchObject({ ok: false, why: expect.stringContaining('아직 자료 없음') });
  });
  it('plainOffloadLine keeps unknown wording', () => {
    expect(plainOffloadLine('stage B: waiting for mac_archive copy').text).toBe('B단계 · mac_archive 복사 기다리는 중');
    expect(plainOffloadLine('something new').text).toBe('something new');
    expect(plainOffloadLine('stage E: /mnt/data 79% -> copy root-moved (47G, mtime<=11/19)').text).toBe('E단계 · /mnt/data 79% → 복사 root-moved (47G, 11/19 이전 수정분)');
  });
});

const status = {
  schema_version: 1, generated_at: '2026-12-06T19:20:02+09:00',
  dwf: {
    asof: '2026-12-06T19:20:02+09:00', one_liner: '디떱 따라하기: 아직 실주문 후보 없음.',
    latest: { gap_fire_pct: 61.4, gap_fire_random_pct: 8.1, hit_pct: 12.6, catch_pct: 50.2, window: '200ms' },
    target_50: { status: '아직 못 닫음', note: '11/07 50.3% → 11/11–12 36.2%' },
    ioc_live: { pnl: 11195.4, period: '2026-11-30 04:45:32 ~ 2026-12-01 17:57:09', fills: 207, today_flow: -947.43, today_period: '2026-12-04 01:12:15 ~ 2026-12-04 21:37:35', today_fills: 121 },
  },
  jobs: [
    { id: 'ioc-s1-revalidate-20261204', kind: 'IOC', title: '디떱 S1 갭 트리거: 계정별 재검증 + 실시간 종이 채점 (2026-12-04 KST)', alive: true, state: '끝남', summary: '요약: S1 은 4계정 모두 기준 미달이다. 자세히는 보고서.', updated_at: '2026-12-06T18:37:25+09:00' },
    { id: 'ioc-page-review-20261204', kind: 'IOC', title: '', alive: false, state: '끝남', summary: '페이지', updated_at: '2026-12-04T11:10:58+09:00' },
  ],
};

describe('iocView (IOC 실시간 채점)', () => {
  it('latest rates, target, live-grading jobs only, trial PnL', () => {
    const v = iocView(status, NOW);
    expect(v.ok).toBe(true);
    expect(v.latest.map((r) => [r.label, r.value])).toEqual([['맞힌 비율', '12.6%'], ['잡은 비율', '50.2%'], ['갭 5bp 이상일 때 주문', '61.4%']]);
    expect(v.latest[2]!.note).toBe('무작위로 쏘면 8.1%');
    expect(v.target).toEqual({ word: '아직 못 닫음', note: '11/07 50.3% → 11/11–12 36.2%' });
    expect(v.jobs).toEqual([{ name: '디떱 S1 갭 트리거: 계정별 재검증 + 실시간 종이 채점', grader: '채점 돌아가는 중', graderTone: 'ok', state: '끝남', at: '2026-12-06T09:37:25.000Z', conclusion: '요약: S1 은 4계정 모두 기준 미달이다.' }]);
    expect(v.trial).toEqual([
      { label: '최근 시험', value: '−947원', note: '2026-12-04 01:12 ~ 2026-12-04 21:37 · 121건' },
      { label: '지난 시험', value: '+11,195원', note: '2026-11-30 04:45 ~ 2026-12-01 17:57 · 207건' },
    ]);
  });
  it('no feed → 아직 자료 없음', () => {
    expect(iocView(null, NOW)).toMatchObject({ ok: false, why: expect.stringContaining('아직 자료 없음') });
    expect(iocView({ schema_version: 1 }, NOW).ok).toBe(false);
  });
});

describe('readQuantCollect', () => {
  it('reads only the three Quant files and never throws', async () => {
    const reads: string[] = [];
    const files: Record<string, string> = { [`/h/${QC_QUALITY_FILE}`]: JSON.stringify(dq), [`/h/${QC_STATUS_FILE}`]: JSON.stringify(status), [`/h/${QC_OFFLOAD_FILE}`]: MD };
    const deps = { home: '/h', readText: async (f: string) => { reads.push(f); return files[f] ?? null; }, fileMtime: async () => NOW } as unknown as HubDeps;
    const v = await readQuantCollect(deps, NOW);
    expect(reads.sort()).toEqual(Object.keys(files).sort());
    expect([v.quality.ok, v.offload.ok, v.ioc.ok]).toEqual([true, true, true]);
    const broken = await readQuantCollect({ home: '/h', readText: async () => { throw new Error('x'); }, fileMtime: async () => { throw new Error('x'); } } as unknown as HubDeps, NOW);
    expect([broken.quality.ok, broken.offload.ok, broken.ioc.ok]).toEqual([false, false, false]);
  });
});
