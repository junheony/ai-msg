/**
 * 인프라 상태판 (개요 맨 위): one pure module for the server (hub/infraHealth.ts) and the screen.
 *
 * Two read-only feeds are merged per device, never invented:
 *  - MSG's own collector (scripts/infra-health/collect.py, user timer) → ~/.local/state/msg-infra/infra_health.json
 *  - Quant's sweep (~/quant-status/infra_health_20261204.json; read only, its shape is read leniently)
 * The fresher measured one wins per device; a device nobody measured stays 「아직 못 읽었어요」, never a healthy default.
 * Warnings (owner's rules, 2026-12-04): disk > 85 % used · this Linux server's available memory < 30 GB · a device offline.
 * Nothing here talks to Telegram: a calm board is silent.
 */
export const INFRA_DISK_WARN_PCT = 85;
export const INFRA_LINUX_MEM_WARN_GB = 30;
/** A measurement older than this is still shown but marked 오래됨 (the collector runs every 3 minutes). */
/** Swap this full means the machine is out of real memory (warned on any device). */
export const INFRA_SWAP_WARN_PCT = 90;
export const INFRA_STALE_S = 15 * 60;
/** MSG's collector is preferred while it is this fresh; past it Quant's newer sweep may win a device. */
export const INFRA_PREFER_OWN_S = 10 * 60;

export type InfraGroup = 'main' | 'watch' | 'collector' | 'compute';
export interface InfraDisk { mount: string; sizeGb: number | null; usedGb: number | null; availGb: number | null; usedPct: number | null; note: string | null; /** file-count fill (df -i); null = not read */ inodePct?: number | null }
export interface InfraWarn { kind: 'disk' | 'memory' | 'swap' | 'offline' | 'stale'; /** easy Korean, one line */ say: string }
export interface InfraDevice {
  id: string; name: string; group: InfraGroup;
  /** null = nobody could tell */ online: boolean | null;
  cpuPct: number | null; load1: number | null; cores: number | null; memTotalGb: number | null; memAvailGb: number | null; /** swap used, % of swap total (null = no swap / unknown) */ swapPct: number | null;
  disks: InfraDisk[]; memo: string | null;
  /** ISO of the measurement; null = never measured */ measuredAt: string | null;
  source: 'msg' | 'quant' | null;
  warnings: InfraWarn[];
  /** owner 2026-12-08: a slot with no access path to the box is shown by its DATA instead — 수신 중 / 끊김 by the last write */
  data?: { lastAt: string | null; live: boolean };
}
export interface InfraTailDevice { name: string; os: string | null; online: boolean; lastSeen: string | null; /** one of the owner's own machines: an offline one is a warning */ pinned: boolean }
export interface InfraSource { id: 'msg' | 'quant'; asOf: string | null; ageS: number | null; ok: boolean; note: string | null }
/** One backup job on the Linux server, as systemd last saw it (MSG's collector; read only). */
export interface InfraJob { unit: string; /** ISO */ lastRunAt: string | null; finishedAt: string | null; exitStatus: number | null; /** systemd's verdict: success | exit-code | timeout … */ result: string | null; active: string | null; nextAt: string | null }
/** One llama-server on EVO (GETs only). Field names avoid stripSecrets' words (no "token"/"key"). */
export interface InfraLlmServer {
  up: boolean; model: string | null; slotsTotal: number | null; slotsBusy: number | null; ctx: number | null;
  /** live generation speed, only while a slot is busy (null when idle) */ nowPerS: number | null;
  /** lifetime average: generated ÷ generating seconds since the server started */ avgPerS: number | null;
  outTotal: number | null; inTotal: number | null; deferred: number | null; error: string | null;
}
/** A NAS share mounted on this server (/mnt/nas/*), read with a bounded df. */
export interface InfraNasMount { mount: string; name: string; mounted: boolean; sizeGb: number | null; usedGb: number | null; availGb: number | null; usedPct: number | null; inodePct: number | null; note: string | null }
export interface InfraView {
  generatedAt: string;
  /** EVO's model servers (absent from an older collector file) */
  llm?: { asOf: string | null; ok: boolean; reason: string | null; servers: InfraLlmServer[] };
  /** NAS shares on this server (absent from an older collector file); empty = not connected yet */
  nas?: { asOf: string | null; ok: boolean; mounts: InfraNasMount[] };
  /** trading-research-desk origin probe (loopback GET /api/health); absent from an older collector file */
  desk?: { asOf: string | null; ok: boolean; up: boolean; status: number | null; mode: string | null; reason: string | null };
  /** backup jobs (absent from an older collector file: then nobody measured them) */
  jobs?: { asOf: string | null; ok: boolean; items: InfraJob[] };
  devices: InfraDevice[];
  tailnet: { asOf: string | null; ok: boolean; error: string | null; devices: InfraTailDevice[] };
  sources: InfraSource[];
  summary: { warnings: number; devicesWithWarn: number; tailOnline: number; tailTotal: number; /** pinned own machines that are offline; name must not contain 'key' (stripSecrets would drop it) */ tailPinnedOffline: number };
}

