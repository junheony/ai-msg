import { randomUUID } from 'node:crypto';
import { ensureGeminiSeatHome } from '../engine/geminiHome';
import { ensureGrokSeatHome } from '../engine/grokSeatHome';
import { AUTH_KEYS, authChildEnv, authInputLine, authTarget, loginLink, plainTerminal, type AuthAccounts, type AuthBins, type AuthTarget } from './spec';

/** A pty whose stdin is the login program. `write` is bytes, not a command. */
export type AuthPty = {
  write(text: string): void;
  kill(): void;
  onData(cb: (text: string) => void): void;
  onExit(cb: (code: number | null) => void): void;
};

export type AuthSpawn = (spec: { bin: string; args: readonly string[]; env: NodeJS.ProcessEnv; cols?: number }) => AuthPty;

export type AuthEvent =
  | { type: 'out'; text: string }
  /** The sign-in address, whole, from the program's terminal hyperlink (agy shows it only as a link). */
  | { type: 'link'; url: string }
  | { type: 'exit'; code: number | null }
  | { type: 'error'; message: string };

const TTL_MS = 10 * 60 * 1000;
const OUT_CAP = 64 * 1024;
/** Raw output kept to find a terminal hyperlink that arrives split across chunks. */
const RAW_TAIL = 16 * 1024;
/** After a code is sent to agy: how often and how long to ask whether that seat is now logged in. agy does not exit. */
const LOGIN_POLL_MS = 3_000;
const LOGIN_POLL_TRIES = 30;
const AGY_MENU = /Select login method/;

type Live = {
  id: string;
  seat: string;
  label: string;
  pty: AuthPty;
  buf: string;
  raw: string;
  link: string | null;
  menuPicked: boolean;
  poll: ReturnType<typeof setTimeout> | null;
  listeners: Set<(ev: AuthEvent) => void>;
  timer: ReturnType<typeof setTimeout>;
  closed: boolean;
};

export type AuthLoginDeps = {
  accounts: AuthAccounts;
  home: string;
  bins: AuthBins;
  spawn: AuthSpawn;
  baseEnv: NodeJS.ProcessEnv;
  /** The login process ended on its own (not cancel, not the 10-minute close). `code` is the process exit code. */
  onExit?: (seat: string, code: number | null) => void;
  /**
   * Is this agy seat logged in now (a fresh probe)? agy stays in its TUI after a good code, so the window asks this
   * after each code it sends and closes as a success (exit 0) on true.
   */
  geminiLoggedIn?: (seat: 'g1' | 'g2') => Promise<boolean>;
};

/**
 * One login window at a time. The seat selects an allowlisted command (`authTarget`); input is written to that
 * process only. A second start is refused until this one ends or is cancelled.
 */
export class AuthLoginHub {
  private live: Live | null = null;

  constructor(private readonly deps: AuthLoginDeps) {}

  start(seat: string): { ok: true; id: string; label: string; seat: string } | { ok: false; status: 400 | 409; error: string } {
    if (this.live && !this.live.closed) return { ok: false, status: 409, error: '이미 로그인 창이 열려 있습니다 — 닫은 뒤 다시 시도하세요' };
    const target = authTarget(seat, this.deps.accounts, this.deps.bins, this.deps.home);
    if ('error' in target) return { ok: false, status: 400, error: target.error };
    if (target.seat === 'g1' || target.seat === 'g2') {
      const ensured = ensureGeminiSeatHome(target.seat, this.deps.home);
      if (!ensured.ok) return { ok: false, status: 400, error: ensured.error };
    }
    if (target.seat === 'x2') {
      const ensured = ensureGrokSeatHome('x2', this.deps.home);
      if (!ensured.ok) return { ok: false, status: 400, error: ensured.error };
    }
    return this.open(target);
  }

