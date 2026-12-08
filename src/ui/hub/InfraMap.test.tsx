// @vitest-environment jsdom
/** 개요 맨 위 인프라 구조도: every machine the owner named is on the map; numbers only where something measured them (with
 *  the time), static roles and flows marked with their document; unmeasured machines say 「측정 안 됨」, never healthy. */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { InfraMap, slotText } from './InfraMap';
import { FLOWS, MAP_NODES, MOVING_SAY, NAS_SPEC, buildInfraMap, josaGa, specShort } from './infra-map-model';
import { buildInfraView, type FeedInput, type InfraView } from '../../shared/infra-health';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const NOW = Date.parse('2026-12-07T00:30:00Z');
const iso = (m: number) => new Date(NOW - m * 60_000).toISOString();
const dev = (id: string, name: string, o: Record<string, unknown> = {}) => ({ id, name, online: true, cpu_pct: 20, load1: 1, cores: 4, mem_total_gb: 16, mem_avail_gb: 8, swap_pct: 5, measured_at: iso(1), disks: [{ mount: '/', used_pct: 40, avail_gb: 100 }], ...o });
const doc = (o: Record<string, unknown> = {}) => ({
  generated_at: iso(1),
  devices: [
    dev('linux', '리눅스 서버', { cpu_pct: 99.8, load1: 121.3, cores: 16, mem_total_gb: 201.8, mem_avail_gb: 155.9, swap_pct: 88.6, disks: [
      { mount: '/', used_pct: 84 }, { mount: '/mnt/qbk1', used_pct: 3.6, avail_gb: 7000 }, { mount: '/mnt/qbk4', used_pct: 3.7, inode_pct: 1 }, { mount: '/mnt/qbk5', used_pct: 46.6 }, { mount: '/mnt/t7', used_pct: 74.4 },
    ] }),
    dev('macbook', '맥북 M4 Max', { cores: 16 }),
    dev('macmini', '맥미니'),
    dev('ob-collector', '오더북 수집'),
  ],
  tailnet: { as_of: iso(1), ok: true, error: null, devices: [{ name: 'ugreen-nas', os: 'linux', online: true, last_seen: null, pinned: false }, { name: 'csnas', os: 'linux', online: true, last_seen: null, pinned: false }] },
  jobs: { as_of: iso(1), ok: true, items: [
    { unit: 'nexus-coldbackup', active: 'inactive', result: 'success', exit_status: 3, started_at: iso(300), finished_at: iso(150), next_at: iso(-600), known: true },
    { unit: 'nexus-backup', active: 'inactive', exit_status: 0, started_at: iso(320), finished_at: iso(318), next_at: iso(-900), known: true },
    { unit: 'msg-daily-backup', active: 'inactive', started_at: null, finished_at: null, next_at: iso(-1000), known: true },
  ] },
  ...o,
});
const none: FeedInput = { doc: null, mtimeIso: null, error: '아직 파일이 없어요' };
const view = (o: Record<string, unknown> = {}): InfraView => buildInfraView({ doc: doc(o), mtimeIso: iso(1), error: null }, none, NOW);
const node = (m: ReturnType<typeof buildInfraMap>, id: string) => m.nodes.find((n) => n.def.id === id)!;

