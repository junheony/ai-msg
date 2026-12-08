import { describe, expect, it } from 'vitest';
import { INFRA_SLOTS, buildInfraView, readFeed, slotOf, warningsOf, type FeedInput } from './infra-health';

const NOW = Date.parse('2026-12-04T11:55:00Z'); // 20:55 KST
const iso = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString();
const none: FeedInput = { doc: null, mtimeIso: null, error: '아직 파일이 없어요' };

/** The shape Quant wrote on 12/4 20:53 (machines[] with "909Mi"-style strings, nested cpu/mem). */
const quant = (minAgo = 2): FeedInput => ({
  mtimeIso: iso(minAgo), error: null,
  doc: {
    generated_at: iso(minAgo),
    machines: [
      { id: 'max-linuxserver', online: true, checked_at: iso(minAgo), cpu: { nproc: 16, usage_pct: 99.5, load: [62.18, 36.38, 23.3] }, mem: { total: '187Gi', avail: '149Gi', swap_total: '8.0Gi', swap_used: '7.9Gi' }, disks: [{ mount: '/', total: '1.8T', used: '1.2T', avail: '537G', pct: 70 }, { mount: '/mnt/data', total: '1.8T', used: '1.7T', avail: '103G', pct: 95 }] },
      { id: 'max-macmini', online: true, checked_at: iso(minAgo), cpu: { usage_pct: 19, load: [2.4] }, mem: { total: '16Gi', os_free_pct: 47, swap_total: '2048Mi', swap_used: '1159Mi' }, disks: [{ mount: '/System/Volumes/Data', total: '228Gi', avail: '45Gi', pct: 79 }] },
      { id: 'watch-bithumb1', online: true, checked_at: iso(minAgo), cpu: { usage_pct: 20.9, load: [0.55] }, mem: { total: '909Mi', avail: '492Mi', swap_total: '2.0Gi', swap_used: '186Mi' }, disks: [{ mount: '/', pct: 66 }], notes: 'Mapping: otc/CLAUDE' },
      { id: 'watch-bombsis', online: true, checked_at: iso(minAgo), cpu: { usage_pct: 6 }, mem: { total: '916Mi', avail: '486Mi' }, disks: [{ mount: '/', pct: 16 }] },
      { id: 'watch-will', online: true, checked_at: iso(minAgo), cpu: { usage_pct: 14 }, mem: { total: '908Mi', avail: '489Mi' }, disks: [{ mount: '/', pct: 37 }] },
      { id: 'watch-upbit_bomb', online: null, checked_at: iso(minAgo), cpu: null, mem: null, disks: null, notes: 'SSH host/IP not in config' },
      { id: 'quant-seoul', online: true, cpu: { usage_pct: 5 }, mem: { total: '3.7Gi', avail: '2.8Gi' }, disks: [{ mount: '/', pct: 21 }] },
    ],
  },
});

const own = (minAgo = 1): FeedInput => ({
  mtimeIso: iso(minAgo), error: null,
  doc: {
    schema: 'msg-infra-health/1', generated_at: iso(minAgo),
    devices: [
      { id: 'linux', name: '리눅스 서버', online: true, cpu_pct: 40, load1: 5, cores: 16, mem_total_gb: 200, mem_avail_gb: 25, swap_pct: 10, measured_at: iso(minAgo), disks: [{ mount: '/mnt/data', size_gb: 1900, used_gb: 1700, avail_gb: 100, used_pct: 94.4 }, { mount: '/mnt/qbk1', used_pct: null, note: '연결 안 됨' }] },
      { id: 'macmini', name: '맥미니', online: true, cpu_pct: 15, load1: 2, cores: 10, mem_total_gb: 17.2, mem_avail_gb: 4, swap_pct: 56, measured_at: iso(minAgo), disks: [{ mount: '/ (내 파일)', used_pct: 80 }] },
      { id: 'macbook', name: '맥북 M4 Max', online: false, memo: '읽지 못했어요 (ssh 접속이 안 됐어요)', disks: [] },
    ],
    tailnet: { as_of: iso(minAgo), ok: true, error: null, devices: [
      { name: '리눅스 서버', os: 'linux', online: true, last_seen: null, pinned: true },
      { name: '맥북 M4 Max', os: 'macOS', online: false, last_seen: '2026-12-04T05:00:00Z', pinned: true },
      { name: 'iphone194', os: 'iOS', online: true, last_seen: null, pinned: false },
      { name: 'Galaxy Z Fold7', os: 'android', online: false, last_seen: '2026-12-01T15:49:42Z', pinned: false },
    ] },
  },
});

