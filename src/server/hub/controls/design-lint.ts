/**
 * 디자인 린트 (design lint): the designer's repeat findings, measured in the browser instead of read off a screenshot.
 * The nine rules come from the review history in ~/jobs (2026-11-18 survey, count = distinct job folders):
 *
 *   font-min-12     글자 12px 미만 금지                     50 jobs   computed font-size of text owners
 *   chip-nowrap     칩·라벨 줄바꿈 금지                      16 jobs   chip/badge/pill/tag text on more than one line
 *   fixed-col       시간·칩·숫자 열은 고정 폭                21 jobs   such a column wraps, is cut, or its width changes row to row
 *   no-overflow     390·1440 가로 넘침 없음                  75 jobs   scrollWidth > innerWidth, elements past the right edge (COLLECT_PAGE)
 *   no-devtext      화면에 개발자·영문 디버그 글자 금지      21 jobs   findDevText over what the owner reads (COLLECT_LINES)
 *   no-blank-value  NaN/undefined/null·빈 숫자 칸 대신 「자료 없음」 57 jobs
 *   no-empty-panel  빈 패널 금지                             27 jobs   a titled box with no body, a dashed placeholder box
 *   tap-44          390 에서 누르는 곳 44px 이상             24 jobs   width and height of the hit box (1440 is not judged)
 *   cell-one-line   표 셀은 한 줄                            51 jobs   a text run inside a cell or column head on more than one line
 *
 * "Wrapped" is measured per text run (the text nodes of one block box), so a cell that stacks a value over a note on purpose
 * (two block children) is one line twice, not a wrap. tabular-nums (23 jobs) is reported as a warning only.
 *
 *   COLLECT_DESIGN (runs in the page) → DesignSnapshot → judgeDesign() → Violation[]
 *   scripts/design-lint.ts drives the browser over the hub tabs (`npm run test:design`)
 */
import { findDevText, hasSecret } from '../../../shared/devtext';
import type { PageSnapshot, ScreenLine } from './screen-check';

export const DESIGN_RULES = {
  'font-min-12': { label: '글자 12px 미만 금지', jobs: 50 },
  'chip-nowrap': { label: '칩·라벨 줄바꿈 금지', jobs: 16 },
  'fixed-col': { label: '시간·칩·숫자 열은 고정 폭', jobs: 21 },
  'no-overflow': { label: '390·1440 가로 넘침 없음', jobs: 75 },
  'no-devtext': { label: '화면에 개발자·영문 디버그 글자 금지', jobs: 21 },
  'no-blank-value': { label: 'NaN·undefined·빈 칸 대신 「자료 없음」', jobs: 57 },
  'no-empty-panel': { label: '빈 패널 금지', jobs: 27 },
  'tap-44': { label: '390 에서 누르는 곳 44px 이상', jobs: 24 },
  'cell-one-line': { label: '표 셀은 한 줄', jobs: 51 },
} as const;
export type DesignRule = keyof typeof DESIGN_RULES;
export const FONT_FLOOR = 12;
export const TAP_MIN = 44;

/** One failed measurement. `count` = how many elements share this selector and value on the page (rows of a list). */
export interface Violation {
  /** a design rule, or a layout-sweep rule (layout-sweep.ts SWEEP_RULES, `--sweep` only) */
  rule: DesignRule | 'narrow-tall' | 'short-lines' | 'half-empty';
  tab: string;
  viewport: string;
  selector: string;
  measured: string;
  expected: string;
  message: string;
  count?: number;
  /** 'static' = from the source (lint:font), 'runtime' = measured in the page. */
  source?: 'static' | 'runtime';
}

/** One element's measurement as the page reports it. `sel` is a readable CSS path, `text` its first words. */
export interface Hit { sel: string; text: string; value: number; extra?: string }

export interface DesignSnapshot {
  /** text owners with computed font-size under the floor */
  fonts: Hit[];
  /** chips whose text runs onto more lines than one (value = lines) */
  chips: Hit[];
  /** time / number / chip columns that wrap (extra 'wrap'), are cut (extra 'cut') or change width row to row (extra 'width', value = spread px) */
  cols: Hit[];
  /** NaN / undefined / null on screen (extra = the word), or an empty cell in a number column (extra 'empty') */
  blanks: Hit[];
  /** a titled box with no body (extra 'title-only') or a dashed box with no Korean text (extra 'dashed') */
  panels: Hit[];
  /** tap targets under TAP_MIN (value = smaller side, extra = "w×h") */
  taps: Hit[];
  /** table cells / column heads with a wrapped text run (value = lines) */
  cells: Hit[];
  /** number cells drawn without tabular figures (warning only) */
  tabular: Hit[];
}