describe('buildInfraMap (the join)', () => {
  it('has every machine the owner named, once', () => {
    const ids = MAP_NODES.map((n) => n.id);
    for (const id of ['linux', 'macbook', 'macmini', 'nas', 'hdd', 'obcollector', 'obxcollector', 'quanthub', 'ttari', 'han', 'bswife', 'watch']) expect(ids).toContain(id);
    expect(ids).not.toContain('evo');
    expect(new Set(ids).size).toBe(ids.length);
    for (const f of FLOWS) for (const end of [f.from, f.to]) expect(end.startsWith('vercel:') || ids.includes(end)).toBe(true);
  });
  it('headline leads with the overloaded Linux server in plain words', () => {
    const m = buildInfraMap(view(), NOW);
    expect(m.head.tone).toBe('warn');
    expect(m.head.lead).toBe('리눅스 서버가 꽉 찼어요 — 코어 16개에 일 121개, 감당할 양의 7.6배');
    expect(m.head.leadId).toBe('linux');
    expect(node(m, 'linux').load).toEqual({ load: 121.3, cores: 16 });
  });
  it('a machine nothing measures says so, with no numbers — never healthy', () => {
    const m = buildInfraMap(view(), NOW);
    for (const id of ['quanthub', 'ttari', 's3']) {
      const n = node(m, id);
      expect(n.lamp).toBe('none');
      expect(n.figures).toEqual([]);
      expect(n.why).toBeTruthy();
    }
    expect(node(m, 'quanthub').why).toContain('배포되면');
  });
  it('NAS: on/off from the tailnet when nothing is mounted; no load figures', () => {
    expect(node(buildInfraMap(view(), NOW), 'nas')).toMatchObject({ lamp: 'on', word: '켜짐', figures: [] });
    const tailnet = { as_of: iso(1), ok: true, error: null, devices: [{ name: 'csnas', os: 'linux', online: false, last_seen: iso(600), pinned: false }] };
    const m = buildInfraMap(view({ tailnet }), NOW);
    expect(node(m, 'nas').lamp).toBe('none'); // not in the tailnet list: unmeasured, not off
    expect(m.nodes.find((n) => n.def.id === 'evo')).toBeUndefined();
    expect(m.head.leadId).toBe('linux');
  });
  it('backups read from their systemd record: a non-zero exit is a warning, a never-run job says so', () => {
    const m = buildInfraMap(view(), NOW);
    const f = (id: string) => m.flows.find((x) => x.def.id === id)!;
    expect(f('bk-cold')).toMatchObject({ lamp: 'warn', basis: 'live' });
    expect(f('bk-cold').say).toContain('종료 코드 3');
    expect(f('bk-off')).toMatchObject({ lamp: 'ok', basis: 'live' });
    expect(f('bk-msg').lamp).toBe('none');
    expect(f('bk-msg').say).toContain('한 번도 안 돌았어요');
    expect(f('bk-ledger').say).toBe('이 백업 작업을 찾지 못했어요');
    // the failing cold backup marks its disk on the shelf
    const qbk4 = node(m, 'hdd').shelf!.find((k) => k.mount === '/mnt/qbk4')!;
    expect(qbk4.lamp).toBe('warn');
    expect(node(m, 'hdd').lamp).toBe('warn');
  });
  it('a run systemd itself marks failed is red, and the headline puts it ahead of every warning', () => {
    const d = doc();
    d.jobs.items[1] = { unit: 'nexus-backup', active: 'failed', result: 'exit-code', exit_status: 1, started_at: iso(320), finished_at: iso(318), next_at: iso(-900), known: true };
    const m = buildInfraMap(buildInfraView({ doc: d, mtimeIso: iso(1), error: null }, none, NOW), NOW);
    const f = m.flows.find((x) => x.def.id === 'bk-off')!;
    expect(f).toMatchObject({ lamp: 'bad', basis: 'live' });
    expect(f.say).toContain('실패했어요 (종료 코드 1)');
    // the busy Linux server is amber here; a failed backup is red, so it leads
    expect(m.head).toMatchObject({ tone: 'bad', leadId: 'flow:bk-off' });
    expect(m.head.lead).toContain('실패했어요');
    expect(m.head.rest[0]).toMatchObject({ id: 'linux', tone: 'warn' });
  });
  it('an older collector file (no jobs): backups are 측정 안 됨, not ok', () => {
    const m = buildInfraMap(view({ jobs: undefined }), NOW);
    for (const f of m.flows.filter((x) => x.def.kind === 'backup')) expect(f.lamp).toBe('none');
  });
  it('a full file-count on a backup disk is a warning even when the space is fine', () => {
    const d = doc();
    (d.devices[0] as { disks: Record<string, unknown>[] }).disks[2] = { mount: '/mnt/qbk4', used_pct: 3.7, inode_pct: 97 };
    const m = buildInfraMap(buildInfraView({ doc: d, mtimeIso: iso(1), error: null }, none, NOW), NOW);
    expect(node(m, 'hdd').shelf!.find((k) => k.mount === '/mnt/qbk4')!.say).toContain('파일 수 한도 97%');
  });
  it('loading, error and stale states', () => {
    expect(buildInfraMap(undefined, NOW)).toMatchObject({ read: 'loading', head: { tone: 'none' } });
    const err = buildInfraMap(null, NOW);
    expect(err.read).toBe('error');
    expect(err.nodes.every((n) => n.figures.length === 0 && n.lamp === 'none')).toBe(true);
    const old = buildInfraView({ doc: doc({ generated_at: iso(60) }), mtimeIso: iso(60), error: null }, none, NOW);
    expect(buildInfraMap(old, NOW).stale).toBe(true);
    expect(buildInfraMap(view(), NOW).stale).toBe(false);
  });
  it('이/가', () => { expect(josaGa('리눅스 서버')).toBe('가'); expect(josaGa('오더북 수집')).toBe('이'); });
});