describe('slotOf', () => {
  it('maps both feeds\' names to the owner\'s devices and drops the old MacBook', () => {
    expect(slotOf('max-linuxserver')).toBe('linux');
    expect(slotOf('max-macbookpro')).toBe('macbook');
    expect(slotOf('max-macmini')).toBe('macmini');
    expect(slotOf('watch-bithumb1')).toBe('bithumb1');
    expect(slotOf('watch-bithumb2')).toBe('bithumb2');
    expect(slotOf('watch-bombsis')).toBe('bs3');
    expect(slotOf('watch-will')).toBe('will');
    expect(slotOf('watch-upbit_bomb')).toBe('upbit');
    expect(slotOf('ob-collector')).toBe('obcollector');
    expect(slotOf('bithumb-han')).toBe('han');
    expect(slotOf('bithumb-bswife')).toBe('bswife');
    expect(slotOf('quant-hub')).toBe('quanthub');
    expect(slotOf('nexus-ttari')).toBe('ttari');
    expect(slotOf('quant-seoul')).toBeNull();
    expect(slotOf('옛 맥북')).toBeNull();
  });
});

describe('readFeed (Quant machines[])', () => {
  it('reads nested cpu/mem, unit strings and swap; English notes never reach a card', () => {
    const f = readFeed(quant().doc, null);
    const lin = f.devices.find((d) => d?.slot === 'linux')!.dev;
    expect(lin.cpuPct).toBe(99.5); expect(lin.load1).toBe(62.2); expect(lin.cores).toBe(16);
    expect(lin.memAvailGb).toBeCloseTo(160, 0); // 149 GiB
    expect(lin.swapPct).toBeCloseTo(98.8, 1);
    expect(lin.disks.find((k) => k.mount === '/mnt/data')?.usedPct).toBe(95);
    expect(f.devices.find((d) => d?.slot === 'bithumb1')!.dev.memo).toBeNull();
    expect(f.devices.find((d) => d?.slot === 'bithumb1')!.dev.memAvailGb).toBeCloseTo(0.52, 2);
  });
  it('garbage in → no devices, no throw', () => {
    expect(readFeed('x', null).devices).toEqual([]);
    expect(readFeed({ machines: [1, null, 'a'] }, null).devices).toEqual([]);
  });
});

describe('warningsOf (owner rules)', () => {
  const base = { id: 'x', online: true as boolean | null, disks: [], memAvailGb: null, memTotalGb: null, swapPct: null, measuredAt: iso(1) };
  it('disk > 85 only (85 is fine), with the mount in the sentence', () => {
    expect(warningsOf({ ...base, disks: [{ mount: '/a', usedPct: 85, sizeGb: null, usedGb: null, availGb: null, note: null }] }, NOW)).toEqual([]);
    const w = warningsOf({ ...base, disks: [{ mount: '/a', usedPct: 85.5, sizeGb: null, usedGb: null, availGb: 50, note: null }] }, NOW);
    expect(w).toHaveLength(1); expect(w[0]!.say).toContain('/a'); expect(w[0]!.say).toContain('86%');
  });
  it('available memory < 30 GB only on the Linux server', () => {
    expect(warningsOf({ ...base, id: 'linux', memAvailGb: 29.9 }, NOW).map((w) => w.kind)).toEqual(['memory']);
    expect(warningsOf({ ...base, id: 'linux', memAvailGb: 30 }, NOW)).toEqual([]);
    expect(warningsOf({ ...base, id: 'han', memAvailGb: 2.8 }, NOW)).toEqual([]);
  });
  it('offline warns, unknown (null) does not, and a null disk % is never a warning', () => {
    expect(warningsOf({ ...base, online: false }, NOW).map((w) => w.kind)).toEqual(['offline']);
    expect(warningsOf({ ...base, online: null, measuredAt: null }, NOW)).toEqual([]);
  });
  it('a measurement over 15 minutes old is marked 오래됨', () => {
    expect(warningsOf({ ...base, measuredAt: iso(16) }, NOW).map((w) => w.kind)).toEqual(['stale']);
  });
});