/**
 * The collector, as a function body the browser runs (`page.evaluate`). Plain JS on purpose: it is stringified.
 * Closed <details>, the agents' own folds and the terminal conversation are left out, as in COLLECT_LINES.
 */
export const COLLECT_DESIGN = `(() => {
  const SKIP = '.agent-detail, [data-devtext], script, style, noscript, svg, .xterm, .msg-bubble, .turn-body, .md-body, pre';
  const vw = window.innerWidth;
  const vis = (el) => {
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const shut = (el) => { const d = el.closest('details'); return !!d && !d.open && !el.closest('summary'); };
  const skip = (el) => !!el.closest(SKIP) || shut(el);
  const text = (el) => (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
  const part = (el) => {
    const c = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).filter((x) => x && !/^(is-|has-)/.test(x)).slice(0, 2) : [];
    return el.tagName.toLowerCase() + c.map((x) => '.' + CSS.escape(x)).join('');
  };
  // a readable path: up to the nearest test id or four steps, no nth-child — rows of one list share a selector
  const sel = (el) => {
    const out = [];
    for (let e = el, i = 0; e && e !== document.body && i < 4; e = e.parentElement, i++) {
      const t = e.getAttribute && e.getAttribute('data-testid');
      if (t) { out.unshift('[data-testid="' + t + '"]'); if (e !== el) break; continue; }
      out.unshift(part(e));
    }
    return out.join(' > ');
  };
  const hit = (el, value, extra) => ({ sel: sel(el), text: text(el).slice(0, 40), value: Math.round(value * 10) / 10, ...(extra ? { extra } : {}) });
  const isInline = (el) => /^inline(?!-)/.test(getComputedStyle(el).display) || getComputedStyle(el).display === 'contents';
  // lines of one text run: the text nodes whose nearest non-inline box is \`box\`, grouped by line top
  const runLines = (box) => {
    const tops = [];
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) {
          if (!c.textContent.trim()) continue;
          const r = document.createRange(); r.selectNodeContents(c);
          for (const q of r.getClientRects()) if (q.width > 1 && q.height > 1) tops.push([q.top, q.height]);
        } else if (c.nodeType === 1 && isInline(c) && !/^(BR)$/.test(c.tagName)) walk(c);
      }
    };
    walk(box);
    if (!tops.length) return 0;
    tops.sort((a, b) => a[0] - b[0]);
    let lines = 1, last = tops[0][0];
    for (const [t, h] of tops) if (t - last > h * 0.6) { lines++; last = t; }
    return lines;
  };
  // the most lines any text run in el (or its non-inline descendants) takes
  const maxLines = (el) => {
    let m = runLines(el);
    for (const d of el.querySelectorAll('*')) if (!isInline(d) && vis(d)) m = Math.max(m, runLines(d));
    return m;
  };
  const all = Array.from(document.body.querySelectorAll('*')).filter((el) => !skip(el) && vis(el));
  const ownText = (el) => Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').replace(/\\s+/g, ' ').trim();

  // 1. font floor — computed size of every element that owns text
  const fonts = [];
  for (const el of all) {
    if (!ownText(el)) continue;
    const px = parseFloat(getComputedStyle(el).fontSize);
    if (px < 12 - 0.05) fonts.push(hit(el, px));
  }

  // 2. chips — short labels by class or role
  const CHIP = /(^|[-_])(chip|badge|pill|tag|kbd|label|status|state|lamp)s?($|[-_])/i;
  const isChip = (el) => {
    const c = typeof el.className === 'string' ? el.className : '';
    return c.split(/\\s+/).some((x) => CHIP.test(x)) && el.tagName !== 'LABEL' && text(el).length > 0 && text(el).length <= 24;
  };
  const chips = [];
  for (const el of all) if (isChip(el)) { const n = maxLines(el); if (n > 1) chips.push(hit(el, n)); }

  // 9. table cells and column heads
  const CELL = 'td, th, [role=cell], [role=gridcell], [role=columnheader], [role=rowheader]';
  const cells = [];
  for (const el of document.querySelectorAll(CELL)) {
    if (skip(el) || !vis(el)) continue;
    const n = maxLines(el);
    if (n > 1) cells.push(hit(el, n));
  }

  // 3. time / short number / chip columns. A column = the same child slot in sibling rows of one list or table.
  const TIME = /^(\\d{1,2}:\\d{2}(:\\d{2})?|\\d{1,2}\\/\\d{1,2}( \\d{1,2}:\\d{2})?|\\d{1,2}월 ?\\d{1,2}일|\\d+\\s?(초|분|시간|일|주|개월)\\s?(전|후)?|방금|어제|오늘|그제)$/;
  const NUM = /^[-+−]?[$₩]?\\s?[\\d,.]+\\s?(%|원|만|억|조|k|K|M|B|x|배|건|개|명|bp|USDT|USD|KRW)?$/;
  const cols = [];
  const rowsOf = (list) => {
    const kids = Array.from(list.children).filter((c) => vis(c) && !skip(c));
    if (kids.length < 3) return null;
    const cls = (e) => e.tagName + '|' + (typeof e.className === 'string' ? e.className.split(/\\s+/).filter((x) => x && !/^(is-|has-)/.test(x)).sort().join('.') : '');
    const k0 = cls(kids[0]);
    const same = kids.filter((k) => cls(k) === k0);
    if (same.length < 3 || same[0].children.length < 2) return null;
    // rows stacked one under another with one left edge (a strip of chips side by side is not a table)
    const rs = same.map((k) => k.getBoundingClientRect());
    const stacked = rs.every((r, i) => i === 0 || r.top >= rs[i - 1].bottom - 2) && Math.max(...rs.map((r) => r.left)) - Math.min(...rs.map((r) => r.left)) <= 2;
    return stacked ? same : null;
  };
  const lists = new Set();
  for (const el of all) { const p = el.parentElement; if (p && !lists.has(p) && rowsOf(p)) lists.add(p); }
  for (const list of lists) {
    const rows = rowsOf(list);
    const slots = Math.min(...rows.map((r) => r.children.length));
    for (let i = 0; i < slots; i++) {
      const cs = rows.map((r) => r.children[i]).filter((c) => vis(c));
      if (cs.length < 3) continue;
      const kinds = cs.map((c) => { const t = text(c); return t && t.length <= 24 && (TIME.test(t) ? 'time' : NUM.test(t) ? 'num' : isChip(c) || c.querySelector('[class*=chip],[class*=badge],[class*=pill]') ? 'chip' : ''); });
      const kind = kinds.filter(Boolean).length >= cs.length * 0.6 ? kinds.find(Boolean) : '';
      if (!kind) continue;
      for (const c of cs) {
        const n = maxLines(c);
        if (n > 1) { cols.push(hit(c, n, 'wrap:' + kind)); continue; }
        const st = getComputedStyle(c);
        if (c.scrollWidth > c.clientWidth + 1 && st.textOverflow !== 'ellipsis' && /(hidden|clip)/.test(st.overflowX)) cols.push(hit(c, c.scrollWidth - c.clientWidth, 'cut:' + kind));
      }
      // a fixed column keeps the next column in line: its left edge is the same in every row (a table always is)
      if (i < slots - 1 && list.tagName !== 'TBODY' && list.tagName !== 'THEAD' && list.tagName !== 'TABLE') {
        const nx = rows.map((r) => r.children[i + 1]).filter((c) => vis(c)).map((c) => c.getBoundingClientRect().left);
        const ws = cs.map((c) => c.getBoundingClientRect().width);
        const spread = Math.max(...nx) - Math.min(...nx);
        if (nx.length >= 3 && spread > 2) cols.push(hit(cs[0], spread, 'width:' + kind + ':' + Math.round(Math.min(...ws)) + '~' + Math.round(Math.max(...ws))));
      }
    }
  }

  // 6. NaN / undefined / null, and an empty cell in a number column
  const blanks = [];
  for (const el of all) {
    const t = ownText(el);
    const m = t && t.match(/(^|[^\\w])(NaN|undefined|null|Infinity)([^\\w]|$)/);
    if (m) blanks.push(hit(el, 0, m[2]));
  }
  for (const tr of document.querySelectorAll('tr, [role=row]')) {
    if (skip(tr) || !vis(tr)) continue;
    const tds = Array.from(tr.querySelectorAll(':scope > td, :scope > [role=cell], :scope > [role=gridcell]'));
    tds.forEach((td, i) => {
      if (text(td) || td.querySelector('img, svg, canvas, input, button')) return;
      // empty only matters in a column that holds numbers elsewhere
      const body = tr.parentElement;
      const peers = body ? Array.from(body.children).map((r) => r.children[i]).filter(Boolean) : [];
      if (peers.filter((p) => NUM.test(text(p))).length >= 2) blanks.push(hit(td, 0, 'empty'));
    });
  }

  // 7. empty panels: a titled box whose body says nothing, a dashed placeholder box without a Korean sentence
  const panels = [];
  const HEAD = ':scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > header, :scope > [class*=title], :scope > [class*=head]';
  const MEDIA = 'img, svg, canvas, video, iframe, input, select, textarea, button, a[href], table, [role=img]';
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.width < 120 || r.height < 60) continue;
    const st = getComputedStyle(el);
    const boxy = /^(SECTION|ARTICLE|ASIDE)$/.test(el.tagName) || /(^|[-_\\s])(panel|card|box|pane|tile|widget)s?($|[-_\\s])/i.test(typeof el.className === 'string' ? el.className : '');
    const all_ = text(el);
    if (st.borderStyle.includes('dashed') && !/[가-힣]{2,}/.test(all_) && !el.querySelector(MEDIA)) { panels.push(hit(el, Math.round(r.width) * Math.round(r.height), 'dashed:' + Math.round(r.width) + '×' + Math.round(r.height))); continue; }
    if (!boxy) continue;
    const heads = Array.from(el.querySelectorAll(HEAD));
    if (!heads.length) continue;
    const headText = heads.map((h) => text(h)).join(' ');
    const rest = all_.replace(headText, '').trim();
    const bodyMedia = Array.from(el.querySelectorAll(MEDIA)).some((m) => !heads.some((h) => h.contains(m)) && vis(m));
    if (rest.length < 2 && !bodyMedia) panels.push(hit(el, Math.round(r.height), 'title-only:' + Math.round(r.width) + '×' + Math.round(r.height)));
  }

  // 8. tap targets — what a finger presses; a link inside a running sentence is exempt (WCAG 2.5.8 inline)
  const TAP = 'a[href], button, summary, select, input[type=checkbox], input[type=radio], input[type=button], input[type=submit], [role=button], [role=tab], [role=link], [role=switch], [role=checkbox], [role=menuitem], [role=option], [tabindex]:not([tabindex="-1"])';
  const taps = [];
  for (const el of document.querySelectorAll(TAP)) {
    if (skip(el) || !vis(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    if (el.parentElement && el.parentElement.closest(TAP)) continue; // the outer target is the hit box
    if (el.tagName === 'A' && isInline(el) && el.parentElement && ownText(el.parentElement)) continue;
    const r = el.getBoundingClientRect();
    if (r.right < 0 || r.left > vw) continue; // scrolled out of a strip
    const s = Math.min(r.width, r.height);
    if (s < 44 - 0.5) taps.push(hit(el, s, Math.round(r.width) + '×' + Math.round(r.height)));
  }

  // tabular figures in number cells (warning)
  const tabular = [];
  for (const el of document.querySelectorAll(CELL)) {
    if (skip(el) || !vis(el)) continue;
    const t = text(el);
    if (!t || !NUM.test(t) || !/\\d{2}/.test(t)) continue;
    const st = getComputedStyle(el.querySelector('*:not(:has(*))') || el);
    if (!/tabular-nums/.test(st.fontVariantNumeric) && !/mono/i.test(st.fontFamily)) tabular.push(hit(el, 0, st.fontVariantNumeric));
  }
  return { fonts, chips, cols, blanks, panels, taps, cells, tabular };
})()`;

