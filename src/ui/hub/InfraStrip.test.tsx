// @vitest-environment jsdom
/** 개요 맨 위 인프라 상태판: tailnet first, warned devices as cards (with the reason in easy Korean), normal ones as one line,
 *  unmeasured ones folded under 확인 불가 — never drawn as healthy. */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { InfraStrip, cpuBusy, deviceState } from './InfraStrip';
import { buildInfraView, type FeedInput, type InfraView } from '../../shared/infra-health';

afterEach(cleanup);
const NOW = Date.parse('2026-12-04T11:55:00Z');
const iso = (m: number) => new Date(NOW - m * 60_000).toISOString();
const dev = (id: string, name: string, o: Record<string, unknown> = {}) => ({ id, name, online: true, cpu_pct: 20, load1: 1, cores: 4, mem_total_gb: 16, mem_avail_gb: 8, measured_at: iso(1), disks: [{ mount: '/', used_pct: 40, avail_gb: 100 }], ...o });
const own: FeedInput = {
  mtimeIso: iso(1), error: null,
  doc: {
    generated_at: iso(1),
    devices: [
      dev('linux', '리눅스 서버', { mem_total_gb: 200, mem_avail_gb: 160, disks: [{ mount: '/mnt/data', used_pct: 95, avail_gb: 103 }, { mount: '/mnt/qbk1', used_pct: 4 }, { mount: '/mnt/qbk2', used_pct: null, note: '연결 안 됨' }, { mount: '/', used_pct: 70 }] }),
      dev('macbook', '맥북 M4 Max', { online: false, cpu_pct: null, mem_avail_gb: null, disks: [], measured_at: null }),
      dev('macmini', '맥미니'),
    ],
    tailnet: { as_of: iso(1), ok: true, error: null, devices: [
      { name: '리눅스 서버', os: 'linux', online: true, last_seen: null, pinned: true },
      { name: '맥북 M4 Max', os: 'macOS', online: false, last_seen: '2026-12-04T05:00:00Z', pinned: true },
      { name: 'iphone194', os: 'iOS', online: true, last_seen: null, pinned: false },
    ] },
  },
};
const none: FeedInput = { doc: null, mtimeIso: null, error: '아직 파일이 없어요' };
const view = (): InfraView => buildInfraView(own, none, NOW);

