import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HubAlert, HubMode, HubModeId, HubState, HubStatus } from '../../shared/hub-types';
import { HISTORY_DAYS, HISTORY_RESOLVED, alertKey, createHubHistory, foldPass, gameOf, parseHistory, type HubHistoryFile } from './history';
import { kstDay } from '../../shared/hub-game';

const mode = (id: HubModeId, state: HubState, alerts: HubAlert[] = []): HubMode => ({ id, name: id.toUpperCase(), state, lastActivity: null, metrics: {}, alerts, links: [], sources: [] });
const status = (modes: HubMode[]): HubStatus => ({ modes, host: 'h', generated_at: '2026-11-04T00:00:00Z' });
const T0 = Date.parse('2026-11-04T03:00:00Z'); // 12:00 KST
const MIN = 60_000;
const blank = (): HubHistoryFile => parseHistory(null);

let dir = '';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-history-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('foldPass', () => {
  it('keeps the worst of the day: 장애 sticks, the lowest score, the most 주의 at once', () => {
    let h = foldPass(blank(), status([mode('ops', 'down'), mode('msg', 'ok')]), T0);
    h = foldPass(h, status([mode('ops', 'ok'), mode('msg', 'warn', [{ level: 'warn', text: 'a' }, { level: 'bad', text: 'b' }])]), T0 + MIN);
    expect(h.days).toEqual([{ day: '2026-11-04', down: true, minScore: 50, maxAttention: 2 }]);
  });

  it('a 주의 gone from the next pass is 해결 with its age; changing numbers are the same 주의', () => {
    let h = foldPass(blank(), status([mode('ops', 'warn', [{ level: 'warn', text: '프린터 2대 멈춤 · 2일째' }]), mode('quant', 'warn', [{ level: 'info', text: 'fyi' }])]), T0);
    h = foldPass(h, status([mode('ops', 'warn', [{ level: 'warn', text: '프린터 2대 멈춤 · 3일째' }])]), T0 + 5 * MIN);
    expect(h.resolved).toEqual([]);
    h = foldPass(h, status([mode('ops', 'ok')]), T0 + 25 * MIN);
    expect(h.resolved).toEqual([{ mode: 'ops', modeName: 'OPS', text: '프린터 2대 멈춤 · 2일째', level: 'warn', since: new Date(T0).toISOString(), resolvedAt: new Date(T0 + 25 * MIN).toISOString(), tookMs: 25 * MIN }]);
    expect(alertKey('ops', '2대 · 40분')).toBe(alertKey('ops', '3대 · 5분'));
  });

  it('a mode that stops answering (unknown) does not resolve its 주의, it stays open', () => {
    let h = foldPass(blank(), status([mode('nexus', 'warn', [{ level: 'bad', text: 'scan stalled' }])]), T0);
    h = foldPass(h, status([mode('nexus', 'unknown', [{ level: 'warn', text: '수집 실패 · timeout' }])]), T0 + MIN);
    expect(h.resolved).toEqual([]);
    expect(Object.values(h.open).map((a) => a.text).sort()).toEqual(['scan stalled', '수집 실패 · timeout']);
  });

  it('a mode gone 장애 (its 주의 replaced by "응답 없음") does not resolve them either; back to ok does', () => {
    let h = foldPass(blank(), status([mode('ops', 'warn', [{ level: 'warn', text: '토너 부족' }])]), T0);
    h = foldPass(h, status([mode('ops', 'down', [{ level: 'bad', text: '응답 없음 · timeout' }])]), T0 + MIN);
    expect(h.resolved).toEqual([]);
    expect(Object.values(h.open).map((a) => a.text).sort()).toEqual(['응답 없음 · timeout', '토너 부족']);
    h = foldPass(h, status([mode('ops', 'ok')]), T0 + 12 * MIN);
    expect(h.resolved.map((r) => r.text).sort()).toEqual(['응답 없음 · timeout', '토너 부족']);
  });

  it('BRIEF22: a mode the owner paused is out of the score, and its old 주의 are dropped — not carried, not 해결', () => {
    let h = foldPass(blank(), status([mode('ops', 'down', [{ level: 'bad', text: '메인 정지' }]), mode('msg', 'ok')]), T0);
    expect(Object.keys(h.open)).toHaveLength(1);
    const paused = { ...mode('ops', 'idle', [{ level: 'info', text: '메인 멈춤' }]), stateLabel: '멈춤', paused: { since: null, signal: '메인 유닛 꺼 둠' } };
    h = foldPass(h, status([paused, mode('msg', 'ok')]), T0 + 30 * MIN);
    expect(h.open).toEqual({});
    expect(h.resolved).toEqual([]);
    const next = foldPass(blank(), status([paused, mode('msg', 'ok')]), T0 + 60 * MIN);
    expect(next.days.at(-1)!.minScore).toBe(100);
  });

  it('a ticking number keeps the first wording, so the record does not change every pass', () => {
    const h1 = foldPass(blank(), status([mode('ops', 'warn', [{ level: 'warn', text: '갱신 3분 전' }])]), T0);
    const h2 = foldPass(h1, status([mode('ops', 'warn', [{ level: 'warn', text: '갱신 4분 전' }])]), T0 + MIN);
    expect(JSON.stringify(h2)).toBe(JSON.stringify(h1));
  });

  it('keeps 90 days and 20 해결, newest first', () => {
    let h = blank();
    for (let i = 0; i < HISTORY_DAYS + 5; i++) h = foldPass(h, status([mode('msg', 'ok')]), T0 + i * 86_400_000);
    expect(h.days).toHaveLength(HISTORY_DAYS);
    expect(h.days.at(-1)!.day > h.days[0]!.day).toBe(true);
    let r = blank();
    for (let i = 0; i < HISTORY_RESOLVED + 4; i++) {
      r = foldPass(r, status([mode('ops', 'warn', [{ level: 'warn', text: `x${'y'.repeat(i)}` }])]), T0 + i * 30 * MIN);
      r = foldPass(r, status([mode('ops', 'ok')]), T0 + (i * 30 + 15) * MIN);
    }
    expect(r.resolved).toHaveLength(HISTORY_RESOLVED);
    expect(r.resolved[0]!.text.length).toBeGreaterThan(r.resolved[1]!.text.length);
  });
});

