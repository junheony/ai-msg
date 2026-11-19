// legibility 20261117: the flow screen's sheet never sets text under 12px, and its tables keep numbers right-aligned on one line.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./flow.css', import.meta.url), 'utf8');
const base = readFileSync(new URL('../../styles.css', import.meta.url), 'utf8') + readFileSync(new URL('../trading-tokens.css', import.meta.url), 'utf8');
/** `--fs-xs: calc(13px * …)` → 13 */
const token = (name: string): number | null => { const m = base.match(new RegExp(`${name}:\\s*(?:calc\\()?([\\d.]+)px`)); return m ? Number(m[1]) : null; };

describe('flow.css', () => {
  it('no font size under 12px (px values and the tokens it uses)', () => {
    const sizes = [...css.matchAll(/font-size:\s*([^;}]+)/g)].map((m) => m[1]!.trim());
    expect(sizes.length).toBeGreaterThan(20);
    for (const s of sizes) {
      const px = s.match(/^([\d.]+)px$/), v = s.match(/^var\((--[\w-]+)\)$/);
      if (px) expect(Number(px[1]), s).toBeGreaterThanOrEqual(12);
      else if (v) expect(token(v[1]!), s).toBeGreaterThanOrEqual(12);
      else if (/^(?:clamp|min|max)\(/.test(s)) expect(Math.min(...[...s.matchAll(/([\d.]+)px/g)].map((m) => Number(m[1]))), s).toBeGreaterThanOrEqual(12);
      else expect(s).toMatch(/^(?:inherit|[\d.]+em)$/);
    }
  });
  it('driver tables: numbers right-aligned, one line, fixed-width digits; a narrow column scrolls inside itself instead of overlapping', () => {
    const rule = (sel: string) => css.match(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    expect(rule('.fw-dt .n')).toMatch(/text-align:\s*right/);
    expect(rule('.fw-dt .n')).toMatch(/white-space:\s*nowrap/);
    expect(rule('.fw-dt')).toMatch(/font-variant-numeric:\s*tabular-nums/);
    expect(rule('.fw-dcol')).toMatch(/overflow-x:\s*auto/);
    expect(css).not.toMatch(/fw-liqcol|fw-sweep \.row/); // the old grid rows that let numbers run into each other are gone
  });
  it('re-review 2026-11-17: rail two tiers (label 13 · figure 16/700 · quiet 13 · chip 12/22), and the 390 rules for chips, search, tabs and the sweep table', () => {
    // the last rule for a selector is the one the cascade uses
    const rule = (src: string, sel: string) => [...src.matchAll(new RegExp(`(?:^|\\})[ \\t]*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'gm'))].at(-1)?.[1] ?? '';
    expect(rule(css, '.fw-rail .fw-er b')).toMatch(/font-size:\s*13px/);
    expect(rule(css, '.fw-rv strong')).toMatch(/font-size:\s*16px;\s*font-weight:\s*700/);
    expect(rule(css, '.fw-rv small')).toMatch(/font-size:\s*13px/);
    expect(rule(css, '.fw-rv small')).toMatch(/white-space:\s*nowrap/);
    expect(rule(css, '.fw-rchip')).toMatch(/height:\s*22px/); expect(rule(css, '.fw-rchip')).toMatch(/font-size:\s*12px/);
    expect(rule(css.slice(0, css.lastIndexOf('@media (max-width: 760px)')), '.fw .fw-l3-bar .fw-est-note')).toMatch(/min-height:\s*44px/); // the 390 override only moves it
    // the last 760px block is this re-review's 390 layout
    const m = css.slice(css.lastIndexOf('@media (max-width: 760px)'));
    // 2026-11-18 디자인 린트 tap-44: 검색 44×44, 칩은 얼굴 36px(44 − 위아래 투명 테두리 4px)
    expect(rule(m, '.fw-find')).toMatch(/width:\s*44px;\s*height:\s*44px/);
    expect(rule(m, '.fw-chipbar .fw-chips')).toMatch(/flex-wrap:\s*nowrap;\s*overflow-x:\s*auto/);
    expect(m).toMatch(/\.fw-chips button, \.hub-page\.fw-fit \.fw-chips button \{[^}]*height:\s*44px;\s*border:\s*4px solid transparent/);
    expect(m).toMatch(/\.fw-l3-tabs button, \.fw-fit \.fw-l3-tabs button \{[^}]*height:\s*44px/);
    expect(rule(m, '.fw-l3-tabs button.on')).toMatch(/background:\s*var\(--gauge-track\)/);
    expect(m).toMatch(/\.fw-sweep \.c-cost \{ width: 96px; \} \.fw-sweep \.c-time \{ width: 72px; \}/);
    expect(rule(m, '.fw-sweep td.lb')).toMatch(/font-size:\s*14px/);
    expect(rule(m, '.fw-sweep .lb-px')).toMatch(/flex-basis:\s*100%;\s*font-size:\s*12px/);
    expect(rule(m, '.hub-page.fw-fit .tr-tabs')).toMatch(/mask-image:\s*linear-gradient\(to right, black calc\(100% - 24px\), transparent\)/);
    expect(css).toMatch(/\.fw-scroll\[data-r\] \{ mask-image: linear-gradient\(to right, black calc\(100% - 24px\), transparent\); \}/);
  });
});
