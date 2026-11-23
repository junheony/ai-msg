/**
 * 확인할 세션 — the sessions that need the user now, in the order the terminal walks them (the sidebar's one-line
 * strip, ⌘⇧. and the tab title's count). The idea comes from herdr-app's agents list (blocked > done > working > idle,
 * "Needs you") and Orca's "N need you"; nothing is copied. Two kinds, the same facts the rows' end marks show:
 *   waiting — a permission card or a question waits on the user (승인 대기), oldest first
 *   done    — a turn finished while the session was not shown (안 읽음), newest first
 * A session that is both counts once, as waiting (the row mark's priority). 응답 중 is left out on purpose: it needs
 * nobody — and an unread session that runs again (its row shows 응답 중 / 백그라운드 then) is not 끝남 until it stops. Every number shown is the length of a list built here, so the strip and the rows cannot disagree.
 */
import type { SessionActivity } from '../shared/protocol';
import type { DesktopSession, ProjectEntry } from '../shared/session-types';

export type NeedsYouKind = 'waiting' | 'done';
export type NeedsYouItem = { sessionId: string; cwd: string; title: string; kind: NeedsYouKind };
export type NeedsYou = { items: NeedsYouItem[]; waiting: number; done: number; next: NeedsYouItem | null };

const folderName = (cwd: string) => cwd.replace(/\/+$/, '').split('/').pop() || cwd;

/**
 * `waiting`: the open cards in arrival order (a session may have several). `unread`: ids in the order their turns
 * finished. `focused`: the session in the focused pane — counted like any other, only skipped as the jump's target
 * (it is on screen already). Titles come from the list; a session the slim list has not loaded shows its folder.
 */
export function needsYou({ waiting, unread, projects, desktop = [], activity = [], focused }: {
  waiting: readonly { sessionId: string | null; cwd: string }[];
  unread: readonly string[];
  projects: readonly ProjectEntry[];
  desktop?: readonly DesktopSession[];
  activity?: readonly SessionActivity[];
  focused: string | null;
}): NeedsYou {
  const known = new Map<string, { cwd: string; title: string }>();
  for (const p of projects) for (const s of p.sessions) known.set(s.sessionId, { cwd: s.cwd, title: s.title });
  for (const d of desktop) if (!known.has(d.sessionId)) known.set(d.sessionId, { cwd: d.cwd, title: d.title });
  const busy = new Set(activity.filter((a) => a.running || a.bg > 0).map((a) => a.sessionId));
  const items: NeedsYouItem[] = [];
  const seen = new Set<string>();
  const add = (sessionId: string, cwd: string, kind: NeedsYouKind) => {
    if (seen.has(sessionId)) return;
    seen.add(sessionId);
    const k = known.get(sessionId);
    items.push({ sessionId, cwd: k?.cwd ?? cwd, title: k?.title.trim() || `${folderName(k?.cwd ?? cwd)} 폴더`, kind });
  };
  for (const c of waiting) if (c.sessionId) add(c.sessionId, c.cwd, 'waiting');
  for (let i = unread.length - 1; i >= 0; i--) {
    const id = unread[i]!;
    const k = known.get(id);
    // A finished session the list does not hold (removed, or a page not loaded) has nowhere to open: left out.
    if (k && !busy.has(id)) add(id, k.cwd, 'done');
  }
  const waitingN = items.filter((x) => x.kind === 'waiting').length;
  return { items, waiting: waitingN, done: items.length - waitingN, next: items.find((x) => x.sessionId !== focused) ?? null };
}

/** The strip's words: "승인 대기 2 · 끝남 3" (a zero part is left out). */
export function needsYouLine(n: Pick<NeedsYou, 'waiting' | 'done'>): string {
  return [n.waiting > 0 && `승인 대기 ${n.waiting}`, n.done > 0 && `끝남 ${n.done}`].filter(Boolean).join(' · ');
}