describe('InfraMap (screen)', () => {
  it('first screen: the sentence, the measuring time, every place', () => {
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    const map = screen.getByTestId('infra-map');
    expect(map.textContent).toContain('리눅스 서버가 꽉 찼어요');
    expect(screen.getByTestId('im-when').textContent).toMatch(/실측 .*1분 전/);
    for (const z of [/^집/, /^서울 AWS/, /^Vercel/]) expect(within(map).getByRole('heading', { name: z })).toBeTruthy();
    expect(screen.getByTestId('im-node-quanthub').getAttribute('data-lamp')).toBe('none');
    expect(screen.getByTestId('im-node-quanthub').textContent).toContain('측정');
    expect(map.textContent).toContain('PAPER ONLY');
  });
  it('no control buttons: nothing that starts, stops or orders', () => {
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    const words = screen.getAllByRole('button').map((b) => b.textContent ?? '');
    expect(words.filter((w) => /시작|정지|재시작|주문|중지/.test(w) && !/재시작 금지/.test(w))).toEqual([]);
  });
  it('no addresses or instance ids reach the screen', () => {
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    const t = screen.getByTestId('infra-map').textContent ?? '';
    expect(t).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b|i-[0-9a-f]{8,}|\.ts\.net|100\.\d+\.\d+/);
  });
  it('a click opens the machine: what it runs (with its document), live values (with the time), and a way to its card', () => {
    const open = vi.fn();
    render(<InfraMap view={view()} now={NOW} onOpenCards={open} />);
    fireEvent.click(screen.getByTestId('im-node-linux'));
    const d = screen.getByTestId('im-detail');
    expect(d.textContent).toContain('구성: 인프라 정리안 12/7 08:45');
    expect(d.textContent).toMatch(/실측 .*\(1분 전\)/);
    expect(d.textContent).toContain('오더북 수집 → 리눅스 서버');
    fireEvent.click(screen.getByTestId('im-open-cards'));
    expect(open).toHaveBeenCalledWith('ib-card-linux');
    fireEvent.click(screen.getByTestId('im-node-linux'));
    expect(screen.queryByTestId('im-detail')).toBeNull();
  });
  it('HDD shelf opens the backup block; S3 has no card to go to', () => {
    const open = vi.fn();
    render(<InfraMap view={view()} now={NOW} onOpenCards={open} />);
    fireEvent.click(screen.getByTestId('im-node-hdd'));
    fireEvent.click(screen.getByTestId('im-open-cards'));
    expect(open).toHaveBeenCalledWith('ib-backup');
    fireEvent.click(screen.getByTestId('im-node-s3'));
    expect(screen.queryByTestId('im-open-cards')).toBeNull();
    expect(screen.getByTestId('im-detail').textContent).toContain('측정 안 함');
  });
  it('error: a banner, and the map still shows the documented layout', () => {
    render(<InfraMap view={null} now={NOW} onOpenCards={() => {}} />);
    const chip = screen.getByTestId('im-unread');
    expect(chip.getAttribute('role')).toBe('status');
    expect(chip.textContent).toMatch(/실측 못 읽음 · \d\d:\d\d 시도/);
    expect(screen.getByTestId('im-node-linux')).toBeTruthy();
    expect(screen.getByTestId('infra-map').getAttribute('data-read')).toBe('error');
    const linux = screen.getByTestId('im-node-linux').textContent ?? '';
    expect(linux).not.toContain('못 읽음');
    expect(screen.getAllByText(/못 읽음/)).toHaveLength(1);
    expect(linux).not.toContain('아래는 문서 기준이에요');
    expect(linux).not.toContain('실측을 읽지 못했어요');
  });
  it('stale: a banner that says not to trust the numbers', () => {
    const old = buildInfraView({ doc: doc({ generated_at: iso(60) }), mtimeIso: iso(60), error: null }, none, NOW);
    render(<InfraMap view={old} now={NOW} onOpenCards={() => {}} />);
    expect(document.querySelector('.im-chipline')?.textContent).toContain('수집기가 멈췄을 수 있어요');
  });
  it('loading: the layout with 읽는 중, no numbers', () => {
    render(<InfraMap view={undefined} now={NOW} onOpenCards={() => {}} />);
    expect(screen.getByTestId('im-when').textContent).toBe('실측 읽는 중');
    expect(screen.getByTestId('im-node-linux').textContent).toContain('읽는 중');
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('Vercel 이름에는 잘릴 때 쓸 title이 있어요', () => {
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    const names = [...screen.getByTestId('infra-map').querySelectorAll('.im-vn')] as HTMLElement[];
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(n.getAttribute('title')).toBe(n.textContent);
  });
  it('390: a summary card opens the full map in a sheet', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width: 760px'), media: q, addEventListener() {}, removeEventListener() {} }));
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    const map = screen.getByTestId('infra-map');
    expect(map.classList.contains('im-sum')).toBe(true);
    expect(screen.getByTestId('im-open-map').textContent).toBe('지도 열기');
    expect(map.querySelector('.im-board')).toBeNull();
    fireEvent.click(screen.getByTestId('im-open-map'));
    expect(screen.getByTestId('im-sheet')).toBeTruthy();
    expect(screen.getByTestId('im-sheet').querySelector('.im-board')).toBeTruthy();
    vi.unstubAllGlobals();
  });
});

