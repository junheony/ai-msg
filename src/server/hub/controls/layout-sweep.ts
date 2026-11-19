/**
 * 좁은 칸 전수 검사 (layout sweep, 2026-11-19 — 오너 "몇번째임? 리뷰 하는거 맞아?"): the 영상 탭 루프 기록 sat in a 380px
 * column with ~90px left for its text, one or two words a line, the right half of the page empty. design-lint measured font
 * sizes, chips, cells and overflow, but nothing asked "is this text squeezed?". These three rules do, in the browser:
 *
 *   narrow-tall   a text run in a box under 140px wide taking 4 lines or more          (글자가 좁은 칸에서 세로로 흘러내림)
 *   short-lines   a paragraph (20+ chars, 3+ lines) averaging under 8 characters a line (한 줄에 몇 글자만)
 *   half-empty    a list using under half its panel's width with nothing beside it     (목록이 가운데 좁은 띠에 몰림)
 *
 *   COLLECT_LAYOUT (runs in the page) → LayoutSnapshot → judgeLayout() → Violation[]
 *   scripts/design-lint.ts --sweep drives it over every tab at 390 / 1024 / 1280 / 1440 with every fold open
 *   (`npm run test:design:sweep`; heavy — once a day and at a job's end, not in the deploy queue).
 */
import type { Violation } from './design-lint';

export const SWEEP_RULES = {
  'narrow-tall': { label: '좁은 칸 세로 흘러내림 금지' },
  'short-lines': { label: '한 줄 평균 8자 이상' },
  'half-empty': { label: '목록이 패널 절반 미만 + 옆이 빔 금지' },
} as const;
export const NARROW_MAX = 140;
export const NARROW_LINES = 4;
export const SHORT_CPL = 8;
export const HALF = 0.5;

export interface LayoutHit { sel: string; text: string; width: number; lines: number; chars: number; panel?: number; mark: string }
export interface LayoutSnapshot { narrow: LayoutHit[]; short: LayoutHit[]; half: LayoutHit[] }

/**
 * The collector, as a function body the browser runs (`page.evaluate`). Plain JS on purpose: it is stringified.
 * Each flagged element gets a `data-sweep` mark so the runner can outline it in the screenshot.
 */
export const COLLECT_LAYOUT = `(() => {
  const SKIP = '.agent-detail, [data-devtext], script, style, noscript, svg, .xterm, .msg-bubble, .turn-body, .md-body, pre, code, [aria-hidden="true"]';
  const vis = (el) => {
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const shut = (el) => { const d = el.closest('details'); return !!d && !d.open && !el.closest('summary'); };
  const skip = (el) => !!el.closest(SKIP) || shut(el);
  const part = (el) => {
    const c = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).filter((x) => x && !/^(is-|has-|k-)/.test(x)).slice(0, 2) : [];
    return el.tagName.toLowerCase() + c.map((x) => '.' + CSS.escape(x)).join('');
  };
  const sel = (el) => {
    const out = [];
    for (let e = el, i = 0; e && e !== document.body && i < 4; e = e.parentElement, i++) {
      const t = e.getAttribute && e.getAttribute('data-testid');
      if (t) { out.unshift('[data-testid="' + t + '"]'); if (e !== el) break; continue; }
      out.unshift(part(e));
    }
    return out.join(' > ');
  };
  const isInline = (el) => { const d = getComputedStyle(el).display; return /^inline(?!-)/.test(d) || d === 'contents'; };
  // one text run: the text nodes whose nearest non-inline box is \`box\` → its characters and its lines (by line top)
  const run = (box) => {
    const tops = []; let s = '';
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) {
          const t = c.textContent.replace(/\\s+/g, ' ');
          if (!t.trim()) continue;
          s += t;
          const r = document.createRange(); r.selectNodeContents(c);
          for (const q of r.getClientRects()) if (q.width > 1 && q.height > 1) tops.push([q.top, q.height]);
        } else if (c.nodeType === 1 && isInline(c) && c.tagName !== 'BR' && !c.matches('button, a, [role=button]')) walk(c);
      }
    };
    walk(box);
    // lines a clamp or a scroll box hides are not on the screen: only what shows inside the box counts
    const bottom = box.getBoundingClientRect().bottom;
    const shown = tops.filter(([t]) => t < bottom - 1);
    tops.length = 0; tops.push(...shown);
    if (!tops.length) return { lines: 0, chars: 0, text: '' };
    tops.sort((a, b) => a[0] - b[0]);
    let lines = 1, last = tops[0][0];
    for (const [t, h] of tops) if (t - last > h * 0.6) { lines++; last = t; }
    const text = s.replace(/\\s+/g, ' ').trim();
    return { lines, chars: text.replace(/\\s/g, '').length, text };
  };
  const narrow = [], short = [], half = [];
  let n = 0;
  const mark = (el) => { const m = 's' + (n++); el.setAttribute('data-sweep', m); return m; };
  const hit = (el, r, extra) => ({ sel: sel(el), text: r.text.slice(0, 40), width: Math.round(el.getBoundingClientRect().width), lines: r.lines, chars: r.chars, ...(extra || {}), mark: mark(el) });
  for (const el of document.body.querySelectorAll('*')) {
    if (isInline(el) || skip(el) || !vis(el)) continue;
    const r = run(el);
    if (r.lines < 3 || r.chars < 12) continue;
    // the box's own content width (padding out): what the words actually get
    const cs = getComputedStyle(el);
    const w = el.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    if (w < ${NARROW_MAX} && r.lines >= ${NARROW_LINES}) narrow.push(hit(el, r));
    else if (r.chars >= 20 && r.chars / r.lines < ${SHORT_CPL}) short.push(hit(el, r));
  }
  // a list squeezed into a strip: under half its panel's width, and the space beside it empty (no text, picture or control)
  const panelOf = (el) => el.closest('.hub-page, main, [role=main]') || document.body;
  const things = [...document.body.querySelectorAll('img, video, canvas, svg, button, input, select, textarea, a, p, li, h1, h2, h3, h4, td, th, span, b, dd, dt, summary')].filter((e) => !skip(e) && vis(e) && (e.matches('img, video, canvas, svg, input, select, textarea') || (e.innerText || '').trim()));
  for (const list of document.body.querySelectorAll('ul, ol, tbody, [role=list]')) {
    if (skip(list) || !vis(list)) continue;
    const rows = [...list.children].filter(vis);
    if (rows.length < 3) continue;
    const lr = list.getBoundingClientRect();
    if (lr.height < 160) continue;
    const panel = panelOf(list), pr = panel.getBoundingClientRect();
    if (lr.width >= pr.width * ${HALF}) continue;
    // the larger side beside the list, inside the panel, over the list's own height
    const right = pr.right - lr.right, left = lr.left - pr.left;
    const [x0, x1] = right >= left ? [lr.right + 16, pr.right - 8] : [pr.left + 8, lr.left - 16];
    if (x1 - x0 < 200) continue;
    let covered = 0;
    for (const t of things) {
      if (list.contains(t) || t.contains(list)) continue;
      const q = t.getBoundingClientRect();
      const w = Math.min(q.right, x1) - Math.max(q.left, x0), h = Math.min(q.bottom, lr.bottom) - Math.max(q.top, lr.top);
      if (w > 0 && h > 0) covered += w * h;
    }
    const area = (x1 - x0) * lr.height;
    if (covered / area < 0.1) half.push({ sel: sel(list), text: (list.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 40), width: Math.round(lr.width), lines: rows.length, chars: 0, panel: Math.round(pr.width), mark: mark(list) });
  }
  return { narrow, short, half };
})()`;