/** The devices the owner named, in screen order. Placeholders keep an unmeasured server visible instead of silently missing. */
/** 업비트1 데이터: written at least this recently = 수신 중, else 끊김 (the RE collector writes every few seconds while live). */
export const INFRA_DATA_LIVE_S = 5 * 60;
/** Slots read by their data, not their server: there is no access path to the box itself (upbit_bomb). */
export const INFRA_DATA_SLOTS: Readonly<Record<string, string>> = { upbit: 'upbit1' };
export const INFRA_SLOTS: readonly { id: string; name: string; group: InfraGroup; placeholder: boolean }[] = [
  { id: 'linux', name: '리눅스 서버', group: 'main', placeholder: false },
  { id: 'macbook', name: '맥북 M4 Max', group: 'main', placeholder: false },
  { id: 'macmini', name: '맥미니', group: 'main', placeholder: false },
  { id: 'bithumb1', name: '빗썸1', group: 'watch', placeholder: true },
  { id: 'bithumb2', name: '빗썸2', group: 'watch', placeholder: true },
  { id: 'will', name: 'WILL', group: 'watch', placeholder: true },
  { id: 'bs3', name: '범수동생계정3', group: 'watch', placeholder: true },
  { id: 'upbit', name: '업비트1 데이터 수신', group: 'watch', placeholder: true },
  { id: 'han', name: '빗썸 한 서버 (감시)', group: 'watch', placeholder: false },
  { id: 'bswife', name: '빗썸 천억 서버 (감시)', group: 'watch', placeholder: false },
  { id: 'obcollector', name: '오더북 수집 AWS', group: 'collector', placeholder: false },
  { id: 'obxcollector', name: '새 수집 서버', group: 'collector', placeholder: false },
  { id: 'quanthub', name: '새 시세 허브', group: 'compute', placeholder: false },
  { id: 'ttari', name: '새 따리 서버', group: 'compute', placeholder: false },
];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const numOf = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') { const m = /^\s*(-?\d+(?:\.\d+)?)\s*%?\s*$/.exec(v); if (m) return Number(m[1]); }
  return null;
};
/** `187Gi` · `909Mi` · `1.8T` · `537G` · `0B` (free/df -h wording, binary units) → decimal GB. A plain number is taken as GB already. */
const sizeGb = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v !== 'string') return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*([KMGTP]?)(i?B?)\s*$/i.exec(v);
  if (!m) return null;
  const n = Number(m[1]); const u = (m[2] ?? '').toUpperCase();
  const bytes = n * (u === 'K' ? 1024 : u === 'M' ? 1024 ** 2 : u === 'G' ? 1024 ** 3 : u === 'T' ? 1024 ** 4 : u === 'P' ? 1024 ** 5 : 1);
  return bytes / 1e9;
};
const strOf = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const pick = (o: Record<string, unknown>, keys: readonly string[]): unknown => { for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k]; return undefined; };
const iso = (v: unknown): string | null => { const s = strOf(v, 60); return s && Number.isFinite(Date.parse(s)) ? new Date(Date.parse(s)).toISOString() : null; };
const round2 = (n: number | null): number | null => (n === null ? null : Math.round(n * 100) / 100);
const round1 = (n: number | null): number | null => (n === null ? null : Math.round(n * 10) / 10);