describe('InfraMap v2 (EVO models, NAS shares, backup tables)', () => {
  const share = (name: string, o: Record<string, unknown> = {}) => ({ mount: `/mnt/nas/${name}`, fs: 'cifs', mounted: true, size_gb: 8000, used_gb: 2000, avail_gb: 6000, used_pct: 25, inode_pct: 1, note: null, ...o });

  it('NAS: nothing mounted is calm, not a warning', () => {
    const m = buildInfraMap(view({ nas: { as_of: iso(1), ok: true, root: '/mnt/nas', mounts: [] } }), NOW);
    expect(node(m, 'nas')).toMatchObject({ lamp: 'on', nas: [] });
    expect(node(m, 'nas').why).toContain('마운트된 NAS 공유가 없어요');
    expect(node(m, 'nas').lamp).not.toBe('warn');
  });
  it('NAS: mounted shares show use and free space; a dropped mount and a full share are warnings', () => {
    const nas = { as_of: iso(1), ok: true, root: '/mnt/nas', mounts: [share('archive'), share('backup', { used_pct: 91, avail_gb: 700 }), share('media', { mounted: false, used_pct: null, note: '마운트 안 됨' })] };
    const m = buildInfraMap(view({ nas }), NOW);
    const n = node(m, 'nas');
    expect(n.lamp).toBe('warn');
    expect(n.nas!.map((r) => [r.label, r.lamp])).toEqual([['아카이브', 'ok'], ['백업', 'warn'], ['media', 'warn']]);
    render(<InfraMap view={view({ nas })} now={NOW} onOpenCards={() => {}} />);
    expect(screen.getByTestId('im-node-nas').textContent).toContain('남은 6.0TB');
    fireEvent.click(screen.getByTestId('im-node-nas'));
    expect(screen.getByTestId('im-nas').textContent).toContain('연결 끊김');
  });
  it('HDD: tubes say each backup in one word; the panel is two tables with short results and the why folded', () => {
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    const shelf = screen.getByTestId('im-node-hdd').textContent ?? '';
    expect(shelf).toContain('코드 3');
    expect(shelf).not.toContain('종료 코드');
    fireEvent.click(screen.getByTestId('im-node-hdd'));
    const jobs = screen.getByTestId('im-jobs');
    const cold = within(jobs).getByText('따리 콜드백업').closest('tr')!;
    expect(cold.textContent).toContain('코드 3');
    expect(jobs.textContent).toContain('첫 실행 전');
    expect(screen.getByTestId('im-disks').querySelectorAll('tbody tr').length).toBe(6); // every shelf slot, measured or not
    expect(screen.getByTestId('im-why-more').hasAttribute('open')).toBe(false);
    expect(screen.getByTestId('im-why-more').textContent).toContain('종료 코드 3');
  });
  it('no addresses reach the screen with NAS shares on it', () => {
    render(<InfraMap view={view({ nas: { as_of: iso(1), ok: true, mounts: [share('archive')] } })} now={NOW} onOpenCards={() => {}} />);
    fireEvent.click(screen.getByTestId('im-node-nas'));
    const t = screen.getByTestId('infra-map').textContent ?? '';
    expect(t).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b|\.ts\.net|:808\d|csnas/);
  });
});