const q = (t: string) => (t ? ` 「${t.length > 30 ? t.slice(0, 30) + '…' : t}」` : '');

/** Same selector = one finding with a count (twenty rows of one list are one squeezed column). The widest-hit text is kept. */
function group(hits: readonly LayoutHit[]): (LayoutHit & { count: number })[] {
  const m = new Map<string, LayoutHit & { count: number }>();
  for (const h of hits) {
    const g = m.get(h.sel);
    if (!g) m.set(h.sel, { ...h, count: 1 });
    else { g.count++; if (h.lines > g.lines) Object.assign(g, { ...h, count: g.count }); }
  }
  return [...m.values()];
}

export function judgeLayout(d: LayoutSnapshot, tab: string, viewport: string): Violation[] {
  const out: Violation[] = [];
  const v = (rule: Violation['rule'], selector: string, measured: string, expected: string, message: string, count: number) =>
    out.push({ rule, tab, viewport, selector, measured, expected, message, ...(count > 1 ? { count } : {}), source: 'runtime' });
  for (const h of group(d.narrow)) v('narrow-tall', h.sel, `폭 ${h.width}px · ${h.lines}줄`, `폭 ≥ ${NARROW_MAX}px 이거나 ${NARROW_LINES - 1}줄 이하`, `좁은 칸에서 글자가 ${h.lines}줄로 흘러내려요${q(h.text)}`, h.count);
  for (const h of group(d.short)) v('short-lines', h.sel, `한 줄 ${(h.chars / h.lines).toFixed(1)}자 (${h.chars}자 · ${h.lines}줄)`, `한 줄 평균 ≥ ${SHORT_CPL}자`, `한 줄에 몇 글자씩만 들어가요${q(h.text)}`, h.count);
  for (const h of group(d.half)) v('half-empty', h.sel, `목록 ${h.width}px / 패널 ${h.panel}px`, `패널 폭의 ${HALF * 100}% 이상, 또는 옆 칸에 내용`, `목록이 좁은 띠에 몰리고 옆이 비어 있어요${q(h.text)}`, h.count);
  return out;
}

/** The marks of one page's hits, for outlining them in the screenshot. */
export const marksOf = (d: LayoutSnapshot): string[] => [...d.narrow, ...d.short, ...d.half].map((h) => h.mark);

/**
 * Baseline (2026-11-20): the sweep's findings on the day it landed are frozen in scripts/design-sweep-baseline.json, so
 * `test:design:sweep` fails only on a *new* squeezed column. The key is rule · tab · width · selector, with the data part of a
 * data-testid cut off (ep-card-OPN:LONG:…:1795067400000 → ep-card-*, sf-ledger-yt-dlp → sf-ledger-*) — a new card or row in a
 * known list is the same finding, not a new one.
 */
export const sweepSelector = (sel: string): string =>
  sel.replace(/\[data-testid="([^"]*)"\]/g, (all, id: string) => {
    const seg = id.split('-');
    return seg.length > 2 || /[:\d]/.test(id) ? `[data-testid="${seg.slice(0, 2).join('-')}-*"]` : all;
  });

export const sweepKey = (v: Pick<Violation, 'rule' | 'tab' | 'viewport' | 'selector'>): string =>
  [v.rule, v.tab, v.viewport, sweepSelector(v.selector)].join(' | ');

/** Found vs. frozen: `fresh` fails the run, `gone` is good news (rewrite the file with --update-baseline). */
export function againstBaseline(found: readonly Violation[], baseline: readonly string[]): { fresh: Violation[]; gone: string[]; keys: string[] } {
  const base = new Set(baseline);
  const keys = [...new Set(found.map(sweepKey))].sort();
  const seen = new Set(keys);
  return { fresh: found.filter((v) => !base.has(sweepKey(v))), gone: [...base].filter((k) => !seen.has(k)).sort(), keys };
}
