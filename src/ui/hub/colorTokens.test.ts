import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 재채점 P0-3 (2026-11-15): 카드 색은 관제 잉크 토큰(ink.css)에서만 온다. 스테이블 정하실 일 카드가 「주황 9% 섞기」로
 * #1f1e19 처럼 토큰 밖 색이 됐던 일을 다시 막는다.
 *  1) 공통 블록·스테이블·X·Telegram 의 CSS 는 색 글자(#hex · rgb() · hsl() …)를 쓰지 않고 var(--토큰) 만 쓴다.
 *  2) 이 파일들은 배경을 color-mix 로 섞지 않는다 (섞은 배경은 토큰 밖 색).
 *  3) 앱 전체 CSS·TSX 어디에도 #1f1e19 가 없다. 4) 패널 토큰은 #111A2E.
 */
const here = __dirname;
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const read = (p: string) => strip(readFileSync(join(here, p), 'utf8'));
const COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(/gi;
/** 토큰만 쓰는 파일 (이번 범위). 다른 화면의 하드코딩 색은 다음 작업에서 이 목록에 하나씩 넣는다. */
export const TOKEN_ONLY = ['stable.css', 'xtg.css', 'controls/tabfocus.css', 'controls/tabnext.css', 'attention.css', 'activity.css', 'infra.css', 'infra-map.css', 'game/game.css', 'tabhero.css'];

function tokens(): Map<string, string> {
  const ink = read('ink.css');
  const m = new Map<string, string>();
  for (const [, k, v] of ink.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) if (k && v && !m.has(k)) m.set(k, v.trim().toLowerCase());
  return m;
}
function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { if (f !== 'node_modules' && f !== 'dist') walk(p, out); }
    else if (/\.(css|tsx?)$/.test(f) && !/\.test\.tsx?$/.test(f)) out.push(p);
  }
  return out;
}

describe('색은 토큰에서만 (P0-3)', () => {
  it('패널 토큰은 #111A2E', () => {
    expect(tokens().get('--panel')).toBe('#111a2e');
    expect(tokens().get('--bg-raised')).toBe('#16213a'); // 칸 = 카드보다 한 단계 밝은 바탕
  });
  for (const f of TOKEN_ONLY) {
    it(`${f}: 색 글자 없이 var(--토큰) 만`, () => {
      const css = read(f);
      const bad = css.split('\n').flatMap((line, i) => (line.match(COLOUR) ?? []).map((c) => `${i + 1}: ${c}`));
      expect(bad).toEqual([]);
    });
    it(`${f}: 배경을 color-mix 로 섞지 않음`, () => {
      expect(read(f).match(/background(?:-color)?\s*:[^;]*color-mix\(/g) ?? []).toEqual([]);
    });
    it(`${f}: 쓰는 토큰은 모두 정의돼 있음`, () => {
      const defined = new Set(tokens().keys());
      const own = new Set([...read(f).matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
      // 색을 정하는 선언(color · background · border · box-shadow · outline · fill · stroke)의 대체값 없는 var() 는
      // ink.css(또는 그 파일 자신)에 있어야 한다 — 없으면 투명·검정으로 떨어진다
      const decls = [...read(f).matchAll(/(?:^|[;{\s])(?:color|background(?:-color)?|border(?!-radius)(?:-[\w-]+)?|box-shadow|outline|fill|stroke)\s*:([^;}]+)/g)].map((m) => m[1]!).join(' ');
      const used = [...new Set([...decls.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]!))];
      expect(used.filter((t) => !defined.has(t) && !own.has(t))).toEqual([]);
    });
  }
  it('앱 어디에도 #1f1e19 가 없음', () => {
    const ui = join(here, '..');
    const hits = walk(ui).filter((p) => /#1f1e19\b/i.test(readFileSync(p, 'utf8'))).map((p) => relative(ui, p));
    expect(hits).toEqual([]);
  });
  it('허브 CSS 전체: 토큰 밖 #색 개수는 늘지 않음 (기존 화면은 기준치, 줄이면 이 표도 줄인다)', () => {
    const palette = new Set([...read('ink.css').matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0].toLowerCase()));
    const now: Record<string, number> = {};
    for (const p of walk(here).filter((p) => p.endsWith('.css'))) {
      const n = (strip(readFileSync(p, 'utf8')).match(/#[0-9a-f]{3,8}\b/gi) ?? []).filter((h) => !palette.has(h.toLowerCase())).length;
      if (n) now[relative(here, p)] = n;
    }
    const over = Object.entries(now).filter(([f, n]) => n > (OFF_PALETTE_BASELINE[f] ?? 0)).map(([f, n]) => `${f}: ${n} > ${OFF_PALETTE_BASELINE[f] ?? 0}`);
    expect(over).toEqual([]);
  });
  it('공통 블록·7개 탭 화면 코드에 인라인 #색이 없음', () => {
    const files = ['StablePanel.tsx', 'XtgTabs.tsx', 'controls/TabFocus.tsx', 'controls/TabNext.tsx', 'BlogPanel.tsx', 'ArtistPanel.tsx', 'ShortsFactoryHome.tsx', 'gamestudio/GameStudioHome.tsx', 'ScheduleGrid.tsx', 'CrosspostTodo.tsx', 'FactoryBlockers.tsx'];
    expect(files.filter((f) => /#[0-9a-f]{6}\b|\brgba?\(/i.test(readFileSync(join(here, f), 'utf8')))).toEqual([]);
  });
});

/** 2026-11-15 기준(main c68cf87a 머지 후): 토큰(ink.css) 밖 #색이 남은 기존 화면. 새 파일은 0, 기존 파일은 이 수를 넘으면 실패. */
const OFF_PALETTE_BASELINE: Record<string, number> = {
  'artist.css': 4, 'blog.css': 5, 'cardbuttons.css': 6, 'controls/controls.css': 2, 'design/design.css': 9, 'entry/entry.css': 3,
  'gamestudio/game-studio.css': 13, 'glance.css': 1, 'hub-sections.css': 5, 'hub-themes.css': 89, 'lacquer.css': 52, 'limits.css': 1,
  'opsmap.css': 18, 'quant-research.css': 1 /* 숫자 카드 통제군 색 섞기 #8a7a74 (QUANT 시안 그대로) */, 'quant.css': 1 /* 막대 0 기준선 #2a3542: 디자이너 지정색, --q-zero 한 곳 */, 'research/research.css': 23, 'shorts.css': 18, 'terminal-bubbles.css': 1, 'trading.css': 1, 'yapping.css': 1,
};
