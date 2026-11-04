// BRIEF13 layout audit, evaluated in the page (an expression). Returns counts plus up to 8 samples per kind:
//   hscroll  — the page itself scrolls sideways
//   offscreen — a visible text line ends past the viewport edge (and is not inside a sideways scroller)
//   split    — a text run of 3+ characters is broken onto one line per character
//   overlap  — two different text runs paint on top of each other
//   clipped  — text cut by an overflow:hidden box without an ellipsis
//   small    — a touch target under 32px on a touch screen
(() => {
  const vw = document.documentElement.clientWidth;
  const out = { hscroll: 0, offscreen: [], split: [], overlap: [], clipped: [], small: [] };
  if (document.documentElement.scrollWidth > vw + 1) out.hscroll = document.documentElement.scrollWidth - vw;
  const name = (el) => {
    const parts = [];
    for (let e = el; e && e !== document.body && parts.length < 3; e = e.parentElement) {
      const cls = typeof e.className === 'string' ? e.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
      parts.unshift(e.tagName.toLowerCase() + (cls ? '.' + cls : '') + (e.dataset?.testid ? `[${e.dataset.testid}]` : ''));
    }
    return parts.join('>');
  };
  const hidden = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return true;
      if (s.position === 'absolute' && (s.clip === 'rect(0px, 0px, 0px, 0px)' || s.clipPath === 'inset(50%)')) return true;
      if (e.tagName === 'DETAILS' && !e.open && e !== el && ![...e.children].some((c) => c.tagName === 'SUMMARY' && c.contains(el))) return true; // a closed section's body; its own summary shows
      if (e.getAttribute?.('aria-hidden') === 'true' && e.tagName !== 'svg') { /* still painted */ }
    }
    return false;
  };
  // nearest box that clips the text (its own element included: an ellipsis span paints only inside itself)
  const clipOf = (el) => {
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') return { el: e, rect: e.getBoundingClientRect(), scroll: s.overflowX === 'auto' || s.overflowX === 'scroll' };
    }
    return null;
  };
  const inScroller = (el) => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const x = getComputedStyle(e).overflowX; if (x === 'auto' || x === 'scroll') return true; } return false; };
  const fixedIn = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).position === 'fixed' && !e.matches('.app')) return true; return false; };
  const isFrame = (el) => !!el.closest('iframe');
  const runs = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'OPTION'].includes(el.tagName) || isFrame(el) || hidden(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
    if (!rects.length) continue;
    // painted: skip text under another layer (the terminal under the hub overlay): the topmost box at the text's centre
    // sits in an overlay the text is not in. Two runs in the same layer painting over each other are kept: that is the
    // overlap this audit is for.
    const c0 = rects[0], hit = document.elementFromPoint(Math.min(vw - 1, Math.max(0, (c0.left + c0.right) / 2)), (c0.top + c0.bottom) / 2);
    if (!hit) continue;
    const layer = (e) => e.closest('.hub-overlay, .modal-backdrop, .sheet-backdrop, .drawer-backdrop');
    if (!(hit === el || el.contains(hit) || hit.contains(el)) && layer(hit) && layer(hit) !== layer(el) && !layer(el)?.contains(layer(hit))) continue;
    const clip = clipOf(el);
    const text = n.textContent.trim();
    // split: one glyph per line
    const chars = [...text.replace(/\s+/g, '')].length;
    if (chars >= 3) {
      const lines = new Set(rects.map((r) => Math.round(r.top))).size;
      if (lines >= Math.max(3, chars * 0.6)) out.split.push(`${name(el)} “${text.slice(0, 20)}” ${lines} lines`);
    }
    for (const r of rects) {
      let vis = r;
      if (clip) {
        const c = clip.rect;
        if (r.right <= c.left + 1 || r.left >= c.right - 1 || r.bottom <= c.top + 1 || r.top >= c.bottom - 1) continue; // scrolled/clipped away
        vis = { left: Math.max(r.left, c.left), right: Math.min(r.right, c.right), top: Math.max(r.top, c.top), bottom: Math.min(r.bottom, c.bottom) };
      }
      if (!inScroller(el) && r.right > vw + 1 && r.left < vw + 400) out.offscreen.push(`${name(el)} “${text.slice(0, 20)}” right=${Math.round(r.right)}`);
      runs.push({ n, el, text, ...{ left: vis.left, right: vis.right, top: vis.top + scrollY, bottom: vis.bottom + scrollY } });
    }
  }
  // overlap between runs of different text nodes (ignore ≤2px kiss and ruby-like stacking within one element)
  runs.sort((a, b) => a.top - b.top);
  const seen = new Set();
  for (let i = 0; i < runs.length; i++) {
    const a = runs[i];
    for (let j = i + 1; j < runs.length && runs[j].top < a.bottom - 2; j++) {
      const b = runs[j];
      if (a.n === b.n) continue;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 2 && h > 3) {
        const pa = getComputedStyle(a.el).position, pb = getComputedStyle(b.el).position;
        // a fixed/sticky layer over scrolled content is not a layout collision in a full-page shot taken at scroll 0
        if ([pa, pb].includes('fixed') || fixedIn(a.el) || fixedIn(b.el)) continue;
        const k = `${name(a.el)}|${name(b.el)}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.overlap.push(`“${a.text.slice(0, 16)}” × “${b.text.slice(0, 16)}” (${name(a.el)} / ${name(b.el)})`);
      }
    }
  }
  // clipped text without ellipsis
  for (const el of document.body.querySelectorAll('*')) {
    if (isFrame(el) || !el.childNodes.length) continue;
    const s = getComputedStyle(el);
    if (s.overflowX !== 'hidden' && s.overflowX !== 'clip') continue;
    if (s.textOverflow === 'ellipsis' || el.scrollWidth <= el.clientWidth + 1) continue;
    if (!el.textContent.trim() || hidden(el) || el.clientWidth === 0) continue;
    if (['IMG', 'SVG', 'CANVAS', 'VIDEO'].includes(el.tagName) || el.closest('pre, code, .xterm')) continue;
    const ownText = [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
    if (ownText) out.clipped.push(`${name(el)} “${el.textContent.trim().slice(0, 20)}” ${el.scrollWidth}>${el.clientWidth}`);
  }
  if (matchMedia('(pointer: coarse)').matches) {
    for (const el of document.querySelectorAll('button, a[href], [role=button], [role=tab], summary, select, input:not([type=hidden])')) {
      if (isFrame(el) || hidden(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (el.tagName === 'A' && getComputedStyle(el).display === 'inline' && el.closest('p, li')) continue; // inline link in prose
      if (r.height < 32 || r.width < 32) out.small.push(`${name(el)} “${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 14)}” ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
  }
  const summary = { hscroll: out.hscroll };
  for (const k of ['offscreen', 'split', 'overlap', 'clipped', 'small']) { summary[k] = out[k].length; summary[k + 'S'] = out[k].slice(0, 8); }
  return summary;
})()
