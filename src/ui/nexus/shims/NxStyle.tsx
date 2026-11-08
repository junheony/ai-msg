/**
 * 대시보드 화면 몇 개는 CSS 를 `<style>{…}</style>` 로 그 자리에 박는다. 허브의 CSP(style-src 없음 = default-src 'self')
 * 는 그런 inline <style> 을 막는다 — 보안을 풀지 않고, 같은 CSS 를 CSSOM(adoptedStyleSheets)으로 넣는다(CSP 대상 아님).
 * 넣으면서 빌드 때 .css 파일에 한 것과 같은 규칙을 적용한다: 선택자를 `.nxr` 아래로, html/body/:root → `.nxr`, 글자 14px 바닥.
 * 빌드(nexus-native.vite.ts)가 `<style>` → `<__NxStyle>` 로 바꾸고 이 파일을 import 한다.
 */
import { useInsertionEffect, type ReactNode } from 'react';

const NXR = '.nxr';
const scopeSel = (sel: string): string =>
  sel.split(',').map((raw) => {
    const s = raw.trim();
    if (!s || s.includes(NXR)) return s;
    const root = s.replace(/^(html|body|:root)(?![\w-])/, NXR);
    return root.startsWith(NXR) ? root : `${NXR} ${root}`;
  }).join(', ');

function fix(rules: CSSRuleList): void {
  for (const r of Array.from(rules)) {
    if (r instanceof CSSStyleRule) {
      try { r.selectorText = scopeSel(r.selectorText); } catch { /* 지원 안 하는 선택자 — 그대로 */ }
      const fs = r.style.fontSize;
      const m = /^(\d*\.?\d+)px$/.exec(fs);
      if (m && Number(m[1]) < 14) r.style.fontSize = '14px';
    } else if ('cssRules' in r && !(r instanceof CSSKeyframesRule)) {
      fix((r as CSSGroupingRule).cssRules);
    }
  }
}

const cache = new Map<string, { sheet: CSSStyleSheet; n: number }>();
function acquire(css: string): (() => void) | null {
  if (typeof document === 'undefined' || !('adoptedStyleSheets' in document) || typeof CSSStyleSheet !== 'function') return null;
  let e = cache.get(css);
  if (!e) {
    const sheet = new CSSStyleSheet();
    try { sheet.replaceSync(css); } catch { return null; }
    fix(sheet.cssRules);
    e = { sheet, n: 0 };
    cache.set(css, e);
  }
  if (e.n++ === 0) document.adoptedStyleSheets = [...document.adoptedStyleSheets, e.sheet];
  const held = e;
  return () => {
    if (--held.n === 0) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== held.sheet);
  };
}

const textOf = (children: ReactNode): string =>
  Array.isArray(children) ? children.map(textOf).join('') : typeof children === 'string' || typeof children === 'number' ? String(children) : '';

export function __NxStyle({ css, children }: { css?: string; children?: ReactNode }) {
  const text = css ?? textOf(children);
  useInsertionEffect(() => acquire(text) ?? undefined, [text]);
  return null;
}
export default __NxStyle;
