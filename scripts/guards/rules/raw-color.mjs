// 토큰 밖 #색 금지(기존 파일은 줄이기만, 새 파일은 0). Repeats: a9ae0aae 11/18 · 55800131 11/20(#686F7D) · d032e231 11/21 · 37172827 11/15 · abf59eaa 12/7.
// colorTokens.test.ts 의 같은 래칫이 vitest 안에만 있어 새 CSS 파일(예: quant-game.css)이 커밋 전엔 안 걸렸다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, isUiSource, matchLines, stripComments } from '../lib.mjs';

let palette;
const pal = () => (palette ??= new Set([...stripComments(readFileSync(join(ROOT, 'src/ui/hub/ink.css'), 'utf8')).matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0].toLowerCase())));

export default {
  id: 'raw-color',
  title: '토큰(ink.css) 밖 #hex 색 금지 — 기존 화면은 늘리지 않기만, 새 파일은 0',
  evidence: ['a9ae0aae 11/18 플로우 CSS 토큰 밖 색 5개', '55800131 11/20 루프 기록 #686F7D → 토큰', 'd032e231 11/21 화면 색은 토큰만', 'abf59eaa 12/7 회색 hex 쓸어내기'],
  ratchet: true,
  appliesTo: (p) => isUiSource(p) && /\.(css|tsx)$/.test(p) && p !== 'src/ui/hub/ink.css',
  scan(path, raw) {
    const text = stripComments(raw, path);
    const out = [];
    const re = path.endsWith('.css') ? /#[0-9a-f]{3,8}\b/gi : /(?<=['"`])#[0-9a-f]{6}(?:[0-9a-f]{2})?\b/gi; // TSX: 따옴표 안 6·8자리 색만
    for (const { line, m } of matchLines(text, re)) {
      if (pal().has(m[0].toLowerCase())) continue;
      if (path.endsWith('.css') && /[\w-]#$/.test(text.slice(Math.max(0, m.index - 2), m.index + 1))) continue;
      out.push({ line, found: `${m[0]} — 토큰 밖 색`, fix: 'var(--토큰) 으로 바꿔라 (src/ui/hub/ink.css). 맞는 토큰이 없으면 ink.css 에 토큰부터 추가. 차트 팔레트 등 꼭 필요하면 같은/윗 줄에 `guard-ok(raw-color): 이유`.' });
    }
    return out;
  },
};