describe('flaps', () => {
  it('a 주의 gone within minutes is counted as a flap, not 해결; the game lists open ones with since', () => {
    let h = blank();
    for (let i = 0; i < 3; i++) {
      h = foldPass(h, status([mode('nexus', 'warn', [{ level: 'warn', text: `스캔 정체 · ${i + 5}분 전` }])]), T0 + i * 20 * MIN);
      h = foldPass(h, status([mode('nexus', 'ok')]), T0 + (i * 20 + 3) * MIN);
    }
    expect(h.resolved).toEqual([]);
    expect(Object.values(h.flaps!)).toEqual([{ mode: 'nexus', modeName: 'NEXUS', text: '스캔 정체 · 5분 전', count: 3, lastAt: new Date(T0 + 43 * MIN).toISOString() }]);
    h = foldPass(h, status([mode('ops', 'warn', [{ level: 'bad', text: '메인 정지' }])]), T0 + 50 * MIN);
    const g = gameOf(h, T0 + 50 * MIN, []);
    expect(g.open).toEqual([{ mode: 'ops', modeName: 'OPS', text: '메인 정지', level: 'bad', since: new Date(T0 + 50 * MIN).toISOString() }]);
    expect(g.flaps).toHaveLength(1);
    expect(parseHistory(JSON.stringify(h)).flaps).toEqual(h.flaps);
    // a week later the count is forgotten
    expect(foldPass(h, status([mode('nexus', 'ok')]), T0 + 8 * 86_400_000).flaps).toBeUndefined();
  });
});

describe('gameOf', () => {
  it('first day: streak 1, since today, limits from the seats (login seats left out)', () => {
    const h = foldPass(blank(), status([mode('msg', 'ok')]), T0);
    const g = gameOf(h, T0, [
      { id: 'a', label: 'Claude A', status: 'ok', fiveHour: 10, weekly: 61, fable: null, resetsAt: null, weeklyResetsAt: '2026-11-09T00:00:00Z' },
      { id: 'x2', label: 'Grok X2', status: 'login', fiveHour: null, weekly: null, fable: null, resetsAt: null, weeklyResetsAt: null },
    ]);
    expect(g).toMatchObject({ streak: 1, best: 1, since: '2026-11-04', resolvedToday: 0, limits: [{ id: 'a', label: 'Claude A', weekly: 61, resetsAt: '2026-11-09T00:00:00Z' }] });
    expect(g.last7.map((d) => d.state)).toEqual(['none', 'none', 'none', 'none', 'none', 'none', 'ok']);
    expect(g.achievements.find((a) => a.id === 'limits80')!.earned).toBe(true);
  });
});