describe('InfraMap v3 (사양, moving lines, reduced motion)', () => {
  const motionOf = (m: ReturnType<typeof buildInfraMap>, id: string) => m.flows.find((f) => f.def.id === id)!.motion;
  const withJob = (i: number, job: Record<string, unknown>) => {
    const d = doc();
    d.jobs.items[i] = job as (typeof d.jobs.items)[number];
    return buildInfraMap(buildInfraView({ doc: d, mtimeIso: iso(1), error: null }, none, NOW), NOW);
  };
  const reduce = (on: boolean) => vi.stubGlobal('matchMedia', (q: string) => ({ matches: on && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} }));
  afterEach(() => vi.unstubAllGlobals());

  it('사양: Macs and NAS carry the owner\'s spec; empty NAS fields say 확인 중; nothing invented for unknown boxes', () => {
    const m = buildInfraMap(view(), NOW);
    const mac = specShort(node(m, 'macbook').def.spec!);
    expect(mac.known).toEqual(['M4 Max', '16코어', '128GB', '1TB']);
    expect(mac.pending).toBeNull();
    const nas = specShort(node(m, 'nas').def.spec!);
    expect(nas.known).toEqual(['UGREEN DXP4800 Pro', '4베이', 'RAID 5', NAS_SPEC.cpu, NAS_SPEC.ram, NAS_SPEC.drives, NAS_SPEC.pool]);
    expect(nas.pending).toBeNull();
    // a part nobody has written down yet reads 확인 중, never a guess
    const half = { model: 'X', src: node(m, 'nas').def.spec!.src, parts: [{ k: 'CPU', v: null }, { k: '메모리', v: '8GB' }, { k: '풀', v: null }] };
    expect(specShort(half)).toEqual({ known: ['X', '8GB'], pending: 'CPU·풀 확인 중' });
    expect(specShort(node(buildInfraMap(view(), NOW), 'nas').def.spec!).known).toContain(NAS_SPEC.model);
    for (const id of ['han', 'bswife', 'watch', 's3']) expect(node(m, id).def.spec).toBeUndefined();
  });
  it('사양 on the screen: labelled, apart from the measured values, and in full with its source when opened', () => {
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    const mac = screen.getByTestId('im-spec-macbook');
    expect(mac.textContent).toMatch(/^사양M4 Max/);
    expect(within(screen.getByTestId('im-node-macbook')).getByTestId('im-spec-macbook')).toBe(mac);
    expect(screen.getByTestId('im-spec-nas').textContent).toContain('DXP4800 Pro');
    expect(screen.getByTestId('im-spec-nas').textContent).not.toContain('확인 중');
    expect(screen.queryByTestId('im-spec-han')).toBeNull();
    fireEvent.click(screen.getByTestId('im-node-nas'));
    const d = screen.getByTestId('im-dspec');
    expect(d.textContent).toContain('NAS 사양 확인');
    expect(d.textContent).toContain('12/7 15:04');
    expect(d.textContent).not.toContain('14:56');
    expect(d.textContent).toContain('실측 아님');
    expect(d.querySelectorAll('[data-pending="1"]').length).toBe(0);
    expect(d.textContent).toContain('43.6TB');
  });
  it('flows by state: a warning stays amber, a recent run moves, an old one is quiet, a never-run and a plan are off', () => {
    const m = buildInfraMap(view(), NOW);
    expect(motionOf(m, 'bk-cold')).toBe('warn'); // exit 3
    expect(motionOf(m, 'bk-off')).toBe('live'); // finished 5.3 h ago
    expect(motionOf(m, 'bk-msg')).toBe('off'); // never run
    expect(motionOf(m, 'bk-nas')).toBe('off'); // no mounts in this fixture, so the path is quiet
    expect(motionOf(m, 'vc-cblabs')).toBe('idle'); // a dependency, no run of its own
    expect(motionOf(withJob(1, { unit: 'nexus-backup', active: 'inactive', exit_status: 0, started_at: iso(620), finished_at: iso(600), next_at: iso(-900), known: true }), 'bk-off')).toBe('idle');
    expect(motionOf(withJob(1, { unit: 'nexus-backup', active: 'active', started_at: iso(2), finished_at: null, next_at: null, known: true }), 'bk-off')).toBe('run');
    expect(motionOf(withJob(1, { unit: 'nexus-backup', active: 'failed', result: 'exit-code', exit_status: 1, started_at: iso(320), finished_at: iso(318), next_at: iso(-900), known: true }), 'bk-off')).toBe('bad');
    // nothing read: nothing moves
    expect(buildInfraMap(null, NOW).flows.some((f) => f.motion === 'live' || f.motion === 'run')).toBe(false);
  });
  it('the phone list and the key carry the same states; only moving lines get the flow dash', () => {
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    const rows = [...screen.getByTestId('im-flist').querySelectorAll('li')];
    // trouble first (cold backup exit 3), then what moves (the measured feeds, the recent MacBook pull)
    expect(rows[0]!.getAttribute('data-motion')).toBe('warn');
    expect(rows[0]!.textContent).toMatch(/콜드백업|백업 HDD/);
    expect(rows.some((r) => r.getAttribute('data-motion') === 'live' && r.textContent!.includes('맥북'))).toBe(true);
    expect(rows.some((r) => r.getAttribute('data-moving') === '1')).toBe(false);
    expect(rows.map((r) => r.textContent).join('|')).toContain('리눅스 서버 → 백업 HDD');
    for (const r of rows) expect(!!r.querySelector('.im-wf')).toBe(r.getAttribute('data-motion') === 'live');
    const keys = screen.getByTestId('im-fkeys').textContent ?? '';
    expect(keys).toContain('흐르는 중');
    expect(keys).toContain('확인');
  });
  it('motion is on by default and off when the reader asks for reduced motion', () => {
    reduce(false);
    const { unmount } = render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    expect(screen.getByTestId('infra-map').getAttribute('data-motion')).toBe('on');
    unmount();
    reduce(true);
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    expect(screen.getByTestId('infra-map').getAttribute('data-motion')).toBe('off');
  });
  it('the pulse beats only for a fresh reading', () => {
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    expect(screen.getByTestId('im-when').getAttribute('data-fresh')).toBe('1');
    cleanup();
    render(<InfraMap view={buildInfraView({ doc: doc({ generated_at: iso(60) }), mtimeIso: iso(60), error: null }, none, NOW)} now={NOW} onOpenCards={() => {}} />);
    expect(screen.getByTestId('im-when').getAttribute('data-fresh')).toBe('0');
  });
});