describe('buildInfraView', () => {
  it('has every slot in the owner order, even with no files at all (nothing invented as healthy)', () => {
    const v = buildInfraView(none, none, NOW);
    expect(v.devices.map((d) => d.id)).toEqual(INFRA_SLOTS.map((s) => s.id));
    expect(v.devices.every((d) => d.measuredAt === null && d.warnings.length === 0 && d.online === null)).toBe(true);
    expect(v.tailnet.ok).toBe(false);
    expect(v.sources.every((s) => !s.ok)).toBe(true);
  });
  it('merges: MSG wins while fresh, Quant fills the watch servers and the 업비트 gap stays 확인 불가 with a reason', () => {
    const v = buildInfraView(own(1), quant(2), NOW);
    const by = (id: string) => v.devices.find((d) => d.id === id)!;
    expect(by('linux').source).toBe('msg');
    expect(by('linux').warnings.map((w) => w.kind).sort()).toEqual(['disk', 'memory']); // /mnt/data 94% and 25 GB available
    expect(by('bithumb1').source).toBe('quant');
    expect(by('bithumb1').memTotalGb).toBeCloseTo(0.95, 2);
    expect(by('upbit').measuredAt).toBeNull();
    expect(by('upbit').online).toBeNull();
    expect(by('upbit').memo).toContain('확인 불가');
    expect(by('upbit').warnings).toEqual([]);
    expect(by('macmini').warnings.map((w) => w.kind)).toEqual(['memory']); // 4 of 17 GB free with 56% swap
    expect(by('macbook').online).toBe(false);
    expect(by('macbook').warnings.map((w) => w.kind)).toEqual(['offline']);
  });
  it('업비트 is read by its data (업비트1 데이터 수신): 수신 중 while the RE collector wrote within 5 minutes, else 끊김 — never 확인 불가', () => {
    const by = (last: string | null) => buildInfraView(own(1), quant(2), NOW, { upbit1: last }).devices.find((d) => d.id === 'upbit')!;
    const live = by(new Date(NOW - 60_000).toISOString());
    expect(live.name).toBe('업비트1 데이터 수신');
    expect(live.data).toEqual({ lastAt: new Date(NOW - 60_000).toISOString(), live: true });
    expect(live.memo).toBeNull();
    expect(live.warnings).toEqual([]);
    const off = by(new Date(NOW - 30 * 60_000).toISOString());
    expect(off.data!.live).toBe(false);
    expect(off.warnings).toEqual([{ kind: 'offline', say: '업비트1 데이터 끊김' }]);
    expect(by(null).data).toEqual({ lastAt: null, live: false });
    expect(JSON.stringify(by(null))).not.toContain('확인 불가');
  });
  it('Quant wins a device once MSG\'s own measurement is stale and Quant\'s is newer', () => {
    const v = buildInfraView(own(30), quant(1), NOW);
    expect(v.devices.find((d) => d.id === 'linux')!.source).toBe('quant');
    expect(v.devices.find((d) => d.id === 'linux')!.cpuPct).toBe(99.5);
  });
  it('an unreadable MSG file is reported, and Quant alone still draws the board', () => {
    const v = buildInfraView({ doc: null, mtimeIso: iso(1), error: '파일이 깨져 있어요' }, quant(1), NOW);
    expect(v.sources[0]).toMatchObject({ id: 'msg', ok: false, note: '파일이 깨져 있어요' });
    expect(v.devices.find((d) => d.id === 'linux')!.source).toBe('quant');
  });
  it('tailnet: own machines first, an offline own machine is a warning, others do not count', () => {
    const v = buildInfraView(own(1), none, NOW);
    expect(v.tailnet.devices.map((t) => t.name)).toEqual(['맥북 M4 Max', '리눅스 서버', 'Galaxy Z Fold7', 'iphone194']);
    expect(v.summary.tailPinnedOffline).toBe(1);
    expect(v.summary).toMatchObject({ tailOnline: 2, tailTotal: 4 });
    expect(v.summary.warnings).toBeGreaterThanOrEqual(1);
  });
  it('Quant\'s tailnet is the fallback when MSG has none', () => {
    const q: FeedInput = { ...quant(1), doc: { ...(quant(1).doc as object), tailnet: { devices: [{ name: 'max-linuxserver', online: true, os: 'linux' }, { name: 'ipad172', online: false, os: 'iOS' }] } } };
    const v = buildInfraView(none, q, NOW);
    expect(v.tailnet.ok).toBe(true);
    expect(v.tailnet.devices[0]).toMatchObject({ name: '리눅스 서버', pinned: true });
  });
});

