/** The font floor lint (scripts/lint-font-size.mjs): src/ has nothing under 12px, and a violation of each kind fails. */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { lint, sizeOf } from '../scripts/lint-font-size.mjs';

type Hit = { file: string; line: number; px: number };

describe('font-size 12px 미만 금지', () => {
  it('src/ has no font size under 12px', () => {
    const hits = (lint([fileURLToPath(new URL('.', import.meta.url))]) as Hit[]).map((h) => `${h.file}:${h.line} ${h.px}px`);
    expect(hits).toEqual([]);
    // src/ 전체 스캔은 공유 호스트에서 20~35초 걸린다 — 이 검사만 별도 여유.
  }, 120_000);

  it('reads the smallest size a value can give', () => {
    expect(sizeOf('calc(13px * var(--font-scale, 1))')).toBe(13);
    expect(sizeOf('var(--fs-2xs, 11px)')).toBe(11);
    expect(sizeOf('clamp(10px, 2vw, 14px)')).toBe(10);
    expect(sizeOf('.7rem')).toBeCloseTo(11.2);
    expect(sizeOf('x-small')).toBe(0);
    expect(sizeOf('var(--fs-sm)')).toBeNull();
    expect(sizeOf('inherit')).toBeNull();
    expect(sizeOf('10', true)).toBe(10);
  });

  it('fails on each kind of violation and honours font-floor-ok', () => {
    const dir = mkdtempSync(join(tmpdir(), 'font-floor-'));
    writeFileSync(join(dir, 'a.css'), [
      '/* font-size: 9px in a comment is fine */',
      '.a { font-size: 11px; }',
      '.b { font: 600 10px/1.4 var(--font); }',
      ':root { --fs-tiny: calc(11px * var(--font-scale, 1)); }',
      '.c { font-size: 13px; }',
      '.d { font-size: 9px; } /* font-floor-ok: hidden glyph */',
    ].join('\n'));
    writeFileSync(join(dir, 'b.tsx'), [
      'export const A = () => <text fontSize={10} />;',
      "export const B = { fontSize: '11px' };",
      "export const C = () => <svg><text font-size=\"9\" /></svg>;",
      "ctx.font = '10px sans-serif';",
      'export const D = () => <span style={{ fontSize: 14 }} />;',
    ].join('\n'));
    const hits = (lint([dir]) as Hit[]).map((h) => `${h.file.slice(dir.length + 1)}:${h.line}`);
    expect(hits).toEqual(['a.css:2', 'a.css:3', 'a.css:4', 'b.tsx:1', 'b.tsx:2', 'b.tsx:3', 'b.tsx:4']);
  });
});
