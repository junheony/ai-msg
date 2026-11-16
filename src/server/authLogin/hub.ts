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
  /** One line for the window while there is nothing (or no address) to show yet: starting, menu picked, why it ended. */
  | { type: 'status'; text: string }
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
/** No screen this long after start: say so (agy's cold start alone has taken ~15 s). */
const SLOW_MS = 30_000;

type Live = {
  id: string;
  seat: string;
  label: string;
  pty: AuthPty;
  buf: string;
  raw: string;
  link: string | null;
  menuPicked: boolean;
  status: string;
  startedAt: number;
  firstOutAt: number | null;
  slow: ReturnType<typeof setTimeout> | null;
  subscribers: number;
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
  /** A login window opened (`seat`) or ended (null): lets the deploy queue hold a restart while someone is logging in (a restart kills the login's process group). */
  onActive?: (seat: string | null) => void;
  /** One line per step (start, first output, menu, address, viewers, end) for the server log. Never output text or the address. */
  log?: (line: string) => void;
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
    const agy = target.seat === 'g1' || target.seat === 'g2';
    const program = agy ? 'agy' : '로그인 프로그램';
    const session: Live = {
      id: randomUUID(), seat: target.seat, label: target.label, pty, buf: '', raw: '', link: null, menuPicked: false, poll: null, listeners: new Set(), closed: false,
      status: `${agy ? 'agy를' : '로그인 프로그램을'} 켜는 중입니다…`, startedAt: Date.now(), firstOutAt: null, slow: null, subscribers: 0,
      timer: setTimeout(() => this.finish(session, null, '로그인 시간이 지나 창을 닫았습니다', true), TTL_MS),
    };
    session.slow = setTimeout(() => {
      session.slow = null;
      if (session.closed || session.link) return;
      this.setStatus(session, session.firstOutAt === null
        ? `${SLOW_MS / 1000}초가 지나도 ${program} 화면이 오지 않습니다 — 창을 닫고 다시 열어 보세요`
        : `${SLOW_MS / 1000}초가 지나도 로그인 주소가 나오지 않습니다 — 아래 화면을 보고 ↑/↓·Enter 로 고르거나, 닫고 다시 열어 보세요`);
      this.log(session, `slow (${session.firstOutAt === null ? 'no output' : 'no address'})`);
    }, SLOW_MS);
    this.live = session;
    this.deps.onActive?.(target.seat);
    this.log(session, `start ${target.label}`);
    pty.onData((chunk) => {
      if (session.closed) return;
      if (session.firstOutAt === null) {
        session.firstOutAt = Date.now();
        this.log(session, `first output after ${session.firstOutAt - session.startedAt} ms`);
        if (agy) this.setStatus(session, 'agy 화면을 받았습니다 — Google 로그인을 고르는 중…');
      }
      session.raw = (session.raw + chunk).slice(-RAW_TAIL);
      const link = loginLink(session.raw);
      if (link && link !== session.link) {
        session.link = link;
        this.log(session, `address found after ${Date.now() - session.startedAt} ms (sent to ${session.listeners.size} open viewer(s))`);
        this.emit(session, { type: 'link', url: link });
        this.setStatus(session, '');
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
        this.log(session, 'menu: picked Google OAuth');
        if (!session.link) this.setStatus(session, 'Google 로그인을 골랐습니다 — 로그인 주소를 기다리는 중…');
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
    if (session.status) cb({ type: 'status', text: session.status });
    if (session.buf) cb({ type: 'out', text: session.buf });
    if (session.link) cb({ type: 'link', url: session.link });
    if (session.closed) { cb({ type: 'exit', code: null }); return { ok: true, unsub: () => {} }; }
    session.listeners.add(cb);
    session.subscribers += 1;
    this.log(session, `viewer connected (#${session.subscribers}, ${session.buf.length} chars replayed${session.link ? ', with address' : ''})`);
    let gone = false;
    return { ok: true, unsub: () => {
      if (gone) return;
      gone = true;
      session.listeners.delete(cb);
      if (!session.closed) this.log(session, 'viewer disconnected');
    } };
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

  private setStatus(session: Live, text: string): void {
    if (session.status === text) return;
    session.status = text;
    this.emit(session, { type: 'status', text });
  }

  private log(session: Live, what: string): void {
    this.deps.log?.(`auth-login ${session.seat} ${session.id.slice(0, 8)}: ${what}`);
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
    if (session.slow) clearTimeout(session.slow);
    // Ended by itself before printing anything: the window would otherwise be an empty box. Say why in one line.
    if (!kill && !note && session.firstOutAt === null) note = `${session.seat === 'g1' || session.seat === 'g2' ? 'agy가' : '로그인 프로그램이'} 화면 없이 끝났습니다 (종료 코드 ${code ?? '없음'}) — 서버 로그를 확인하세요`;
    this.log(session, `end code=${code ?? 'null'}${kill ? ' (closed by window/timeout/login)' : ''}`);
    if (kill) { try { session.pty.kill(); } catch { /* already gone */ } }
    if (note) this.emit(session, { type: 'error', message: note });
    this.emit(session, { type: 'exit', code });
    session.listeners.clear();
    if (this.live === session) { this.live = null; this.deps.onActive?.(null); }
    if (notify) this.deps.onExit?.(session.seat, code);
  }
}
