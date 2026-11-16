import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AuthLoginHub, type AuthPty } from './hub';
import type { AuthAccounts } from './spec';

const accounts: AuthAccounts = {
  has: (id) => id === 'a' || id === 'b',
  isRetired: () => false,
  isHome: (id) => id === 'a',
  profileDir: (id) => (id === 'a' ? '/h/.claude' : `/h/.claude-${id}`),
  label: (id) => id.toUpperCase(),
};

class FakePty implements AuthPty {
  written = '';
  killed = false;
  private data: ((s: string) => void) | null = null;
  private exit: ((c: number | null) => void) | null = null;
  write(text: string): void { this.written += text; }
  kill(): void { this.killed = true; this.exit?.(null); }
  onData(cb: (text: string) => void): void { this.data = cb; }
  onExit(cb: (code: number | null) => void): void { this.exit = cb; }
  emit(text: string): void { this.data?.(text); }
  done(code: number | null): void { this.exit?.(code); }
}

function hub(spawn: (pty: FakePty) => void = () => {}, onActive?: (seat: string | null) => void) {
  let pty: FakePty | null = null;
  const h = new AuthLoginHub({
    accounts, home: '/h', bins: { claude: '/usr/bin/claude', codex: '/usr/bin/codex', grok: null, gemini: null },
    baseEnv: { PATH: '/bin', HOME: '/h', DECK_TOKEN: 'nope' },
    ...(onActive ? { onActive } : {}),
    spawn: (spec) => {
      pty = new FakePty();
      expect(spec.bin).toBe('/usr/bin/claude');
      expect(spec.args).toEqual(['auth', 'login']);
      expect(spec.env.DECK_TOKEN).toBeUndefined();
      spawn(pty);
      return pty;
    },
  });
  return { h, pty: () => pty! };
}

