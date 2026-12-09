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
    // 오너 12/9: 백업 작업 실패는 디스크 막대를 칠하지 않아요. 백업 HDD 칸 이름표가 「백업 실패」로 말해요.
    const qbk4 = node(m, 'hdd').shelf!.find((k) => k.mount === '/mnt/qbk4')!;
    expect(qbk4.lamp).toBe('ok');
    expect(node(m, 'hdd').word).toBe('백업 실패');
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
    // owner 2026-12-08: no sentence — the troubled machine by name and one word, and the read time
    expect(within(map.querySelector('.im-hot') as HTMLElement).getByRole('button', { name: /리눅스 서버/ })).toBeTruthy();
    expect(screen.getByTestId('im-when').textContent).toMatch(/^실측 \d/);
    for (const z of [/^집$/, /^서울 AWS$/, /^Vercel/]) expect(within(map).getByRole('heading', { name: z })).toBeTruthy();
    expect(screen.getByTestId('im-node-quanthub').getAttribute('data-lamp')).toBe('none');
    expect(screen.getByTestId('im-node-quanthub').textContent).toContain('새 시세 허브');
    expect(map.textContent).toContain('PAPER');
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
  it('a click opens the machine: key numbers only — no sentences, no sources, no jump to a second copy', () => {
    const open = vi.fn();
    render(<InfraMap view={view()} now={NOW} onOpenCards={open} />);
    fireEvent.click(screen.getByTestId('im-node-linux'));
    const d = screen.getByTestId('im-detail');
    expect(d.textContent).toMatch(/코어 16/);
    expect(d.textContent).not.toContain('구성:');
    expect(d.textContent).not.toContain('→');
    expect(d.querySelector('p.im-quiet')).toBeNull();
    expect(screen.queryByTestId('im-open-cards')).toBeNull();
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('im-node-linux'));
    expect(screen.queryByTestId('im-detail')).toBeNull();
  });
  it('HDD shelf opens the backup block; S3 has no card to go to', () => {
    const open = vi.fn();
    render(<InfraMap view={view()} now={NOW} onOpenCards={open} />);
    fireEvent.click(screen.getByTestId('im-node-hdd'));
    expect(screen.getByTestId('im-disks')).toBeTruthy();
    fireEvent.click(screen.getByTestId('im-node-s3'));
    expect(screen.queryByTestId('im-open-cards')).toBeNull();
    expect(screen.getByTestId('im-detail').textContent).not.toMatch(/측정 안 함|않아요|에요/);
  });
  it('error: a banner, and the map still shows the documented layout', () => {
    render(<InfraMap view={null} now={NOW} onOpenCards={() => {}} />);
    const chip = screen.getByTestId('im-unread');
    expect(chip.getAttribute('role')).toBe('status');
    expect(chip.textContent).toMatch(/^실측 못 읽음 · \d\d:\d\d/);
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
    const when = screen.getByTestId('im-when');
    expect(when.getAttribute('data-stale')).toBe('1');
    expect(when.textContent).toMatch(/멈춤 1시간 전/);
  });
  it('loading: the layout with 읽는 중, no numbers', () => {
    render(<InfraMap view={undefined} now={NOW} onOpenCards={() => {}} />);
    expect(screen.getByTestId('im-when').textContent).toBe('읽는 중');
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
    expect([...screen.getByTestId('im-nas').querySelectorAll('tr[data-lamp="warn"]')].map((r) => r.textContent).join('|')).toContain('media');
  });
  it('HDD: tubes say each backup in one word; the panel is two tables with short results and the why folded', () => {
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    const shelf = screen.getByTestId('im-node-hdd').textContent ?? '';
    // owner 2026-12-08: no job words dangling under the sleds — names and fill only; the result is in the opened table
    expect(shelf).not.toContain('코드 3');
    expect(shelf).toContain('qbk1');
    fireEvent.click(screen.getByTestId('im-node-hdd'));
    const jobs = screen.getByTestId('im-jobs');
    const cold = within(jobs).getByText('따리 콜드백업').closest('tr')!;
    expect(cold.textContent).toContain('코드 3');
    expect(jobs.textContent).toContain('첫 실행 전');
    expect(screen.getByTestId('im-disks').querySelectorAll('tbody tr').length).toBe(6); // every shelf slot, measured or not
    expect(screen.queryByTestId('im-why-more')).toBeNull();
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
  it('사양 stays off the map and out of the panel (owner 2026-12-08: key numbers only)', () => {
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    expect(screen.queryByTestId('im-spec-macbook')).toBeNull();
    expect(screen.queryByTestId('im-spec-nas')).toBeNull();
    fireEvent.click(screen.getByTestId('im-node-nas'));
    expect(screen.queryByTestId('im-dspec')).toBeNull();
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
  it('no flow list, no legend, no ledger under the map (owner 2026-12-08)', () => {
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    expect(screen.queryByTestId('im-flist')).toBeNull();
    expect(screen.queryByTestId('im-fkeys')).toBeNull();
    expect(screen.queryByTestId('im-ledger')).toBeNull();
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
    expect(screen.getByTestId('im-disks').textContent).toContain('qbk5');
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
    expect(screen.queryByTestId('im-dspec')).toBeNull();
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
    expect(node(m, 'macbook').meters.some((x) => x.k === '메모리')).toBe(true);
    expect(node(m, 'macbook').meters.some((x) => x.k === '시스템')).toBe(true);
    expect(node(m, 'macmini').meters.some((x) => x.k === 'CPU')).toBe(true);
    expect(node(m, 'macbook').def.role).toContain('빌드·테스트·워커');
    expect(node(m, 'macmini').def.role).not.toContain('가벼운 잡만');
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    const book = screen.getByTestId('im-node-macbook');
    const mini = screen.getByTestId('im-node-macmini');
    const linux = screen.getByTestId('im-node-linux');
    // owner 2026-12-08: the three equal compute cards (v5c), not the reduced name chips
    expect(book.className).toContain('im-compute');
    expect(mini.className).toContain('im-compute');
    expect(linux.className).toContain('im-compute');
    expect(book.textContent).toContain('PAPER');
    expect(book.textContent).toMatch(/CPU/);
    expect(mini.textContent).toMatch(/CPU/);
    expect(linux.textContent).toMatch(/CPU/);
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
    expect(screen.getByTestId('im-nas').textContent).toMatch(/5%.*41\.9TB/);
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
    expect(screen.getByTestId('im-detail').textContent).toContain('끊김?');
  });

  it('업비트 on the watch rack is its DATA (업비트1 데이터 수신 중 / 끊김), never a server health guess', () => {
    render(<InfraMap view={view()} now={NOW} onOpenCards={() => {}} />);
    const slot = screen.getByTestId('im-slot-upbit');
    expect(slot.textContent).toContain('업비트1 데이터');
    expect(slot.textContent).not.toMatch(/확인 불가|연결 안 됨/);
    expect(slot.querySelector('.im-dot')).toBeTruthy();
    const live = buildInfraView({ doc: doc(), mtimeIso: iso(1), error: null }, none, NOW, { upbit1: iso(1) });
    const off = buildInfraView({ doc: doc(), mtimeIso: iso(1), error: null }, none, NOW, { upbit1: iso(30) });
    cleanup();
    render(<InfraMap view={live} now={NOW} onOpenCards={() => {}} />);
    expect(screen.getByTestId('im-slot-upbit').textContent).toBe('업비트1 데이터 수신 중');
    expect(screen.getByTestId('im-slot-upbit').getAttribute('data-lamp')).toBe('ok');
    cleanup();
    render(<InfraMap view={off} now={NOW} onOpenCards={() => {}} />);
    expect(screen.getByTestId('im-slot-upbit').textContent).toBe('업비트1 데이터 끊김');
    expect(screen.getByTestId('im-slot-upbit').getAttribute('data-lamp')).toBe('bad');
    const broken = screen.getByTestId('im-node-vercel:trading-research-desk');
    expect(broken.getAttribute('data-broken')).toBe('0');
  });
  it('document-only / unread view still shows 업비트1 데이터 with a dot and no words', () => {
    render(<InfraMap view={null} now={NOW} onOpenCards={() => {}} />);
    const slot = screen.getByTestId('im-slot-upbit');
    expect(slot.textContent).toContain('업비트');
    expect(slot.querySelector('.im-dot')).toBeTruthy();
    expect(slot.textContent).not.toContain('연결 안 됨');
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

describe('백업 HDD: 디스크와 백업 작업을 나눠서 말해요 (오너 12/9)', () => {
  const withCold = (result: string, active = 'failed') => {
    const d = doc();
    d.jobs.items[0] = { unit: 'nexus-coldbackup', active, result, exit_status: 1, started_at: iso(880), finished_at: iso(676), next_at: iso(-600), known: true };
    return buildInfraMap(buildInfraView({ doc: d, mtimeIso: iso(1), error: null }, none, NOW), NOW);
  };
  it('콜드백업 작업이 실패해도 qbk4가 붙어 있으면 「연결 안 됨」이 아니라 「백업 실패」', () => {
    const m = withCold('exit-code');
    const hdd = node(m, 'hdd');
    expect(hdd.word).toBe('백업 실패');
    expect(hdd.word).not.toBe('연결 안 됨');
    const qbk4 = hdd.shelf!.find((k) => k.mount === '/mnt/qbk4')!;
    expect(qbk4.lamp).toBe('ok');
    expect(qbk4.disk).toBe('ok');
    expect(qbk4.jobSay).toContain('qbk4 디스크는 붙어 있고 정상이에요');
    expect(qbk4.jobSay).toContain('「따리 콜드백업」 작업이 실패했어요');
  });
  it('백업 HDD 칸을 열면 그 문장이 보여요', () => {
    const d = doc();
    d.jobs.items[0] = { unit: 'nexus-coldbackup', active: 'failed', result: 'exit-code', exit_status: 1, started_at: iso(880), finished_at: iso(676), next_at: iso(-600), known: true };
    render(<InfraMap view={buildInfraView({ doc: d, mtimeIso: iso(1), error: null }, none, NOW)} now={NOW} onOpenCards={() => {}} />);
    fireEvent.click(document.querySelector('.im-shelf')!);
    expect(screen.getByTestId('im-hdd-say').textContent).toContain('디스크는 붙어 있고 정상이에요');
    expect(document.body.textContent).not.toContain('연결 안 됨');
  });
  it('디스크가 정말 빠져 있으면(수집기 「연결 안 됨」) 문장으로 빠졌다고 말해요', () => {
    const d = doc();
    const disks = (d.devices[0] as { disks: Record<string, unknown>[] }).disks;
    const i = disks.findIndex((x) => x.mount === '/mnt/qbk4');
    disks[i] = { mount: '/mnt/qbk4', used_pct: null, note: '연결 안 됨' };
    const m = buildInfraMap(buildInfraView({ doc: d, mtimeIso: iso(1), error: null }, none, NOW), NOW);
    const hdd = node(m, 'hdd');
    expect(hdd.word).toBe('디스크 빠짐');
    expect(hdd.shelf!.find((k) => k.mount === '/mnt/qbk4')!.say).toContain('리눅스에 붙어 있지 않아요');
  });
});
