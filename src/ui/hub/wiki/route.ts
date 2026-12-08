/** 위키 탭's place, kept in the address (`#wiki=doc:bots/ai-msg.md`) so back, forward and a pasted link land on the same page. */
export type WikiRoute =
  | { k: 'home' }
  | { k: 'dir'; dir: string }
  | { k: 'doc'; path: string }
  | { k: 'q'; q: string };

const ROOT = '~';

export function formatRoute(r: WikiRoute): string {
  if (r.k === 'home') return '#wiki';
  if (r.k === 'dir') return `#wiki=dir:${encodeURIComponent(r.dir === '' ? ROOT : r.dir)}`;
  if (r.k === 'doc') return `#wiki=doc:${encodeURIComponent(r.path).replace(/%2F/gi, '/')}`;
  return `#wiki=q:${encodeURIComponent(r.q)}`;
}

export function parseRoute(hash: string): WikiRoute {
  const m = /^#wiki=(dir|doc|q):(.*)$/.exec(hash);
  if (!m) return { k: 'home' };
  let v: string;
  try { v = decodeURIComponent(m[2] ?? ''); } catch { return { k: 'home' }; }
  if (m[1] === 'dir') return { k: 'dir', dir: v === ROOT ? '' : v };
  if (m[1] === 'doc') return v ? { k: 'doc', path: v } : { k: 'home' };
  return v.trim() ? { k: 'q', q: v } : { k: 'home' };
}

/** A link inside a page → the wiki page it names (relative to the page it sits in), or null when it leaves the wiki or names nothing here. */
export function resolveDocLink(from: string, href: string, known: ReadonlySet<string>): { path: string; frag: string } | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//') || href.startsWith('/') || href.startsWith('~')) return null;
  const [file = '', frag = ''] = href.split('#', 2);
  if (!file) return null;
  let target: string;
  try { target = decodeURIComponent(file); } catch { return null; }
  const out: string[] = from.split('/').slice(0, -1);
  for (const part of target.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') { if (out.length === 0) return null; out.pop(); } else out.push(part);
  }
  const path = out.join('/');
  return known.has(path) ? { path, frag } : null;
}

export const slug = (s: string): string => s.toLowerCase().replace(/[`*_~]/g, '').trim().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-');

export { folderLabel, VIEW_ORDER as FOLDER_ORDER } from '../../../shared/wiki-labels';

/** "오늘" / "어제" / "3일 전" / "11/22": a date as the owner reads it (Asia/Seoul). */
export function agoLabel(iso: string | number, now: number): string {
  const t = typeof iso === 'number' ? iso : Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const day = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
  const d0 = Date.parse(`${day(now)}T00:00:00+09:00`), d1 = Date.parse(`${day(t)}T00:00:00+09:00`);
  const diff = Math.round((d0 - d1) / 86_400_000);
  if (diff <= 0) return '오늘';
  if (diff === 1) return '어제';
  if (diff < 7) return `${diff}일 전`;
  const [y, m, d] = day(t).split('-');
  return Number(y) === Number(day(now).slice(0, 4)) ? `${Number(m)}/${Number(d)}` : `${y}.${m}.${d}`;
}