  private open(target: AuthTarget): { ok: true; id: string; label: string; seat: string } | { ok: false; status: 400; error: string } {
    let pty: AuthPty;
    try {
      pty = this.deps.spawn({ bin: target.bin, args: target.args, env: authChildEnv(this.deps.baseEnv, target.extraEnv), ...(target.cols ? { cols: target.cols } : {}) });
    } catch (err) {
      const message = err instanceof Error ? err.message : '로그인 창을 열지 못했습니다';
      return { ok: false, status: 400, error: message };
    }
    const session: Live = {
      id: randomUUID(), seat: target.seat, label: target.label, pty, buf: '', raw: '', link: null, menuPicked: false, poll: null, listeners: new Set(), closed: false,
      timer: setTimeout(() => this.finish(session, null, '로그인 시간이 지나 창을 닫았습니다', true), TTL_MS),
    };
    this.live = session;
    const agy = target.seat === 'g1' || target.seat === 'g2';
    pty.onData((chunk) => {
      if (session.closed) return;
      session.raw = (session.raw + chunk).slice(-RAW_TAIL);
      const link = loginLink(session.raw);
      if (link && link !== session.link) {
        session.link = link;
        this.emit(session, { type: 'link', url: link });
      }
      const text = plainTerminal(chunk);
      if (!text) return;
      session.buf = (session.buf + text).slice(-OUT_CAP);
      this.emit(session, { type: 'out', text });
      // agy's first screen is a two-item menu with Google OAuth already highlighted; pick it once so the owner
      // lands on the address. The menu may have arrived in pieces, so test what has been printed so far.
      if (agy && !session.menuPicked && AGY_MENU.test(session.buf)) {
        session.menuPicked = true;
        try { pty.write('\r'); } catch { /* exit follows */ }
      }
    });
    pty.onExit((code) => this.finish(session, code, null, false));
    return { ok: true, id: session.id, label: session.label, seat: session.seat };
  }

  /** True while this id is the open window (including in the moment it is closing). */
  has(id: string): boolean {
    return !!this.live && this.live.id === id;
  }

  /** Replay what already printed, then live output, until the process ends. Returns an unsubscribe. */
  subscribe(id: string, cb: (ev: AuthEvent) => void): { ok: true; unsub: () => void } | { ok: false } {
    const session = this.live;
    if (!session || session.id !== id) return { ok: false };
    if (session.buf) cb({ type: 'out', text: session.buf });
    if (session.link) cb({ type: 'link', url: session.link });
    if (session.closed) { cb({ type: 'exit', code: null }); return { ok: true, unsub: () => {} }; }
    session.listeners.add(cb);
    return { ok: true, unsub: () => { session.listeners.delete(cb); } };
  }

  write(id: string, line: string): { ok: true } | { ok: false; status: 400 | 404 | 409; error: string } {
    const session = this.live;
    if (!session || session.id !== id) return { ok: false, status: 404, error: '로그인 창이 없습니다' };
    if (session.closed) return { ok: false, status: 409, error: '로그인 창이 이미 닫혔습니다' };
    const key = line === '\r' || line === AUTH_KEYS.up || line === AUTH_KEYS.down;
    if (!key) {
      const checked = authInputLine({ text: line });
      if ('error' in checked || checked.line !== line) return { ok: false, status: 400, error: 'error' in checked ? checked.error : '코드는 한 줄만 보낼 수 있습니다' };
    }
    try { session.pty.write(line); } catch { return { ok: false, status: 409, error: '로그인 창에 쓰지 못했습니다' }; }
    if (!key) this.watchLogin(session);
    return { ok: true };
  }

  /** After a code: ask the seat's login probe until it says yes (close as success) or the tries run out. */
  private watchLogin(session: Live): void {
    const check = this.deps.geminiLoggedIn;
    const seat = session.seat;
    if (!check || (seat !== 'g1' && seat !== 'g2')) return;
    if (session.poll) clearTimeout(session.poll);
    let tries = 0;
    const tick = () => {
      session.poll = null;
      if (session.closed) return;
      void check(seat).then((ok) => {
        if (session.closed) return;
        if (ok) { this.finish(session, 0, null, true, true); return; }
        if (++tries < LOGIN_POLL_TRIES) session.poll = setTimeout(tick, LOGIN_POLL_MS);
      }, () => {
        if (!session.closed && ++tries < LOGIN_POLL_TRIES) session.poll = setTimeout(tick, LOGIN_POLL_MS);
      });
    };
    session.poll = setTimeout(tick, LOGIN_POLL_MS);
  }

  cancel(id: string): boolean {
    const session = this.live;
    if (!session || session.id !== id) return false;
    this.finish(session, null, null, true);
    return true;
  }

  private emit(session: Live, ev: AuthEvent): void {
    for (const cb of session.listeners) cb(ev);
  }

  /** `notify`: tell `onExit` (the program ended on its own, or agy's login was confirmed and its TUI is stopped). */
  private finish(session: Live, code: number | null, note: string | null, kill: boolean, notify = !kill): void {
    if (session.closed) return;
    session.closed = true;
    clearTimeout(session.timer);
    if (session.poll) clearTimeout(session.poll);
    if (kill) { try { session.pty.kill(); } catch { /* already gone */ } }
    if (note) this.emit(session, { type: 'error', message: note });
    this.emit(session, { type: 'exit', code });
    session.listeners.clear();
    if (this.live === session) this.live = null;
    if (notify) this.deps.onExit?.(session.seat, code);
  }
}