/** A device name (either feed's wording) → our slot id, or null when it is none of ours. */
export function slotOf(raw: string | null | undefined): string | null {
  const s = (raw ?? '').toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  if (/(옛|old)맥북|oldmacbook|100\.110\.43\.111|m4max$/.test(s)) return null;
  if (/^(linux|리눅스|max-linuxserver)/.test(s) || s.includes('리눅스서버')) return 'linux';
  if (/맥미니|macmini|mac-mini/.test(s)) return 'macmini';
  if (/맥북|macbook/.test(s)) return 'macbook';
  if (/obx|obcx|새수집서버|collector#2/.test(s)) return 'obxcollector';
  if (/^quant-?hub|^quanthub|시세허브/.test(s)) return 'quanthub';
  if (/^nexus-?ttari|^ttari|따리서버/.test(s)) return 'ttari';
  if (/오더북|orderbook|ob-collector|obcollector|수집aws/.test(s)) return 'obcollector';
  if (/빗썸1|bithumb1(?!\d)/.test(s)) return 'bithumb1';
  if (/빗썸2|bithumb2/.test(s)) return 'bithumb2';
  if (/범수동생|bs3|bswife3|bombsis/.test(s)) return 'bs3';
  if (/천억|bswife/.test(s)) return 'bswife';
  if (/빗썸한|bithumb-han|^han$/.test(s)) return 'han';
  if (/(^|[-_])will|윌/.test(s)) return 'will';
  if (/업비트|upbit/.test(s)) return 'upbit';
  return null;
}

const gbOf = (v: unknown): number | null => sizeGb(v);
function diskOf(o: unknown, mountHint?: string): InfraDisk | null {
  if (typeof o === 'number' || typeof o === 'string') {
    const p = numOf(o); return mountHint && p !== null ? { mount: mountHint, sizeGb: null, usedGb: null, availGb: null, usedPct: round1(p), note: null } : null;
  }
  if (!isObj(o)) return null;
  const mount = strOf(pick(o, ['mount', 'path', 'name', 'fs', 'disk', '마운트']), 60) ?? mountHint ?? null;
  if (!mount) return null;
  const size = gbOf(pick(o, ['size_gb', 'sizeGb', 'total_gb', 'totalGb', 'total', 'size']));
  const used = gbOf(pick(o, ['used_gb', 'usedGb', 'used']));
  const avail = gbOf(pick(o, ['avail_gb', 'availGb', 'free_gb', 'freeGb', 'avail', 'free']));
  let pct = numOf(pick(o, ['used_pct', 'usedPct', 'use_pct', 'pct', 'percent', 'usage_pct', '사용률']));
  if (pct === null && size && avail !== null && size > 0) pct = ((size - avail) / size) * 100;
  const ino = numOf(pick(o, ['inode_pct', 'inodePct', 'iuse_pct']));
  return { mount, sizeGb: round1(size), usedGb: round1(used), availGb: round1(avail), usedPct: round1(pct), note: strOf(pick(o, ['note', 'memo', '메모']), 80), ...(ino !== null ? { inodePct: round1(ino) } : {}) };
}

/** Quant's text notes are English/mixed: only a note with Hangul reaches the card (easy Korean rule). */
const koreanOnly = (v: string | null): string | null => (v && /[가-힣]/.test(v) ? v : null);

/** One device record from either feed (MSG's own keys, or Quant's `machines[]`: id · cpu{usage_pct,load[]} · mem{total,avail as "909Mi"} ·
 *  disks[{mount,total,used,avail,pct}]). Unknown fields are null, never guessed. */
export function readDevice(o: unknown, fallbackName?: string): { slot: string | null; name: string; dev: Omit<InfraDevice, 'id' | 'group' | 'warnings' | 'source'> } | null {
  if (!isObj(o)) return null;
  const idStr = strOf(pick(o, ['id']), 60);
  const name = strOf(pick(o, ['name', 'device', 'host', 'hostname', '기기', 'label']), 80) ?? idStr ?? fallbackName ?? null;
  if (!name) return null;
  const memObj = isObj(o.mem) ? o.mem : isObj(o.memory) ? o.memory : null;
  const memTotal = gbOf(pick(o, ['mem_total_gb', 'memTotalGb', 'mem_total', 'memory_total_gb'])) ?? (memObj ? gbOf(pick(memObj, ['total_gb', 'totalGb', 'total'])) : null);
  let memAvail = gbOf(pick(o, ['mem_avail_gb', 'memAvailGb', 'mem_available_gb', 'memory_available_gb', 'mem_avail'])) ?? (memObj ? gbOf(pick(memObj, ['avail_gb', 'availGb', 'available_gb', 'free_gb', 'avail'])) : null);
  if (memAvail === null && memObj) {
    // macOS rows carry "unused" + os_free_pct instead of an available figure
    const f = numOf(pick(memObj, ['os_free_pct'])); if (f !== null && memTotal !== null) memAvail = memTotal * (f / 100);
  }
  if (memAvail === null && memTotal !== null) {
    const usedPct = memObj ? numOf(pick(memObj, ['used_pct', 'usedPct'])) : numOf(pick(o, ['mem_used_pct', 'memUsedPct', 'mem_pct']));
    if (usedPct !== null) memAvail = memTotal * (1 - usedPct / 100);
  }
  const swapT = gbOf(pick(o, ['swap_total_gb']) ?? (memObj ? pick(memObj, ['swap_total']) : undefined));
  const swapU = gbOf(pick(o, ['swap_used_gb']) ?? (memObj ? pick(memObj, ['swap_used']) : undefined));
  const swapPctRaw = numOf(pick(o, ['swap_pct', 'swapPct']));
  const swapPct = swapPctRaw ?? (swapT && swapU !== null && swapT > 0 ? (swapU / swapT) * 100 : null);
  const rawDisks = pick(o, ['disks', 'disk', '디스크']);
  const disks: InfraDisk[] = [];
  if (Array.isArray(rawDisks)) for (const d of rawDisks.slice(0, 40)) { const x = diskOf(d); if (x) disks.push(x); }
  else if (isObj(rawDisks)) for (const [k, v] of Object.entries(rawDisks).slice(0, 40)) { const x = diskOf(v, k); if (x) disks.push(x); }
  const onlineRaw = pick(o, ['online', 'is_online', 'up', '온라인']);
  const online = typeof onlineRaw === 'boolean' ? onlineRaw : typeof onlineRaw === 'string' ? (/^(true|online|yes|on|ok|온라인)$/i.test(onlineRaw) ? true : /^(false|offline|no|off|down|오프라인)$/i.test(onlineRaw) ? false : null) : null;
  const cpuObj = isObj(o.cpu) ? o.cpu : null;
  const cpu = numOf(pick(o, ['cpu_pct', 'cpuPct', 'cpu_percent'])) ?? (cpuObj ? numOf(pick(cpuObj, ['usage_pct', 'pct', 'percent'])) : null) ?? (cpuObj ? null : numOf(o.cpu));
  const loadArr = cpuObj && Array.isArray(cpuObj.load) ? cpuObj.load : Array.isArray(o.load) ? o.load : null;
  const load1 = numOf(pick(o, ['load1', 'load_1', 'loadavg', '부하'])) ?? (loadArr ? numOf(loadArr[0]) : null) ?? (Array.isArray(o.load) ? null : numOf(o.load));
  const cores = numOf(pick(o, ['cores', 'nproc', 'cpus'])) ?? (cpuObj ? numOf(pick(cpuObj, ['nproc', 'cores'])) : null);
  return {
    slot: slotOf(idStr) ?? slotOf(name),
    name,
    dev: {
      name, online, cpuPct: round1(cpu), load1: round1(load1), cores,
      memTotalGb: round2(memTotal), memAvailGb: round2(memAvail), swapPct: round1(swapPct), disks,
      memo: koreanOnly(strOf(pick(o, ['memo', 'note', 'notes', '메모']), 160)),
      measuredAt: iso(pick(o, ['measured_at', 'measuredAt', 'checked_at', 'as_of', 'asOf', 'ts', 'time'])),
    },
  };
}

/** Quant's tailnet rows use machine names; ours are owner words. These are the owner's own machines (an offline one is a warning). */
const TAIL_KO: Record<string, string> = { 'max-linuxserver': '리눅스 서버', 'max-macbookpro': '맥북 M4 Max', 'max-macmini': '맥미니', 'bithumb-han': '빗썸 한 서버', 'bithumb-bswife': '빗썸 천억 서버' };
const PINNED_NAMES = new Set(Object.keys(TAIL_KO));

export interface FeedRead { asOf: string | null; devices: ReturnType<typeof readDevice>[]; tail: InfraView['tailnet'] | null; jobs: NonNullable<InfraView['jobs']> | null; llm: NonNullable<InfraView['llm']> | null; nas: NonNullable<InfraView['nas']> | null; desk: NonNullable<InfraView['desk']> | null }

/** The collector's `llm` block. A server that did not answer is `up: false`; unknown numbers stay null. */
export function readLlm(v: unknown, fallbackAsOf: string | null): NonNullable<InfraView['llm']> | null {
  if (!isObj(v)) return null;
  const servers = (Array.isArray(v.servers) ? v.servers : []).slice(0, 8).flatMap((x): InfraLlmServer[] => {
    if (!isObj(x)) return [];
    const out = numOf(x.out_total), secs = numOf(x.out_seconds_total);
    const nonNeg = (n: number | null) => (n !== null && n >= 0 ? n : null);
    return [{
      up: x.up === true, model: strOf(x.model, 60), slotsTotal: nonNeg(numOf(x.slots_total)), slotsBusy: nonNeg(numOf(x.slots_busy)), ctx: nonNeg(numOf(x.ctx)),
      nowPerS: x.up === true ? round1(nonNeg(numOf(x.now_per_s))) : null,
      avgPerS: out !== null && secs !== null && secs > 0 ? round1(out / secs) : null,
      outTotal: nonNeg(out), inTotal: nonNeg(numOf(x.in_total)), deferred: nonNeg(numOf(x.deferred)), error: strOf(x.error, 60),
    }];
  });
  return { asOf: iso(v.as_of) ?? fallbackAsOf, ok: v.ok === true, reason: strOf(v.reason, 120), servers };
}

/** Share name for a NAS mount: an explicit `name`, or the last path segment under .../nas/. */
export function nasShareName(mount: string, name?: string | null): string | null {
  const given = (name ?? '').trim();
  if (given && /^[\w.-]+$/.test(given)) return given;
  const m = mount.trim().match(/(?:^|\/)nas\/([^/]+)\/?$/);
  return m && /^[\w.-]+$/.test(m[1]!) ? m[1]! : null;
}

/** The collector's `nas` block: shares under ~/nas or /mnt/nas (rclone FUSE included). */
export function readNas(v: unknown, fallbackAsOf: string | null): NonNullable<InfraView['nas']> | null {
  if (!isObj(v)) return null;
  const mounts = (Array.isArray(v.mounts) ? v.mounts : []).slice(0, 12).flatMap((x): InfraNasMount[] => {
    if (!isObj(x)) return [];
    const mount = strOf(x.mount, 80);
    if (!mount) return [];
    const name = nasShareName(mount, strOf(x.name, 40));
    if (!name) return [];
    return [{ mount, name, mounted: x.mounted !== false, sizeGb: round1(gbOf(x.size_gb)), usedGb: round1(gbOf(x.used_gb)), availGb: round1(gbOf(x.avail_gb)), usedPct: round1(numOf(x.used_pct)), inodePct: round1(numOf(x.inode_pct)), note: strOf(x.note, 60) }];
  });
  return { asOf: iso(v.as_of) ?? fallbackAsOf, ok: v.ok === true, mounts };
}

/** The collector's `desk` block: loopback health of trading-research-desk. */
export function readDesk(v: unknown, fallbackAsOf: string | null): NonNullable<InfraView['desk']> | null {
  if (!isObj(v)) return null;
  const status = numOf(v.status);
  return {
    asOf: iso(v.as_of) ?? fallbackAsOf,
    ok: v.ok === true,
    up: v.up === true,
    status: status !== null && status >= 0 ? Math.round(status) : null,
    mode: strOf(v.mode, 40),
    reason: strOf(v.reason, 120),
  };
}
/** A whole feed file → device records (+ the tailnet when it is MSG's own file). Anything else → no devices. */
export function readFeed(doc: unknown, fileMtimeIso: string | null): FeedRead {
  const out: FeedRead = { asOf: null, devices: [], tail: null, jobs: null, llm: null, nas: null, desk: null };
  let list: unknown[] = [];
  let top: Record<string, unknown> = {};
  if (Array.isArray(doc)) list = doc;
  else if (isObj(doc)) {
    top = doc;
    const d = pick(doc, ['devices', 'machines', 'hosts', 'items', '기기']);
    if (Array.isArray(d)) list = d;
    else if (isObj(d)) list = Object.entries(d).map(([k, v]) => (isObj(v) ? { name: k, ...v } : null));
  }
  out.asOf = iso(pick(top, ['generated_at', 'generatedAt', 'as_of', 'asOf', 'ts', 'checked_at', 'time'])) ?? fileMtimeIso;
  out.devices = list.slice(0, 60).map((x) => readDevice(x)).filter((x) => x !== null);
  for (const d of out.devices) if (d && d.dev.measuredAt === null) d.dev.measuredAt = out.asOf;
  const tn = isObj(top.tailnet) ? top.tailnet : null;
  if (tn && Array.isArray(tn.devices)) {
    out.tail = {
      asOf: iso(tn.as_of) ?? out.asOf, ok: tn.ok !== false, error: strOf(tn.error, 120),
      devices: tn.devices.slice(0, 80).flatMap((x): InfraTailDevice[] => {
        if (!isObj(x)) return [];
        const name = strOf(x.name, 60); if (!name) return [];
        const pinned = x.pinned === true || (x.pinned === undefined && PINNED_NAMES.has(name));
        return [{ name: TAIL_KO[name] ?? name, os: strOf(x.os, 20), online: x.online === true, lastSeen: iso(x.last_seen) ?? iso(x.last_seen_iso), pinned }];
      }),
    };
  }
  const jb = isObj(top.jobs) ? top.jobs : null;
  if (jb && Array.isArray(jb.items)) {
    out.jobs = {
      asOf: iso(jb.as_of) ?? out.asOf, ok: jb.ok !== false,
      items: jb.items.slice(0, 20).flatMap((x): InfraJob[] => {
        if (!isObj(x) || x.known === false) return [];
        const unit = strOf(x.unit, 60); if (!unit || !/^[\w@.-]+$/.test(unit)) return [];
        const finishedAt = iso(x.finished_at);
        return [{ unit, lastRunAt: iso(x.started_at) ?? iso(x.last_trigger), finishedAt, exitStatus: finishedAt ? numOf(x.exit_status) : null, result: strOf(x.result, 30), active: strOf(x.active, 20), nextAt: iso(x.next_at) }];
      }),
    };
  }
  out.llm = readLlm(top.llm, out.asOf);
  out.nas = readNas(top.nas, out.asOf);
  out.desk = readDesk(top.desk, out.asOf);
  return out;
}

const measured = (d: { cpuPct: number | null; memAvailGb: number | null; disks: InfraDisk[]; load1: number | null }): boolean =>
  d.cpuPct !== null || d.memAvailGb !== null || d.load1 !== null || d.disks.some((x) => x.usedPct !== null);

const gbText = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}TB` : `${Math.round(n)}GB`);

export function warningsOf(d: Pick<InfraDevice, 'id' | 'online' | 'disks' | 'memAvailGb' | 'memTotalGb' | 'swapPct' | 'measuredAt'>, nowMs: number): InfraWarn[] {
  const w: InfraWarn[] = [];
  if (d.online === false) w.push({ kind: 'offline', say: '꺼져 있거나 연결이 안 돼요' });
  for (const k of d.disks) {
    if (k.usedPct !== null && k.usedPct > INFRA_DISK_WARN_PCT) w.push({ kind: 'disk', say: `${k.mount} 디스크가 ${Math.round(k.usedPct)}% 찼어요${k.availGb !== null ? ` (남은 ${gbText(k.availGb)})` : ''}` });
  }
  if (d.swapPct !== null && d.swapPct >= INFRA_SWAP_WARN_PCT) w.push({ kind: 'swap', say: `임시 메모리(스왑)가 ${Math.round(d.swapPct)}% 찼어요 — 메모리가 모자라기 시작했어요` });
  else if (d.id !== 'linux' && d.swapPct !== null && d.swapPct >= 50 && d.memAvailGb !== null && d.memTotalGb !== null && d.memTotalGb > 0 && d.memAvailGb / d.memTotalGb < 0.3) w.push({ kind: 'memory', say: `메모리가 빠듯해요 (남은 ${Math.round(d.memAvailGb * 10) / 10}GB / ${Math.round(d.memTotalGb)}GB, 스왑 ${Math.round(d.swapPct)}%)` });
  if (d.id === 'linux' && d.memAvailGb !== null && d.memAvailGb < INFRA_LINUX_MEM_WARN_GB) w.push({ kind: 'memory', say: `쓸 수 있는 메모리가 ${Math.round(d.memAvailGb * 10) / 10}GB 뿐이에요 (${INFRA_LINUX_MEM_WARN_GB}GB 미만)` });
  if (d.online !== false && d.measuredAt && nowMs - Date.parse(d.measuredAt) > INFRA_STALE_S * 1000) w.push({ kind: 'stale', say: '측정값이 오래됐어요 (15분 넘게 갱신 안 됨)' });
  return w;
}

export interface FeedInput { doc: unknown; mtimeIso: string | null; error: string | null }
/** The merge. `own` is MSG's collector file, `quant` Quant's sweep. Pure: the clock comes in. */
export type InfraDataLast = Readonly<Record<string, string | null>>;
export function buildInfraView(own: FeedInput, quant: FeedInput, nowMs: number, dataLast: InfraDataLast = {}): InfraView {
  const feeds = { msg: readFeed(own.doc, own.mtimeIso), quant: readFeed(quant.doc, quant.mtimeIso) };
  const ageOf = (asOf: string | null): number | null => (asOf ? Math.max(0, Math.round((nowMs - Date.parse(asOf)) / 1000)) : null);
  const sources: InfraSource[] = (['msg', 'quant'] as const).map((id) => {
    const err = id === 'msg' ? own.error : quant.error;
    const f = feeds[id];
    return { id, asOf: f.asOf, ageS: ageOf(f.asOf), ok: !err && f.devices.length > 0, note: err ?? (f.devices.length === 0 ? '아직 읽을 값이 없어요' : null) };
  });
  const bySlot = (id: 'msg' | 'quant'): Map<string, NonNullable<ReturnType<typeof readDevice>>> => {
    const m = new Map<string, NonNullable<ReturnType<typeof readDevice>>>();
    for (const d of feeds[id].devices) if (d && d.slot) m.set(d.slot, d);
    return m;
  };
  const a = bySlot('msg'), b = bySlot('quant');
  const devices: InfraDevice[] = [];
  for (const slot of INFRA_SLOTS) {
    const x = a.get(slot.id), y = b.get(slot.id);
    const xm = x && measured(x.dev) ? x : null, ym = y && measured(y.dev) ? y : null;
    let pickd: { d: NonNullable<typeof x>; src: 'msg' | 'quant' } | null = null;
    if (xm && ym) {
      const ta = Date.parse(xm.dev.measuredAt ?? ''), tb = Date.parse(ym.dev.measuredAt ?? '');
      const ownFresh = Number.isFinite(ta) && nowMs - ta <= INFRA_PREFER_OWN_S * 1000;
      pickd = ownFresh || !(tb > ta) ? { d: xm, src: 'msg' } : { d: ym, src: 'quant' };
    } else if (xm) pickd = { d: xm, src: 'msg' };
    else if (ym) pickd = { d: ym, src: 'quant' };
    const base = pickd?.d.dev ?? x?.dev ?? y?.dev ?? null;
    const dev: InfraDevice = {
      id: slot.id, name: slot.name, group: slot.group,
      online: base?.online ?? null,
      cpuPct: pickd?.d.dev.cpuPct ?? null, load1: pickd?.d.dev.load1 ?? null, cores: pickd?.d.dev.cores ?? null,
      memTotalGb: pickd?.d.dev.memTotalGb ?? null, memAvailGb: pickd?.d.dev.memAvailGb ?? null, swapPct: pickd?.d.dev.swapPct ?? null,
      disks: pickd?.d.dev.disks ?? [],
      memo: base?.memo ?? (pickd ? null : x || y ? '접속 방법을 못 찾아서 값을 읽지 못했어요 · 건강하다고 보지 않고 「확인 불가」로 둬요' : slot.placeholder ? '아직 값을 읽는 연결이 없어요' : '아직 값을 읽지 못했어요'),
      measuredAt: pickd?.d.dev.measuredAt ?? null, source: pickd?.src ?? null, warnings: [],
    };
    if (dev.online === null && pickd) dev.online = true; // a measurement came back, so it is on
    dev.warnings = warningsOf(dev, nowMs);
    const feed = INFRA_DATA_SLOTS[slot.id];
    if (feed && feed in dataLast) {
      const lastAt = dataLast[feed] ?? null;
      const live = !!lastAt && nowMs - Date.parse(lastAt) <= INFRA_DATA_LIVE_S * 1000;
      Object.assign(dev, { online: null, cpuPct: null, load1: null, cores: null, memTotalGb: null, memAvailGb: null, swapPct: null, disks: [], memo: null, measuredAt: lastAt, source: null, data: { lastAt, live } });
      dev.warnings = live ? [] : [{ kind: 'offline', say: '업비트1 데이터 끊김' }];
    }
    devices.push(dev);
  }
  // Quant-only devices that are not one of our slots are not shown: the board is the owner's list.
  const tailSrc = feeds.msg.tail ?? feeds.quant.tail;
  const rank = (t: InfraTailDevice): number => (t.pinned ? (t.online ? 1 : 0) : t.online ? 3 : 2);
  const tailDevices = [...(tailSrc?.devices ?? [])].sort((p, q) => rank(p) - rank(q) || (Date.parse(q.lastSeen ?? '') || 0) - (Date.parse(p.lastSeen ?? '') || 0) || p.name.localeCompare(q.name, 'ko'));
  const tailnet = { asOf: tailSrc?.asOf ?? null, ok: !!tailSrc?.ok, error: tailSrc ? tailSrc.error : '테일넷 값을 아직 못 읽었어요', devices: tailDevices };
  const warnings = devices.reduce((n, d) => n + d.warnings.length, 0);
  const tailPinnedOffline = tailDevices.filter((t) => t.pinned && !t.online).length;
  return {
    generatedAt: new Date(nowMs).toISOString(), devices, tailnet, sources, ...(feeds.msg.jobs ? { jobs: feeds.msg.jobs } : {}),
    ...(feeds.msg.llm ? { llm: feeds.msg.llm } : {}), ...(feeds.msg.nas ? { nas: feeds.msg.nas } : {}), ...(feeds.msg.desk ? { desk: feeds.msg.desk } : {}),
    summary: { warnings: warnings + tailPinnedOffline, devicesWithWarn: devices.filter((d) => d.warnings.length > 0).length + (tailPinnedOffline > 0 ? 1 : 0), tailOnline: tailDevices.filter((t) => t.online).length, tailTotal: tailDevices.length, tailPinnedOffline },
  };
}