/** Same selector + same value on one page = one row with a count (forty list rows are one finding). */
function group(hits: readonly Hit[]): (Hit & { count: number })[] {
  const m = new Map<string, Hit & { count: number }>();
  for (const h of hits) {
    const k = `${h.sel}\u0000${h.value}\u0000${h.extra ?? ''}`;
    const g = m.get(k);
    if (g) g.count++;
    else m.set(k, { ...h, count: 1 });
  }
  return [...m.values()];
}

const q = (t: string) => (t ? ` 「${t.length > 30 ? t.slice(0, 30) + '…' : t}」` : '');

/** One page at one width → every failed rule, measured values against the rule's value. */
export function judgeDesign(d: DesignSnapshot, page: Pick<PageSnapshot, 'innerWidth' | 'scrollWidth' | 'sticksOut'>, lines: readonly ScreenLine[], tab: string, viewport: string): Violation[] {
  const out: Violation[] = [];
  const v = (rule: DesignRule, selector: string, measured: string, expected: string, message: string, count = 1) =>
    out.push({ rule, tab, viewport, selector, measured, expected, message, ...(count > 1 ? { count } : {}), source: 'runtime' });

  for (const h of group(d.fonts)) v('font-min-12', h.sel, `${h.value}px`, `≥ ${FONT_FLOOR}px`, `글자가 ${h.value}px 로 작아요${q(h.text)}`, h.count);
  for (const h of group(d.chips)) v('chip-nowrap', h.sel, `${h.value}줄`, '1줄', `칩·라벨이 ${h.value}줄로 꺾여요${q(h.text)}`, h.count);
  for (const h of group(d.cols)) {
    const [how, kind, range] = (h.extra ?? '').split(':');
    const what = kind === 'time' ? '시간' : kind === 'num' ? '숫자' : '칩';
    if (how === 'wrap') v('fixed-col', h.sel, `${h.value}줄`, '1줄, 고정 폭', `${what} 열이 ${h.value}줄로 꺾여요${q(h.text)}`, h.count);
    else if (how === 'cut') v('fixed-col', h.sel, `${h.value}px 잘림`, '잘림 없음(말줄임 또는 넓은 고정 폭)', `${what} 열 내용이 ${h.value}px 잘려요${q(h.text)}`, h.count);
    else v('fixed-col', h.sel, `폭 ${range}px, 다음 열 시작이 ${h.value}px 어긋남`, '고정 폭(다음 열이 행마다 같은 자리)', `${what} 열이 고정 폭이 아니라 옆 열이 행마다 어긋나요${q(h.text)}`, h.count);
  }
  if (page.scrollWidth > page.innerWidth + 1) v('no-overflow', 'html', `scrollWidth ${page.scrollWidth}px`, `≤ ${page.innerWidth}px`, `옆으로 ${page.scrollWidth - page.innerWidth}px 넘쳐 가로 스크롤이 생겨요`);
  for (const x of page.sticksOut) v('no-overflow', x.what, `오른쪽 끝 ${x.right}px`, `≤ ${page.innerWidth}px`, `화면 오른쪽 밖으로 ${x.right - page.innerWidth}px 나가요`);
  const seen = new Set<string>();
  for (const l of lines) {
    if (hasSecret(l.line)) { v('no-devtext', l.where || '(위치 모름)', '키·비밀 경로', '없음', '키·비밀 경로가 보여요 — 아예 빼야 해요'); continue; }
    // NaN / undefined / null are rule 6, not developer text twice
    const hits = findDevText(l.line).filter((h) => h.kind !== 'secret' && !/^(NaN|undefined|null)$/.test(h.text));
    if (!hits.length) continue;
    const k = `${l.where}\u0000${hits.map((h) => h.text).join('|')}`;
    if (seen.has(k)) continue;
    seen.add(k);
    v('no-devtext', `${l.where || '(위치 모름)'}${l.tip ? ' (툴팁)' : ''}`, hits.slice(0, 5).map((h) => `「${h.text}」(${h.kind})`).join(' ') + (hits.length > 5 ? ` 외 ${hits.length - 5}개` : ''), '쉬운 한국어만', `개발자 글자가 보여요${q(l.line)}`);
  }
  for (const h of group(d.blanks)) {
    if (h.extra === 'empty') v('no-blank-value', h.sel, '빈 칸', '「자료 없음」', '숫자 열에 빈 칸이 있어요', h.count);
    else v('no-blank-value', h.sel, h.extra ?? '', '「자료 없음」', `「${h.extra}」가 화면에 보여요${q(h.text)}`, h.count);
  }
  for (const h of group(d.panels)) {
    const [how, size] = (h.extra ?? '').split(':');
    if (how === 'dashed') v('no-empty-panel', h.sel, `점선 상자 ${size}px, 한국어 안내 없음`, '내용 또는 한국어 안내 문구', `점선 자리표시 상자만 있어요${q(h.text)}`, h.count);
    else v('no-empty-panel', h.sel, `제목만, 본문 0자 (${size}px)`, '본문 또는 한국어 안내 문구', `제목만 있고 본문이 비었어요${q(h.text)}`, h.count);
  }
  // 1440 is reference only: a mouse does not need 44px
  if (viewport === '390') for (const h of group(d.taps)) v('tap-44', h.sel, `${h.extra}px`, `폭·높이 ≥ ${TAP_MIN}px`, `누르는 곳이 작아요(${h.extra})${q(h.text)}`, h.count);
  for (const h of group(d.cells)) v('cell-one-line', h.sel, `${h.value}줄`, '1줄', `표 칸이 ${h.value}줄로 꺾여요${q(h.text)}`, h.count);
  return out;
}

