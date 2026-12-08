import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isGray, rewriteGrayColors, rewriteGrayLiterals, rewriteKeptAsset, tintGray } from './noGray';

// 12/8 오너가 빌드 CSS 에서 직접 찾아낸 회색들 — 하나라도 번들에 남으면 안 된다.
const OWNER_FOUND = ['#8b949e', '#6e7681', '#96a39e', '#6b7585', 'rgb(63,63,70)', 'rgb(39,39,42)', 'rgb(212,212,216)', '#b3bcb8', '#8b95a3', '#888888', '#333333', '#9ca3af', '#30363d', '#bbbbbb', 'rgb(156,163,175)', 'rgb(107,114,128)', 'rgb(161,161,170)', '#8a7a6f', '#5b4f48'];

describe('noGray (build step: no gray value reaches the bundle)', () => {
  it('turns every gray the owner found into a blue of the same lightness', () => {
    for (const g of OWNER_FOUND) {
      const out = rewriteGrayColors(`color: ${g}; border: 1px solid ${g}`, { css: true });
      expect(out, g).not.toContain(g);
      const found = [
        ...[...out.matchAll(/#([0-9a-f]{6})/g)].map((m) => [0, 2, 4].map((i) => parseInt(m[1]!.slice(i, i + 2), 16)) as [number, number, number]),
        ...[...out.matchAll(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])] as [number, number, number]),
      ];
      expect(found.length, g).toBe(2);
      for (const rgb of found) expect(isGray(rgb), `${g} → ${rgb}`).toBe(false);
    }
  });
  it('keeps the lightness, so text contrast does not move', () => {
    const [r, g, b] = tintGray([136, 136, 136])!;
    expect(Math.abs((Math.max(r, g, b) + Math.min(r, g, b)) / 510 - 136 / 255)).toBeLessThan(0.02);
    expect(b).toBeGreaterThan(r);
  });
  it('leaves black, white, and colours that are already blue/amber/green alone', () => {
    for (const c of ['#000', '#000000', '#fff', '#ffffff', '#5b9dff', '#f5a524', '#2ecc71', 'rgb(255, 255, 255)', 'rgba(0, 0, 0, .4)', 'var(--line)', '#0b1020']) expect(rewriteGrayColors(`x: ${c}`, { css: true }), c).toBe(`x: ${c}`);
  });
  it('turns white translucency (the fake gray) into the hub blue, keeps its alpha', () => {
    expect(rewriteGrayColors('background: rgba(255,255,255,.08)')).toBe('background: rgba(143,174,242,.08)');
    expect(rewriteGrayColors('background: rgb(255 255 255 / 0.1)')).toBe('background: rgb(143 174 242 / 0.1)');
    expect(rewriteGrayColors('color: #ffffff24')).toBe('color: #8faef224');
    expect(rewriteGrayColors('color: rgba(255,255,255,1)')).toBe('color: rgba(255,255,255,1)');
  });
  it('handles tailwind rgb(r g b / var(--tw-…)) and keeps the tail', () => {
    expect(rewriteGrayColors('color: rgb(156 163 175 / var(--tw-text-opacity))')).toMatch(/^color: rgb\(\d+ \d+ \d+ \/ var\(--tw-text-opacity\)\)$/);
    expect(rewriteGrayColors('color: rgb(156 163 175 / var(--tw-text-opacity))')).not.toContain('156 163 175');
  });
  it('rewrites css colour names only in css mode', () => {
    expect(rewriteGrayColors('color: gray', { css: true })).not.toMatch(/gray/);
    expect(rewriteGrayColors('const gray = 1; grayscale(1)')).toBe('const gray = 1; grayscale(1)');
  });
  it('does not touch id selectors, url(#id) or html entities', () => {
    expect(rewriteGrayColors('a { filter: url(#ccc) } &#999; x#888')).toBe('a { filter: url(#ccc) } &#999; x#888');
  });
  it('js strings: quoted colours and colours inside a template string', () => {
    expect(rewriteGrayLiterals(`stroke:"#ccc",fill:'#666',c:"rgb(130,130,130)"`)).not.toMatch(/#ccc|#666|130,130,130/);
    expect(rewriteGrayLiterals('border:`1px solid #ccc`')).not.toContain('#ccc');
    expect(rewriteGrayLiterals(`c:"#5b9dff",d:"url(#ccc)"`)).toBe(`c:"#5b9dff",d:"url(#ccc)"`);
  });
  it('kept old chunks get the same treatment', () => {
    expect(rewriteKeptAsset('a.css', '.a{color:#8b949e;border:1px solid #333}')).not.toMatch(/#8b949e|#333/);
    expect(rewriteKeptAsset('a.js', 'x={stroke:"#888"}')).not.toContain('#888');
    expect(rewriteKeptAsset('a.png', '#888')).toBe('#888');
  });
});

// 같은 실수 두 번 → 자동 검사 (오너 규칙 12/8): 번들·렌더 검사가 빌드와 push 에서 빠지지 않게 한다.
describe('회색 검사가 자동으로 도는 자리', () => {
  const root = new URL('../../', import.meta.url);
  const read = (p: string) => readFileSync(new URL(p, root), 'utf8');
  it('npm run build 가 끝에 dist 회색 검사를 돈다', () => {
    expect(JSON.parse(read('package.json')).scripts.build).toMatch(/dist-gray\.ts --check/);
  });
  it('pre-push 가 번들 검사와 렌더 감사를 돈다', () => {
    const hook = read('.githooks/pre-push');
    expect(hook).toMatch(/dist-gray\.ts --check/);
    expect(hook).toMatch(/gray-audit\/run\.mjs/);
    expect(hook).toMatch(/src\/build\/noGray\.test\.ts/);
  });
  it('빌드 플러그인이 모두 연결돼 있다 (대시보드·node_modules·옛 chunk)', () => {
    expect(read('vite.config.ts')).toMatch(/noGrayPlugin\(/);
    expect(read('nexus-native.vite.ts')).toMatch(/rewriteGrayColors\(d\.value/);
    expect(read('src/build/keepOldAssets.ts')).toMatch(/rewriteKeptAsset/);
  });
});
