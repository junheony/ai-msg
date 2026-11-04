import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// hub-themes.css invariants: colours live only in the three theme token blocks, text follows the type scale, motion
// stops under prefers-reduced-motion, and nothing loads from outside.
const css = readFileSync(join(__dirname, 'hub-themes.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const TOKEN_BLOCK = /^:root\[data-hub-theme="(\w+)"\] \.app:not\(\[data-terminal\]\) \{[\s\S]*?^\}/gm;
const COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(/gi;

describe('hub-themes.css', () => {
  it('has one token block per theme', () => {
    expect([...css.matchAll(TOKEN_BLOCK)].map((m) => m[1])).toEqual(['glass', 'arcade', 'pastel']);
  });

  it('keeps colour literals inside the token blocks', () => {
    const rest = css.replace(TOKEN_BLOCK, '');
    expect(rest.match(COLOUR) ?? []).toEqual([]);
  });

  it('sizes text with the --fs-* scale only', () => {
    const sizes = [...css.matchAll(/font-size\s*:\s*([^;]+);/g)].map((m) => (m[1] ?? '').trim());
    expect(sizes.length).toBeGreaterThan(5);
    expect(sizes.filter((v) => v !== 'inherit' && !/^var\(--fs-[\w-]+\)$/.test(v))).toEqual([]);
  });

  it('turns animation off under prefers-reduced-motion', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*animation: none/);
  });

  it('loads no external fonts or images', () => {
    expect(css).not.toMatch(/@import|@font-face|url\(\s*['"]?(?:https?:)?\/\//i);
  });
});
