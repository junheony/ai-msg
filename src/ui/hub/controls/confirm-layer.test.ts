/** 확인창 (어제 디자이너 점검 2026-11-17): at 390 the bottom tab bar covered the sheet's 취소 · 승인; at 1440 the title broke inside a word. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
const zOf = (src: string, sel: RegExp) => Number(new RegExp(`${sel.source}\\s*\\{[^}]*?z-index:\\s*(\\d+)`).exec(src)?.[1]);

describe('확인창', () => {
  it('an open dialog lifts its layer over the tab bar (.rail), so 취소 · 승인 are never under it', () => {
    const rail = zOf(css('../../styles.css'), /\n\.rail/);
    // .shell-main isolates its stacking (lacquer.css), so the lift must be on it, not on anything inside it
    expect(css('../lacquer.css')).toMatch(/\.shell-main \{[^}]*isolation: isolate/);
    const open = zOf(css('./controls.css'), /\.shell-main:has\(\.ctl-backdrop\)/);
    expect(rail).toBeGreaterThan(0);
    expect(open).toBeGreaterThan(rail);
  });

  it('a Korean title breaks between words, not inside one (「작/업」)', () => {
    expect(css('./controls.css')).toMatch(/\.ctl-modal h2 \{[^}]*word-break: keep-all/);
  });
});
