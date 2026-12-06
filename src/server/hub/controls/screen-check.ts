/**
 * 화면 자가검증 루프. A job that touched a screen captures it at 1440 and 390 (real data) before it ends and checks three
 * things: nothing sticks out sideways, no text sits on top of other text, no console errors — and (2026-11-15) no developer
 * text (function and field names, paths, ids, status codes) in what the owner reads (COLLECT_LINES → findDevText). A failed check is fixed in the
 * same job — at most twice — and the result file (`shots/screen-check.json`) is what the grader reads.
 *
 *   collector (COLLECT_PAGE, runs inside the page) → PageSnapshot → judgeSnapshot() → issues in plain Korean
 *   scripts/screen-verify.ts drives the browser, writes the shots + the result file
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { findBrokenKo, findDevText, hasSecret } from '../../../shared/devtext';

export const VIEWPORTS = [{ name: '1440', width: 1440, height: 900 }, { name: '1024', width: 1024, height: 768 }, { name: '390', width: 390, height: 844 }] as const;
/** 1060 sits in the 1024–1100 window the Mac app uses; asked for with --widths, not part of the default three. */
export const WIDTH_1060 = { name: '1060', width: 1060, height: 900 } as const;
/** The viewports a run uses: the default three, or the named ones (1060 included) in the order asked. */
export function pickViewports(widths: readonly string[]): { name: string; width: number; height: number }[] {
  const known = [...VIEWPORTS, WIDTH_1060];
  return widths.length ? widths.flatMap((w) => known.filter((v) => v.name === w)) : [...VIEWPORTS];
}
/** Scroll offsets for `count` evenly spaced looks from the top to the bottom of a pane that can scroll `maxScroll` px; a pane that does not scroll has one. */
export function scrollStops(maxScroll: number, count: number): number[] {
  if (!(maxScroll > 0) || count < 2) return [0];
  return Array.from({ length: count }, (_, i) => Math.round((maxScroll * i) / (count - 1)));
}
/** Runs in the page: marks the pane the hub scrolls in (the one with the most to scroll, or the window) and returns how far it can scroll and how many folds (<details>) the page has. */
export const COLLECT_SCROLLER = `(() => {
  const cands = [...document.querySelectorAll('body *')].filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight - el.clientHeight > 1);
  cands.sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight));
  document.querySelectorAll('[data-qa-scroller]').forEach((e) => e.removeAttribute('data-qa-scroller'));
  const pane = cands[0];
  if (pane) pane.setAttribute('data-qa-scroller', '1');
  const root = document.scrollingElement || document.documentElement;
  const winMax = Math.max(0, root.scrollHeight - innerHeight);
  const paneMax = pane ? pane.scrollHeight - pane.clientHeight : 0;
  return { inPane: !!pane && paneMax >= winMax, maxScroll: Math.max(paneMax, winMax), details: document.querySelectorAll('details').length };
})()`;
/** Page function, called with (offset, inPane): scrolls the pane COLLECT_SCROLLER found. */
export const SCROLL_TO = `((y, inPane) => { const el = inPane ? document.querySelector('[data-qa-scroller]') : (document.scrollingElement || document.documentElement); if (el) el.scrollTop = y; })`;
/** Page function, called with a selector: the element is on screen now (not zero-sized, some of it inside the window). */
export const IS_ON_SCREEN = `((sel) => { const el = document.querySelector(sel); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; })`;

/** The first run plus two fix rounds. */
export const MAX_FIX_ROUNDS = 2;
export const RESULT_FILE = 'screen-check.json';
/** A live hub answers 5xx / drops its websocket now and then; that is not the page's fault, so such a load is measured again (never a real overlap or overflow). */
export const MAX_LOAD_TRIES = 3;
/** Settling: the visible text length must stay the same for SETTLE_STABLE polls in a row, but never wait longer than SETTLE_MAX_MS (streaming screens never stop). */
export const SETTLE_POLL_MS = 300;
export const SETTLE_STABLE = 3;
export const SETTLE_MAX_MS = 6_000;
const TRANSIENT_RE = /^서버 오류 5\d\d$|^불러오기 실패|WebSocket connection|handshake|Failed to load resource: the server responded with a status of 5\d\d|ERR_(CONNECTION|EMPTY_RESPONSE|NETWORK|TIMED_OUT)/i;
/** True when the page loaded with errors and every one of them looks like a hiccup of the server behind it. */
export const onlyTransientErrors = (errors: readonly string[]): boolean => errors.length > 0 && errors.every((e) => TRANSIENT_RE.test(e));
/** True when the last SETTLE_STABLE text lengths are all the same. */
export const isSettled = (lengths: readonly number[]): boolean => lengths.length >= SETTLE_STABLE && lengths.slice(-SETTLE_STABLE).every((n) => n === lengths[lengths.length - 1]);

