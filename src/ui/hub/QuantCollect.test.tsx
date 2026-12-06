// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QuantCollect, QuantCollectStrip, hostRead } from './QuantCollect';
import type { QuantCollectView } from '../../shared/quant-collect';
import type { InfraDevice, InfraView } from '../../shared/infra-health';

afterEach(cleanup);
const NOW = Date.parse('2026-12-06T19:25:00+09:00');
const view: QuantCollectView = {
  quality: {
    ok: true, why: null, at: '2026-12-06T10:20:56.000Z', ageMin: 4, stale: false, word: '기준 미달', tone: 'bad', summary: '수집 이상 2건',
    issues: [{ text: 'Deribit 호가: 연결 32/63개만 붙어 있어', since: '12-05 18:00', alerted: true }],
    groups: [
      { server: 'old', title: '기존 수집 서버', markets: [{ name: '바이낸스 현물', server: 'old', word: '정상', tone: 'ok', now: 578, listed: 536, target: 536, pct: 107.8, issues: [], streams: { total: 4, bad: 0 } }, { name: 'Deribit', server: 'old', word: '기준 미달', tone: 'bad', now: 6500, listed: 5827, target: 5827, pct: 111.5, issues: ['Deribit 호가: 연결 32/63개만 붙어 있어'], streams: { total: 2, bad: 1 } }] },
      { server: 'new', title: '새 수집 서버', markets: [{ name: 'Gate 현물(전체)', server: 'new', word: '정상', tone: 'ok', now: 1986, listed: 1986, target: 31, pct: 100, issues: [], streams: { total: 1, bad: 0 } }] },
    ],
    totals: { markets: 3, okMarkets: 2, symbols: 9064, listed: 8349 }, procs: { total: 17, running: 17, notRunning: [], restarted: [] },
    hosts: { old: { cpuPct: null, load1: 3.1, memAvailGb: 12.1, diskPct: 37.8, diskFreeGb: 1335.5 }, new: null },
  },
  offload: { ok: false, why: '아직 자료 없음 — Quant 가 디스크 정리 기록을 쓰면 여기에 나와요.', at: null, title: '디스크 정리', started: '', before: [], log: [], after: [], counts: { moved: 0, failed: 0 }, done: false, sections: [] },
  ioc: { ok: true, why: null, at: '2026-12-06T10:20:02.000Z', stale: false, oneLine: '아직 실주문 후보 없음.', target: { word: '아직 못 닫음', note: '' }, latest: [{ label: '맞힌 비율', value: '12.6%', note: '' }], jobs: [], trial: [{ label: '최근 시험', value: '−947원', note: '' }] },
};
const infra = (devices: Partial<InfraDevice>[]): InfraView => ({ generatedAt: '', devices: devices.map((d) => ({ id: '', name: '', group: 'collector', online: true, cpuPct: null, load1: null, cores: null, memTotalGb: null, memAvailGb: null, swapPct: null, disks: [], memo: null, measuredAt: '2026-12-06T10:23:08.000Z', source: 'quant', warnings: [], ...d })) as InfraDevice[], tailnet: { asOf: null, ok: true, error: null, devices: [] }, sources: [], summary: { warnings: 0, devicesWithWarn: 0, tailOnline: 0, tailTotal: 0, tailPinnedOffline: 0 } });

describe('QuantCollect', () => {
  it('open issue first, both servers, per-market symbols, empty states in plain words', () => {
    const { container } = render(<QuantCollect v={view} now={NOW} infra={infra([{ id: 'obxcollector', cpuPct: 18.5, cores: 16, memAvailGb: 27.9, memTotalGb: 33.3, disks: [{ mount: '/data', sizeGb: 2000, usedGb: 500, availGb: 1500, usedPct: 26, note: null }] }])} />);
    const text = container.textContent ?? '';
    expect(screen.getByRole('heading', { name: '오더북 수집 품질' })).toBeTruthy();
    expect(text.indexOf('Deribit 호가: 연결 32/63개만')).toBeLessThan(text.indexOf('기존 수집 서버'));
    expect(text).toContain('12/05 18:00부터 · 텔레그램 알림 보냄');
    expect(text).toContain('6,500 / 5,827');
    expect(text).toContain('고른 31개만 받는 시장');
    expect(screen.getByTestId('qc-server-new').textContent).toContain('19% · 코어 16');
    expect(screen.getByTestId('qc-server-old').textContent).toContain('부하 3.1');
    expect(text).toContain('아직 자료 없음 — Quant 가 디스크 정리 기록을 쓰면');
    expect(text).toContain('디떱 IOC 실시간 채점');
    expect(text).toContain('−947원');
    expect(text).not.toMatch(/\.json|\.md\b|collector_sys|open_issues|data_quality/);
  });
  it('a server with neither reading says 아직 자료 없음', () => {
    render(<QuantCollect v={view} now={NOW} infra={null} />);
    expect(screen.getByTestId('qc-server-new').textContent).toContain('서버 CPU · 메모리 · 디스크: 아직 자료 없음');
  });
  it('strip links down to the block', () => {
    render(<QuantCollectStrip v={view} />);
    const a = screen.getByTestId('quant-collect-strip');
    expect(a.getAttribute('href')).toBe('#quant-collect');
    expect(a.textContent).toContain('기준 미달열린 문제 1건 — Deribit 호가');
  });
  it('hostRead prefers measured infra, falls back to the quality host', () => {
    expect(hostRead(undefined, null).from).toBeNull();
    expect(hostRead(undefined, view.quality.hosts.old).disk).toBe('38% · 남은 1.3TB');
  });
});
