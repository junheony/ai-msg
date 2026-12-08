// 회색 금지. Repeats: owner 12/7 "회색 쓰지 마"(abf59eaa) → 12/8 QUANT 게임판 흰색 반투명 gauge shine(b6372eb0) → 12/8 인프라 구조도 회색 글씨·테두리 두 번 지적,
// Game Studio 화면 흰색 rgba 로 noGray 테스트 실패. src/ui/hub/noGray.test.ts 는 vitest 안에서만(느림) 돌고 3자리 hex·rgb(255 255 255 / a)·hsl·이름 색은 못 잡았다.
import { isUiSource, matchLines, rgbOfHex, stripComments } from '../lib.mjs';

const LEGACY = new Set(['src/ui/hub/lacquer.css', 'src/ui/hub/hub-themes.css', 'src/ui/styles.css', 'src/ui/mini/mini.css']); // 옛 테마: ink.css 가 덮는다 (noGray.test.ts 와 같은 예외)
const NAMED = 'gr[ae]y|silver|gainsboro|lightgr[ae]y|darkgr[ae]y|dimgr[ae]y|slategr[ae]y|lightslategr[ae]y|whitesmoke';
const isGrayRgb = ({ r, g, b }) => Math.max(r, g, b) - Math.min(r, g, b) <= 28 && Math.max(r, g, b) >= 0x40 && Math.max(r, g, b) <= 0xd0;
const FIX = '남색 잉크 토큰을 써라: 글자 var(--fg-strong)/var(--fg)/var(--muted), 선 var(--line), 바탕 var(--panel)/var(--bg-raised) (src/ui/hub/ink.css). 흰색 반투명 대신 토큰 또는 var(--accent-soft).';

export default {
  id: 'no-gray',
  title: '회색·흰색 반투명 색 금지 (CSS/TSX)',
  evidence: ['abf59eaa 12/7 회색 없애기', 'b6372eb0 12/8 QUANT 게임판 흰색 투명 shine 제거', '12/8 인프라 구조도 회색 두 번 지적(오너)', '12/8 Game Studio 흰색 rgba 로 noGray 테스트 실패'],
  ratchet: true,
  appliesTo: (p) => isUiSource(p) && !LEGACY.has(p),
  scan(path, raw) {
    const text = stripComments(raw, path);
    const isCss = path.endsWith('.css');
    const out = [];
    const add = (line, found, why) => out.push({ line, found: `${found} — ${why}`, fix: FIX });
    for (const { line, m } of matchLines(text, /#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g)) {
      const h = m[1];
      if (h.length <= 4 && !isCss && !/['"`(:]\s*$/.test(text.slice(Math.max(0, m.index - 3), m.index))) continue; // TSX 의 "#123" 같은 글자는 색이 아님
      if (h.length <= 4 && isCss && /[.\w-]#$/.test(text.slice(Math.max(0, m.index - 2), m.index + 1))) continue;
      const c = rgbOfHex(h);
      if (isGrayRgb(c)) add(line, m[0], '무채색 회색 hex');
      else if ((h.length === 4 || h.length === 8) && c.a < 255 && c.r >= 0xf0 && c.g >= 0xf0 && c.b >= 0xf0) add(line, m[0], '흰색 반투명 hex');
    }
    for (const { line, m } of matchLines(text, /rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*([\d.]+%?)\s*)?\)/gi)) {
      const [r, g, b] = [m[1], m[2], m[3]].map(Number);
      const a = m[4];
      const translucent = a !== undefined && !/^(1|1\.0+|100%)$/.test(a);
      if (r >= 0xf0 && g >= 0xf0 && b >= 0xf0 && translucent) {
        const ctx = text.slice(Math.max(0, m.index - 160), m.index);
        if (!/lightbox|img-crop/.test(ctx)) add(line, m[0], '흰색 반투명');
      } else if (r === g && g === b && isGrayRgb({ r, g, b })) add(line, m[0], '무채색 회색 rgb');
    }
    for (const { line, m } of matchLines(text, /hsla?\(\s*[\d.]+(?:deg)?\s*[, ]\s*0(?:\.0+)?%/gi)) add(line, m[0], '채도 0% = 회색');
    for (const { line, m } of matchLines(text, /color-mix\([^;{}]*\bwhite\b[^;{}]*\)/gi)) add(line, m[0].slice(0, 60), '흰색 섞기');
    const named = isCss
      ? new RegExp(`(?<![\\w#.=\\-"'\\[])(${NAMED})(?![\\w-])(?=\\s*(?:[;,)}!]|$))`, 'gim')
      : new RegExp(`(?:color|fill|stroke|background|border)\\w*\\s*[:=]\\s*\\{?\\s*['"\`](${NAMED})['"\`]`, 'gi');
    for (const { line, m } of matchLines(text, named)) add(line, m[1], '이름 있는 회색');
    return out;
  },
};