describe('InfraMap v4 (lines lead: shapes, labels, the S3 copy moving to the NAS)', () => {
  const flow = (id: string) => FLOWS.find((f) => f.id === id)!;
  it('the S3 orderbook copy now lands on the NAS; leftover qbk5 is labelled as the old copy', () => {
    expect(FLOWS.find((f) => f.id === 'ob-archive')).toBeUndefined();
    expect(flow('bk-s3')).toMatchObject({ from: 's3', to: 'nas', kind: 'backup', job: 'aws-qbk-backup' });
    expect(flow('bk-s3').movingTo).toBeUndefined();
    expect(flow('bk-s3').say).toContain('NAS 백업 공유');
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    fireEvent.click(screen.getByTestId('im-node-hdd'));
    expect(screen.getByTestId('im-disks').textContent).toContain('옛 S3 오더북 사본');
    expect(MOVING_SAY).toBe('옮겨 갈 예정');
  });
  it('EVO slots read as words: 슬롯 busy/total', () => {
    expect(slotText({ busy: 0, slots: 2 })).toBe('슬롯 0/2');
    expect(slotText({ busy: 1, slots: 2 })).toBe('슬롯 1/2');
    expect(slotText({ busy: null, slots: null })).toBe('슬롯 0/?');
  });
  it('spec sources are per device: NAS 12/7 15:04', () => {
    const m = buildInfraMap(view(), NOW);
    expect(node(m, 'nas').def.spec!.src).toMatchObject({ doc: 'NAS 사양 확인', at: '12/7 15:04' });
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    fireEvent.click(screen.getByTestId('im-node-nas'));
    expect(screen.getByTestId('im-dspec').textContent).toContain('15:04');
  });
  it('each kind of machine is drawn with its own silhouette', () => {
    const want: Record<string, string> = { linux: 'core', macbook: 'laptop', macmini: 'mini', nas: 'nas', hdd: 'shelf', obcollector: 'vm', s3: 'bucket', watch: 'rack' };
    for (const [id, shape] of Object.entries(want)) expect(MAP_NODES.find((n) => n.id === id)!.shape, id).toBe(shape);
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    for (const [id, shape] of Object.entries(want)) {
      const g = screen.getByTestId(`im-node-${id}`).querySelector('svg.im-g');
      expect(g?.getAttribute('data-shape'), id).toBe(shape);
    }
    expect(new Set(Object.values(want)).size).toBe(8);
  });
});