export interface PageSnapshot {
  innerWidth: number;
  scrollWidth: number;
  /** Visible elements whose right edge is past the window and that are not inside a scroller of their own. */
  sticksOut: { what: string; right: number }[];
  /** Pairs of visible text boxes that cover each other (neither inside the other). */
  overlaps: { a: string; b: string; area: number }[];
  /** Characters of visible text on the page. */
  textLength: number;
  /** console.error / uncaught page errors / failed same-origin requests while the page loaded. */
  errors: string[];
  /** Visible lines the owner reads (COLLECT_LINES); absent from an older collector. */
  lines?: ScreenLine[];
}

export type IssueKind = 'sideways' | 'overlap' | 'console' | 'empty' | 'devtext';
export interface Issue { kind: IssueKind; text: string }

/**
 * The collector, as a function body the browser runs (`page.evaluate`). Plain JS on purpose: it is stringified. A "what" is a
 * short readable label (tag + class + the first words of its text), never an id or a path.
 */
export const COLLECT_PAGE = `(() => {
  const vw = window.innerWidth;
  const label = (el) => {
    const t = (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 24);
    const c = typeof el.className === 'string' ? el.className.trim().split(/\\s+/)[0] : '';
    return el.tagName.toLowerCase() + (c ? '.' + c : '') + (t ? ' "' + t + '"' : '');
  };
  const visible = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || el.closest('[inert]')) return false;
    for (let p = el; p && p !== document.body; p = p.parentElement) if (Number(getComputedStyle(p).opacity) === 0) return false;
    const fold = el.parentElement && el.parentElement.closest('details');
    if (fold && !fold.open && !el.closest('summary')) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const inScroller = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (/(auto|scroll|hidden|clip)/.test(cs.overflowX) && p.getBoundingClientRect().right <= vw + 1) return true;
    }
    return false;
  };
  const clipped = (el, q) => {
    let l = Math.max(q.left, 0), t = Math.max(q.top, 0), r = Math.min(q.right, vw), b = Math.min(q.bottom, window.innerHeight);
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (/(auto|scroll|hidden|clip)/.test(cs.overflowX + cs.overflowY)) { const c = p.getBoundingClientRect(); l = Math.max(l, c.left); t = Math.max(t, c.top); r = Math.min(r, c.right); b = Math.min(b, c.bottom); }
    }
    return { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t };
  };
  const all = Array.from(document.body.querySelectorAll('*')).filter((el) => !/^(SCRIPT|STYLE|NOSCRIPT|SVG|PATH|BR)$/i.test(el.tagName) && !el.closest('svg') && visible(el));
  const sticksOut = [];
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.right > vw + 1 && !inScroller(el) && getComputedStyle(el).position !== 'fixed') sticksOut.push({ what: label(el), right: Math.round(r.right) });
    if (sticksOut.length >= 8) break;
  }
  // text boxes: elements that own a non-empty text node
  const boxes = [];
  for (const el of all) {
    const own = Array.from(el.childNodes).filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim()).join(' ');
    if (!own) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = Array.from(range.getClientRects()).map((q) => clipped(el, q)).filter((q) => q.width > 1 && q.height > 1);
    if (!rects.length) continue;
    boxes.push({ el, rects });
  }
  const opaque = (el) => {
    const c = getComputedStyle(el).backgroundColor;
    if (!c || c === 'transparent') return false;
    const m = c.match(/\\/\\s*([\\d.]+%?)\\s*\\)$/) || c.match(/^rgba\\([^,]+,[^,]+,[^,]+,\\s*([\\d.]+)\\s*\\)$/);
    return !m || parseFloat(m[1]) / (m[1].endsWith('%') ? 100 : 1) === 1;
  };
  const coveredByOpaque = (a, b, x, y) => {
    const top = document.elementFromPoint(x, y);
    if (!top) return false;
    const owner = a.contains(top) ? a : b.contains(top) ? b : null;
    if (!owner) return false;
    for (let e = top; e; e = e.parentElement) { if (opaque(e)) return true; if (e === owner) break; }
    return false;
  };
  const scrolledSticky = (el) => {
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      if (getComputedStyle(p).position !== 'sticky') continue;
      for (let s = p.parentElement; s; s = s.parentElement) {
        if (s === document.body || s === document.documentElement) return window.scrollY > 0;
        if (/(auto|scroll)/.test(getComputedStyle(s).overflowY)) return s.scrollTop > 0;
      }
    }
    return false;
  };
  const overlaps = [];
  const inter = (p, q) => Math.max(0, Math.min(p.right, q.right) - Math.max(p.left, q.left)) * Math.max(0, Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top));
  outer: for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (scrolledSticky(a.el) !== scrolledSticky(b.el)) continue;
      for (const p of a.rects) for (const q of b.rects) {
        const area = inter(p, q);
        const small = Math.min(p.width * p.height, q.width * q.height);
        // 4px of slack in both directions: line boxes of stacked lines touch by a pixel or two
        const w = Math.min(p.right, q.right) - Math.max(p.left, q.left), h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
        if (w > 4 && h > 4 && area > small * 0.2) { if (coveredByOpaque(a.el, b.el, (Math.max(p.left, q.left) + Math.min(p.right, q.right)) / 2, (Math.max(p.top, q.top) + Math.min(p.bottom, q.bottom)) / 2)) continue; overlaps.push({ a: label(a.el), b: label(b.el), area: Math.round(area) }); continue outer; }
      }
      if (overlaps.length >= 8) break outer;
    }
  }
  return { innerWidth: vw, scrollWidth: document.documentElement.scrollWidth, sticksOut, overlaps, textLength: (document.body.innerText || '').trim().length };
})()`;

