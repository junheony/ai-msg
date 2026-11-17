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
});
