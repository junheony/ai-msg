import { Fragment, useCallback, useEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { ClientMessage } from '../shared/protocol';
import type { ProjectEntry, SessionEntry } from '../shared/session-types';
import type { PaletteAction, PaletteSession } from './components/CommandPalette';
import { engineOf } from './components/EngineMark';
import { ConfirmDialog, ShortcutHelp } from './components/Dialogs';
import { FastConsentSheet } from './components/FastConsentSheet';
import { isFast, requestFast, setFast, useFast } from './fastMode';
import { SessionCwdDialog } from './components/SessionCwdDialog';
import { AttentionWatch, AuthTerminal, CommandPalette, Highlights, HubView, LayoutsDialog, SettingsView, SetupWizard, UsageSheet } from './lazyViews';
import { deleteLayout, layoutPanes, listLayouts, saveLayout, type SavedLayout } from './layouts';
import { Login } from './components/Login';
import { readHashToken } from './loginHash';
import { Toasts, type ToastItem } from './components/Toasts';
import { SplitIcon } from './components/icons';
import { postPin, postPinOrder, postSessionIcon } from './pins';
import { findHitElement } from './scrollToHit';
import { fetchSessionPage, findSessionsByTitle, postSessionMeta, restoreSession, searchTranscripts, trashSession, type SearchHit } from './sessionApi';
import { Pane, sendFromPane, TOGGLE_SIDE_EVENT, useQueueRunner } from './components/Pane';
import { Sidebar } from './components/Sidebar';
import { UsageStrip } from './components/UsageStrip';
import { getSetup } from './setupApi';
import { reauthSeats, reauthWithUsage } from './reauth';
import { ActivityButton, type ActivityAlert } from './components/ActivityButton';
import type { WorkRow } from './components/ActivitySheet';
import { isGeminiAccount, isGrokAccount } from '../shared/accounts';
import { seatLabel } from './accounts';
import { isClaudeModel, type ClaudeModel } from '../shared/models';
import { claimReload, hasDraftText, hasOpenModal, isNewBuild, shouldAutoReload } from './autoReload';
import { paneColumns, paneSize, resizePair } from './paneResize';
import { hydrate, loadQueues, loadSent, loadUi, saveQueues, saveSent, saveUi, snapshotQueues, snapshotUi } from './persist';
import { findSession } from './push';
import { dockedPanes, initialState, openPanes, reducer, sessionsToClose, type Action, type AppState, type UploadedAttachment } from './state';
import { arrangeFloats, clampFloat, dockSlot, EDGE_PX, FLOAT_MIN_H, FLOAT_MIN_W, floatRectAt, onRail, reorderSlot, SCROLL_STEP, slotX, snapFloat, shownBox, COLLAPSED_H, useTabReorder, type FloatRect } from './paneDrag';
import { isMacPlatform, isPinMod, isTypingTarget, matchPaneShortcut, matchPinShortcut, matchShortcut, modKeys, type ShortcutId } from './shortcuts';
import { useIsNarrow, useIsPhone } from './useIsPhone';
import { HubSummary, ModeSwitcher } from './hub/ModeSwitcher';
import type { TerminalWait } from './hub/attention';
import { isModeVisible, modeAt, modeDef, modeName, readHubMode, resolveHubMode, writeHubMode, type HubModeKey } from './hub/modes';
import { setEdition, useLocale } from './locale';
import { parseEdition } from '../shared/edition';
import { useHubStatus, type HubPush } from './hub/useHubStatus';
import { HubRail } from './hub/HubRail';
import { GuestShell } from './GuestShell';
import { useTouchTooltip } from './useTouchTooltip';
import { FIND_EVENT } from './components/FindBar';

/** Disconnected this long → the 서버 응답 없음 bar (short blips during a restart stay at 재연결 중…). */
const DOWN_NOTICE_MS = 20_000;
const DOWN_TICK_MS = 10_000;
/** Hidden sidebar peek: dwell on the left edge this long before it slides out; this long outside it before it goes. */
const PEEK_OPEN_MS = 150;
const PEEK_CLOSE_MS = 300;
/** How long the 재시작됨 chip stays after a reconnect found a new server process (a click closes it sooner). */
const RESTARTED_CHIP_MS = 10 * 60_000;
/** Boot /api/me misses (3 s apart) before 확인 중… turns into 서버 응답 없음. */
const BOOT_NOTICE_FAILS = 5;
const hhmm = (ms: number): string => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
import { usePrefs } from './usePrefs';
import { nextTheme, type Theme } from './prefs';
import { createSocket } from './ws';
import { useStartWatch } from './useStartWatch';
import { OPEN_REQUEST_MISSING, OPEN_REQUEST_WAIT_MS, openRequestStep } from './openRequest';
import { composerOf, finePointer, focusComposer, hasOpenPopup, routeContext, routeKey } from './composerFocus';
import { tabTitle } from './tabTitle';
import { needsYou } from './needsYou';
import { useIndexRefresh, type IndexRefresh } from './indexRefresh';
import { createCatchup, type Catchup } from './catchup';
import { AccountsContext, uiAccounts } from './accounts';
import { attentionOn, has, setFeatures } from './features';
import { withConcise } from '../shared/concise';

const HIDDEN_KEY = 'deck.sidebarHidden';
const UNDO_MS = 10_000;
/** 보관 되돌리기 toast: shorter than 삭제's (보관 is milder and also undone from the 보관됨 list). */
const ARCHIVE_UNDO_MS = 8_000;
/** How often a visible page asks /api/build (it also asks whenever it becomes visible). */
const BUILD_CHECK_MS = 5 * 60_000;
const MAC = isMacPlatform();
/** How long the body's size must hold still before cards go back to their boxes for that size. */
const SETTLE_MS = 250;
/** A body size as a `floatBySize` key. */
const sizeKey = (b: { w: number; h: number }) => `${Math.round(b.w)}x${Math.round(b.h)}`;
/**
 * A double-click on a floating card's header strip — not on its controls: the session chip renames on a double-click,
 * the – / ✕ buttons and the menu keep theirs.
 */
const onCardHead = (t: EventTarget | null): boolean => {
  if (!(t instanceof Element) || !t.closest('.pane-head')) return false;
  return !t.closest('button, input, select, textarea, a, [role="menu"]');
};
const THEME_LABEL: Record<Theme, string> = { system: '시스템', light: '라이트', dark: '다크' };

function readLocal(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeLocal(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable: not kept */ }
}

/**
 * What to ask route_preview for the pane (a Claude session, or a new chat set to Claude); null = no 다음 tag. `model` is
 * what a send would carry (as Pane's modelField): none for an existing session the user picked no model for.
 */
function routePreviewAsk(pane: AppState['panes'][number]): { key: string; sessionId: string | null; cwd: string; model?: ClaudeModel | 'auto' } | null {
  const s = pane.session;
  if (!s) return null;
  const claude = s.sessionId === null ? pane.engine === 'claude' && !s.accountPin : s.engine ? s.engine === 'claude' : s.account !== 'gpt' && !(s.account && (isGeminiAccount(s.account) || isGrokAccount(s.account)));
  if (!claude) return null;
  const picked = s.sessionId === null || pane.modelPicked;
  const model = picked && (pane.model === 'auto' || isClaudeModel(pane.model)) ? pane.model : undefined;
  return { key: `${s.sessionId ?? ''}|${s.cwd}|${s.account ?? ''}|${s.accountPin ?? ''}|${model ?? ''}`, sessionId: s.sessionId, cwd: s.cwd, ...(model ? { model } : {}) };
}

/** The last server process start this tab saw, and the 재시작됨 chip it showed (sessionStorage: survives a reload). */
const SERVER_START_KEY = 'deck.serverStart';
function loadServerStart(): { startedAt: number | null; restartedAt: number | null } {
  try {
    const v = JSON.parse(sessionStorage.getItem(SERVER_START_KEY) ?? 'null') as { startedAt?: unknown; restartedAt?: unknown } | null;
    return { startedAt: typeof v?.startedAt === 'number' ? v.startedAt : null, restartedAt: typeof v?.restartedAt === 'number' ? v.restartedAt : null };
  } catch { return { startedAt: null, restartedAt: null }; }
}

/** Every non-archived session once (the copy in the index), newest first — the 최근 order ⌘[ / ⌘] walk. */
function recentSessions(projects: { name: string; sessions: SessionEntry[] }[]): (SessionEntry & { project: string })[] {
  const seen = new Map<string, SessionEntry & { project: string }>();
  for (const p of projects) for (const s of p.sessions) if (!s.archived && !seen.has(s.sessionId)) seen.set(s.sessionId, { ...s, project: p.name });
  return [...seen.values()].sort((a, b) => b.lastModified - a.lastModified);
}
/** The ⌘⇧Enter-maximized pane while it still stands (see `maxPane`), else null. */
function maxedPane(id: string | null, state: Pick<AppState, 'panes' | 'activePaneId'>): string | null {
  if (!id) return null;
  const docked = dockedPanes(state.panes);
  if (docked.length < 2 || !docked.some((p) => p.id === id)) return null;
  const active = state.panes.find((p) => p.id === state.activePaneId);
  return !active || active.id === id || active.float ? id : null;
}
  /**
   * Tab title: "● <chat> — MSG" while any turn runs; "✓ …" when one finished while the tab was hidden, until it is
   * shown; "(2) …" while 2 sessions wait on the user.
   */
function useTabTitle(running: boolean, chat: string | null, waiting: number) {
  const was = useRef(running);
  const [done, setDone] = useState(false);
  useEffect(() => {
    const finished = was.current && !running;
    was.current = running;
    if (running) setDone(false);
    else if (finished && document.hidden) setDone(true);
  }, [running]);
  useEffect(() => {
    const onVis = () => { if (!document.hidden) setDone(false); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  useEffect(() => { document.title = tabTitle(running ? '●' : done ? '✓' : null, chat, waiting); }, [running, done, chat, waiting]);
}

export function App() {
  useLocale(); // the sale edition's language switch repaints the shell
  const [authedRaw, setAuthed] = useState<boolean | null>(null);
  /** 손님 로그인(/api/me 의 role): 터미널·소켓 없이 허용 탭만 보여 준다 (GuestShell). */
  const [guestTabs, setGuestTabs] = useState<string[] | null>(null);
  const authed = guestTabs ? false : authedRaw;
  // ux-state: panes, pickers, folded sidebar groups and the drawer come back after a reload (persist.ts).
  const saved = useMemo(() => loadUi(), []);
  const [state, dispatch] = useReducer(reducer, saved, (ui) => {
    // A reload (often the automatic one after a restart) compares the first activity with the server this tab saw last.
    const start = loadServerStart();
    return hydrate({ ...initialState, serverStartedAt: start.startedAt, restartedAt: start.restartedAt }, ui, loadQueues());
  });
  const [collapsed] = useState<string[]>(() => saved?.collapsed ?? []);
  const firstBuild = useRef<string | null | undefined>(undefined);
  const [newBuild, setNewBuild] = useState(false);
  const sock = useRef<ReturnType<typeof createSocket> | null>(null);
  // Down for a while: the header dot alone says nothing (on a phone it is all there is), so after DOWN_NOTICE_MS a bar
  // says since when the server stopped answering and offers 다시 시도. `now` ticks only while disconnected.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (state.connected || state.disconnectedSince === null) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), DOWN_TICK_MS);
    return () => clearInterval(t);
  }, [state.connected, state.disconnectedSince]);
  const downSince = !state.connected && state.disconnectedSince !== null && now - state.disconnectedSince >= DOWN_NOTICE_MS ? state.disconnectedSince : null;
  const retryNow = () => { sock.current?.retry(); setNow(Date.now()); };
  const latest = useRef(state);
  latest.current = state;
  /** 고정됨 reorder requests: only the newest one's answer is applied. */
  const pinOrderSeq = useRef(0);
  const phone = useIsPhone();
  // R4 (2026-11-23): 721–1100px the session list is an overlay drawer over the chat, as on a phone (☰ opens it).
  const narrow = useIsNarrow();
  const overlay = phone || narrow;
  // MSG Hub: which mode the shell shows. 'msg' is the terminal (this app as before); the others overlay the body. The
  // rail is always there, so a 'hub' server pushes `hub_status` on this socket (the rail's dots are live in the terminal
  // too); an older server is polled only while a hub mode shows. The last mode is kept per browser.
  // `/?hub=<mode>` opens that mode (a link, a screenshot run); the address loses the parameter once read.
  const [hubMode, setHubModeState] = useState<HubModeKey>(() => {
    const sp = new URLSearchParams(window.location.search);
    // `?nx=/crime` alone (a NEXUS deep link whose `hub=` was already dropped, or a reload inside the mode) means NEXUS.
    const q = sp.get('hub') ?? (sp.has('nx') ? 'nexus' : null);
    const r = resolveHubMode(q);
    if (r) {
      writeHubMode(r.mode);
      // a retired entry (`?hub=lab`): its page is a view of the Trading room now, named in the hash
      if (r.hash && !window.location.hash) { try { history.replaceState(history.state, '', `${window.location.pathname}${window.location.search}${r.hash}`); } catch { /* address stays */ } }
      return r.mode;
    }
    return readHubMode();
  });
  const hubModeRef = useRef(hubMode);
  hubModeRef.current = hubMode;
  const hubMenuOpen = useRef(false);
  const setHubMode = useCallback((m: HubModeKey) => { const to = resolveHubMode(m)?.mode ?? m; if (!isModeVisible(to)) return; setHubModeState(to); writeHubMode(to); }, []);
  const [hubPush, setHubPush] = useState<HubPush | null>(null);
  const hubPushOn = has('hub');
  const hubShown = hubMode !== 'msg';
  // A desktop terminal wears the hub's bar and rail too (BRIEF 2026-11-09 §1), so it reads the status like any hub tab;
  // only once the socket says hello (signed in). A phone's terminal shows neither and still never asks for it.
  const hubFeed = useHubStatus((!phone && state.ready) || hubShown || hubPushOn, hubPush, hubPushOn);
  // 확인 필요: every open permission card and question, with its session's name from the index (not the panes, which
  // change on every delta and would re-render the hub with them)
  const hubWaits = useMemo<TerminalWait[]>(() => {
    const titles = new Map<string, string>();
    for (const p of state.projects) for (const x of p.sessions) titles.set(x.sessionId, x.title);
    for (const d of state.desktop) if (!titles.has(d.sessionId)) titles.set(d.sessionId, d.title);
    const of = (id: string | null) => (id ? titles.get(id) ?? null : null);
    return [
      ...state.pending.map((c) => ({ requestId: c.requestId, sessionId: c.sessionId, kind: 'permission' as const, title: of(c.sessionId) })),
      ...state.questions.map((c) => ({ requestId: c.requestId, sessionId: c.sessionId, kind: 'question' as const, title: of(c.sessionId) })),
    ];
  }, [state.pending, state.questions, state.projects, state.desktop]);
  // A hidden tab stops the pushes (the server stops probing for it); back in view, `on: true` brings a fresh status at once.
  // (`has` is read at the event: the feature list arrives with hello, which does not itself re-render.)
  useEffect(() => {
    const onVisibility = () => { if (has('hub')) sock.current?.send({ type: 'hub_watch', on: document.visibilityState !== 'hidden' }); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (!q.has('hub')) return;
    q.delete('hub');
    const search = q.toString();
    window.history.replaceState(null, '', window.location.pathname + (search ? `?${search}` : '') + window.location.hash);
  }, []);
  const [headSlot, setHeadSlot] = useState<HTMLDivElement | null>(null);
  const [stripRow, setStripRow] = useState<HTMLDivElement | null>(null);
  // R2 (2026-11-22): a phone with nothing kept opens on the full-screen session list; a tap slides the chat in.
  const [drawer, setDrawer] = useState(() => saved?.drawer ?? (phone && !saved));
  const [usageOpen, setUsageOpen] = useState<null | 'limits' | 'history'>(null);
  const usageRefreshPending = useRef(false);
  const refreshUsage = useCallback(() => {
    if (usageRefreshPending.current) return;
    usageRefreshPending.current = true;
    // The server publishes the refreshed snapshot over the existing usage websocket.
    void fetch('/api/usage?refresh=1').catch(() => {}).finally(() => { usageRefreshPending.current = false; });
  }, []);
  const [highlightsOpen, setHighlightsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** 설치 점검: opened by itself once per page when the server says the first-run wizard is still to be shown. */
  const [setupOpen, setSetupOpen] = useState(false);
  const setupAsked = useRef(false);
  /** Seats whose CLI login is missing (authLogin). `authEpoch` bumps after a login window exits 0 so the probe runs again. */
  const [reauth, setReauth] = useState<string[]>([]);
  const [authSeat, setAuthSeat] = useState<string | null>(null);
  const [authEpoch, setAuthEpoch] = useState(0);
  const [buildId, setBuildId] = useState<string | null>(null);
  const [prefs, setPref] = usePrefs();
  const themeRef = useRef(prefs.theme);
  themeRef.current = prefs.theme;
  // ⌘K palette actions (설정 열기 / 테마 전환) arrive as window events; ⌘, goes through the shortcut table.
  useEffect(() => {
    const open = () => setSettingsOpen(true);
    const cycle = () => setPref({ type: 'set', key: 'theme', value: nextTheme(themeRef.current) });
    window.addEventListener('deck:open-settings', open);
    window.addEventListener('deck:cycle-theme', cycle);
    return () => { window.removeEventListener('deck:open-settings', open); window.removeEventListener('deck:cycle-theme', cycle); };
  }, [setPref]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  /**
   * ⌘⇧Enter: the docked pane shown alone (the others stay mounted, hidden); not kept over a reload. It lapses once that
   * pane is gone, floated, the only docked one, or another docked pane becomes active (a card coming forward keeps it).
   */
  const [maxPane, setMaxPane] = useState<string | null>(null);
  const [sidebarHidden, setSidebarHidden] = useState(() => readLocal(HIDDEN_KEY) === '1');
  useEffect(() => { writeLocal(HIDDEN_KEY, sidebarHidden ? '1' : '0'); }, [sidebarHidden]);
  // Peek: with the sidebar hidden (desktop), resting the pointer on the window's left edge (or on ☰) slides it out over
  // the panes; leaving it slides it back. A rename field or an open menu inside keeps it out until that is done.
  const [peek, setPeek] = useState(false);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sidebarWrap = useRef<HTMLDivElement>(null);
  /** Closed by Esc / a click while the pointer still rests on it: no reopening until the pointer has left. */
  const peekLatch = useRef(false);
  // The sidebar belongs to the terminal: in a hub mode it sits inert under the overlay, so no ☰ and no hover peek there.
  const tucked = !overlay && sidebarHidden && !hubShown;
  // Hover only means something with a mouse / trackpad: a touch screen keeps ☰ / ⌘\ to show it.
  const peekable = tucked && finePointer() && window.matchMedia('(hover: hover)').matches;
  const clearPeekTimer = () => { if (peekTimer.current) { clearTimeout(peekTimer.current); peekTimer.current = null; } };
  const armPeek = (e: { buttons: number }) => {
    // A drag (text selection, pin reorder) passing the edge is no request to see the sidebar.
    if (peekLatch.current || e.buttons !== 0) return;
    clearPeekTimer();
    peekTimer.current = setTimeout(() => { peekTimer.current = null; setPeek(true); }, PEEK_OPEN_MS);
  };
  const unlatchPeek = () => { peekLatch.current = false; };
  /** Esc / a click inside: closes at once and latches until the pointer leaves. */
  const closePeek = () => {
    clearPeekTimer();
    if (peek) peekLatch.current = true;
    setPeek(false);
  };
  const leavePeek = () => {
    clearPeekTimer();
    const tryClose = () => {
      peekTimer.current = setTimeout(() => {
        const wrap = sidebarWrap.current;
        const focus = document.activeElement;
        const busy = !!wrap && (!!wrap.querySelector('.session-menu') || (!!focus && wrap.contains(focus) && focus.matches('input, textarea')));
        if (busy) tryClose(); else { peekTimer.current = null; setPeek(false); }
      }, PEEK_CLOSE_MS);
    };
    tryClose();
  };
  useEffect(() => { if (!peekable) { clearPeekTimer(); setPeek(false); peekLatch.current = false; } }, [peekable]);
  useEffect(() => clearPeekTimer, []);
  useEffect(() => {
    if (!peek) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      const wrap = sidebarWrap.current;
      if (e.target instanceof Element && e.target.matches('input, textarea') && wrap?.contains(e.target)) return;
      // A menu / modal / palette open (a row menu inside, or ⌘/ help opened over the peek): that Esc is its own.
      if (hasOpenPopup()) return;
      // Taken: the pane's side panel and its Esc (stop the running turn) must not fire with it (both skip a
      // defaultPrevented Esc; Pane's ESC_OWNERS lists the peek too).
      e.preventDefault();
      clearPeekTimer();
      peekLatch.current = true;
      setPeek(false);
    };
    // Capture: runs before the bubble-phase Esc handlers (side panel, dialogs), so one Esc closes only the topmost thing.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [peek]);
  // The latch's fallback: a pointer that left without a mouseleave (the sidebar slid out from under it) is noticed on its next move.
  useEffect(() => {
    if (!peekable) return;
    const onMove = (e: MouseEvent) => {
      if (!peekLatch.current) return;
      const t = e.target;
      if (t instanceof Element && (sidebarWrap.current?.contains(t) || t.closest('.sidebar-hotzone, .sidebar-toggle'))) return;
      peekLatch.current = false;
    };
    window.addEventListener('mousemove', onMove);
    return () => window.removeEventListener('mousemove', onMove);
  }, [peekable]);
  /** The empty pane's preselected project, by pane (the project it showed before ⌘N / a delete). */
  const [newChatCwd, setNewChatCwd] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState<{ s: SessionEntry; which?: string } | null>(null);
  /** 작업 폴더 바꾸기: the session whose folder picker is open. */
  const [cwdFor, setCwdFor] = useState<SessionEntry | null>(null);
  // 카드 배치 dialog: the saved layouts while it is open, and why the last save failed (null: closed).
  const [layouts, setLayouts] = useState<{ list: SavedLayout[]; error: string | null } | null>(null);
  // One undo toast at a time: 삭제 (restore from the trash) or 보관 (unarchive).
  const [undo, setUndo] = useState<{ kind: 'trash'; trashId: string; title: string; which?: string } | { kind: 'archive'; sessionId: string } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), undo.kind === 'archive' ? ARCHIVE_UNDO_MS : UNDO_MS);
    return () => clearTimeout(t);
  }, [undo]);
  // The reducer keeps one app-wide `error` slot (many writers: server errors, show_error, refused steers…). Each value
  // it takes moves into the toast stack and the slot is cleared at once, so errors stack instead of overwriting one
  // another, and the same text arriving twice is two toasts (a slot left set would not change, so no second one).
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeq = useRef(0);
  useEffect(() => {
    if (state.error === null) return;
    const text = state.error;
    setToasts((t) => [...t, { id: ++toastSeq.current, text, kind: 'error' }]);
    dispatch({ type: 'dismiss_error' });
  }, [state.error]);
  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const onShortcut = useRef<(id: ShortcutId) => void>(() => {});
  /** ⌘⌥1 … ⌘⌥9: focuses the nth split pane (left to right; on a phone the nth tab); false when there is none. */
  const focusPaneAt = useRef<(index: number, peek?: boolean) => boolean>(() => false);
  /** ⌘1 … ⌘9: set by the sidebar — opens the nth 고정됨 row it shows, as a click on it would; false when there is none. */
  const openPinned = useRef<(index: number, peek?: boolean) => boolean>(() => false);
  const lastSaved = useRef<string | null>(null);
  useEffect(() => { lastSaved.current = saveUi(snapshotUi(state, { collapsed, drawer }), lastSaved.current); }, [state.panes, state.activePaneId, collapsed, drawer]);
  // Queued messages: per tab (sessionStorage), so another tab of this browser never sends them.
  const lastQueues = useRef<string | null>(null);
  useEffect(() => {
    const queued = snapshotQueues(state);
    lastQueues.current = saveQueues(queued, lastQueues.current);
    const n = queued.queues.reduce((k, q) => k + q.queue.length, 0);
    if (lastQueues.current === null && n > 0) dispatch({ type: 'show_error', message: `대기 중인 메시지 ${n}개를 저장하지 못했습니다 — 새로고침하면 사라집니다: ${queued.queues.flatMap((q) => q.queue.map((i) => i.text || '첨부만')).join(' / ')}` });
  }, [state.panes, state.parked]);
  // Sent files per session (thumbnails after a transcript reload): re-saved only when some pane's sent files change.
  const sentSig = state.panes.map((p) => `${p.session?.sessionId ?? ''}:${p.items.filter((it) => it.kind === 'user' && it.attachments?.length).length}`).join('|');
  useEffect(() => { saveSent(latest.current.panes); }, [sentSig]);
  // A 대화 내용 검색 hit being opened: once its pane has loaded the transcript, scroll to the message containing it.
  const [scrollTo, setScrollTo] = useState<{ paneId: string; sessionId: string; snippet: string; match: string; until: number } | null>(null);

  // An unreachable or still-starting server (a phone that just woke up, no network yet; a restart) is retried, not left at 확인 중… for good.
  // After BOOT_NOTICE_FAILS misses the screen says so (the server is down, not the app hanging) and offers a reload.
  const [bootFails, setBootFails] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const retry = () => { if (!cancelled) { setBootFails((n) => n + 1); timer = setTimeout(check, 3000); } };
      // Only 401/403 mean logged out. A server still starting (503) or any other error is retried like no answer:
      // a restart must not drop a PWA with a valid cookie onto the token screen.
      fetch('/api/me').then((r) => {
        if (cancelled) return;
        if (r.ok) {
          void Promise.resolve().then(() => r.json()).then((b: { role?: string; tabs?: unknown; edition?: unknown } | null) => {
            if (cancelled) return;
            if (b?.edition !== undefined) { setEdition(parseEdition(b.edition)); if (!isModeVisible(hubModeRef.current)) setHubModeState('msg'); }
            if (b?.role === 'guest' && Array.isArray(b.tabs)) setGuestTabs(b.tabs.filter((t): t is string => typeof t === 'string'));
            setAuthed(true);
          }, () => { if (!cancelled) setAuthed(true); });
        } else if (r.status === 401 || r.status === 403) setAuthed(false);
        else retry();
      }, retry);
    };
    // A login address (`ai-msg login-url`: …/#token=…) logs in first; the token leaves the address bar either way.
    const token = readHashToken(window.location.hash);
    if (token) {
      const strip = () => window.history.replaceState(null, '', window.location.pathname + window.location.search);
      fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) })
        .then(strip, strip)
        .then(() => { if (!cancelled) check(); });
    } else check();
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);

  /** A build id from the server (a hello, or /api/build) against the first hello's: reload when nothing is at stake (true), else offer the pill. */
  const noticeBuild = (build: string | null, nextState: () => AppState): boolean => {
    // No baseline yet (the first hello came from a server without a build): the first id seen becomes it.
    if (!firstBuild.current) { if (build) firstBuild.current = build; return false; }
    if (!isNewBuild(firstBuild.current, build)) return false;
    const next = nextState();
    if (shouldAutoReload({ draftText: hasDraftText(), modalOpen: hasOpenModal(), state: next }) && claimReload(build!)) {
      // The save effect never runs before the reload: the queues as of now are stored first.
      lastQueues.current = saveQueues(snapshotQueues(next), lastQueues.current);
      location.reload();
      return true;
    }
    setNewBuild(true);
    return false;
  };
  // A UI-only rebuild sends no hello: ask when the page comes back to the front (an installed PWA has no reload button), and every few minutes while it stays there.
  useEffect(() => {
    if (!authed) return;
    let busy = false;
    const check = () => {
      if (busy || document.visibilityState !== 'visible') return;
      busy = true;
      void fetch('/api/build')
        .then((r) => (r.ok ? r.json() : null))
        .then((body: { build?: unknown } | null) => {
          if (typeof body?.build !== 'string') return;
          noticeBuild(body.build, () => latest.current);
        })
        .catch(() => undefined)
        .finally(() => { busy = false; });
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    const t = setInterval(check, BUILD_CHECK_MS);
    return () => { document.removeEventListener('visibilitychange', check); window.removeEventListener('pageshow', check); clearInterval(t); };
  }, [authed]);

  // The sidebar's times and new outside sessions: a throttled rescan on reconnect, on coming back into view, every 2 min,
  // and after a turn's result unless the server sends its index by itself (it does not while background work keeps the process open).
  const refreshIndex = useRef<IndexRefresh | null>(null);
  /** Keeps each shown session's turn events in order and asks for what a reconnect or a stalled socket missed (catchup.ts). */
  const catchup = useRef<Catchup | null>(null);
  refreshIndex.current = useIndexRefresh(!!authed, () => sock.current?.send({ type: 'refresh_index' }));
  useEffect(() => {
    if (!authed) return;
    const tracker = createCatchup({
      send: (m) => !!sock.current?.send(m),
      enabled: () => has('catchup'),
      shown: () => latest.current.panes.map((p) => p.session?.sessionId).filter((x): x is string => !!x),
      stalled: () => sock.current?.reconnect(),
    });
    catchup.current = tracker;
    sock.current = createSocket((msg) => {
      // a tab behind a flag the server does not (or no longer) turn on (확인 필요) is left for the terminal
      if (msg.type === 'hello') { setFeatures(msg.features); if (!isModeVisible(hubModeRef.current)) setHubModeState('msg'); }
      // MSG Hub: the rail asks for status pushes on every (re)connect; the pushes stay out of the reducer and the catch-up tracker.
      if (msg.type === 'hello' && has('hub')) sock.current?.send({ type: 'hub_watch', on: document.visibilityState !== 'hidden' });
      if (msg.type === 'hub_status') { setHubPush({ status: msg.status, at: Date.now() }); return; }
      if (msg.type === 'hello' && has('setup') && msg.setup?.needed && !setupAsked.current) { setupAsked.current = true; setSetupOpen(true); }
      // 총사령탑 켜기·끄기 changed what the server does (before the dispatch, so the render that follows sees it).
      if (msg.type === 'settings' && msg.features) { setFeatures(msg.features); if (!isModeVisible(hubModeRef.current)) setHubModeState('msg'); }
      // A repeat of an event already applied, one ahead of a gap (what is missing was just asked for), or a retry's same failure: not applied.
      if (!tracker.accept(msg)) return;
      dispatch(msg.type === 'history' ? { type: 'server', msg, sentFiles: loadSent(msg.sessionId) } : { type: 'server', msg });
      if (msg.type === 'turn_result') refreshIndex.current?.afterTurn();
      // ⚡ Usage credits ran out: the session's switch goes off here too (the turn's notice says so).
      if (msg.type === 'turn_result' && msg.fastOff && msg.sessionId) setFast(msg.sessionId, false);
      if (msg.type === 'index') refreshIndex.current?.indexSeen();
      // 복제 opened the copy in the focused pane: the phone drawer gets out of the way.
      if (msg.type === 'session_duplicate') setDrawer(false);
      // Reconnected: re-open every pane's session (once each) so this socket receives their turn events again (review I3, D6).
      if (msg.type === 'hello') {
        // A restarted server with a new UI build: reload when nothing is at stake, else offer the pill.
        const build = msg.build ?? null;
        setBuildId(build);
        if (noticeBuild(build, () => reducer(latest.current, { type: 'server', msg }))) return;
        refreshIndex.current?.request();
        // shown() reads latest.current, which the dispatch above updates only on the next render: apply the hello now so
        // a new session's id adopted from hello.running (7b) is among the sessions re-opened.
        latest.current = reducer(latest.current, { type: 'server', msg });
        // A 'catchup' server is asked only for what came after this device's last event (it sends the whole history if it cannot tell).
        tracker.hello();
        for (const p of latest.current.panes) {
          if (p.activeTurnId && msg.running.some((r) => r.turnId === p.activeTurnId)) sock.current?.send({ type: 'watch_turn', turnId: p.activeTurnId });
        }
      }
    }, (value) => { if (!value) tracker.cancel(); dispatch({ type: 'connected', value, at: Date.now() }); }, () => setAuthed(false));
    const onVis = () => { if (document.hidden) return; sock.current?.wake(); tracker.visible(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('online', onVis); tracker.cancel(); catchup.current = null; sock.current?.close(); };
  }, [authed]);

  // Only once this socket's hello is in: a send between onopen and hello would be requeued by that hello.
  useQueueRunner(state.panes, state.ready, dispatch, (m) => (sock.current ? sock.current.send(m) : false), state.defaultPermMode);
  // 시작하는 중… for START_STALL_MS on a socket that looks open: it is likely dead — a fresh one's hello requeues the send.
  useStartWatch(state.panes, state.connected, () => sock.current?.reconnect());
  useTouchTooltip();
  const focusedSession = state.panes.find((p) => p.id === state.activePaneId)?.session ?? null;
  // 확인할 세션 (needsYou.ts): the sidebar strip, ⌘⇧. and the tab title's "(N)" all read this one list.
  const attention = useMemo(
    () => needsYou({ waiting: [...state.pending, ...state.questions], unread: state.unread, projects: state.projects, desktop: state.desktop, activity: state.activity, focused: focusedSession?.sessionId ?? null }),
    [state.pending, state.questions, state.unread, state.projects, state.desktop, state.activity, focusedSession?.sessionId],
  );
  useTabTitle(state.activity.some((a) => a.running) || state.panes.some((p) => p.activeTurnId !== null), focusedSession?.title ?? null, attention.waiting);
  // Composer focus after opening a chat / 새 채팅 / a pane switch: run after the commit so the pane's textarea exists.
  // No pane id: whichever pane is active then (a new split's id is only known after the reducer).
  const [focusReq, setFocusReq] = useState<{ paneId: string | null; n: number } | null>(null);
  const requestFocus = (paneId: string | null = null) => setFocusReq((r) => ({ paneId, n: (r?.n ?? 0) + 1 }));
  // A folded card's composer is hidden: no focus for it.
  const folded = (paneId: string) => !!latest.current.panes.find((p) => p.id === paneId)?.floatCollapsed;
  useEffect(() => {
    if (!focusReq) return;
    const id = focusReq.paneId ?? latest.current.activePaneId;
    if (!folded(id)) focusComposer(id);
  }, [focusReq]);
  useEffect(() => { if (authed) requestFocus(); }, [authed]);
  // A file dropped outside the chat pane (sidebar, top bar) must never make the browser navigate to it.
  useEffect(() => {
    // The chat pane handles its own (preventDefault first), so only the rest gets the "no drop here" cursor.
    const guard = (e: DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'none';
    };
    window.addEventListener('dragover', guard);
    window.addEventListener('drop', guard);
    return () => { window.removeEventListener('dragover', guard); window.removeEventListener('drop', guard); };
  }, []);
  // PWA: a notification click opens deck at /?session=<id> or, with deck already open, posts the id here.
  const [openReq, setOpenReq] = useState<string | null>(() => new URLSearchParams(window.location.search).get('session'));
  const openById = useRef<(sessionId: string) => boolean>(() => false);
  const openTerminalRef = useRef<(cwd: string) => void>(() => {});
  const openTerminal = useCallback((cwd: string) => openTerminalRef.current(cwd), []);
  const openSessionRef = useRef<(id: string) => void>(() => {});
  const openSession = useCallback((id: string) => openSessionRef.current(id), []);
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const onMsg = (e: MessageEvent) => { const d = e.data as { type?: unknown; sessionId?: unknown } | null; if (d?.type === 'deck-open-session' && typeof d.sessionId === 'string') setOpenReq(d.sessionId); };
    sw.addEventListener('message', onMsg);
    return () => sw.removeEventListener('message', onMsg);
  }, []);
  const onSessionsLoaded = useCallback((projects: ProjectEntry[]) => dispatch({ type: 'sessions_loaded', projects }), []);
  /** ⌘K 세션: the server's title search over every session (the list here is the slim one). */
  const paletteFind = useCallback((q: string): Promise<PaletteSession[]> => findSessionsByTitle(q).then((list) => list.map((s) => ({ sessionId: s.sessionId, title: s.title, cwd: s.cwd, project: s.project, lastModified: s.lastModified, engine: engineOf(s), ...(s.archived ? { archived: true } : {}) }))), []);
  // A session not in the index yet (a new session's first turn) waits for the next index, at most OPEN_REQUEST_WAIT_MS.
  const openMiss = useRef<{ id: string; projects: AppState['projects']; timer: ReturnType<typeof setTimeout> } | null>(null);
  useEffect(() => {
    if (!openReq || !state.connected) return;
    const settle = (error: boolean) => {
      if (openMiss.current) clearTimeout(openMiss.current.timer);
      openMiss.current = null;
      setOpenReq(null);
      if (window.location.search) window.history.replaceState(null, '', '/');
      if (error) dispatch({ type: 'show_error', message: OPEN_REQUEST_MISSING });
    };
    if (openMiss.current && openMiss.current.id !== openReq) { clearTimeout(openMiss.current.timer); openMiss.current = null; }
    const step = openRequestStep({ found: openById.current(openReq), projects: state.projects, missedIn: openMiss.current?.projects ?? null });
    if (step === 'done') settle(false);
    else if (step === 'fail') settle(true);
    else if (step === 'miss') {
      openMiss.current = { id: openReq, projects: state.projects, timer: setTimeout(() => settle(true), OPEN_REQUEST_WAIT_MS) };
      // Older than the slim list (보관됨, 자동 실행): the server pages that one session in, and the next try finds it.
      if (state.listCounts) void fetchSessionPage({ id: openReq }).then((r) => onSessionsLoaded(r.projects), () => undefined);
    }
  }, [openReq, state.connected, state.projects]); // eslint-disable-line react-hooks/exhaustive-deps -- listCounts only gates the fetch

  useEffect(() => {
    if (!overlay || !drawer) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawer(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [overlay, drawer]);

  // ⇧Esc: caret to the active pane's composer (as in ChatGPT / claude.ai), even from another field or from a hardware
  // keyboard on a touch screen. Captured so the Pane/Sheet Esc handlers never see it; popups keep their own Esc.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.isComposing || e.keyCode === 229 || e.repeat || hasOpenPopup()) return;
      const ta = composerOf(latest.current.activePaneId);
      if (!ta) return;
      e.preventDefault();
      e.stopPropagation();
      if (document.activeElement !== ta) {
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Global shortcuts (⌘ on Mac, Ctrl elsewhere). While a dialog is open only ⌘K (toggle) and ⌘/ get through.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      // The attachment image editor owns the keyboard: no ⌘K / ⌘/ / settings / type-to-compose over it.
      if (document.querySelector('.img-editor')) return;
      // Mid-IME (a Hangul syllable still composing): blur first, so the composition commits into the draft it belongs to,
      // then switch on the next tick — switching at once would hand the composer the next draft with the syllable pending.
      const afterIme = (go: () => void) => {
        if (!(e.isComposing || e.keyCode === 229)) return void go();
        (document.activeElement as HTMLElement | null)?.blur?.();
        setTimeout(go, 0);
      };
      // ⌘1 … ⌘9 (⌃1 … ⌃9 too on a Mac — Safari keeps ⌘-digits for its menus): the nth 고정됨 row, also from the composer. The key is only taken when that row exists; a held key's
      // repeats are taken too (not reopened), or the browser would switch tabs on them.
      // MSG Hub: ⌘0 (Ctrl+0) is the tenth mode, only where the hub takes the digits (see below).
      if (e.code === 'Digit0' && isPinMod(e, MAC) && (hubMenuOpen.current || hubModeRef.current !== 'msg')) {
        if (hasOpenModal()) return;
        e.preventDefault();
        if (!e.repeat) setHubMode(modeAt(0)!);
        return;
      }
      const pin = matchPinShortcut(e, MAC);
      if (pin !== null) {
        if (hasOpenModal()) return;
        // MSG Hub: while the mode menu is open, or outside the terminal, ⌘n is the nth mode. In the terminal the key
        // keeps its pinned-row meaning (and the browser's when that row does not exist).
        if (hubMenuOpen.current || hubModeRef.current !== 'msg') {
          const m = modeAt(pin + 1);
          if (!m) return;
          e.preventDefault();
          if (!e.repeat) setHubMode(m);
          return;
        }
        if (!openPinned.current(pin, true)) return;
        e.preventDefault();
        if (!e.repeat) afterIme(() => openPinned.current(pin));
        return;
      }
      const typing = isTypingTarget(e.target);
      const paneAt = matchPaneShortcut(e, { mac: MAC, typing });
      if (paneAt !== null) {
        if (hasOpenModal() || !focusPaneAt.current(paneAt, true)) return;
        e.preventDefault();
        afterIme(() => focusPaneAt.current(paneAt));
        return;
      }
      const id = matchShortcut(e, { mac: MAC, typing });
      if (!id) {
        // Type-to-compose: the key lands in the focused pane's composer (focus moves before the key's default action).
        // An IME key only moves focus (and is swallowed) so the composition never garbles.
        const how = routeKey(e, routeContext(e.target));
        const ta = how && !folded(latest.current.activePaneId) ? composerOf(latest.current.activePaneId) : null;
        if (!ta) return;
        // Already in the composer (a key event retargeted elsewhere, as iPadOS does mid-IME): leave the key and the caret alone.
        if (document.activeElement !== ta) {
          if (how === 'focus') e.preventDefault();
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(ta.value.length, ta.value.length);
        }
        return;
      }
      if (hasOpenModal() && id !== 'palette' && id !== 'help' && id !== 'settings') return;
      // ⌘⇧G with fewer than two cards stays the browser's (find previous).
      if (id === 'arrange-cards' && latest.current.panes.filter((p) => p.float).length < 2) return;
      e.preventDefault();
      onShortcut.current(id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  const closeHelp = useCallback(() => setHelpOpen(false), []);
  const cancelDelete = useCallback(() => setConfirmDelete(null), []);
  // Stable: the sidebar publishes it into the avatar store, and a new function each render would notify every avatar.
  const setSessionIcon = useCallback((sessionId: string, icon: string | null) => {
    postSessionIcon(sessionId, icon).then((sessionIcons) => dispatch({ type: 'set_session_icons', sessionIcons }), (err: unknown) => dispatch({ type: 'show_error', message: err instanceof Error ? err.message : '아이콘 바꾸기 실패' }));
  }, []);

  useEffect(() => {
    if (!scrollTo) return;
    if (Date.now() > scrollTo.until) { setScrollTo(null); return; }
    const pane = state.panes.find((p) => p.id === scrollTo.paneId);
    if (pane?.session?.sessionId !== scrollTo.sessionId) { setScrollTo(null); return; }
    const root = document.querySelector(`[data-testid="pane-${scrollTo.paneId}"]`);
    // After the pane's own scroll-to-bottom (it runs in the same commit), hence the frame delay.
    const id = requestAnimationFrame(() => {
      const el = root && findHitElement(root, scrollTo.snippet, scrollTo.match);
      if (!el) return;
      el.scrollIntoView({ block: 'center' });
      el.classList.add('search-flash');
      setTimeout(() => el.classList.remove('search-flash'), 2000);
      el.dispatchEvent(new CustomEvent(FIND_EVENT, { bubbles: true, detail: scrollTo.match }));
      setScrollTo(null);
    });
    return () => cancelAnimationFrame(id);
  }, [scrollTo, state.panes]);

  useEffect(() => {
    if (state.restartedAt === null) return;
    const t = setTimeout(() => dispatch({ type: 'dismiss_restart' }), RESTARTED_CHIP_MS);
    return () => clearTimeout(t);
  }, [state.restartedAt]);
  useEffect(() => {
    try {
      if (state.serverStartedAt === null) sessionStorage.removeItem(SERVER_START_KEY);
      else sessionStorage.setItem(SERVER_START_KEY, JSON.stringify({ startedAt: state.serverStartedAt, restartedAt: state.restartedAt }));
    } catch { /* storage unavailable: a reload forgets it */ }
  }, [state.serverStartedAt, state.restartedAt]);
  // 다음 턴 미리보기 ('routePreview' servers): asked for the active pane's Claude session whenever it (or its account,
  // pin or model) changes and on each connect; the server answers again by itself after usage changes. Leaving Claude
  // withdraws the ask, so nothing more comes for it.
  const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0]!;
  const previewKey = routePreviewAsk(activePane);
  const previewAsked = useRef(false);
  useEffect(() => {
    if (!state.ready) { previewAsked.current = false; return; }
    if (!has('routePreview')) return;
    dispatch({ type: 'clear_route_preview' });
    if (previewKey) {
      sock.current?.send({ type: 'route_preview', sessionId: previewKey.sessionId, cwd: previewKey.cwd, ...(previewKey.model ? { model: previewKey.model } : {}) });
      previewAsked.current = true;
    } else if (previewAsked.current) {
      sock.current?.send({ type: 'route_preview', sessionId: null });
      previewAsked.current = false;
    }
  }, [state.ready, previewKey?.key]);

  const maxed = maxedPane(maxPane, state);
  useEffect(() => { if (maxPane && !maxed) setMaxPane(null); }, [maxPane, maxed]);
  const accounts = useMemo(() => uiAccounts(state.accounts), [state.accounts]);
  // A phone has tabs instead of a grid: a floating card means nothing there, so any float is parked (a tab at the end,
  // its box remembered) and the tabs are the panes in array order; a wide screen again floats the parked ones back.
  // (Hooks: before the early returns below.)
  const needPark = phone ? state.panes.some((p) => p.float) : state.panes.some((p) => p.parkedFloat);
  useEffect(() => {
    if (needPark) dispatch({ type: phone ? 'park_floats' : 'unpark_floats' });
  }, [phone, needPark]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const panesRef = useRef<HTMLDivElement>(null);
  // Screen-reader narration of the card work (drag, keyboard moves): one polite live region, written directly so a
  // drag's per-move updates never re-render the panes.
  const liveRef = useRef<HTMLDivElement>(null);
  const announce = (text: string) => {
    const el = liveRef.current;
    if (!el) return;
    // The same text twice must still be read: clear, then set again on the next frame.
    if (el.textContent !== text || typeof requestAnimationFrame !== 'function') { el.textContent = text; return; }
    el.textContent = '';
    requestAnimationFrame(() => { if (liveRef.current) liveRef.current.textContent = text; });
  };
  // Floating cards stay reachable when the body shrinks (window resized, sidebar unfolded, a save from a bigger
  // monitor): every card is clamped to the body whenever its size changes (a maximized one keeps filling it). Same
  // rect → the reducer returns the same state. Once the size has held still for SETTLE_MS, each card goes back to the
  // box the user gave it at that size before (`floatBySize`), if any. Only user moves record boxes: a slow window drag
  // through many sizes must not push the remembered ones out.
  const floatCount = state.panes.filter((p) => p.float).length;
  useEffect(() => {
    if (phone || !authed || floatCount === 0) return;
    const body = bodyRef.current;
    if (!body) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const settle = () => {
      timer = null;
      const bounds = { w: body.clientWidth, h: body.clientHeight };
      if (!bounds.w || !bounds.h) return;
      const at = sizeKey(bounds);
      for (const p of latest.current.panes) {
        if (!p.float || p.floatBefore) continue;
        const kept = p.floatBySize?.[at];
        if (kept) dispatch({ type: 'move_float', paneId: p.id, rect: clampFloat(kept, bounds) });
      }
    };
    const clamp = () => {
      const bounds = { w: body.clientWidth, h: body.clientHeight };
      if (!bounds.w || !bounds.h) return;
      for (const p of latest.current.panes) {
        if (!p.float) continue;
        if (p.floatBefore) { dispatch({ type: 'move_float', paneId: p.id, rect: clampFloat({ x: 0, y: 0, w: bounds.w, h: bounds.h }, bounds), keepMax: true }); continue; }
        const rect = clampFloat(p.float, bounds);
        if (rect.x !== p.float.x || rect.y !== p.float.y || rect.w !== p.float.w || rect.h !== p.float.h) dispatch({ type: 'move_float', paneId: p.id, rect });
      }
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(settle, SETTLE_MS);
    };
    clamp();
    const stop = () => { if (timer !== null) clearTimeout(timer); };
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', clamp); return () => { stop(); window.removeEventListener('resize', clamp); }; }
    const ro = new ResizeObserver(clamp);
    ro.observe(body);
    return () => { stop(); ro.disconnect(); };
  }, [phone, authed, floatCount]);
  // Phone tabs: hold (touch) or press-and-drag (mouse) a tab to put it elsewhere in the row.
  const tabs = useTabReorder(state.panes.length, (from, to) => { const id = state.panes[from]?.id; if (id) dispatch({ type: 'move_pane', paneId: id, to }); });
  // ⚡ 빠르게: the active pane's Claude session, as Chat offers it — not a new (id-less) one, not a read-only one (an
  // imported session whose folder is gone; the other read-only kinds are not Claude). Before the boot / login returns (a hook).
  const fastPane = (state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0])?.session;
  const fastEntry = fastPane?.sessionId ? state.projects.flatMap((p) => p.sessions).find((x) => x.sessionId === fastPane.sessionId) : undefined;
  const fastSession = fastPane?.sessionId && (fastPane.engine ?? 'claude') === 'claude' && !(fastEntry?.imported && fastEntry.cwdMissing) ? fastPane.sessionId : null;
  const fastOn = useFast(fastSession);
  const authReady = state.ready;
  useEffect(() => {
    if (!authReady || !has('authLogin')) { setReauth([]); return; }
    let live = true;
    getSetup().then((s) => { if (live) setReauth(reauthSeats(s)); }, () => { if (live) setReauth([]); });
    return () => { live = false; };
  }, [authReady, authEpoch]);
  if (guestTabs) return <GuestShell tabs={guestTabs} />;
  if (authed === null) {
    if (bootFails < BOOT_NOTICE_FAILS) return <div className="center">확인 중…</div>;
    return (
      <div className="center boot-wait" role="status">
        <div>서버 응답 없음 — 3초마다 다시 시도합니다</div>
        <div className="boot-wait-hint">MSG 서버가 꺼져 있거나 Tailscale 연결이 끊겼을 수 있습니다. 연결되면 자동으로 들어갑니다.</div>
        <button type="button" className="cb-btn solid boot-retry" onClick={() => location.reload()}>지금 다시 연결</button>
      </div>
    );
  }
  // A guest token logs in through the same screen: /api/me says which shell to show.
  const afterLogin = () => {
    void fetch('/api/me').then((r) => r.json()).then((b: { role?: string; tabs?: unknown } | null) => {
      if (b?.role === 'guest' && Array.isArray(b.tabs)) setGuestTabs(b.tabs.filter((t): t is string => typeof t === 'string'));
      setAuthed(true);
    }, () => setAuthed(true));
  };
  if (!authed) return <Login onLoggedIn={afterLogin} />;

  // No socket yet counts as not connected; otherwise the socket's own answer (`false` = not connected).
  // 간결 모드: every send carries `concise` so the server appends the results-first style note (Claude turns).
  const send = (m: ClientMessage) => (sock.current ? sock.current.send(withConcise(m, prefs.conciseMode)) : false);
  /**
   * Pane-changing actions (open / close): the server's per-socket view set must shrink too, so every session
   * no pane views after the action gets a close_session (T9 prerequisite b; duplicate-session panes keep it).
   */
  const apply = (action: Action) => {
    const prev = latest.current;
    const next = reducer(prev, action);
    latest.current = next;
    dispatch(action);
    for (const sessionId of sessionsToClose(prev, next)) { catchup.current?.forget(sessionId); send({ type: 'close_session', sessionId }); }
  };
  const active = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0]!;
  // The grid shows the docked panes; the floating ones are cards over the body. A phone has tabs instead: a floating
  // card means nothing there, so any float lands (as a tab at the end) and the tabs are the panes in array order.
  const docked = dockedPanes(state.panes);
  const floats = state.panes.filter((p) => p.float);
  // Splitter drag: the grid is restyled directly while the pointer moves (no re-render of every pane per frame);
  // the weights reach the state on release, a cancelled drag puts the columns back.
  const startPaneResize = (e: ReactPointerEvent<HTMLDivElement>, leftId: string, rightId: string) => {
    const el = e.currentTarget;
    const grid = el.parentElement;
    const left = el.previousElementSibling?.getBoundingClientRect();
    const right = el.nextElementSibling?.getBoundingClientRect();
    if (!grid || !left || !right) return;
    e.preventDefault();
    el.setPointerCapture?.(e.pointerId);
    const panes = dockedPanes(latest.current.panes);
    const sizes = panes.map((p) => paneSize(p.size));
    const i = panes.findIndex((p) => p.id === leftId);
    if (i < 0 || panes[i + 1]?.id !== rightId) return;
    const startX = e.clientX;
    const before = grid.style.gridTemplateColumns;
    let pair: [number, number] | null = null;
    const move = (ev: PointerEvent) => {
      pair = resizePair([sizes[i]!, sizes[i + 1]!], [left.width, right.width], ev.clientX - startX);
      grid.style.gridTemplateColumns = paneColumns(sizes.map((s, j) => (j === i ? pair![0] : j === i + 1 ? pair![1] : s)));
    };
    const end = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      if (ev.type === 'pointercancel' || !pair) { grid.style.gridTemplateColumns = before; return; }
      dispatch({ type: 'resize_panes', sizes: { [leftId]: pair[0], [rightId]: pair[1] } });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  /**
   * The ⋮⋮ grip: a docked pane dragged along the top edge of the split view (the rail) changes places with its
   * neighbours; dragged below it, it comes off as a floating card. A floating card dragged anywhere moves; dropped
   * on the rail it goes back into the grid at that slot. The DOM is moved while the pointer moves (ghost, marker,
   * the card itself); the state changes once, on release. Escape (or a cancelled pointer) puts everything back.
   */
  /** 자석 guides while a card is dragged or resized: the lines it snapped to, drawn in the cards' layer (none: removed). */
  const snapGuides = (layer: Element | null) => {
    const lines: HTMLDivElement[] = [];
    return (g: { x: number | null; y: number | null } | null) => {
      while (lines.length) lines.pop()!.remove();
      if (!layer || !g) return;
      for (const [dir, at] of [['v', g.x], ['h', g.y]] as const) {
        if (at === null) continue;
        const line = document.createElement('div');
        line.className = `snap-line ${dir}`;
        line.style[dir === 'v' ? 'left' : 'top'] = `${at}px`;
        layer.append(line);
        lines.push(line);
      }
    };
  };
  /** The other cards' boxes, for snapping `paneId`'s card to them. */
  const otherCards = (paneId: string) => latest.current.panes.filter((p) => p.id !== paneId).flatMap((p) => shownBox(p) ?? []);
  const startPaneDrag = (e: ReactPointerEvent<HTMLButtonElement>, paneId: string) => {
    const body = bodyRef.current;
    const grid = panesRef.current;
    const section = e.currentTarget.closest<HTMLElement>('.pane');
    const pane = latest.current.panes.find((p) => p.id === paneId);
    if (phone || e.button !== 0 || !body || !grid || !section || !pane) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture?.(e.pointerId);
    const touch = e.pointerType !== 'mouse';
    const slop = touch ? 8 : 4;
    const startX = e.clientX;
    const startY = e.clientY;
    const bodyRect = body.getBoundingClientRect();
    const bounds = { w: bodyRect.width, h: bodyRect.height };
    const card = pane.float ? section.closest<HTMLElement>('.float-card') : null;
    const source = (card ?? section).getBoundingClientRect();
    const docked = dockedPanes(latest.current.panes);
    const from = docked.findIndex((p) => p.id === paneId);
    // The docked panes' boxes are measured on every move: the grid may scroll under the pointer (many panes).
    let dockedRects: DOMRect[] = [];
    let mids: number[] = [];
    let otherRects: DOMRect[] = [];
    const measure = () => {
      dockedRects = docked.map((p) => grid.querySelector<HTMLElement>(`.pane[data-pane="${p.id}"]`)?.getBoundingClientRect() ?? new DOMRect());
      mids = dockedRects.map((r) => r.left + r.width / 2);
      otherRects = dockedRects.filter((_, i) => i !== from);
    };
    const canFloat = !!pane.float || docked.length > 1;
    const cardStyle = card ? { left: card.style.left, top: card.style.top } : null;
    const guides = snapGuides(card ? body.querySelector('.floats') : null);
    const others = otherCards(paneId);
    let active = false;
    let done = false;
    let ghost: HTMLDivElement | null = null;
    let marker: HTMLDivElement | null = null;
    let lastEv: PointerEvent | null = null;
    let raf: number | null = null;
    let result: { kind: 'reorder'; to: number } | { kind: 'dock'; to: number } | { kind: 'float'; rect: FloatRect } | { kind: 'move'; rect: FloatRect } | null = null;
    // What the drop would do, said once per change (not per move).
    let said = '';
    const say = (text: string) => { if (text !== said) { said = text; announce(text); } };
    const blocked = (text: string, local: { x: number; y: number }) => {
      result = null;
      ghost!.classList.add('chip', 'blocked');
      ghost!.textContent = text;
      Object.assign(ghost!.style, { left: `${local.x + 12}px`, top: `${local.y + 12}px` });
      say(text);
    };
    // On the rail near either end of a grid that overflows, the grid scrolls on its own so far-off slots can be reached.
    const autoScroll = () => {
      if (raf !== null || typeof requestAnimationFrame !== 'function') return;
      const step = () => {
        raf = null;
        if (!active || !lastEv) return;
        const gr = grid.getBoundingClientRect();
        const room = grid.scrollWidth - grid.clientWidth;
        const rail = onRail({ x: lastEv.clientX, y: lastEv.clientY }, gr);
        const dir = !rail || room <= 0 ? 0 : lastEv.clientX < gr.left + EDGE_PX ? -1 : lastEv.clientX > gr.right - EDGE_PX ? 1 : 0;
        if (dir === 0 || (dir < 0 && grid.scrollLeft <= 0) || (dir > 0 && grid.scrollLeft >= room)) return;
        grid.scrollLeft += dir * SCROLL_STEP;
        move(lastEv);
      };
      raf = requestAnimationFrame(step);
    };
    const begin = () => {
      active = true;
      document.body.classList.add('pane-dragging');
      section.classList.add('pane-drag-source');
      ghost = document.createElement('div');
      ghost.className = 'pane-ghost';
      ghost.textContent = pane.session?.title ?? '새 세션';
      marker = document.createElement('div');
      marker.className = 'pane-drop-marker';
      body.append(ghost, marker);
      say(pane.float ? '카드 끌기 시작 — 위 가장자리에 놓으면 패널에 붙입니다, Esc 로 취소' : '패널 끌기 시작 — 위 가장자리에서는 순서 바꾸기, 아래로 끌면 카드로 떼기, Esc 로 취소');
    };
    const showMarker = (clientX: number) => {
      const gr = grid.getBoundingClientRect();
      Object.assign(marker!.style, { display: '', left: `${Math.round(clientX - bodyRect.left) - 1}px`, top: `${gr.top - bodyRect.top}px`, height: `${gr.height}px` });
    };
    const move = (ev: PointerEvent) => {
      // The button came up without a pointerup reaching us (⌘-Tab mid-drag, a popup): nothing is dropped.
      if (ev.buttons === 0) { end({ type: 'cancel' }); return; }
      if (!active) {
        if (Math.abs(ev.clientX - startX) <= slop && Math.abs(ev.clientY - startY) <= slop) return;
        begin();
      }
      lastEv = ev;
      measure();
      const gr = grid.getBoundingClientRect();
      const rail = onRail({ x: ev.clientX, y: ev.clientY }, gr);
      const local = { x: ev.clientX - bodyRect.left, y: ev.clientY - bodyRect.top };
      const inBody = local.x >= 0 && local.y >= 0 && local.x <= bounds.w && local.y <= bounds.h;
      marker!.style.display = 'none';
      ghost!.className = 'pane-ghost';
      ghost!.style.cssText = '';
      if (card) card.classList.toggle('drag-move', !rail);
      guides(null);
      if (rail) autoScroll();
      if (!pane.float && rail) {
        // Reorder among the docked panes.
        const to = reorderSlot(mids, from, ev.clientX);
        result = { kind: 'reorder', to };
        if (to !== from) showMarker(slotX(otherRects, to));
        ghost!.classList.add('chip');
        Object.assign(ghost!.style, { left: `${local.x + 12}px`, top: `${local.y + 12}px` });
        say(to === from ? '원래 자리' : `${to + 1}번째 자리로`);
      } else if (!pane.float) {
        // Off the rail: the pane as a card — but not above the rail (the top bar) or outside the body (sidebar), where
        // a slip of the hand would otherwise pull the pane out.
        if (!canFloat) { blocked('마지막 패널은 떼어낼 수 없어요', local); return; }
        if (!inBody || ev.clientY < gr.top) { blocked('여기에는 놓을 수 없어요', local); return; }
        ghost!.textContent = pane.session?.title ?? '새 세션';
        const rect = floatRectAt(local, { w: source.width, h: source.height }, bounds);
        result = { kind: 'float', rect };
        ghost!.classList.add('card');
        Object.assign(ghost!.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
        say('카드로 떼기');
      } else if (rail) {
        // A card back onto the rail.
        const to = dockSlot(mids, ev.clientX);
        result = { kind: 'dock', to };
        showMarker(slotX(dockedRects, to));
        ghost!.classList.add('chip');
        Object.assign(ghost!.style, { left: `${local.x + 12}px`, top: `${local.y + 12}px` });
        say(`${to + 1}번째 자리에 붙이기`);
      } else {
        // A card moved.
        ghost!.style.display = 'none';
        let rect = clampFloat({ ...pane.float, x: pane.float.x + (ev.clientX - startX), y: pane.float.y + (ev.clientY - startY) }, bounds);
        // 자석: an edge within SNAP_PX of another card's or the body's edge lands on it (Alt held: free).
        if (!ev.altKey) { const snap = snapFloat(rect, others, bounds, { collapsed: !!pane.floatCollapsed }); rect = snap.rect; guides(snap); }
        result = { kind: 'move', rect };
        if (card) Object.assign(card.style, { left: `${rect.x}px`, top: `${rect.y}px` });
        say('카드 이동');
      }
    };
    const end = (ev: PointerEvent | { type: 'cancel' }) => {
      if (done) return;
      done = true;
      if (raf !== null) cancelAnimationFrame(raf);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      el.removeEventListener('lostpointercapture', onLost);
      window.removeEventListener('keydown', onKey, true);
      document.body.classList.remove('pane-dragging');
      section.classList.remove('pane-drag-source');
      card?.classList.remove('drag-move');
      guides(null);
      ghost?.remove();
      marker?.remove();
      if (!active) return;
      const drop = ev.type === 'pointerup' ? result : null;
      if (!drop) { if (card && cardStyle) Object.assign(card.style, cardStyle); say('끌기 취소'); return; }
      if (drop.kind === 'reorder') { if (drop.to !== from) dispatch({ type: 'move_pane', paneId, to: drop.to }); say(drop.to === from ? '제자리' : `${drop.to + 1}번째 자리로 옮겼습니다`); }
      else if (drop.kind === 'dock') { dispatch({ type: 'dock_pane', paneId, to: drop.to }); say(`${drop.to + 1}번째 자리에 붙였습니다`); }
      else if (drop.kind === 'float') { dispatch({ type: 'float_pane', paneId, rect: drop.rect, at: sizeKey(bodyBounds()) }); say('카드로 뗐습니다'); }
      else { dispatch({ type: 'move_float', paneId, rect: drop.rect, at: sizeKey(bodyBounds()) }); say('카드를 옮겼습니다'); }
      requestFocus(paneId);
    };
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape' && active) { ev.preventDefault(); ev.stopPropagation(); end({ type: 'cancel' }); } };
    // Capture taken away (the element re-rendered, the browser gave up on the pointer): nothing is left half-dragged.
    const onLost = () => end({ type: 'cancel' });
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', onLost);
    window.addEventListener('keydown', onKey, true);
  };
  /** ⋯ 떠 있는 카드로 떼기 / Enter on the grip: the pane as a card, staggered from the top-left so cards do not pile up. */
  const floatPane = (paneId: string) => {
    const body = bodyRef.current;
    const bounds = { w: body?.clientWidth ?? 1200, h: body?.clientHeight ?? 600 };
    const n = latest.current.panes.filter((p) => p.float).length;
    dispatch({ type: 'float_pane', paneId, rect: floatRectAt({ x: 80 + 24 * n, y: 40 + 24 * n }, { w: 480, h: bounds.h }, bounds), at: sizeKey(bounds) });
    requestFocus(paneId);
    announce('카드로 뗐습니다');
  };
  const dockPane = (paneId: string) => {
    dispatch({ type: 'dock_pane', paneId });
    requestFocus(paneId);
    announce('패널에 붙였습니다');
  };
  /** ⋯ 떠 있는 카드 정렬: every card dealt into a grid over the body, in array order. */
  const arrangeCards = () => {
    const body = bodyRef.current;
    const bounds = { w: body?.clientWidth ?? 1200, h: body?.clientHeight ?? 600 };
    const cards = latest.current.panes.filter((p) => p.float);
    const rects = arrangeFloats(cards.length, bounds);
    cards.forEach((p, i) => dispatch({ type: 'move_float', paneId: p.id, rect: rects[i]!, at: sizeKey(bounds) }));
    announce(`카드 ${cards.length}장을 정렬했습니다`);
  };
  const bodyBounds = () => { const body = bodyRef.current; return { w: body?.clientWidth ?? 1200, h: body?.clientHeight ?? 600 }; };
  /** Double-click on a card's header / ⋯ 카드 최대화: the card fills the body, or goes back to its box from before. */
  const toggleMaxCard = (paneId: string) => {
    const pane = latest.current.panes.find((p) => p.id === paneId);
    if (!pane?.float) return;
    const bounds = bodyBounds();
    // A card already filling the body (and not via maximize) has nothing to toggle: say so instead of claiming a change.
    const full = !pane.floatBefore && pane.float.x === 0 && pane.float.y === 0 && pane.float.w === bounds.w && pane.float.h === bounds.h;
    if (full && !pane.floatCollapsed) { announce('카드가 이미 화면을 채우고 있습니다'); return; }
    dispatch({ type: 'toggle_max_float', paneId, bounds, at: sizeKey(bounds) });
    announce(full ? '카드를 펼쳤습니다' : pane.floatBefore ? '카드를 원래 크기로 되돌렸습니다' : '카드를 최대화했습니다');
  };
  /** – / ▭ on a card's head, ⋯ 카드 접기/펼치기, double-click on a folded head: the card down to its head and back. */
  const toggleCollapseCard = (paneId: string) => {
    const pane = latest.current.panes.find((p) => p.id === paneId);
    if (!pane?.float) return;
    dispatch({ type: 'toggle_collapse_float', paneId });
    announce(pane.floatCollapsed ? '카드를 펼쳤습니다' : '카드를 접었습니다');
  };
  const saveCurrentLayout = (name: string): boolean => {
    const list = saveLayout(name, snapshotUi(latest.current, { collapsed: [], drawer: false }).panes);
    if (!list) {
      const error = '저장하지 못했습니다(저장 공간 부족)';
      setLayouts((l) => (l ? { ...l, error } : l));
      announce(error);
      return false;
    }
    setLayouts({ list, error: null });
    announce(`배치 "${name}" 을 저장했습니다`);
    return true;
  };
  /** A saved layout replaces every pane, as a reload would build them; the sessions in it are opened again. */
  const loadLayout = (layout: SavedLayout) => {
    const firstId = Math.max(...latest.current.panes.map((p) => Number(p.id.slice(1)) || 0)) + 1;
    const built = layoutPanes(layout.panes, firstId);
    if (!built) return;
    // Saved on a bigger screen: every box pulled into the body as it is now (a phone parks them; unparking clamps).
    const bounds = bodyBounds();
    const panes = phone ? built : built.map((p) => ({ ...p, ...(p.float ? { float: clampFloat(p.float, bounds) } : {}), ...(p.parkedFloat ? { parkedFloat: clampFloat(p.parkedFloat, bounds) } : {}) }));
    apply({ type: 'load_layout', panes });
    for (const p of panes) {
      const id = p.session?.sessionId;
      if (id) { catchup.current?.forget(id); send({ type: 'open_session', sessionId: id }); }
    }
    setLayouts(null);
    requestFocus(panes[0]!.id);
    announce(`배치 "${layout.name}" 을 불러왔습니다`);
  };
  /** Arrow keys as a (dx, dy) step: 24px, 96 with Shift; null for any other key. */
  const arrowStep = (e: ReactKeyboardEvent): { dx: number; dy: number } | null => {
    const d = e.shiftKey ? 96 : 24;
    const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0;
    const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0;
    return dx || dy ? { dx, dy } : null;
  };
  /** The ⋮⋮ grip from the keyboard: ←→ reorder a docked pane (←→↑↓ move a card by 24px, 96 with Shift); Enter/Space floats or docks. */
  const gripKey = (e: ReactKeyboardEvent<HTMLButtonElement>, paneId: string) => {
    const pane = latest.current.panes.find((p) => p.id === paneId);
    if (!pane || e.altKey || e.metaKey || e.ctrlKey) return;
    const act = e.key === 'Enter' || e.key === ' ';
    if (pane.float) {
      const step = arrowStep(e);
      if (step) {
        e.preventDefault();
        const bounds = bodyBounds();
        const rect = clampFloat({ ...pane.float, x: pane.float.x + step.dx, y: pane.float.y + step.dy }, bounds);
        dispatch({ type: 'move_float', paneId, rect, at: sizeKey(bounds) });
        announce(`카드 위치 ${rect.x}, ${rect.y}`);
      } else if (act) { e.preventDefault(); dockPane(paneId); }
      return;
    }
    const docked = dockedPanes(latest.current.panes);
    const i = docked.findIndex((p) => p.id === paneId);
    if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); dispatch({ type: 'move_pane', paneId, to: i - 1 }); announce(`${i}번째 자리로 옮겼습니다`); }
    else if (e.key === 'ArrowRight' && i >= 0 && i < docked.length - 1) { e.preventDefault(); dispatch({ type: 'move_pane', paneId, to: i + 1 }); announce(`${i + 2}번째 자리로 옮겼습니다`); }
    else if (act && docked.length > 1) { e.preventDefault(); floatPane(paneId); }
  };
  /** The ◢ corner from the keyboard: ←→ width, ↑↓ height (24px, 96 with Shift), never below the minimum. */
  const resizeKey = (e: ReactKeyboardEvent<HTMLDivElement>, paneId: string) => {
    const pane = latest.current.panes.find((p) => p.id === paneId);
    const step = pane?.float ? arrowStep(e) : null;
    if (!pane?.float || !step || e.altKey || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    const bounds = bodyBounds();
    const rect = clampFloat({ ...pane.float, w: Math.max(FLOAT_MIN_W, pane.float.w + step.dx), h: Math.max(FLOAT_MIN_H, pane.float.h + step.dy) }, bounds);
    dispatch({ type: 'move_float', paneId, rect, at: sizeKey(bounds) });
    announce(`카드 크기 ${rect.w} × ${rect.h}`);
  };
  /** The ◢ corner of a floating card: its size follows the pointer; the state gets the final box. */
  const startFloatResize = (e: ReactPointerEvent<HTMLDivElement>, paneId: string) => {
    const body = bodyRef.current;
    const card = e.currentTarget.closest<HTMLElement>('.float-card');
    const pane = latest.current.panes.find((p) => p.id === paneId);
    if (e.button !== 0 || !body || !card || !pane?.float) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture?.(e.pointerId);
    const startX = e.clientX;
    const startY = e.clientY;
    const start = pane.float;
    const bounds = { w: body.clientWidth, h: body.clientHeight };
    const guides = snapGuides(body.querySelector('.floats'));
    const others = otherCards(paneId);
    let rect: FloatRect | null = null;
    const move = (ev: PointerEvent) => {
      rect = clampFloat({ ...start, w: Math.max(FLOAT_MIN_W, start.w + (ev.clientX - startX)), h: Math.max(FLOAT_MIN_H, start.h + (ev.clientY - startY)) }, bounds);
      if (ev.altKey) guides(null);
      else { const snap = snapFloat(rect, others, bounds, { resize: true }); rect = snap.rect; guides(snap); }
      Object.assign(card.style, { width: `${rect.w}px`, height: `${rect.h}px` });
    };
    const end = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      guides(null);
      if (ev.type === 'pointercancel' || !rect) { Object.assign(card.style, { width: `${start.w}px`, height: `${start.h}px` }); return; }
      dispatch({ type: 'move_float', paneId, rect, at: sizeKey(bounds) });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  const openIn = (paneId: string, sessionId: string | null, cwd: string, title: string) => {
    apply({ type: 'open', sessionId, cwd, title, paneId });
    if (sessionId) { catchup.current?.forget(sessionId); send({ type: 'open_session', sessionId }); }
    setDrawer(false); closePeek();
    requestFocus(paneId);
  };
  openById.current = (sessionId) => {
    const pane = state.panes.find((p) => p.session?.sessionId === sessionId);
    if (pane) { dispatch({ type: 'focus_pane', paneId: pane.id }); requestFocus(pane.id); return true; }
    const hit = findSession(state.projects, state.desktop, sessionId);
    if (!hit) return false;
    openIn(active.id, sessionId, hit.cwd, hit.title);
    return true;
  };
  const showError = (fallback: string) => (err: unknown) => dispatch({ type: 'show_error', message: err instanceof Error ? err.message : fallback });
  /**
   * 허브 바로가기: a mode card's or a run's folder in the terminal — its latest session when the folder has one, else the
   * new-chat screen with that folder picked. Read through a ref so the memoized hub keeps one stable callback.
   */
  openTerminalRef.current = (cwd: string) => {
    const dir = cwd.replace(/\/+$/, '');
    const latest = state.projects.filter((p) => p.cwd === dir).flatMap((p) => p.sessions).sort((a, b) => b.lastModified - a.lastModified)[0];
    setHubMode('msg');
    if (latest) { if (!openById.current(latest.sessionId)) openIn(active.id, latest.sessionId, dir, latest.title); return; }
    setNewChatCwd((m) => ({ ...m, [active.id]: dir }));
    if (active.session) apply({ type: 'clear_pane', paneId: active.id });
    dispatch({ type: 'focus_pane', paneId: active.id });
    requestFocus(active.id);
  };
  openSessionRef.current = (id: string) => { setHubMode('msg'); setOpenReq(id); };
  const recent = recentSessions(state.projects);
  /** ⌘N / 새 대화: the focused pane goes back to the new-chat screen, its project preselected. */
  const newChat = (paneId = active.id) => {
    const pane = state.panes.find((p) => p.id === paneId);
    const cwd = pane?.session?.cwd;
    if (cwd) setNewChatCwd((m) => ({ ...m, [paneId]: cwd }));
    if (pane?.session) apply({ type: 'clear_pane', paneId });
    dispatch({ type: 'focus_pane', paneId });
    setDrawer(false); closePeek();
    requestFocus(paneId);
  };
  const startChat = (paneId: string, cwd: string, name: string, text: string, attachments: UploadedAttachment[] = []) => {
    openIn(paneId, null, cwd, `${name} · 새 세션`);
    const pane = latest.current.panes.find((p) => p.id === paneId);
    // Same first-turn defaults as the composer of a new session: pane model/engine/sandbox, 새 세션 기본 권한.
    if (text && pane) sendFromPane(pane, text, attachments, dispatch, send, latest.current.defaultPermMode);
  };
  /** The start box's ⌘Enter: a new split pane (with the start pane's engine / sandbox / model), the chat started there. */
  const startChatSplit = (fromId: string, cwd: string, name: string, text: string, attachments: UploadedAttachment[]) => {
    const from = latest.current.panes.find((p) => p.id === fromId);
    const before = latest.current.panes.length;
    apply({ type: 'add_pane' });
    // No room for another pane: started where it was asked.
    if (latest.current.panes.length === before) { startChat(fromId, cwd, name, text, attachments); return; }
    const id = latest.current.activePaneId;
    if (from) {
      apply({ type: 'set_engine', engine: from.engine, paneId: id });
      apply({ type: 'set_sandbox', sandbox: from.sandbox, paneId: id });
      apply({ type: 'set_model', model: from.model, picked: from.modelPicked, paneId: id });
    }
    startChat(id, cwd, name, text, attachments);
  };
  const openHit = (h: SearchHit) => {
    if (active.session?.sessionId !== h.sessionId) openIn(active.id, h.sessionId, h.cwd, h.title);
    else { setDrawer(false); closePeek(); }
    setScrollTo({ paneId: active.id, sessionId: h.sessionId, snippet: h.snippet, match: h.snippet.slice(h.matchStart, h.matchStart + h.matchLength), until: Date.now() + 15_000 });
  };
  const stepSession = (dir: -1 | 1) => {
    if (!recent.length) return;
    const i = recent.findIndex((s) => s.sessionId === active.session?.sessionId);
    const next = recent[i < 0 ? 0 : Math.min(Math.max(i + dir, 0), recent.length - 1)]!;
    if (next.sessionId !== active.session?.sessionId) openIn(active.id, next.sessionId, next.cwd, next.title);
  };
  const toggleSidebar = () => { if (overlay) setDrawer((d) => !d); else setSidebarHidden((h) => !h); };
  /** + 분할 / ⌘⇧O: another pane (a phone shows it as another tab). No ceiling the user meets: the grid scrolls sideways. */
  const addPane = () => { dispatch({ type: 'add_pane' }); requestFocus(); };
  /**
   * ⋯ 분할 보기로 열기: a new pane, then the session in it — even one another pane already shows (the same session in two
   * panes is allowed). `apply` moves latest.current on at once, so the new pane's id is read from there.
   * This rests on add_pane's id being deterministic (`p${max+1}`): the reducer run again by React makes the same id.
   */
  const openSplit = (sessionId: string, cwd: string, title: string) => {
    apply({ type: 'add_pane' });
    openIn(latest.current.activePaneId, sessionId, cwd, title);
  };
  /** ⌘⌥[ / ⌘⌥]: the pane to the left / right (on a phone: the previous / next tab) becomes active, wrapping. */
  const stepPane = (dir: -1 | 1) => {
    const panes = state.panes;
    if (panes.length < 2) return;
    const i = panes.findIndex((p) => p.id === active.id);
    const next = panes[(i + dir + panes.length) % panes.length]!;
    dispatch({ type: 'focus_pane', paneId: next.id });
    requestFocus(next.id);
  };
  /** ⌘⇧X: the active pane closes as its ✕ would (a running turn keeps running, as with ✕); the last pane stays. */
  const closeActivePane = () => {
    if (state.panes.length < 2) return;
    apply({ type: 'close_pane', paneId: active.id });
    requestFocus();
  };
  focusPaneAt.current = (index, peek) => {
    const target = (phone ? state.panes : docked)[index];
    if (!target) return false;
    if (peek) return true;
    dispatch({ type: 'focus_pane', paneId: target.id });
    requestFocus(target.id);
    return true;
  };
  /** A docked pane shown alone / with the rest (⌘⇧Enter, 창 › 패널 최대화). */
  const toggleMaxDocked = (paneId: string) => {
    if (docked.length < 2) return;
    const on = maxed !== paneId;
    setMaxPane(on ? paneId : null);
    announce(on ? '패널을 최대화했습니다' : '패널 배치를 되돌렸습니다');
    requestFocus(paneId);
  };
  /** ⌘⇧Enter: a card maximizes / comes back as its header double-click does; a docked pane is shown alone / with the rest. */
  const toggleMaxPane = () => {
    if (phone) return;
    if (active.float) { toggleMaxCard(active.id); return; }
    toggleMaxDocked(active.id);
  };
  /** ⌘⌥⇧[ / ⌘⌥⇧]: the active docked pane one place left / right, as ⋯ 왼쪽으로 / 오른쪽으로 이동. */
  const shiftActivePane = (dir: -1 | 1) => {
    const i = docked.findIndex((p) => p.id === active.id);
    const to = i + dir;
    if (i < 0 || to < 0 || to >= docked.length) return;
    dispatch({ type: 'move_pane', paneId: active.id, to });
    announce(`${to + 1}번째 자리로 옮겼습니다`);
  };
  /** A sidebar row's open: a session already shown in another pane / card comes forward instead of a second copy. */
  const openFromList = (sessionId: string, cwd: string, title: string) => {
    const shown = active.session?.sessionId === sessionId ? undefined : state.panes.find((p) => p.session?.sessionId === sessionId);
    if (!shown) { openIn(active.id, sessionId, cwd, title); return; }
    dispatch({ type: 'focus_pane', paneId: shown.id });
    setDrawer(false); closePeek();
    requestFocus(shown.id);
  };
  /** ⌘⇧. / the strip's 다음: the next session that needs the user, opened the way a sidebar row opens. */
  const openNextAttention = () => {
    const next = attention.next;
    if (!next) { announce(attention.items.length ? '확인할 세션은 지금 열린 세션뿐입니다' : '확인할 세션이 없습니다'); return; }
    openFromList(next.sessionId, next.cwd, next.title);
  };
  onShortcut.current = (id) => {
    if (id === 'palette') { setHelpOpen(false); setPaletteOpen((o) => !o); }
    else if (id === 'help') { setPaletteOpen(false); setHelpOpen((o) => !o); }
    else if (id === 'new-chat') newChat();
    else if (id === 'new-pane') addPane();
    else if (id === 'prev-session') stepSession(-1);
    else if (id === 'next-session') stepSession(1);
    else if (id === 'toggle-sidebar') toggleSidebar();
    else if (id === 'settings') { setPaletteOpen(false); setHelpOpen(false); setSettingsOpen((o) => !o); }
    else if (id === 'prev-pane' || id === 'next-pane') stepPane(id === 'prev-pane' ? -1 : 1);
    else if (id === 'close-pane') closeActivePane();
    else if (id === 'arrange-cards') arrangeCards();
    else if (id === 'max-pane') toggleMaxPane();
    else if (id === 'move-pane-left' || id === 'move-pane-right') shiftActivePane(id === 'move-pane-left' ? -1 : 1);
    else if (id === 'toggle-side') window.dispatchEvent(new CustomEvent(TOGGLE_SIDE_EVENT, { detail: active.id }));
    else if (id === 'next-attention') openNextAttention();
  };
  const mod = MAC ? '⌘' : 'Ctrl+';
  const actions: PaletteAction[] = [
    { id: 'new-chat', label: '새 대화', hint: `${mod}N`, run: () => newChat() },
    { id: 'new-pane', label: '새 분할', hint: `${mod}⇧O`, run: addPane },
    { id: 'settings', label: '설정 열기', hint: `${mod},`, run: () => window.dispatchEvent(new CustomEvent('deck:open-settings')) },
    { id: 'usage', label: '사용량 보기', run: () => setUsageOpen('limits') },
    ...(has('highlights') ? [{ id: 'highlights', label: '하이라이트 보기', run: () => setHighlightsOpen(true) }] : []),
    { id: 'theme', label: '테마 전환', run: () => window.dispatchEvent(new CustomEvent('deck:cycle-theme')) },
    { id: 'sidebar', label: phone ? '사이드바 열기' : sidebarHidden ? '사이드바 보이기' : '사이드바 숨기기', hint: `${mod}\\`, run: toggleSidebar },
    { id: 'help', label: '단축키 보기', hint: `${mod}/`, run: () => setHelpOpen(true) },
    ...(attention.next ? [{ id: 'next-attention', label: `다음 확인할 세션 열기 (${attention.next.kind === 'waiting' ? '승인 대기' : '끝남'})`, hint: modKeys('⇧.', MAC), run: openNextAttention }] : []),
    { id: 'layouts', label: '카드 배치 저장/불러오기', run: () => setLayouts({ list: listLayouts(), error: null }) },
    ...(fastSession ? [{ id: 'fast', label: fastOn ? '빠르게 끄기 (Opus fast · 이 세션)' : '빠르게 켜기 (Opus fast · 이 세션)', run: () => requestFast(fastSession, !isFast(fastSession)) }] : []),
  ];
  const paletteSessions: PaletteSession[] = [
    ...recent.map((s) => ({ sessionId: s.sessionId, title: s.title, cwd: s.cwd, project: s.project, lastModified: s.lastModified, engine: engineOf(s) })),
    ...state.desktop.filter((d) => !d.archived && !recent.some((s) => s.sessionId === d.sessionId)).map((d) => ({ sessionId: d.sessionId, title: d.title, cwd: d.cwd, project: `${d.project} · Desktop`, lastModified: d.lastModified })),
  ].sort((a, b) => b.lastModified - a.lastModified);
  /** 삭제, step 1: refuse what is running here; otherwise ask. */
  const askDelete = (s: SessionEntry, which?: string) => {
    const busy = state.panes.some((p) => p.session?.sessionId === s.sessionId && (p.activeTurnId !== null || p.awaitingStart)) || state.activity.some((a) => a.sessionId === s.sessionId && (a.running || a.bg > 0));
    if (busy) { dispatch({ type: 'show_error', message: '실행 중인 대화는 삭제할 수 없어요 — 끝난 뒤 다시 시도하세요' }); return; }
    setConfirmDelete(which ? { s, which } : { s });
  };
  const doDelete = (s: SessionEntry, which?: string) => {
    setConfirmDelete(null);
    trashSession(s.sessionId).then(({ trashId }) => {
      for (const p of latest.current.panes) if (p.session?.sessionId === s.sessionId) { setNewChatCwd((m) => ({ ...m, [p.id]: s.cwd })); apply({ type: 'clear_pane', paneId: p.id }); }
      setUndo({ kind: 'trash', trashId, title: s.title, ...(which ? { which } : {}) });
    }, showError('삭제 실패'));
  };
  // The sidebar ⋯ menu and the chat title ⌄ menu share these.
  const togglePin = (sessionId: string, pinned: boolean) => { postPin(sessionId, pinned).then((pins) => dispatch({ type: 'set_pins', pins }), showError('고정 실패')); };
  const renameSession = (sessionId: string, title: string | null) => { postSessionMeta(sessionId, { title }).catch(showError('이름 바꾸기 실패')); };
  const archiveSession = (sessionId: string, archived: boolean) => {
    // A 삭제 undo still showing keeps its slot: the archive can be undone from the archived list anyway.
    postSessionMeta(sessionId, { archived }).then(() => { if (archived) setUndo((u) => (u?.kind === 'trash' ? u : { kind: 'archive', sessionId })); }, showError('보관 실패'));
  };
  const setCwd = has('sessionOps') ? (s: SessionEntry) => setCwdFor(s) : undefined;
  const duplicate = has('sessionOps') ? (sessionId: string) => { send({ type: 'duplicate_session', sessionId }); } : undefined;
  const sessionActions = { pins: state.pins, onRename: renameSession, onTogglePin: togglePin, onArchive: archiveSession, onDelete: (s: SessionEntry) => askDelete(s), ...(setCwd ? { onSetCwd: setCwd } : {}), ...(duplicate ? { onDuplicate: duplicate } : {}) };
  /** A session's name for the 작업 현황 list: its title, else its folder, else its id's first 8 characters. */
  const titleOf = (sessionId: string, cwd: string | null) => paletteSessions.find((x) => x.sessionId === sessionId)?.title
    ?? state.panes.find((p) => p.session?.sessionId === sessionId)?.session?.title
    ?? (cwd ? cwd.split('/').filter(Boolean).pop() : undefined)
    ?? sessionId.slice(0, 8);
  const preview = previewKey && state.routePreview && state.routePreview.sessionId === previewKey.sessionId ? state.routePreview : null;
  const authTitle = authSeat ? seatLabel(state.accounts, authSeat) : '';
  /** 활동 점: a new 승인 대기 elsewhere (8 s toast with 열기) or 재시작됨; the toast's role="status" reads it out (once). */
  const onActivityAlert = (a: ActivityAlert) => {
    setToasts((t) => [...t, { id: ++toastSeq.current, text: a.text, kind: 'info', ms: 8_000, ...(a.open ? { action: { label: '열기', run: a.open } } : {}) }]);
  };
  /** An 활동 sheet row (승인 대기 · 실행 중 · 재시작 대기): opens its session. */
  const openWorkRow = (r: WorkRow) => {
    if (r.sessionId) { if (!openById.current(r.sessionId) && r.cwd) openIn(active.id, r.sessionId, r.cwd, r.title); return; }
    // 새 대화: the pane whose turn the card belongs to.
    const pane = state.panes.find((p) => p.activeTurnId === r.turnId || p.myTurns.includes(r.turnId ?? ''));
    if (pane) { dispatch({ type: 'focus_pane', paneId: pane.id }); requestFocus(pane.id); }
  };

  const loginSeats = reauthWithUsage(reauth, state.usage);
  return (
    <AccountsContext value={accounts}>
    <div className="app" data-terminal={!hubShown ? 'true' : undefined}>
      <header className="topbar">
        {/* ☰ (phone drawer / tablet sidebar fold) is the terminal's: a hub mode has no sidebar to open, so the mode switch is the first thing top-left. */}
        {phone && !hubShown && <button type="button" className="menu" data-sheet-return="" aria-label="메뉴" title={activePane.session ? '세션 목록' : undefined} aria-expanded={drawer} onClick={() => setDrawer((d) => !d)}>{activePane.session ? '‹' : '☰'}</button>}
        <ModeSwitcher mode={hubMode} onChange={setHubMode} mac={MAC} phone={phone} onOpenChange={(o) => { hubMenuOpen.current = o; }} />
        {!phone && <HubSummary status={hubFeed.status} fetchedAt={hubFeed.fetchedAt} error={hubFeed.error} pushOn={hubPushOn} />}
        {/* The session chip of the one pane (desktop) / the shown pane (phone) renders in the terminal's head (Pane → Chat, a portal). */}
        {/* In a hub mode the head names the mode (the session chip stays with its pane, hidden under the overlay). */}
        {/* On a desktop the terminal's bar is the hub's (BRIEF 2026-11-09 §1): the session chip sits in the pane's own head. */}
        {hubShown
          ? <div className="topbar-head hub-head" data-testid="hub-head"><span className="hub-head-title">{modeName(modeDef(hubMode))}</span></div>
          : phone ? <div className="topbar-head" ref={setHeadSlot} /> : <div className="topbar-head hub-head"><span className="hub-head-title">{modeName(modeDef(hubMode))}</span></div>}
        {/* Every seat's usage, collapsed to the tightest remaining amount. The list of seats opens under the pill. */}
        <UsageStrip onRefresh={refreshUsage} usage={state.usage} current={active.session?.account ?? null} next={preview} grok={state.grok ?? null} phone={phone} rowSlot={stripRow} open={usageOpen !== null} onToggle={() => setUsageOpen((v) => (v ? null : 'limits'))} reauth={loginSeats} onReauth={has('authLogin') ? setAuthSeat : undefined} quietAbove={hubShown ? null : 20} />
        <div className="topbar-end">
          <ActivityButton
            ready={state.ready} connected={state.connected} downSince={downSince} onRetry={retryNow}
            pending={state.pending} questions={state.questions}
            onDecide={(requestId, decision) => send({ type: 'permission_response', requestId, decision })}
            onAnswer={(requestId, answers) => send({ type: 'question_response', requestId, answers })}
            activity={state.activity} tasks={has('tasks') ? (state.tasks ?? []) : []}
            onOpenTask={(t) => { if (t.sessionId && !openById.current(t.sessionId)) openIn(active.id, t.sessionId, t.cwd, t.title); }}
            onCancelTask={(taskId) => { send({ type: 'cancel_task', taskId }); }}
            paneBg={state.panes.flatMap((p) => (p.bg ? [p.bg] : []))}
            onStopTask={(turnId, taskId) => { send({ type: 'stop_task', turnId, taskId }); }}
            onInterrupt={(turnId) => { send({ type: 'interrupt', turnId }); }}
            titleOf={titleOf} onOpen={openWorkRow} onNewChat={() => newChat()}
            serverUpdate={has('serverUpdate')} highlights={has('highlights')} onOpenHighlights={() => setHighlightsOpen(true)}
            server={{ startedAt: state.serverStartedAt, restartedAt: state.restartedAt, draining: state.draining, onDismissRestart: () => dispatch({ type: 'dismiss_restart' }) }}
            visibleSessions={phone ? [active.session?.sessionId ?? null] : state.panes.map((p) => p.session?.sessionId ?? null)}
            onAlert={onActivityAlert}
          />
        </div>
      </header>
      <div className="usage-strip-slot" ref={setStripRow} />
      {downSince !== null && (
        <div className="conn-down" role="status">
          <span>서버 응답 없음 · {hhmm(downSince)}부터 — 연결되면 자동으로 이어집니다</span>
          <button type="button" className="text-btn" onClick={retryNow}>다시 시도</button>
        </div>
      )}
      {usageOpen && <UsageSheet onRefresh={refreshUsage} usage={state.usage} current={active.session?.account ?? null} next={preview} grok={state.grok ?? null} initialHistory={usageOpen === 'history'} onClose={() => setUsageOpen(null)} reauth={loginSeats} onReauth={has('authLogin') ? (seat) => { setUsageOpen(null); setAuthSeat(seat); } : undefined} />}
      {authSeat && <AuthTerminal seat={authSeat} title={authTitle} onClose={() => setAuthSeat(null)} onLoggedIn={() => setAuthEpoch((n) => n + 1)} />}
      {highlightsOpen && <Highlights onClose={() => setHighlightsOpen(false)} live={{ waiting: [...state.pending.map((c) => ({ sessionId: c.sessionId, kind: 'permission' as const })), ...state.questions.map((c) => ({ sessionId: c.sessionId, kind: 'question' as const }))], activity: state.activity }} engineOf={(id) => paletteSessions.find((x) => x.sessionId === id)?.engine} onOpenSession={(sessionId, cwd, title) => { setHighlightsOpen(false); if (!openById.current(sessionId)) openIn(active.id, sessionId, cwd, title); }} />}
      {settingsOpen && <SettingsView build={buildId} commandAllowlist={state.commandAllowlist} onCommandAllowlist={(commandAllowlist) => send({ type: 'set_settings', commandAllowlist })} defaultPermMode={state.defaultPermMode} onDefaultPermMode={(defaultPermissionMode) => send({ type: 'set_settings', defaultPermissionMode })} routingPolicy={state.routingPolicy} onRoutingPolicy={(routingPolicy) => send({ type: 'set_settings', routingPolicy })} sameVendorRotation={state.sameVendorRotation} onSameVendorRotation={(sameVendorRotation) => send({ type: 'set_settings', sameVendorRotation })} commanderEnabled={state.commanderEnabled} onCommanderEnabled={(commanderEnabled) => send({ type: 'set_settings', commanderEnabled })} autoRoute={state.autoRoute} onAutoRoute={(patch) => send({ type: 'set_settings', ...patch })} claudeAccounts={state.accounts.filter((a) => !a.retired).length} grokLocked={state.grok?.locked ?? null} onGrokUnlock={() => send({ type: 'grok_unlock' })} taskCap={has('tasks') ? (state.taskCap ?? null) : null} onTaskCap={(taskSoftCap) => send({ type: 'set_settings', taskSoftCap })} onSetup={has('setup') ? () => { setSettingsOpen(false); setSetupOpen(true); } : undefined} onClose={() => setSettingsOpen(false)} />}
      {setupOpen && <SetupWizard activity={state.activity} onDone={() => setSetupOpen(false)} onClose={() => setSetupOpen(false)} />}
      {paletteOpen && <CommandPalette sessions={paletteSessions} actions={actions} onClose={closePalette} onOpenSession={(s) => openById.current(s.sessionId) || openIn(active.id, s.sessionId, s.cwd, s.title)}
        onOpenSessionSplit={(s) => openSplit(s.sessionId, s.cwd, s.title)}
        onOpenSessionFloat={phone ? undefined : (s) => { const before = latest.current.panes.length; openSplit(s.sessionId, s.cwd, s.title); if (latest.current.panes.length > before) floatPane(latest.current.activePaneId); }}
        onOpenHit={openHit} searchFn={searchTranscripts} findSessions={paletteFind} />}
      {helpOpen && <ShortcutHelp mac={MAC} onClose={closeHelp} />}
      <FastConsentSheet />
      {layouts && <LayoutsDialog layouts={layouts.list} error={layouts.error} onClose={() => setLayouts(null)} onSave={saveCurrentLayout} onLoad={loadLayout} onDelete={(name) => setLayouts({ list: deleteLayout(name), error: null })} />}
      {cwdFor && <SessionCwdDialog title={cwdFor.title} cwd={cwdFor.cwd} onClose={() => setCwdFor(null)} onPick={(cwd) => { setCwdFor(null); send({ type: 'set_cwd', sessionId: cwdFor.sessionId, cwd }); }} />}
      {confirmDelete && (
        <ConfirmDialog title="대화 삭제" danger confirmLabel="삭제" onCancel={cancelDelete} onConfirm={() => doDelete(confirmDelete.s, confirmDelete.which)}
          message={`“${confirmDelete.s.title}”${confirmDelete.which ? ` (${confirmDelete.which})` : ''} 을(를) 목록에서 지울까요? 파일은 휴지통(session-trash)으로 옮겨지고 바로 되돌릴 수 있어요.`} />
      )}
      {undo?.kind === 'trash' && (
        <div className="toast" role="status">
          <span>“{undo.title.length > 40 ? `${undo.title.slice(0, 40)}…` : undo.title}”{undo.which ? ` (${undo.which})` : ''} 삭제됨</span>
          <button type="button" className="text-btn" onClick={() => { const { trashId } = undo; setUndo(null); restoreSession(trashId).catch(showError('되돌리기 실패')); }}>되돌리기</button>
          <button type="button" className="icon-btn" aria-label="닫기" onClick={() => setUndo(null)}>✕</button>
        </div>
      )}
      {undo?.kind === 'archive' && (
        <div className="toast" role="status">
          <span>보관했어요</span>
          <button type="button" className="text-btn" onClick={() => { const { sessionId } = undo; setUndo(null); postSessionMeta(sessionId, { archived: false }).catch(showError('되돌리기 실패')); }}>되돌리기</button>
          <button type="button" className="icon-btn" aria-label="닫기" onClick={() => setUndo(null)}>✕</button>
        </div>
      )}
      {newBuild && <button type="button" className="update-pill" onClick={() => location.reload()}>새 버전이 있어요 · 새로고침</button>}
      <Toasts toasts={toasts} onDismiss={dismissToast} aboveComposer />
      <div className="body">
        {/* MSG Hub: the one fixed rail, in every mode (the terminal included). On a phone it is the bottom tab bar. */}
        <HubRail mode={hubMode} status={hubFeed.status} onChange={setHubMode} mac={MAC} />
        {!hubShown && attentionOn() && <AttentionWatch feed={hubFeed} waits={hubWaits} />}
        <div ref={bodyRef} className="shell-main">
        <div ref={liveRef} className="sr-only" aria-live="polite" aria-atomic="true" data-testid="cards-live" />
        {overlay && drawer && !hubShown && <div className="drawer-backdrop" onClick={() => setDrawer(false)} />}
        {narrow && !drawer && !hubShown && <button type="button" className="icon-btn sidebar-toggle sidebar-show drawer-show" aria-label="세션 목록 열기" title="세션 목록" aria-expanded={false} onClick={() => setDrawer(true)}>☰</button>}
        {tucked && <button type="button" className="icon-btn sidebar-toggle sidebar-show" aria-label="사이드바 보이기" title="사이드바 보이기" aria-pressed={false} onClick={toggleSidebar} onMouseEnter={peekable && !peek ? armPeek : undefined} onMouseLeave={peekable ? () => { unlatchPeek(); leavePeek(); } : undefined}>☰</button>}
        {peekable && <div className="sidebar-hotzone" data-testid="sidebar-hotzone" aria-hidden="true" onMouseEnter={peek ? undefined : armPeek} onMouseLeave={() => { unlatchPeek(); if (!peek) clearPeekTimer(); }} />}
        <div
          ref={sidebarWrap}
          className={`sidebar-wrap ${overlay ? 'drawer' : ''} ${drawer ? 'open' : ''} ${tucked ? 'hidden' : ''} ${peek ? 'peek' : ''}`}
          {...(hubShown ? { inert: true } : {})}
          onMouseEnter={peek ? clearPeekTimer : undefined}
          onMouseLeave={peekable ? () => { unlatchPeek(); if (peek) leavePeek(); } : undefined}
        >
          <Sidebar
            headTools={phone ? undefined : <>
              <button type="button" className="icon-btn split" onClick={addPane} aria-label="새 분할" title={`새 분할 (${mod}⇧O) — 세션 칩을 끌어 순서를 바꾸거나 카드로 떼어낼 수 있어요`}><SplitIcon /></button>
              {/* The sidebar fold (no ⌘\ needed); folded, it comes back from the ☰ at the panel's top-left corner. */}
              {!sidebarHidden && <button type="button" className="icon-btn sidebar-toggle" aria-label="사이드바 숨기기" title="사이드바 숨기기" aria-pressed onClick={toggleSidebar}>☰</button>}
            </>}
            projects={state.projects}
            listCounts={state.listCounts}
            onSessionsLoaded={onSessionsLoaded}
            currentSessionId={active.session?.sessionId ?? null}
            onOpen={openFromList}
            attention={attention}
            attentionKeys={phone ? undefined : modKeys('⇧.', MAC)}
            openPanes={openPanes(state.panes)}
            onOpenPalette={() => { setDrawer(false); setHelpOpen(false); setPaletteOpen(true); }}
            onOpenSplit={openSplit}
            onNew={(cwd, name) => openIn(active.id, null, cwd, `${name} · 새 세션`)}
            onRefresh={() => send({ type: 'refresh_index' })}
            pins={state.pins}
            sessionIcons={state.sessionIcons}
            {...(has('sessionIcons') ? { onSetSessionIcon: setSessionIcon } : {})}
            pinShortcut={openPinned}
            desktop={state.desktop}
            onTogglePin={togglePin}
            onReorderPins={(order) => {
              // Optimistic: the new order shows at once. Only the latest move's answer counts — an older one arriving
              // late must not undo a newer move (the index broadcast settles those). A failed save puts the old order
              // back, keeping pins added meanwhile (on top, like a new pin).
              const seq = ++pinOrderSeq.current;
              const before = latest.current.pins;
              dispatch({ type: 'set_pins', pins: order });
              postPinOrder(order).then(
                (pins) => { if (seq === pinOrderSeq.current) dispatch({ type: 'set_pins', pins }); },
                (err: unknown) => {
                  if (seq !== pinOrderSeq.current) return;
                  const now = latest.current.pins;
                  const kept = new Set(before);
                  const has = new Set(now);
                  dispatch({ type: 'set_pins', pins: [...now.filter((id) => !kept.has(id)), ...before.filter((id) => has.has(id))] });
                  dispatch({ type: 'show_error', message: err instanceof Error ? err.message : '고정 순서 변경 실패' });
                },
              );
            }}
            onRename={renameSession}
            onArchive={archiveSession}
            onOpenHit={openHit}
            onDelete={askDelete}
            onSetCwd={setCwd}
            onDuplicate={duplicate}
            activity={state.activity}
            unread={state.unread}
            waiting={[...state.pending, ...state.questions].map((c) => c.sessionId).filter((id): id is string => !!id)}
            onOpenSettings={() => setSettingsOpen(true)}
            // The avatar is the person using deck, not the shown session's account (that one is the usage chip's): the
            // same letter on the new-session screen and in any chat.
            avatar="D"
            avatarTitle="MSG"
            footMenu={[
              { label: '설정', hint: `${mod},`, run: () => setSettingsOpen(true) },
              { label: '사용량 보기', run: () => setUsageOpen('limits') },
              { label: '사용량 기록', run: () => setUsageOpen('history') },
              { label: `테마: ${THEME_LABEL[prefs.theme]}`, run: () => window.dispatchEvent(new CustomEvent('deck:cycle-theme')) },
              { label: '단축키', hint: `${mod}/`, run: () => setHelpOpen(true) },
              { label: '새로고침', run: () => location.reload() },
            ]}
            onOpenFolder={(cwd) => openIn(active.id, null, cwd, `${cwd.split('/').filter(Boolean).pop() ?? cwd} · 새 세션`)}
            onNewChat={() => newChat()}
          />
        </div>
        <div ref={panesRef} className="panes" {...(hubShown ? { inert: true } : {})} data-count={phone || maxed ? 1 : docked.length} {...(maxed ? { 'data-maxed': maxed } : {})} style={{ '--cols': phone || maxed ? 1 : docked.length, ...(!phone && !maxed && docked.length > 1 ? { gridTemplateColumns: paneColumns(docked.map((p) => paneSize(p.size))) } : {}) } as CSSProperties}>
          {phone && state.panes.length > 1 && !hubShown && (
            // 36px strip, 44px presses: "1 · 제목…" (the title cut by CSS), + at the end; press-and-drag reorders.
            <div className="pane-switch" data-testid="split-tabs" role="group" aria-label="분할" {...tabs.stripProps}>
              {state.panes.map((p, i) => <button type="button" key={p.id} data-tab={p.id} className={p.id === active.id ? 'on' : ''} aria-pressed={p.id === active.id} {...(p.session ? { title: p.session.title } : {})} onClick={() => { dispatch({ type: 'focus_pane', paneId: p.id }); requestFocus(p.id); }}><span className="tab-pill">{i + 1} · {p.session?.title ?? '새 세션'}</span></button>)}
              <button type="button" className="add" aria-label="새 분할" title="새 분할" onClick={addPane}><span className="tab-pill">+</span></button>
            </div>
          )}
          {(phone ? [active] : docked).map((p, i, shown) => (
            <Fragment key={p.id}>
            {i > 0 && !maxed && (
              <div className="pane-splitter" role="separator" aria-orientation="vertical" aria-label="패널 폭 조절" title="드래그: 폭 조절 · 더블클릭: 균등"
                onPointerDown={(e) => startPaneResize(e, shown[i - 1]!.id, p.id)}
                onDoubleClick={() => dispatch({ type: 'resize_panes', sizes: Object.fromEntries(docked.map((x) => [x.id, 1])) })} />
            )}
            <Pane pane={p} app={state} active={p.id === state.activePaneId} closable={state.panes.length > 1} headSlot={(phone || state.panes.length === 1) ? headSlot : null} onAddPane={addPane} dispatch={dispatch} send={send} onClose={() => { apply({ type: 'close_pane', paneId: p.id }); requestFocus(); }} onOpenSession={(sessionId, cwd, title) => openIn(p.id, sessionId, cwd, title)}
              onStartChat={(cwd, name, text, attachments) => startChat(p.id, cwd, name, text, attachments)} onStartChatSplit={(cwd, name, text, attachments) => startChatSplit(p.id, cwd, name, text, attachments)} newChatCwd={newChatCwd[p.id] ?? null} sessionActions={sessionActions}
              hidden={!!maxed && p.id !== maxed}
              {...(!phone && (docked.length > 1 || floats.length > 0) ? { grip: { onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => startPaneDrag(e, p.id), onKeyDown: (e: ReactKeyboardEvent<HTMLButtonElement>) => gripKey(e, p.id) } } : {})}
              {...(!phone && docked.length > 1 ? { onMaxPane: () => toggleMaxDocked(p.id), paneMaxed: maxed === p.id, onFloat: () => floatPane(p.id), onShift: { ...(i > 0 ? { left: () => dispatch({ type: 'move_pane', paneId: p.id, to: i - 1 }) } : {}), ...(i < shown.length - 1 ? { right: () => dispatch({ type: 'move_pane', paneId: p.id, to: i + 1 }) } : {}) } } : {})}
              onLayouts={() => setLayouts({ list: listLayouts(), error: null })} onPalette={() => onShortcut.current('palette')} />
            </Fragment>
          ))}
        </div>
        {!phone && floats.length > 0 && (
          <div className="floats" {...(hubShown ? { inert: true } : {})}>
            {floats.map((p) => (
              <div key={p.id} className={`float-card${p.id === state.activePaneId ? ' on' : ''}${p.floatCollapsed ? ' collapsed' : ''}`} data-float={p.id} style={{ left: p.float!.x, top: p.float!.y, width: p.float!.w, height: p.floatCollapsed ? COLLAPSED_H : p.float!.h }}
                onDoubleClick={(e) => { if (onCardHead(e.target)) { if (p.floatCollapsed) toggleCollapseCard(p.id); else toggleMaxCard(p.id); } }}>
                <Pane pane={p} app={state} active={p.id === state.activePaneId} closable onAddPane={addPane} dispatch={dispatch} send={send} onClose={() => { apply({ type: 'close_pane', paneId: p.id }); requestFocus(); }} onOpenSession={(sessionId, cwd, title) => openIn(p.id, sessionId, cwd, title)}
                  onStartChat={(cwd, name, text, attachments) => startChat(p.id, cwd, name, text, attachments)} onStartChatSplit={(cwd, name, text, attachments) => startChatSplit(p.id, cwd, name, text, attachments)} newChatCwd={newChatCwd[p.id] ?? null} sessionActions={sessionActions}
                  floating grip={{ onPointerDown: (e) => startPaneDrag(e, p.id), onKeyDown: (e) => gripKey(e, p.id) }} onDock={() => dockPane(p.id)} {...(floats.length > 1 ? { onArrange: arrangeCards } : {})}
                  onToggleMax={() => toggleMaxCard(p.id)} maximized={!!p.floatBefore}
                  collapsed={!!p.floatCollapsed} onToggleCollapse={() => toggleCollapseCard(p.id)} onLayouts={() => setLayouts({ list: listLayouts(), error: null })} onPalette={() => onShortcut.current('palette')} />
                {!p.floatCollapsed && <div className="float-resize" role="separator" tabIndex={0} aria-label="카드 크기 조절" aria-valuetext={`${p.float!.w} × ${p.float!.h}`} title="드래그: 카드 크기 · 키보드: ←→ 너비, ↑↓ 높이 (Shift: 크게)"
                  onPointerDown={(e) => startFloatResize(e, p.id)} onKeyDown={(e) => resizeKey(e, p.id)} />}
              </div>
            ))}
          </div>
        )}
        {hubShown && (
          // Over the terminal, which stays mounted (its panes, drafts and scroll positions survive a switch) but inert.
          <div className="hub-overlay" data-testid="hub-overlay">
            <HubView mode={hubMode} onChangeMode={setHubMode} feed={hubFeed} pushOn={hubPushOn} onOpenTerminal={openTerminal} onOpenSession={openSession} waits={hubWaits} />
          </div>
        )}
        </div>
      </div>
    </div>
    </AccountsContext>
  );
}