describe('InfraMap v5 (Macs as compute, NAS mounts, live desk probe)', () => {
  const mounts = [
    { mount: '/home/max/nas/archive', name: 'archive', fs: 'fuse.rclone', mounted: true, size_gb: 44000, used_gb: 2100, avail_gb: 41900, used_pct: 4.8, inode_pct: null },
    { mount: '/home/max/nas/backup', name: 'backup', fs: 'fuse.rclone', mounted: true, size_gb: 44000, used_gb: 2100, avail_gb: 41900, used_pct: 4.8, inode_pct: null },
  ];
  const nas = { as_of: iso(1), ok: true, mounts };

  it('the MacBook and Mac mini are first-class compute plates with live meters and what they run', () => {
    const m = buildInfraMap(view(), NOW);
    expect(node(m, 'macbook').meters.some((x) => x.k === 'CPU')).toBe(true);
    expect(node(m, 'macbook').meters.some((x) => x.k === '메모리 남음')).toBe(true);
    expect(node(m, 'macbook').meters.some((x) => x.k === '시스템 디스크')).toBe(true);
    expect(node(m, 'macmini').meters.some((x) => x.k === 'CPU')).toBe(true);
    expect(node(m, 'macbook').def.role).toContain('빌드·테스트·워커');
    expect(node(m, 'macmini').def.role).not.toContain('가벼운 잡만');
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    const book = screen.getByTestId('im-node-macbook');
    const mini = screen.getByTestId('im-node-macmini');
    const linux = screen.getByTestId('im-node-linux');
    expect(book.className).toContain('im-compute');
    expect(mini.className).toContain('im-compute');
    expect(linux.className).toContain('im-compute');
    expect(book.textContent).toContain('PAPER ONLY');
    expect(book.textContent).toMatch(/CPU/);
    expect(mini.textContent).toMatch(/CPU/);
    expect(screen.queryByTestId('im-node-evo')).toBeNull();
  });

  it('NAS fuse.rclone shares under ~/nas show use and free space as connected', () => {
    const m = buildInfraMap(view({ nas }), NOW);
    const n = node(m, 'nas');
    expect(n.lamp).toBe('ok');
    expect(n.word).toBe('정상');
    expect(n.nas!.map((r) => [r.label, r.usedPct, r.sizeGb])).toEqual([['아카이브', 4.8, 44000], ['백업', 4.8, 44000]]);
    expect(m.flows.find((f) => f.def.id === 'bk-nas')).toMatchObject({ lamp: 'on', basis: 'live' });
    expect(m.flows.find((f) => f.def.id === 'bk-nas')!.say).toContain('2곳');
    render(<InfraMap view={view({ nas })} now={NOW} onOpenCards={() => {}} />);
    const plate = screen.getByTestId('im-node-nas').textContent ?? '';
    expect(plate).toContain('아카이브');
    expect(plate).toContain('백업');
    expect(plate).not.toContain('아직 연결 전');
    fireEvent.click(screen.getByTestId('im-node-nas'));
    expect(screen.getByTestId('im-nas').textContent).toContain('44');
    expect(screen.queryByTestId('im-nas-plans')).toBeNull();
  });

  it('trading-research-desk uses the live probe, never a hardcoded break', () => {
    const stale = buildInfraMap(view(), NOW);
    const deskRow = stale.vercel.find((v) => v.id === 'trading-research-desk')!;
    expect(deskRow.broken).toBe(false);
    expect(deskRow.depSay).toContain('수집기 갱신');
    expect(stale.flows.find((f) => f.def.id === 'vc-desk')!.lamp).toBe('none');

    const up = buildInfraMap(view({ desk: { as_of: iso(1), ok: true, up: true, status: 200, mode: 'PAPER_ONLY' } }), NOW);
    expect(up.vercel.find((v) => v.id === 'trading-research-desk')).toMatchObject({ broken: false, depSay: '리눅스 프록시 정상 · PAPER ONLY' });
    expect(up.flows.find((f) => f.def.id === 'vc-desk')).toMatchObject({ lamp: 'on', basis: 'live' });

    const down = buildInfraMap(view({ desk: { as_of: iso(1), ok: true, up: false, status: null, reason: '응답 없음' } }), NOW);
    expect(down.vercel.find((v) => v.id === 'trading-research-desk')).toMatchObject({ broken: true });
    expect(down.vercel.find((v) => v.id === 'trading-research-desk')!.depSay).toContain('응답 없음');
    expect(down.flows.find((f) => f.def.id === 'vc-desk')).toMatchObject({ lamp: 'warn', basis: 'live' });

    render(<InfraMap view={view({ desk: { as_of: iso(1), ok: true, up: false, reason: '응답 없음' } })} now={NOW} onOpenCards={() => {}} />);
    expect(screen.getByTestId('im-node-vercel:trading-research-desk').getAttribute('data-broken')).toBe('1');
    fireEvent.click(screen.getByTestId('im-node-vercel:trading-research-desk'));
    expect(screen.getByTestId('im-detail').textContent).toContain('응답 없음');
  });

  it('unmeasured Upbit on the watch rack is a disconnected chip, and line labels sit on a pill', () => {
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    const slot = screen.getByTestId('im-slot-upbit');
    expect(slot.textContent).toContain('업비트');
    expect(slot.textContent).toContain('연결 안 됨');
    expect(slot.querySelector('.im-dot')).toBeNull();
    expect(slot.querySelector('.im-slot-chip.warn')?.textContent).toBe('연결 안 됨');
    const broken = screen.getByTestId('im-node-vercel:trading-research-desk').querySelector('.im-vd');
    expect(broken?.textContent).toBe('끊김?');
    expect(broken?.className).toBe('im-vd');
  });
  it('document-only / unread view still shows 업비트 as 연결 안 됨, not a hollow dot', () => {
    render(<InfraMap view={null} now={NOW} onOpenCards={() => {}} />);
    const slot = screen.getByTestId('im-slot-upbit');
    expect(slot.textContent).toContain('업비트');
    expect(slot.querySelector('.im-slot-chip.warn')?.textContent).toBe('연결 안 됨');
  });
});