/** tabular-nums: reported, never failed — kept out of the violation list. */
export type Warning = Omit<Violation, 'rule'> & { rule: 'tabular-nums' };
export function tabularWarnings(d: DesignSnapshot, tab: string, viewport: string): Warning[] {
  return group(d.tabular).map((h) => ({ rule: 'tabular-nums', tab, viewport, selector: h.sel, measured: `font-variant-numeric: ${h.extra || 'normal'}`, expected: 'tabular-nums', message: `숫자 칸이 고정폭 숫자가 아니에요${q(h.text)} (참고, 실패 아님)`, ...(h.count > 1 ? { count: h.count } : {}), source: 'runtime' }));
}

/** The source font hits of scripts/lint-font-size.mjs as violations (tab "소스", no viewport). */
export function staticFontViolations(hits: readonly { file: string; line: number; what: string; value: string; px: number }[], rel: (f: string) => string): Violation[] {
  return hits.map((h) => ({ rule: 'font-min-12', tab: '소스(정적)', viewport: '-', selector: `${rel(h.file)}:${h.line}`, measured: `${+h.px.toFixed(2)}px (${h.what}: ${h.value})`, expected: `≥ ${FONT_FLOOR}px`, message: '소스에 12px 미만 글자 크기 선언이 있어요', source: 'static' as const }));
}