describe('readFeed (구조도 additions: backup jobs, file-count fill)', () => {
  const doc = {
    generated_at: '2026-12-07T00:24:00Z',
    devices: [{ id: 'linux', name: '리눅스 서버', cpu_pct: 99, measured_at: '2026-12-07T00:24:00Z', disks: [{ mount: '/mnt/qbk4', used_pct: 4, inode_pct: 97 }] }],
    jobs: { as_of: '2026-12-07T00:24:00Z', ok: true, items: [
      { unit: 'nexus-coldbackup', active: 'inactive', result: 'success', exit_status: 3, started_at: '2026-12-06T19:00:00Z', finished_at: '2026-12-06T21:38:53Z', next_at: '2026-12-07T19:00:00Z', known: true },
      { unit: 'msg-daily-backup', active: 'inactive', exit_status: 0, started_at: null, finished_at: null, next_at: '2026-12-07T18:21:00Z', known: true },
      { unit: 'gone-unit', known: false },
      { unit: 'bad unit; rm', known: true },
    ] },
  };
  it('reads each known job; an exit status only counts once the run finished; odd unit names are dropped', () => {
    const f = readFeed(doc, null);
    expect(f.jobs?.items.map((j) => j.unit)).toEqual(['nexus-coldbackup', 'msg-daily-backup']);
    expect(f.jobs?.items[0]).toMatchObject({ exitStatus: 3, lastRunAt: '2026-12-06T19:00:00.000Z', nextAt: '2026-12-07T19:00:00.000Z' });
    expect(f.jobs?.items[1]).toMatchObject({ exitStatus: null, lastRunAt: null });
    expect(f.devices[0]!.dev.disks[0]!.inodePct).toBe(97);
  });
  it('the view carries the jobs of our own feed only; an older file without them leaves jobs out', () => {
    const v = buildInfraView({ doc, mtimeIso: null, error: null }, none, NOW);
    expect(v.jobs?.items).toHaveLength(2);
    const old = buildInfraView({ doc: { ...doc, jobs: undefined }, mtimeIso: null, error: null }, none, NOW);
    expect(old.jobs).toBeUndefined();
  });
});

