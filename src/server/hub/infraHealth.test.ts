import { describe, expect, it } from 'vitest';
import { createInfraHealthService, pickQuantFile } from './infraHealth';

const NOW = Date.parse('2026-12-04T11:55:00Z');
describe('pickQuantFile', () => {
  it('prefers the fixed name, else the newest dated sweep, else null', async () => {
    expect(await pickQuantFile('/q', async () => ['infra_health_20261203.json', 'infra_health.json', 'status.json'])).toBe('/q/infra_health.json');
    expect(await pickQuantFile('/q', async () => ['infra_health_20261203.json', 'infra_health_20261204.json', 'infra_health_notes.md'])).toBe('/q/infra_health_20261204.json');
    expect(await pickQuantFile('/q', async () => ['status.json'])).toBeNull();
    expect(await pickQuantFile('/q', async () => { throw new Error('ENOENT'); })).toBeNull();
  });
});

describe('createInfraHealthService', () => {
  const files: Record<string, string> = {
    '/own.json': JSON.stringify({ generated_at: new Date(NOW - 60_000).toISOString(), devices: [{ id: 'linux', name: '리눅스 서버', online: true, cpu_pct: 10, mem_total_gb: 200, mem_avail_gb: 100, disks: [{ mount: '/', used_pct: 50 }] }] }),
    '/q/infra_health.json': '{ not json',
  };
  const deps = (now: () => number) => ({
    ownFile: '/own.json', quantDir: '/q', now,
    readdir: async () => ['infra_health.json'],
    stat: async (p: string) => { if (!(p in files)) throw Object.assign(new Error('x'), { code: 'ENOENT' }); return { size: files[p]!.length, mtimeMs: NOW - 60_000 }; },
    readFile: async (p: string) => files[p]!,
  });
  it('reads both files, reports the broken one as such, and caches for 20 s', async () => {
    let t = NOW;
    const svc = createInfraHealthService(deps(() => t));
    const a = await svc.get();
    expect(a.devices.find((d) => d.id === 'linux')!.cpuPct).toBe(10);
    expect(a.sources.find((s) => s.id === 'quant')).toMatchObject({ ok: false, note: '파일이 깨져 있어요' });
    files['/own.json'] = JSON.stringify({ devices: [] });
    t += 10_000;
    expect((await svc.get()).devices.find((d) => d.id === 'linux')!.cpuPct).toBe(10); // cached
    t += 15_000;
    expect((await svc.get()).devices.find((d) => d.id === 'linux')!.cpuPct).toBeNull(); // re-read
  });
  it('no files at all: every device unmeasured, never healthy', async () => {
    const svc = createInfraHealthService({ ownFile: '/none', quantDir: '/q', now: () => NOW, readdir: async () => [], stat: async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); }, readFile: async () => '' });
    const v = await svc.get();
    expect(v.devices.every((d) => d.measuredAt === null)).toBe(true);
    expect(v.sources.map((s) => s.note)).toEqual(['아직 파일이 없어요', '아직 파일이 없어요']);
  });
});