/** One line the owner reads: its own text, the whole sentence it sits in (`full`, as rendered), and a tooltip's text. */
export interface ScreenLine { where: string; line: string; full?: string; tip?: boolean }

/**
 * Every line of text the owner sees without opening anything: own text of visible elements, closed 자세히 folds, the
 * agents' fold (.agent-detail, [data-devtext]) and form fields left out, as is the terminal's own conversation (that is a
 * chat with an agent, not the hub talking). `where` is the nearest test id or heading, for a FOUND list.
 */
export const COLLECT_LINES = `(() => {
  const SKIP = '.agent-detail, [data-devtext], script, style, noscript, textarea, input, select, svg, .xterm, .msg-bubble, .turn-body, .md-body, pre, code.term';
  const vis = (el) => (el.checkVisibility ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : !!el.getClientRects().length);
  const where = (el) => {
    const t = el.closest('[data-testid]');
    const sec = el.closest('section, article, li, details, [role=dialog]');
    const h = sec && sec.querySelector('h1, h2, h3, h4, summary');
    return [t ? t.getAttribute('data-testid') : '', h ? (h.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 30) : ''].filter(Boolean).join(' · ');
  };
  const out = [];
  const seen = new Set();
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest(SKIP)) continue;
    const d = el.closest('details');
    if (d && !d.open && !el.closest('summary')) continue;
    const tip = el.getAttribute('title');
    const own = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').replace(/\\s+/g, ' ').trim();
    if ((!own && !tip) || !vis(el)) continue;
    const w = where(el);
    // a tooltip is read on hover: a path or a key there is on the screen too (P0-1)
    // data-tip-user: the owner's own conversation text inside the tooltip is not the hub's wording — cut only that part
    if (tip && tip.trim()) { const mine = (el.getAttribute('data-tip-user') || '').trim(); const t = (mine ? tip.split(mine).join(' ') : tip).replace(/\\s+/g, ' ').trim(); const k = w + '|tip|' + t; if (t && !seen.has(k)) { seen.add(k); out.push({ where: w + ' · 툴팁', line: t, tip: true }); } }
    if (!own) continue;
    const key = w + '|' + own;
    if (seen.has(key)) continue;
    seen.add(key);
    // the sentence as rendered, for the broken-sentence check: own text alone splits "<b>BTC</b>가" into "가"
    const full = el.children.length ? (el.innerText || '').replace(/\\s+/g, ' ').trim() : own;
    out.push({ where: w, line: own, full: full.length > 600 ? full.slice(0, 600) : full });
  }
  return out;
})()`;