describe('readFeed (EVO model servers, NAS mounts)', () => {
  const at = '2026-12-07T04:36:00Z';
  const base = { generated_at: at, devices: [{ id: 'linux', name: '리눅스 서버', cpu_pct: 10, measured_at: at }] };
  it('llm: lifetime average from the totals, live speed only while busy, a silent server is down', () => {
    const f = readFeed({ ...base, llm: { as_of: at, ok: true, reason: null, servers: [
      { up: true, model: 'qwen4-35b-a3b', slots_total: 2, slots_busy: 0, ctx: 131072, now_per_s: null, out_total: 17007, out_seconds_total: 395.4, in_total: 1407, deferred: 0 },
      { up: true, model: 'qwen4-35b-a3b-fast', slots_total: 2, slots_busy: 1, ctx: 65536, now_per_s: 54.71, out_total: 100, out_seconds_total: 0 },
      { up: false, error: '응답 없음' },
    ] } }, null);
    expect(f.llm!.servers[0]).toMatchObject({ up: true, model: 'qwen4-35b-a3b', slotsBusy: 0, slotsTotal: 2, ctx: 131072, nowPerS: null, avgPerS: 43, outTotal: 17007 });
    expect(f.llm!.servers[1]).toMatchObject({ nowPerS: 54.7, avgPerS: null }); // zero seconds: no average invented
    expect(f.llm!.servers[2]).toMatchObject({ up: false, model: null, avgPerS: null, error: '응답 없음' });
  });
  it('llm: unreachable box keeps the reason; an older file has no llm at all', () => {
    expect(readFeed({ ...base, llm: { ok: false, reason: '테일넷에서 EVO를 찾지 못했어요', servers: [] } }, null).llm).toMatchObject({ ok: false, reason: '테일넷에서 EVO를 찾지 못했어요', servers: [], asOf: '2026-12-07T04:36:00.000Z' });
    expect(readFeed(base, null).llm).toBeNull();
    expect(buildInfraView({ doc: base, mtimeIso: at, error: null }, { doc: null, mtimeIso: null, error: 'x' }, Date.parse(at)).llm).toBeUndefined();
  });
  it('nas: shares under ~/nas or /mnt/nas, named by their share; other paths are dropped', () => {
    const f = readFeed({ ...base, nas: { as_of: at, ok: true, root: true, mounts: [
      { mount: '/mnt/nas/archive', mounted: true, size_gb: 11900, used_gb: 3100, avail_gb: 8800, used_pct: 26.05, inode_pct: null },
      { mount: '/mnt/nas/backup', mounted: false, note: '마운트 안 됨' },
      { mount: '/etc/passwd', mounted: true, used_pct: 1 },
    ] } }, null);
    expect(f.nas!.mounts.map((m) => m.name)).toEqual(['archive', 'backup']);
    expect(f.nas!.mounts[0]).toMatchObject({ usedPct: 26.1, availGb: 8800, inodePct: null, mounted: true });
    expect(f.nas!.mounts[1]).toMatchObject({ mounted: false, usedPct: null, note: '마운트 안 됨' });
    const fuse = readFeed({ ...base, nas: { ok: true, mounts: [
      { mount: '/home/max/nas/archive', name: 'archive', fs: 'fuse.rclone', mounted: true, size_gb: 44000, used_gb: 2100, avail_gb: 41900, used_pct: 4.8 },
      { mount: '/home/max/nas/backup', mounted: true, size_gb: 44000, used_gb: 2100, avail_gb: 41900, used_pct: 4.8 },
    ] } }, null);
    expect(fuse.nas!.mounts.map((m) => m.name)).toEqual(['archive', 'backup']);
    expect(fuse.nas!.mounts[0]).toMatchObject({ sizeGb: 44000, usedPct: 4.8, mounted: true });
  });
  it('desk: loopback health is kept; an older file has no desk at all', () => {
    const up = readFeed({ ...base, desk: { as_of: at, ok: true, up: true, status: 200, mode: 'PAPER_ONLY', reason: null } }, null);
    expect(up.desk).toMatchObject({ ok: true, up: true, status: 200, mode: 'PAPER_ONLY' });
    const down = readFeed({ ...base, desk: { ok: true, up: false, status: null, reason: '응답 없음' } }, null);
    expect(down.desk).toMatchObject({ ok: true, up: false, reason: '응답 없음' });
    expect(readFeed(base, null).desk).toBeNull();
    const v = buildInfraView({ doc: { ...base, desk: { ok: true, up: false, reason: '응답 없음' } }, mtimeIso: at, error: null }, { doc: null, mtimeIso: null, error: 'x' }, Date.parse(at));
    expect(v.desk).toMatchObject({ up: false, reason: '응답 없음' });
  });
  it('the view keeps llm/nas through stripSecrets (no secret-looking field names)', () => {
    const v = buildInfraView({ doc: { ...base, llm: { ok: true, servers: [{ up: true, out_total: 5, out_seconds_total: 1 }] }, nas: { ok: true, mounts: [] }, desk: { ok: true, up: true, status: 200, mode: 'PAPER_ONLY' } }, mtimeIso: at, error: null }, { doc: null, mtimeIso: null, error: 'x' }, Date.parse(at));
    const keys = JSON.stringify({ llm: v.llm, nas: v.nas, desk: v.desk }).match(/"(\w+)":/g)!.map((k) => k.slice(1, -2));
    for (const k of keys) expect(/key|token|secret|vault|wallet|password|passwd|credential|cookie|authorization|bearer|seed|mnemonic/i.test(k)).toBe(false);
    expect(v.llm!.servers[0]!.avgPerS).toBe(5);
  });
});