/** Totals per rule, tab and viewport — the REPORT headline numbers come from the same list as the rows. */
export function tally(vs: readonly Violation[]): { total: number; byRule: Record<string, number>; byTab: Record<string, number>; byViewport: Record<string, number> } {
  const byRule: Record<string, number> = {}, byTab: Record<string, number> = {}, byViewport: Record<string, number> = {};
  for (const x of vs) {
    byRule[x.rule] = (byRule[x.rule] ?? 0) + 1;
    byTab[x.tab] = (byTab[x.tab] ?? 0) + 1;
    byViewport[x.viewport] = (byViewport[x.viewport] ?? 0) + 1;
  }
  return { total: vs.length, byRule, byTab, byViewport };
}

/** Readable list, rule by rule: the first `top` rows of each rule and how many more. */
export function formatViolations(vs: readonly Violation[], top = 8): string[] {
  const out: string[] = [];
  for (const rule of Object.keys(DESIGN_RULES) as DesignRule[]) {
    const rows = vs.filter((x) => x.rule === rule);
    if (!rows.length) continue;
    out.push(`### ${DESIGN_RULES[rule].label} (${rule}) — ${rows.length}건`);
    for (const x of rows.slice(0, top)) out.push(`- ${x.tab} · ${x.viewport} · \`${x.selector}\` — 실측 ${x.measured} / 기준 ${x.expected} — ${x.message}${x.count ? ` (같은 곳 ${x.count}개)` : ''}`);
    if (rows.length > top) out.push(`- …나머지 ${rows.length - top}건은 violations.json`);
    out.push('');
  }
  return out;
}