describe('게이미피케이션 저장', () => {
  it('counts run totals per day from the pass-to-pass change, never back-filling, and saves 얼림 + badgeSeen on the server', async () => {
    const file = path.join(dir, 'g', 'hub-history.json');
    let now = T0;
    let totals = { done: 10, ended: 12 };
    const seat = { id: 'a', label: 'Claude A', status: 'ok', weekly: 10, weeklyResetsAt: null } as never;
    const rec = createHubHistory({ file, now: () => now, seats: () => [seat], inputs: async () => ({ ...totals, decisions: [{ at: new Date(T0).toISOString(), waitMs: 3_600_000 }] }) });
    await rec.record(status([mode('ops', 'ok')]));
    totals = { done: 13, ended: 15 };
    now += 10 * MIN;
    const g = await rec.record(status([mode('ops', 'ok')]));
    expect(Object.values(g.doneByDay!)).toEqual([3]);
    expect(g.achievements).toHaveLength(12);
    expect(g.badgeSeen).toEqual([]);
    const earned = g.achievements.find((a) => a.earned)!;
    expect(await rec.markSeen([earned.id, 'nope'])).toEqual([earned.id]);
    const again = createHubHistory({ file, now: () => now, seats: () => [seat] });
    expect((await again.record(status([mode('ops', 'ok')]))).badgeSeen).toEqual([earned.id]);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'g', 'hub-game.json'), 'utf8')).badgeSeen).toEqual([earned.id]);
  });
  it('freezes yesterday once when it has no record but the day before does', async () => {
    const file = path.join(dir, 'f', 'hub-history.json');
    let now = T0;
    const rec = createHubHistory({ file, now: () => now });
    await rec.record(status([mode('ops', 'ok')]));
    now += 2 * 86_400_000;
    const g = await rec.record(status([mode('ops', 'ok')]));
    expect(g.freezeUsedAt).toBe(kstDay(now - 86_400_000));
    expect(g.streak).toBe(2);
  });
});

describe('parseHistory', () => {
  it('a broken or foreign file starts over; bad entries are dropped one by one', () => {
    expect(parseHistory('{nope')).toEqual(blank());
    expect(parseHistory('[1,2]')).toEqual(blank());
    expect(parseHistory(JSON.stringify({ v: 2, days: [] }))).toEqual(blank());
    const h = parseHistory(JSON.stringify({ v: 1, days: [{ day: '2026-11-03', down: false, minScore: 90, maxAttention: 0 }, { day: 'yesterday', down: false, minScore: 1, maxAttention: 0 }], open: { k: { mode: 'evil', text: 'x', level: 'warn', since: 'x' } }, resolved: [{ mode: 'ops' }] }));
    expect(h).toMatchObject({ v: 1, days: [{ day: '2026-11-03', down: false, minScore: 90, maxAttention: 0 }], open: {}, resolved: [], done: {}, freezeUsedAt: null });
  });
});

describe('createHubHistory (temp dir only)', () => {
  it('writes 0600 atomically, survives a restart, and rewrites a broken file', async () => {
    const file = path.join(dir, 'sub', 'hub-history.json');
    let now = T0;
    const rec = createHubHistory({ file, now: () => now });
    await rec.record(status([mode('ops', 'warn', [{ level: 'warn', text: 'stalled' }])]));
    expect((fs.statSync(file).mode & 0o777).toString(8)).toBe('600');
    expect(fs.readdirSync(path.dirname(file))).toEqual(['hub-game.json', 'hub-history.json']);
    now += 10 * MIN;
    const again = createHubHistory({ file, now: () => now });
    const g = await again.record(status([mode('ops', 'ok')]));
    expect(g.resolved).toHaveLength(1);
    expect(g.resolvedToday).toBe(1);
    fs.writeFileSync(file, 'garbage');
    const fresh = await createHubHistory({ file, now: () => now }).record(status([mode('msg', 'ok')]));
    expect(fresh).toMatchObject({ streak: 1, resolved: [] });
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).v).toBe(1);
  });

  it('a read error other than a missing file fails the pass and keeps the record', async () => {
    const file = path.join(dir, 'hub-history.json');
    fs.mkdirSync(file); // EISDIR on read
    const rec = createHubHistory({ file, now: () => T0 });
    await expect(rec.record(status([mode('msg', 'ok')]))).rejects.toThrow();
    expect(fs.statSync(file).isDirectory()).toBe(true);
    fs.rmdirSync(file);
    await expect(rec.record(status([mode('msg', 'ok')]))).resolves.toMatchObject({ streak: 1 });
  });
});