describe('A: 연결선 스타일 (infra-map.css / ink.css)', () => {
  const strip = (x: string) => x.replace(/\/\*[\s\S]*?\*\//g, '');
  const css = strip(readFileSync('src/ui/hub/infra-map.css', 'utf8'));
  const ink = strip(readFileSync('src/ui/hub/ink.css', 'utf8'));
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]! }));
  it('차트 선 토큰은 #4A5F8F', () => expect(ink).toMatch(/--chart-line:\s*#4A5F8F/i));
  it('기본 연결선은 chart-line 1.5px 실선', () => {
    const base = rules.find((r) => r.sel === '.im-wt')!;
    expect(base.body).toMatch(/stroke:\s*var\(--chart-line\)/);
    expect(base.body).toMatch(/stroke-width:\s*1\.5\b/);
    expect(base.body).not.toMatch(/dasharray/);
  });
  it('점선은 끊긴 연결(bad)의 #FF6B6B 계열 4 4뿐이다', () => {
    const dashed = rules.filter((r) => /\.im-wt\b/.test(r.sel) && /stroke-dasharray/.test(r.body));
    expect(dashed.map((r) => r.sel)).toEqual(['[data-motion="bad"] > .im-wt']);
    expect(dashed[0]!.body).toMatch(/stroke-dasharray:\s*4 4/);
    expect(dashed[0]!.body).toMatch(/stroke:\s*var\(--danger\)/);
  });
});