describe('InfraStrip', () => {
  it('quiet until the first answer, a dashed notice when the feed cannot be read', () => {
    const { container, rerender } = render(<InfraStrip view={undefined} now={NOW} />);
    expect(container.innerHTML).toBe('');
    rerender(<InfraStrip view={null} now={NOW} />);
    expect(screen.getByTestId('infra-board').textContent).toContain('읽지 못했어요');
  });
  it('tailnet line on top with counts, own machines as chips, an offline own machine named in red words', () => {
    render(<InfraStrip view={view()} now={NOW} />);
    const tail = screen.getByTestId('ib-tailnet');
    expect(tail.textContent).toContain('켜진 기기 2 / 3대');
    expect(tail.textContent).toContain('내 기기 1대 꺼짐');
    expect(within(tail).getByText('맥북 M4 Max').closest('li')!.getAttribute('data-lamp')).toBe('bad');
    expect(tail.textContent).toContain('나머지 1대 보기');
    const board = screen.getByTestId('infra-board');
    expect(board.firstElementChild!.tagName).toBe('HEADER');
    expect(board.children[1]).toBe(tail); // tailnet is the first block under the heading
  });
  it('warned devices are cards with the reason, normal ones one line, unmeasured ones listed in plain sight', () => {
    render(<InfraStrip view={view()} now={NOW} />);
    const lin = screen.getByTestId('ib-card-linux');
    const disk = within(lin).getByText('/mnt/data 디스크가 거의 찼어요 — 남은 103GB').closest('li')!;
    expect(disk.textContent).toContain('95%'); // the figure that matters leads the sentence
    expect(disk.getAttribute('data-tone')).toBe('warn');
    expect(lin.textContent).toContain('확인');
    expect(lin.textContent).toContain('연결 안 됨'); // the unmounted disk is said, not drawn as 0%
    expect(screen.getByTestId('ib-card-macbook').textContent).toContain('꺼짐');
    expect(screen.getByTestId('ib-row-macmini').textContent).toContain('8.0GB 남음');
    expect(screen.queryByTestId('ib-card-macmini')).toBeNull();
    const unread = screen.getByTestId('ib-unread');
    expect(unread.textContent).toContain('업비트');
    expect(unread.textContent).toContain('확인 불가');
    expect(unread.tagName).not.toBe('DETAILS'); // visible, never folded
  });
  it('a CPU queue (load past 1.5× the cores) is a warning even when the server rules say nothing, and the header counts it', () => {
    const busy = buildInfraView({ ...own, doc: { generated_at: iso(1), devices: [dev('linux', '리눅스 서버', { cpu_pct: 99.6, load1: 81.6, cores: 16, mem_avail_gb: 160, mem_total_gb: 200 })], tailnet: { as_of: iso(1), ok: true, error: null, devices: [] } } }, none, NOW);
    render(<InfraStrip view={busy} now={NOW} />);
    const lin = screen.getByTestId('ib-card-linux');
    expect(lin.textContent).toContain('CPU가 꽉 찼어요 — 부하 81.6, 코어 16개의 5.1배');
    expect(screen.getByTestId('infra-board').textContent).toContain('확인할 곳 1곳 · 경고 1건');
    expect(cpuBusy(busy.devices.find((d) => d.id === 'linux')!)).toBe(true);
  });
  it('backup HDDs are a quiet folded block with their own 90% line; a live disk is still the headline', () => {
    const qbk = (n: number, p: number) => ({ mount: `/mnt/qbk${n}`, used_pct: p, avail_gb: 7000 });
    const mk = (qs: ReturnType<typeof qbk>[]) => buildInfraView({ ...own, doc: { generated_at: iso(1), devices: [dev('linux', '리눅스 서버', { mem_avail_gb: 160, mem_total_gb: 200, disks: [{ mount: '/', used_pct: 80 }, { mount: '/mnt/data2', used_pct: 93, avail_gb: 134 }, ...qs] })], tailnet: { as_of: iso(1), ok: true, error: null, devices: [] } } }, none, NOW);
    const { unmount } = render(<InfraStrip view={mk([qbk(1, 9), qbk(2, 20), qbk(3, 88), qbk(4, 7)])} now={NOW} />);
    const fold = screen.getByTestId('ib-backup');
    expect(fold.tagName).toBe('DETAILS');
    expect((fold as HTMLDetailsElement).open).toBe(false);
    expect(fold.querySelector('summary')!.textContent).toContain('백업 HDD 4개');
    expect(fold.querySelector('summary')!.textContent).toContain('7–88% 사용');
    // 88% is past the live 85% line but under the backup 90% line: no warning from it
    expect(screen.getByTestId('ib-card-linux').textContent).not.toContain('백업 HDD /mnt/qbk3');
    expect(screen.getByTestId('infra-board').textContent).toContain('확인할 곳 1곳 · 경고 1건');
    unmount();
    render(<InfraStrip view={mk([qbk(1, 9), qbk(3, 94)])} now={NOW} />);
    expect((screen.getByTestId('ib-backup') as HTMLDetailsElement).open).toBe(true);
    expect(screen.getByTestId('ib-card-linux').textContent).toContain('백업 HDD /mnt/qbk3가 90%를 넘었어요');
    expect(screen.getByTestId('infra-board').textContent).toContain('경고 2건');
  });
  it('two sections: 내 인프라 (Linux, Mac mini, MacBook together) and AWS (watch + collector); an unreachable one sits in its own section', () => {
    render(<InfraStrip view={view()} now={NOW} />);
    const mine = screen.getByTestId('ib-sec-own');
    const aws = screen.getByTestId('ib-sec-aws');
    expect(within(mine).getByTestId('ib-card-linux')).toBeTruthy();
    expect(within(mine).getByTestId('ib-card-macbook')).toBeTruthy(); // offline: a card, in the owner's own section
    expect(within(mine).getByTestId('ib-row-macmini')).toBeTruthy(); // healthy ones sit in the same section, compact
    expect(mine.textContent).not.toContain('업비트');
    expect(within(aws).getByTestId('ib-unread').textContent).toContain('업비트'); // not buried, not in 내 인프라
    expect(within(aws).queryByTestId('ib-card-linux')).toBeNull();
    // problem devices come before the healthy rows inside a section
    const kids = [...mine.children].map((e) => e.className);
    expect(kids.indexOf('ib-cards')).toBeLessThan(kids.indexOf('ib-list'));
    expect(screen.getByTestId('infra-board').textContent!.indexOf('내 인프라')).toBeLessThan(screen.getByTestId('infra-board').textContent!.indexOf('AWS'));
  });
  it('AWS rows are grouped 감시 / 수집; a bare "/" reads 시스템', () => {
    const aws = buildInfraView({ ...own, doc: { generated_at: iso(1), devices: [dev('han', '빗썸 한 서버 (감시)'), dev('obcollector', '오더북 수집 AWS')], tailnet: { as_of: iso(1), ok: true, error: null, devices: [] } } }, none, NOW);
    render(<InfraStrip view={aws} now={NOW} />);
    const sec = screen.getByTestId('ib-sec-aws');
    expect(sec.textContent).toContain('감시 서버');
    expect(sec.textContent).toContain('수집 서버');
    expect(within(screen.getByTestId('ib-row-han')).getByText('시스템')).toBeTruthy();
  });
  it('all calm: says 모두 정상, no card', () => {
    const calm = buildInfraView({ ...own, doc: { generated_at: iso(1), devices: [dev('linux', '리눅스 서버', { mem_avail_gb: 100 })], tailnet: { as_of: iso(1), ok: true, error: null, devices: [{ name: '리눅스 서버', os: 'linux', online: true, last_seen: null, pinned: true }] } } }, none, NOW);
    render(<InfraStrip view={calm} now={NOW} />);
    expect(screen.getByTestId('infra-board').textContent).toContain('모두 정상이에요');
    expect(screen.queryByTestId('ib-card-linux')).toBeNull();
  });
  it('deviceState: unknown is 확인 불가, never 정상', () => {
    const v = view();
    expect(deviceState(v.devices.find((d) => d.id === 'upbit')!)).toEqual({ lamp: 'none', word: '확인 불가' });
    expect(deviceState(v.devices.find((d) => d.id === 'macmini')!)).toEqual({ lamp: 'ok', word: '정상' });
  });
});
