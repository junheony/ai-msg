import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { QrMetric } from '../../shared/quant-research';
import { keyMetrics } from './QuantResearch';

/**
 * 회색 없애기 (오너 2026-12-07 "이거 UX/UI 맞아? 보기가 좀 별로야"): 글자·선 토큰은 남색 기운이 있는 잉크이고, 활성 CSS·TSX 에는
 * 무채색 회색 hex(#6x–#Bx 근처)나 흰색 투명도 글자·선이 남지 않는다. 대비는 scripts/contrast-ink.mjs 가 따로 본다.
 * lacquer.css · hub-themes.css · styles.css 의 옛 테마 값은 ink.css(:root:root, 마지막)가 덮으므로 이 검사에서 뺀다.
 */
const ui = join(__dirname, '..');
const ink = readFileSync(join(__dirname, 'ink.css'), 'utf8');
const tok = (name: string): string => new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(ink)?.[1] ?? '';
const rgb = (h: string): number[] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lin = (c: number): number => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = ([r, g, b]: number[]): number => 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
const ratio = (a: string, b: string): number => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

describe('회색 없애기 · 토큰', () => {
  it('글자 세 단계와 선은 남색 기운이 있다 (파랑 − 빨강: 제목색 ≥ 10, 나머지 ≥ 20)', () => {
    for (const t of ['--fg-strong', '--fg', '--muted', '--faint', '--line', '--line-strong']) {
      const [r, , b] = rgb(tok(t));
      expect(b! - r!, t).toBeGreaterThanOrEqual(t === '--fg-strong' ? 10 : 20);
    }
  });
  it('글자 세 단계는 바탕 · 카드 · 칸 위에서 4.5:1 이상, 본문 두 단계는 7:1 이상', () => {
    for (const s of ['--bg', '--sidebar', '--panel', '--bg-raised']) {
      expect(ratio(tok('--fg-strong'), tok(s)), `T1 on ${s}`).toBeGreaterThanOrEqual(7);
      expect(ratio(tok('--fg'), tok(s)), `T2 on ${s}`).toBeGreaterThanOrEqual(7);
      expect(ratio(tok('--muted'), tok(s)), `T3 on ${s}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('보조 글자(T3)는 더 어두워지지 않는다: --faint = --muted', () => {
    expect(tok('--faint').toLowerCase()).toBe(tok('--muted').toLowerCase());
  });
});

describe('회색 없애기 · 남은 무채색 hex', () => {
  const LEGACY = new Set(['hub/lacquer.css', 'hub/hub-themes.css', 'styles.css', 'mini/mini.css']);
  const walk = (dir: string, out: string[] = []): string[] => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) { if (f !== 'node_modules' && f !== 'dist') walk(p, out); }
      else if (/\.(css|tsx?)$/.test(f) && !/\.test\.tsx?$/.test(f)) out.push(p);
    }
    return out;
  };
  it('활성 CSS·TSX 에 회색 hex(채도 차 ≤ 28, 밝기 #40–#D0) 와 rgba(255,255,255,a) 가 없다', () => {
    const bad: string[] = [];
    for (const p of walk(ui)) {
      const rel = relative(ui, p);
      if (LEGACY.has(rel)) continue;
      const text = readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of text.matchAll(/#([0-9a-fA-F]{6})\b/g)) {
        const [r, g, b] = rgb(`#${m[1]}`) as [number, number, number];
        if (Math.max(r, g, b) - Math.min(r, g, b) <= 28 && Math.max(r, g, b) >= 0x40 && Math.max(r, g, b) <= 0xd0) bad.push(`${rel}: #${m[1]}`);
      }
      for (const m of text.matchAll(/rgba?\(\s*255\s*,\s*255\s*,\s*255\s*,\s*\.?\d[\d.]*\)/g)) if (!/lightbox|img-crop/.test(text.slice(Math.max(0, m.index! - 160), m.index))) bad.push(`${rel}: ${m[0]}`);
    }
    expect(bad).toEqual([]);
  });
});

describe('QUANT 칸 크기', () => {
  const m = (label: string): QrMetric => ({ label, value: '1' }) as QrMetric;
  it('칸이 4개 이하면 모두 같은 크기', () => {
    expect([...keyMetrics([m('a'), m('b'), m('c'), m('d')])]).toEqual([]);
  });
  it('5개 이상이면 실현 손익 · 체결율이 큰 칸(최대 2개)', () => {
    expect([...keyMetrics([m('Q'), m('실현 손익'), m('CYS'), m('체결율'), m('지연'), m('ERA')])]).toEqual(['실현 손익', '체결율']);
  });
  it('핵심 이름이 없으면 첫 칸 하나만 크게', () => {
    expect([...keyMetrics([m('a'), m('b'), m('c'), m('d'), m('e')])]).toEqual(['a']);
  });
});

describe('손익 색은 파랑을 쓰지 않는다', () => {
  it('트레이딩 첫 화면이 --ok 를 파랑으로 덮지 않는다', () => {
    const css = readFileSync(join(__dirname, 'trading-glance.css'), 'utf8');
    expect(css).not.toMatch(/--ok:\s*#5[Bb]9[Dd][Ff]{2}/);
    expect(css).not.toMatch(/--tc-ok:\s*#5[Bb]9[Dd][Ff]{2}/);
  });
  it('#5A6E9C · #4A5F8F 는 차트 선·면만, 글자색(color)에는 안 쓴다', () => {
    const ui = join(__dirname, '..');
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) { if (f !== 'node_modules' && f !== 'dist') walk(p, out); }
        else if (/\.(css|tsx?)$/.test(f) && !/\.test\.tsx?$/.test(f)) out.push(p);
      }
      return out;
    };
    const bad: string[] = [];
    for (const file of walk(ui)) {
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of text.matchAll(/(?:^|[;{\s])color\s*:\s*([^;]+)/g)) {
        if (/#5A6E9C|#4A5F8F/i.test(m[1]!)) bad.push(`${relative(ui, file)}: ${m[1]!.trim()}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
