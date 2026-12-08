// no-gray audit helpers (run in the page): computed-style probe + screenshot pixel analysis. Used by run.mjs.
// 왜 둘 다: 계산된 색만 보면 겹친 반투명이 만든 회색(amber 칩 위 파랑 14% → 갈색 회색, 12/8 "다시 읽기")을 놓치고,
// 픽셀만 보면 글자 안티앨리어싱을 회색으로 오인한다 — 글자는 계산된 색(알파·opacity 를 배경에 합성), 그 밖(면·선·막대·아이콘)은 픽셀로.
export const probe = () => {
  const num = (s) => s.match(/-?[\d.]+/g).map(Number);
  const colors = (v) => { const o = []; for (const m of v.matchAll(/rgba?\(([^)]*)\)/g)) { const n = num(m[1]); o.push({ r: n[0], g: n[1], b: n[2], a: n[3] ?? 1 }); } return o; };
  const hsl = ({ r, g, b }) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn; return { l, s: d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1)) }; };
  const gray = (c) => { if (c.a < 0.04) return false; const { s, l } = hsl(c); return s < 0.12 && l > 0.15 && l < 0.85; };
  const whiteBlack = (c) => c.a > 0.04 && c.a < 0.96 && ((c.r > 245 && c.g > 245 && c.b > 245) || (c.r < 8 && c.g < 8 && c.b < 8));
  const rows = [];
  const seen = new Set();
  // what the eye gets: the colour's alpha (and every ancestor's opacity) composited over the backgrounds under it
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const bgUnder = (el) => { const chain = []; for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const c = colors(getComputedStyle(e).backgroundColor)[0]; if (c && c.a > 0) chain.push(c); } let acc = { r: 8, g: 13, b: 28, a: 1 }; for (const c of chain.reverse()) acc = over(c, acc); return acc; };
  const sel = (el) => { const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''; return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}`; };
  const push = (el, kind, c, extra = '') => { const key = `${sel(el)}|${kind}|${c.r},${c.g},${c.b},${c.a}`; if (seen.has(key)) return; seen.add(key); rows.push({ sel: sel(el), kind, color: `rgba(${c.r},${c.g},${c.b},${c.a})`, text: (el.textContent || '').trim().slice(0, 30), extra }); };
  const effOpacity = (el) => { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o; };
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const isSvg = el instanceof SVGElement;
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasText) {
      const o0 = effOpacity(el);
      for (const c of colors(cs.color)) {
        if (gray(c)) push(el, 'text', c);
        else if (c.a < 0.96 || o0 < 0.96) { const seen_ = over({ ...c, a: c.a * o0 }, bgUnder(el)); const rr = { r: Math.round(seen_.r), g: Math.round(seen_.g), b: Math.round(seen_.b), a: 1 }; if (gray(rr)) push(el, 'text-blended', rr, `from rgba(${c.r},${c.g},${c.b},${c.a}) opacity ${Math.round(o0 * 100) / 100}`); }
      }
      const o = effOpacity(el); if (o < 0.85) push(el, 'text-opacity', { r: 0, g: 0, b: 0, a: Math.round(o * 100) / 100 }, 'opacity');
    }
    if (cs.backgroundColor) for (const c of colors(cs.backgroundColor)) { if (gray(c)) push(el, 'bg', c); else if (whiteBlack(c)) push(el, 'bg-alpha', c); }
    if (cs.backgroundImage && cs.backgroundImage !== 'none') for (const c of colors(cs.backgroundImage)) { if (gray(c)) push(el, 'bg-image', c); else if (c.r > 245 && c.g > 245 && c.b > 245 && c.a < 0.96 && c.a > 0.04) push(el, 'bg-image-alpha', c); }
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      if (parseFloat(cs[`border${side}Width`]) > 0 && cs[`border${side}Style`] !== 'none') for (const c of colors(cs[`border${side}Color`])) { if (gray(c)) push(el, 'border', c); else if (whiteBlack(c)) push(el, 'border-alpha', c); }
    }
    if (cs.boxShadow && cs.boxShadow !== 'none') for (const c of colors(cs.boxShadow)) { if (gray(c)) push(el, 'shadow', c); else if (c.r > 245 && c.g > 245 && c.b > 245 && c.a > 0.04 && c.a < 0.96) push(el, 'shadow-alpha', c); }
    if (parseFloat(cs.outlineWidth) > 0 && cs.outlineStyle !== 'none') for (const c of colors(cs.outlineColor)) if (gray(c)) push(el, 'outline', c);
    if (isSvg) for (const k of ['fill', 'stroke']) { if (cs[k] && cs[k] !== 'none') for (const c of colors(cs[k])) { if (gray(c)) push(el, k, c); else if (whiteBlack(c)) push(el, k + '-alpha', c); } }
    if (cs.filter && /grayscale|saturate\(0/.test(cs.filter)) push(el, 'filter', { r: 0, g: 0, b: 0, a: 0 }, cs.filter);
    if (el.tagName === 'CANVAS') push(el, 'canvas', { r: 0, g: 0, b: 0, a: 0 }, 'canvas (pixel check)');
  }
  return rows;
};


export const analyse = async (b64) => {
  const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
  const w = img.width, h = img.height;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0);
  const d = cx.getImageData(0, 0, w, h).data;
  const px = (x, y) => { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
  const isGray = (r, g, b) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, dd = mx - mn; if (l <= 0.15 || l >= 0.85) return false; return (dd === 0 ? 0 : dd / (1 - Math.abs(2 * l - 1))) < 0.12; };
  const same = (a, b) => Math.abs(a[0] - b[0]) <= 6 && Math.abs(a[1] - b[1]) <= 6 && Math.abs(a[2] - b[2]) <= 6;
  // a gray is only counted where one colour (±3) runs >= 10 px along a row or a column: fills, borders, rules and bars.
  // Anti-aliased glyph edges never run that long, so white text over navy is not mistaken for gray.
  const RUN = 10;
  const mark = new Uint8Array(w * h);
  const near = (a, b2) => Math.abs(a[0] - b2[0]) <= 3 && Math.abs(a[1] - b2[1]) <= 3 && Math.abs(a[2] - b2[2]) <= 3;
  const sweep = (len, other, at) => {
    for (let o = 0; o < other; o++) {
      let start = 0, base = at(o, 0);
      for (let i = 1; i <= len; i++) {
        const c = i < len ? at(o, i) : null;
        if (c && near(c, base)) continue;
        if (i - start >= RUN && isGray(base[0], base[1], base[2])) for (let j = start; j < i; j++) { const p = at.idx(o, j); mark[p] = 1; }
        start = i; base = c;
      }
    }
  };
  const rowAt = (y, x) => px(x, y); rowAt.idx = (y, x) => y * w + x;
  const colAt = (x, y) => px(x, y); colAt.idx = (x, y) => y * w + x;
  sweep(w, h, rowAt); sweep(h, w, colAt);
  // glyph pixels (any text node's line boxes) are judged by the computed-colour audit, not here
  const tm = new Uint8Array(w * h);
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (!n.textContent.trim()) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    for (const q of r.getClientRects()) {
      const x0 = Math.max(0, Math.floor(q.left)), x1 = Math.min(w, Math.ceil(q.right)), y0 = Math.max(0, Math.floor(q.top)), y1 = Math.min(h, Math.ceil(q.bottom));
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) tm[y * w + x] = 1;
    }
  }
  for (const el of document.querySelectorAll('input, textarea, select')) {
    const q = el.getBoundingClientRect();
    const x0 = Math.max(0, Math.floor(q.left) + 3), x1 = Math.min(w, Math.ceil(q.right) - 3), y0 = Math.max(0, Math.floor(q.top) + 3), y1 = Math.min(h, Math.ceil(q.bottom) - 3);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) tm[y * w + x] = 1;
  }
  const T = 16, tiles = new Map();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!mark[y * w + x] || tm[y * w + x]) continue;
    const c = px(x, y);
    const k = `${Math.floor(x / T)},${Math.floor(y / T)}`; const t = tiles.get(k) ?? { n: 0, x, y, c }; t.n++; tiles.set(k, t);
  }
  const groups = new Map(); let total = 0;
  for (const t of tiles.values()) {
    total += t.n;
    if (t.n < 4) continue;
    const el = document.elementFromPoint(t.x, Math.min(t.y, innerHeight - 1)); if (!el) continue;
    const cs = getComputedStyle(el);
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 3).join('.') : (el.getAttribute('class') ?? '');
    const sel = `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}`;
    const media = /^(IMG|VIDEO|CANVAS|IFRAME)$/.test(el.tagName);
    const key = `${sel}|${t.c.join(',')}`;
    const g = groups.get(key) ?? { sel, px: t.c, tiles: 0, n: 0, media, color: cs.color, bg: cs.backgroundColor, border: cs.borderTopColor, opacity: cs.opacity, fill: cs.fill, stroke: cs.stroke, shadow: cs.boxShadow.slice(0, 60), text: (el.textContent || '').trim().slice(0, 24), at: [t.x, t.y] };
    g.tiles++; g.n += t.n; groups.set(key, g);
  }
  return { total, groups: [...groups.values()].sort((a, b) => b.n - a.n) };
};


export const HOVER_SEL = 'button, a[href], summary, [role="tab"], [role="button"]';
export const hoverProbe = (el) => {
  const cs = getComputedStyle(el); const o = [];
  const num = (s) => s.match(/-?[\d.]+/g).map(Number);
  const gr = (v) => [...v.matchAll(/rgba?\(([^)]*)\)/g)].map((m) => { const n = num(m[1]); return { r: n[0], g: n[1], b: n[2], a: n[3] ?? 1 }; });
  const hs = ({ r, g, b }) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn; return { l, s: d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1)) }; };
  const isG = (c) => { if (c.a < 0.04) return false; const { s, l } = hs(c); return s < 0.12 && l > 0.15 && l < 0.85; };
  const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
  for (const [k, v] of [['color', cs.color], ['bg', cs.backgroundColor], ['border', cs.borderTopColor], ['shadow', cs.boxShadow]]) for (const c of gr(v)) if (isG(c)) o.push({ sel: `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}`, kind: 'hover-' + k, color: `rgba(${c.r},${c.g},${c.b},${c.a})`, text: (el.textContent || '').trim().slice(0, 30) });
  return o;
};
