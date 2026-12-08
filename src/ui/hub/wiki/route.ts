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

const FOLDERS: Record<string, string> = { '': '기본 문서', bots: '봇별 노트', work: '작업 · 결정', handoff: '인수인계', log: '기록', goals: '목표', projects: '프로젝트', infra: '인프라', design: '디자인', evals: '평가', ops: '운영', products: '프로덕트', research: '리서치', skills: '스킬', tools: '도구' };
export const folderLabel = (f: string): string => FOLDERS[f] ?? f;
/** The order the folders are listed in: the ones read most first, then the rest by size. */
export const FOLDER_ORDER = ['', 'work', 'handoff', 'bots', 'log', 'goals', 'projects', 'infra', 'ops', 'products', 'design', 'research', 'evals', 'skills', 'tools'];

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
