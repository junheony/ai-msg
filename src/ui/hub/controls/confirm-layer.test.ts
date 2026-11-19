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

  it('390: the sheet is one column whose button row holds both 취소 and the confirm button (never one alone)', () => {
    const src = readFileSync(new URL('./Confirm.tsx', import.meta.url), 'utf8');
    const acts = /<div className="ctl-actions">([\s\S]*?)<\/div>/.exec(src)?.[1] ?? '';
    expect(acts).toContain('>취소</button>');
    expect(acts).toMatch(/\{busy \? '보내는 중…' : confirmLabel\}/);
    // the 390 sheet keeps its own scroll, so a long body pushes nothing below the screen's bottom edge
    expect(css('./controls.css')).toMatch(/\.ctl-modal \{[^}]*max-height: 86dvh;[^}]*overflow-y: auto/);
  });

  it('no text on the dialog or the 자동 처리 record is under 12px', () => {
    const px = (src: string, sel: RegExp) => [...src.matchAll(new RegExp(`${sel.source}\\s*\\{([^}]*)\\}`, 'g'))].flatMap((m) => [...(m[1] ?? '').matchAll(/(?:font-size|--fs-[a-z0-9-]+):\s*(?:calc\()?(\d+(?:\.\d+)?)px/g)].map((x) => Number(x[1])));
    const ctl = px(css('./controls.css'), /\.ctl-modal(?: h2)?/);
    const gl = css('../glance.css');
    const auto = [...px(gl, /\.gl-health/), ...px(gl, /\.gl-past-list li/), ...px(gl, /\.gl-quiet/)];
    expect(ctl.length).toBeGreaterThan(0);
    expect(auto).toHaveLength(3);
    for (const n of [...ctl, ...auto]) expect(n).toBeGreaterThanOrEqual(12);
    // the button takes the line's size, it sets none of its own
    expect(gl).toMatch(/\.gl-auto-btn \{[^}]*font: inherit/);
    expect(/\.gl-auto-(?:btn|done)[^{]*\{[^}]*font-size/.test(gl)).toBe(false);
  });
});