/**
 * Lines with developer text or a broken sentence, one issue each: where it is, the text that is not the owner's words.
 * A key or its folder is named only by kind ("키 경로"): the issue list is written to files and read by agents.
 */
export function devTextIssues(lines: readonly ScreenLine[]): string[] {
  const seenFull = new Set<string>();
  return lines.flatMap(({ where, line, full }) => {
    const at = where ? ` (${where})` : '';
    const out: string[] = [];
    if (hasSecret(line)) out.push(`키·비밀 경로가 보여요${at} — 마스킹 말고 아예 빼야 해요`);
    const hits = findDevText(line).filter((h) => h.kind !== 'secret');
    if (hits.length) out.push(`개발자 글자 ${hits.map((h) => `「${h.text}」`).join(' ')}${at} — 오너 말로 바꾸거나 개발자 보기 접힘으로`);
    const sentence = full ?? line;
    if (!seenFull.has(sentence)) {
      seenFull.add(sentence);
      const broken = findBrokenKo(sentence);
      if (broken.length && !hasSecret(sentence)) out.push(`깨진 문장 ${broken.map((b) => `「${b.text}」(${b.kind})`).join(' ')}${at} — 빠진 말 없이 문장 전체를 다시 써야 해요`);
    }
    return out;
  });
}

/** A refused live-socket handshake (`WebSocket connection to 'ws://host/ws' failed`). Only dropped when the run says the host has no live socket (`--no-live-socket`, a read-only preview); against a live hub it still fails. Every other console error always counts. */
export const isLiveSocketNoise = (e: string): boolean => /^WebSocket connection to '[^']*\/ws[^']*' failed/.test(e);

/** One page at one width → what is wrong, in words the owner could read. */
export function judgeSnapshot(s: PageSnapshot, viewport: string, opts: { noLiveSocket?: boolean } = {}): Issue[] {
  const out: Issue[] = [];
  if (s.textLength < 20) out.push({ kind: 'empty', text: `${viewport}: 화면에 글자가 거의 없어요(빈 화면이거나 불러오지 못함)` });
  if (s.scrollWidth > s.innerWidth + 1) out.push({ kind: 'sideways', text: `${viewport}: 옆으로 ${s.scrollWidth - s.innerWidth}px 넘쳐서 가로 스크롤이 생겨요` });
  for (const x of s.sticksOut.slice(0, 3)) out.push({ kind: 'sideways', text: `${viewport}: ${x.what} 이(가) 화면 오른쪽 밖으로 ${x.right - s.innerWidth}px 나가요` });
  for (const o of s.overlaps.slice(0, 4)) out.push({ kind: 'overlap', text: `${viewport}: ${o.a} 와(과) ${o.b} 글자가 겹쳐요` });
  for (const e of s.errors.filter((m) => !(opts.noLiveSocket && isLiveSocketNoise(m))).slice(0, 3)) out.push({ kind: 'console', text: `${viewport}: 콘솔 오류 — ${e.slice(0, 120)}` });
  for (const d of devTextIssues(s.lines ?? []).slice(0, 5)) out.push({ kind: 'devtext', text: `${viewport}: ${d}` });
  return out;
}

export interface ScreenCheck {
  /** Which run of the check this is: 1 = first, 2–3 = after a fix. */
  round: number;
  at: string;
  pass: boolean;
  /** Failed on the last allowed round: the job stops fixing and says so in its REPORT (STATUS: PARTIAL / BLOCKED). */
  exhausted: boolean;
  pages: { page: string; viewport: string; shot: string; issues: Issue[]; /** "2/6": the second of six scroll looks (--sections) */ section?: string; /** folds (<details>) on the page; 0 = nothing to unfold */ details?: number }[];
  /** All issues, one plain line each. */
  failed: string[];
}

/** The result of one round from its pages. `round` > MAX_FIX_ROUNDS + 1 is not possible: the last one is `exhausted`. */
export function summarize(pages: ScreenCheck['pages'], round: number, at: string): ScreenCheck {
  const failed = pages.flatMap((p) => p.issues.map((i) => (pages.length > 1 && p.page ? `${p.page} · ${i.text}` : i.text)));
  const pass = failed.length === 0;
  return { round, at, pass, exhausted: !pass && round >= MAX_FIX_ROUNDS + 1, pages, failed };
}

/** The round the next run is: one more than the last stored result while that one failed, else 1. */
export async function nextRound(dir: string): Promise<number> {
  try {
    const last = JSON.parse(await fs.readFile(path.join(dir, RESULT_FILE), 'utf8')) as Partial<ScreenCheck>;
    return last.pass === false && typeof last.round === 'number' ? Math.min(last.round + 1, MAX_FIX_ROUNDS + 1) : 1;
  } catch { return 1; }
}

/** What the grader is told about a job's stored result (null = none was kept). */
export function screenFact(raw: string | null): { pass: boolean; round: number; exhausted: boolean; failed: string[]; shots: number } | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Partial<ScreenCheck>;
    if (typeof j.pass !== 'boolean') return null;
    return { pass: j.pass, round: typeof j.round === 'number' ? j.round : 1, exhausted: j.exhausted === true, failed: (Array.isArray(j.failed) ? j.failed : []).filter((x): x is string => typeof x === 'string').slice(0, 6), shots: Array.isArray(j.pages) ? j.pages.length : 0 };
  } catch { return null; }
}

