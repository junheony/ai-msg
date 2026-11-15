/**
 * 리포트 HTML 한 파일을 MSG 화면 안에 안전하게 넣는다.
 *  - 스크립트·프레임·외부 링크·이벤트 속성은 버린다 (손으로 쓴 HTML 이라도 앱 안에서 코드가 돌지 않는다).
 *  - CSS 는 `.qrp-doc` 아래로만 걸리게 선택자를 고쳐 쓰고, 12px 밑 글자는 12px 로 올린다.
 *  - 앱의 CSP 는 인라인 `<style>`·`style=` 를 막는다 → CSS 는 규칙 문자열로 돌려주고(CSSOM 으로 넣는다), 인라인 스타일은 값만 따로 돌려준다.
 */
export const DOC_SCOPE = '.qrp-doc';
export const FONT_FLOOR_PX = 12;

const DROP_TAGS = new Set(['SCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'BASE', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'AUDIO', 'VIDEO', 'SOURCE', 'FRAME', 'FRAMESET', 'TITLE', 'FOREIGNOBJECT']);

/** One declaration block: bad urls out, small font sizes up to the floor, `fixed` turned into `absolute`. */
export function cleanDecls(decls: string): string {
  return decls.split(';').map((d) => d.trim()).filter(Boolean).filter((d) => {
    const v = d.slice(d.indexOf(':') + 1);
    if (!d.includes(':')) return false;
    if (/expression\s*\(|javascript:|behavior\s*:|-moz-binding/i.test(d)) return false;
    return !/url\(\s*(?!["']?data:image)/i.test(v);
  }).map((d) => d
    .replace(/(^|[\s;])font-size\s*:\s*([\d.]+)px/i, (m, pre: string, n: string) => (Number(n) < FONT_FLOOR_PX ? `${pre}font-size:${FONT_FLOOR_PX}px` : m))
    .replace(/^position\s*:\s*fixed/i, 'position:absolute')).join(';');
}

function splitTop(s: string, sep: string): string[] {
  const out: string[] = []; let depth = 0; let cur = '';
  for (const ch of s) {
    if (ch === '(' || ch === '[') depth++; else if (ch === ')' || ch === ']') depth--;
    if (ch === sep && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Report classes get a prefix on both sides (HTML and CSS) so the app's own `.tag` · `.card` · `.chip`… never apply to the report. */
export const CLASS_PREFIX = 'qr-';
const prefixClasses = (sel: string): string => sel.replace(/\.(-?[_a-zA-Z][\w-]*)/g, `.${CLASS_PREFIX}$1`);

function scopeSelector(sel: string, scope: string): string {
  const s = prefixClasses(sel.trim());
  if (!s) return '';
  // `:root` · `html` · `body` (and `html body`) are the report's own page → the wrapper itself
  const rest = s.replace(/^(?::root|html)(?![\w-])\s*/i, '').replace(/^body(?![\w-])\s*/i, '');
  return rest === s ? `${scope} ${s}` : rest ? `${scope} ${rest}` : scope;
}

/** Top-level rule strings, every selector under `scope`. `@media`/`@supports` keep their shape; `@import`·`@font-face`·`@keyframes`… are dropped. */
export function scopeCss(css: string, scope: string = DOC_SCOPE): string[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const walk = (text: string): string[] => {
    const out: string[] = []; let p = 0;
    while (p < text.length) {
      const open = text.indexOf('{', p); const semi = text.indexOf(';', p);
      if (open < 0 && semi < 0) break;
      if (semi >= 0 && (open < 0 || semi < open)) { p = semi + 1; continue; } // `@import …;` · `@charset …;`
      const prelude = text.slice(p, open).trim();
      let depth = 0; let close = text.length;
      for (let j = open; j < text.length; j++) { if (text[j] === '{') depth++; else if (text[j] === '}' && --depth === 0) { close = j; break; } }
      const body = text.slice(open + 1, close);
      p = close + 1;
      if (prelude.startsWith('@')) {
        if (/^@(media|supports)\b/i.test(prelude)) { const inner = walk(body); if (inner.length) out.push(`${prelude}{${inner.join('')}}`); }
        continue;
      }
      const sels = splitTop(prelude, ',').map((x) => scopeSelector(x, scope)).filter(Boolean);
      const decls = cleanDecls(body);
      if (sels.length && decls) out.push(`${sels.join(',')}{${decls}}`);
    }
    return out;
  };
  return walk(src);
}

export interface PreparedDoc {
  /** Scoped top-level CSS rules, ready for `sheet.insertRule`. */
  rules: string[];
  /** The report's own body, already cleaned. Import these into the page. */
  nodes: Node[];
  /** Class of the report's `<main>` (its width/padding rules), applied to the wrapper child. */
  mainClass: string;
  /** Inline styles taken off the elements (`data-qrp-s="n"` → declarations n), to set through CSSOM after mounting. */
  inline: string[];
}

/** Parse + clean. Pure DOM work (DOMParser), nothing is fetched or executed. */
export function prepareDoc(html: string): PreparedDoc {
  // 앱 CSP 는 파싱된 `<style>` 요소에도 콘솔 오류를 낸다 → 파싱 전에 문자열에서 먼저 떼어 낸다.
  const sheets: string[] = [];
  const bare = html.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_m, c: string) => { sheets.push(c); return ''; });
  const d = new DOMParser().parseFromString(bare, 'text/html');
  const css = sheets.join('\n');
  const root = d.body.querySelector('main') ?? d.body;
  const inline: string[] = [];
  const all = Array.from(root.querySelectorAll('*'));
  for (const el of all) {
    if (DROP_TAGS.has(el.tagName.toUpperCase())) { el.remove(); continue; }
    for (const a of Array.from(el.attributes)) {
      const n = a.name.toLowerCase();
      if (n.startsWith('on') || n === 'srcdoc' || n === 'id' || n === 'name' || n === 'target' || n === 'ping') { el.removeAttribute(a.name); continue; }
      // no links and no fetches: `#…` would also fight the page's hash routing; only an inline data image may stay
      if (n === 'href' || n === 'src' || n === 'xlink:href' || n === 'action' || n === 'formaction' || n === 'poster') { if (!(n === 'src' && /^data:image\//i.test(a.value.trim()))) el.removeAttribute(a.name); continue; }
      if (n === 'class') { el.setAttribute('class', a.value.split(/\s+/).filter(Boolean).map((c) => CLASS_PREFIX + c).join(' ')); continue; }
      if (n === 'style') {
        const decls = cleanDecls(a.value);
        el.removeAttribute(a.name);
        if (decls) { el.setAttribute('data-qrp-s', String(inline.length)); inline.push(decls); }
      }
    }
  }
  const nodes = Array.from(root.childNodes);
  return { rules: scopeCss(css), nodes, mainClass: root === d.body ? '' : (root.getAttribute('class') ?? '').split(/\s+/).filter(Boolean).map((c) => CLASS_PREFIX + c).join(' '), inline };
}

/** 차트(svg)는 상자 폭에 맞춰 통째로 줄어든다 → 줄어든 만큼 글자 단위를 키워 화면 글자가 12px 밑으로 내려가지 않게 한다. 폭이 바뀔 때마다 다시 부른다. */
export function fitSvgText(root: ParentNode): void {
  root.querySelectorAll<SVGSVGElement>('svg').forEach((svg) => {
    const vb = svg.viewBox?.baseVal?.width; const w = svg.getBoundingClientRect().width;
    if (!vb || !w) return;
    const scale = w / vb;
    svg.querySelectorAll<SVGTextElement>('text').forEach((t) => {
      const base = Number(t.dataset.qrFs) || parseFloat(getComputedStyle(t).fontSize) || FONT_FLOOR_PX;
      t.dataset.qrFs = String(base);
      t.style.setProperty('font-size', `${Math.ceil(Math.max(base, FONT_FLOOR_PX / scale) * 10) / 10}px`);
    });
  });
}