describe('AuthLoginHub', () => {
  it('starts only the allowlisted command, writes the pasted code as stdin, and streams the URL', () => {
    const { h, pty } = hub();
    const started = h.start('b');
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.label).toContain('CLAUDE_CONFIG_DIR=~/.claude-b');
    expect(pty().written).toBe('');
    const events: string[] = [];
    expect(h.subscribe(started.id, (ev) => events.push(ev.type === 'out' ? ev.text : ev.type)).ok).toBe(true);
    pty().emit('\u001b[32mhttps://claude.ai/login\u001b[0m\r\n');
    expect(events.join('')).toContain('https://claude.ai/login');
    expect(h.write(started.id, 'AB-CD\r')).toEqual({ ok: true });
    expect(pty().written).toBe('AB-CD\r');
    expect(h.start('a')).toMatchObject({ ok: false, status: 409 });
    pty().done(0);
    expect(events).toContain('exit');
    expect(pty().killed).toBe(false);
  });

  it('tells the deploy queue while a login window is open (a restart would kill it)', () => {
    const seen: (string | null)[] = [];
    const { h, pty } = hub(() => {}, (seat) => seen.push(seat));
    const started = h.start('a');
    if (!started.ok) throw new Error('start');
    expect(seen).toEqual(['a']);
    pty().done(0);
    expect(seen).toEqual(['a', null]);
  });
  it('cancel kills the process; a later write is refused', () => {
    const { h, pty } = hub();
    const started = h.start('a');
    if (!started.ok) throw new Error('start');
    expect(h.cancel(started.id)).toBe(true);
    expect(pty().killed).toBe(true);
    expect(h.write(started.id, 'x\r').ok).toBe(false);
  });

  it('refuses a seat with no binary and an input that is not a single code line', () => {
    const { h } = hub();
    expect(h.start('x1')).toMatchObject({ ok: false, status: 400 });
    const started = h.start('a');
    if (!started.ok) throw new Error('start');
    expect(h.write(started.id, 'one\ntwo\r')).toMatchObject({ ok: false });
    expect(h.write(started.id, '\u001b[2J')).toMatchObject({ ok: false });
  });

  it('a spawn failure is a 400 and does not hold the window', () => {
    const h = new AuthLoginHub({
      accounts, home: '/h', bins: { claude: '/usr/bin/claude', codex: null, grok: null, gemini: null }, baseEnv: { PATH: '/bin', HOME: '/h' },
      spawn: () => { throw new Error('이 호스트에 script 명령이 없어 로그인 창을 열 수 없습니다'); },
    });
    expect(h.start('a')).toEqual({ ok: false, status: 400, error: '이 호스트에 script 명령이 없어 로그인 창을 열 수 없습니다' });
    expect(h.start('a').ok).toBe(false);
  });

  it('a login that exits on its own notifies onExit; cancel and the timeout do not', () => {
    const exits: Array<[string, number | null]> = [];
    let pty: FakePty | null = null;
    const h = new AuthLoginHub({
      accounts, home: '/h', bins: { claude: null, codex: null, grok: '/h/.grok/bin/grok', gemini: null },
      baseEnv: { PATH: '/bin', HOME: '/h' },
      spawn: () => { pty = new FakePty(); return pty; },
      onExit: (seat, code) => exits.push([seat, code]),
    });
    const started = h.start('x1');
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    pty!.done(0);
    expect(exits).toEqual([['x1', 0]]);
    const failed = h.start('x1');
    if (!failed.ok) throw new Error('start');
    pty!.done(1);
    expect(exits).toEqual([['x1', 0], ['x1', 1]]);
    const cancelled = h.start('x1');
    if (!cancelled.ok) throw new Error('start');
    expect(h.cancel(cancelled.id)).toBe(true);
    expect(exits).toEqual([['x1', 0], ['x1', 1]]);
  });

  it('x2 makes ~/.grok-x2 (0700) before grok login runs with GROK_HOME set to it', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-authx2-'));
    try {
      const spawned: Array<{ args: readonly string[]; env: NodeJS.ProcessEnv }> = [];
      const h = new AuthLoginHub({
        accounts, home, bins: { claude: null, codex: null, grok: '/h/.grok/bin/grok', gemini: null },
        baseEnv: { PATH: '/bin', HOME: home, GROK_HOME: '/elsewhere' },
        spawn: (s) => { spawned.push(s); return new FakePty(); },
      });
      expect(h.start('x2')).toMatchObject({ ok: true, seat: 'x2', label: 'GROK_HOME=~/.grok-x2 grok login --device-auth' });
      const st = fs.statSync(path.join(home, '.grok-x2'));
      expect(st.isDirectory()).toBe(true);
      expect(st.mode & 0o777).toBe(0o700);
      expect(spawned[0]).toMatchObject({ args: ['login', '--device-auth'], env: { GROK_HOME: path.join(home, '.grok-x2') } });
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it('the window closes itself after 10 minutes', () => {
    vi.useFakeTimers();
    const { h, pty } = hub();
    const started = h.start('a');
    if (!started.ok) throw new Error('start');
    const events: string[] = [];
    h.subscribe(started.id, (ev) => events.push(ev.type === 'error' ? ev.message : ev.type));
    vi.advanceTimersByTime(10 * 60 * 1000);
    expect(pty().killed).toBe(true);
    expect(events.some((e) => e.includes('시간'))).toBe(true);
    vi.useRealTimers();
  });

  describe('agy seats', () => {
    const URL = 'https://accounts.google.com/o/oauth2/auth?client_id=c&state=s';
    function agyHub(geminiLoggedIn?: (seat: 'g1' | 'g2') => Promise<boolean>) {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-authagy-'));
      const exits: Array<[string, number | null]> = [];
      const logs: string[] = [];
      let pty: FakePty | null = null;
      const h = new AuthLoginHub({
        accounts, home, bins: { claude: null, codex: null, grok: null, gemini: '/h/.local/bin/agy' },
        baseEnv: { PATH: '/bin', HOME: home },
        spawn: () => { pty = new FakePty(); return pty; },
        onExit: (seat, code) => exits.push([seat, code]),
        log: (line) => logs.push(line),
        ...(geminiLoggedIn ? { geminiLoggedIn } : {}),
      });
      return { h, pty: () => pty!, exits, logs, done: () => fs.rmSync(home, { recursive: true, force: true }) };
    }

    it('picks Google OAuth with CR once, even when the menu arrives in pieces', () => {
      const t = agyHub();
      try {
        expect(t.h.start('g2').ok).toBe(true);
        t.pty().emit('\u001b[1mSelect login');
        expect(t.pty().written).toBe('');
        t.pty().emit(' method:\u001b[0m\r\n > 1. Google OAuth\r\n   2. Use a Google Cloud project\r\n');
        expect(t.pty().written).toBe('\r');
        t.pty().emit('Select login method:\r\n');
        expect(t.pty().written).toBe('\r');
      } finally { t.done(); }
    });

    it('sends the sign-in address from a terminal hyperlink split across chunks, and replays it to a late subscriber', () => {
      const t = agyHub();
      try {
        const started = t.h.start('g1');
        if (!started.ok) throw new Error('start');
        const seen: string[] = [];
        t.h.subscribe(started.id, (ev) => { if (ev.type === 'link') seen.push(ev.url); });
        const link = `\u001b]8;;${URL}\u0007→ Click here to authenticate\u001b]8;;\u0007`;
        t.pty().emit(link.slice(0, 20));
        t.pty().emit(link.slice(20) + link);
        expect(seen).toEqual([URL]);
        const late: string[] = [];
        t.h.subscribe(started.id, (ev) => { if (ev.type === 'link') late.push(ev.url); });
        expect(late).toEqual([URL]);
      } finally { t.done(); }
    });

    it('arrow keys and Enter pass through; after a code it polls the seat login and closes as success (exit 0) on yes', async () => {
      vi.useFakeTimers();
      const answers = [false, true];
      const asked: string[] = [];
      const t = agyHub(async (seat) => { asked.push(seat); return answers.shift() ?? true; });
      try {
        const started = t.h.start('g2');
        if (!started.ok) throw new Error('start');
        const events: string[] = [];
        t.h.subscribe(started.id, (ev) => events.push(ev.type === 'exit' ? `exit:${ev.code}` : ev.type));
        expect(t.h.write(started.id, '\u001b[B')).toEqual({ ok: true });
        expect(t.h.write(started.id, '\r')).toEqual({ ok: true });
        await vi.advanceTimersByTimeAsync(10_000);
        expect(asked).toEqual([]);
        expect(t.h.write(started.id, '4/abc\r')).toEqual({ ok: true });
        expect(t.pty().written).toBe('\u001b[B\r4/abc\r');
        await vi.advanceTimersByTimeAsync(3_000);
        expect(asked).toEqual(['g2']);
        expect(events).not.toContain('exit:0');
        await vi.advanceTimersByTimeAsync(3_000);
        expect(asked).toEqual(['g2', 'g2']);
        expect(events).toContain('exit:0');
        expect(t.pty().killed).toBe(true);
        expect(t.exits).toEqual([['g2', 0]]);
        expect(t.h.start('g1').ok).toBe(true);
      } finally { vi.useRealTimers(); t.done(); }
    });

    it('a cancelled window stops polling and does not report a login', async () => {
      vi.useFakeTimers();
      const asked: string[] = [];
      const t = agyHub(async (seat) => { asked.push(seat); return true; });
      try {
        const started = t.h.start('g1');
        if (!started.ok) throw new Error('start');
        t.h.write(started.id, 'code\r');
        t.h.cancel(started.id);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(asked).toEqual([]);
        expect(t.exits).toEqual([]);
      } finally { vi.useRealTimers(); t.done(); }
    });

    it('a status line covers the wait: starting, replayed to a late viewer, menu picked, cleared by the address; the log has steps, not the address', () => {
      const t = agyHub();
      try {
        const started = t.h.start('g1');
        if (!started.ok) throw new Error('start');
        const statuses: string[] = [];
        t.h.subscribe(started.id, (ev) => { if (ev.type === 'status') statuses.push(ev.text); });
        expect(statuses).toEqual(['agy를 켜는 중입니다…']);
        t.pty().emit('Select login method:\r\n > 1. Google OAuth\r\n');
        expect(statuses.at(-1)).toMatch(/Google 로그인을 골랐습니다/);
        const late: string[] = [];
        t.h.subscribe(started.id, (ev) => { if (ev.type === 'status') late.push(ev.text); });
        expect(late).toEqual([statuses.at(-1)]);
        t.pty().emit(`\u001b]8;;${URL}\u0007→ Click here\u001b]8;;\u0007`);
        expect(statuses.at(-1)).toBe('');
        const log = t.logs.join('\n');
        expect(log).toMatch(/start agy/);
        expect(log).toMatch(/first output after \d+ ms/);
        expect(log).toMatch(/menu: picked Google OAuth/);
        expect(log).toMatch(/address found .*sent to 2 open viewer/);
        expect(log).toMatch(/viewer connected \(#2,/);
        expect(log).not.toContain('accounts.google.com');
        expect(log).not.toContain('Select login');
      } finally { t.done(); }
    });

    it('says so when agy shows nothing for 30 s, and when it ends without a screen', () => {
      vi.useFakeTimers();
      const t = agyHub();
      try {
        const started = t.h.start('g2');
        if (!started.ok) throw new Error('start');
        const evs: string[] = [];
        t.h.subscribe(started.id, (ev) => { evs.push(ev.type === 'status' ? `status:${ev.text}` : ev.type === 'error' ? `error:${ev.message}` : ev.type); });
        vi.advanceTimersByTime(30_000);
        expect(evs.at(-1)).toMatch(/^status:30초가 지나도 agy 화면이 오지 않습니다/);
        t.pty().done(1);
        expect(evs.slice(-2)).toEqual(['error:agy가 화면 없이 끝났습니다 (종료 코드 1) — 서버 로그를 확인하세요', 'exit']);
      } finally { vi.useRealTimers(); t.done(); }
    });
  });
});