/** A brief that changes a screen: UI words, a UI path or a viewport size (the rules footer itself is not part of `brief`). */
export const SCREEN_WORK_RE = /\bUI\b|\bUX\b|화면|스크린샷|리디자인|재디자인|redesign|레이아웃|반응형|\.css\b|src\/ui\/|studio\/[\w./-]*\.html|\b1440\b|\b390\b|프론트엔드|frontend/i;
export const touchesScreen = (brief: string): boolean => SCREEN_WORK_RE.test(brief);

/** The rules a screen job gets in its BRIEF.md footer. */
export function screenFooter(jobDir: string, home: string): string[] {
  const j = jobDir.startsWith(home + path.sep) ? `~/${jobDir.slice(home.length + 1)}` : jobDir;
  return [
    '- 디자인 린트 (화면 작업이면 자동, 샷을 디자이너 검수에 보내기 전에): 마지막 커밋을 빌드한 뒤',
    `  \`npm run test:design -- --tabs <바꾼 탭> --out ${j}/design-lint\` (허브 탭, 이 체크아웃의 dist/ui 를 빈 포트에 띄워 허브 자료는 읽기만) 또는 \`--url <화면 주소>\` 를 돌린다. 390·1440 에서 12px 미만 글자, 칩 줄바꿈, 시간·숫자 열 고정 폭, 가로 넘침, 개발자 글자, NaN·빈 칸, 빈 패널, 390 누르는 곳 44px, 표 칸 한 줄을 실측한다.`,
    `  종료 코드 1이면 바꾼 화면의 위반부터 고친다. \`${j}/design-lint/violations.json\` 이 디자이너 점검표의 측정 항목(12px·넘침·개발자 글자·빈 패널·44px·셀 한 줄)의 근거다 — 샷만 보고 통과로 적지 않는다. REPORT 에 \`디자인 린트: 위반 <n>건\` 줄을 적는다.`,
    '- 화면 자가검증 (화면을 바꾸는 작업이라 자동으로 붙음): 끝내기 전에 마지막 커밋을 빌드해 실데이터로 띄운 뒤',
    `  \`npm run screen:verify -- --url <화면 주소> [--url …] --out ${j}/shots --tag <커밋 해시 앞 7자리>\` 를 돌린다. 1440·390 으로 찍어 가로 넘침·글자 겹침·콘솔 오류·개발자 글자(함수·필드 이름, 경로, id, 영어 상태 코드)를 본다. 허브 /ws 가 없는 읽기 전용 미리보기에 돌릴 때만 \`--no-live-socket\` 을 붙인다(실제 허브에는 붙이지 않는다).`,
    `  실패(종료 코드 1)면 같은 작업에서 고치고 다시 돌린다 — 고치는 기회는 최대 2번. 3번째에도 실패하면 고치지 말고 \`${j}/shots/screen-check.json\` 의 실패 줄을 REPORT 에 그대로 적고 \`STATUS: PARTIAL: 화면 검증 실패\` 로 닫는다.`,
    '  REPORT 에 `화면 검증: 통과|실패 (<n>번째 실행)` 줄과 샷 경로를 적는다. 채점자가 `screen-check.json` 과 샷을 직접 확인한다. 디자이너 역할 점검표가 있으면 그 "겹침 없음" 항목은 이 결과로 채운다.',
  ];
}
