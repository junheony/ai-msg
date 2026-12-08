// 회색 금지 — 허브 화면에 쓰이는 모든 파일(CSS · TSX · TS · HTML · 서버가 내보내는 HTML 문자열 · manifest · service worker)을 전부 본다.
// Repeats: owner 12/7 "회색 쓰지 마"(abf59eaa) → 12/8 QUANT 게임판 흰색 반투명(b6372eb0) → 12/8 인프라 구조도 회색 두 번 →
// 12/8 사용량 창이 또 회색: "처음부터 전체 없애라고 했는데". 이유: 옛 검사는 파일 일부(LEGACY 4개 · 활성 화면만)와 hex 만 봤고,
// 래칫(기준치)으로 남은 8건을 눈감았다. 지금은 예외 목록도, 기준치도 없다 — 새 회색은 한 줄이라도 실패.
// 회색 = 채도 낮은 무채색: #hex·rgb·hsl·oklch·이름 색·Tailwind 회색 계열·흰색/검정 반투명(rgba(255,255,255,.05) 같은 가짜 회색)·
// 흰색/검정 섞기·grayscale()·글자를 흐리게 하려고 쓰는 opacity.
import { isSurfaceSource, matchLines, rgbOfHex, stripComments } from '../lib.mjs';

const NAMED = 'gr[ae]y|silver|gainsboro|lightgr[ae]y|darkgr[ae]y|dimgr[ae]y|slategr[ae]y|lightslategr[ae]y|whitesmoke|snow|ghostwhite|seashell|linen|oldlace|floralwhite|ivory|beige|ivory';
const TAILWIND = /(?<![\w-])(?:[a-z]+:)*(?:text|bg|border|ring|divide|fill|stroke|from|to|via|placeholder|outline|accent|caret|decoration|shadow)-(?:gray|slate|zinc|neutral|stone|grey)-\d{2,3}(?![\w-])/g;
const FIX = '남색 잉크 토큰을 써라: 글자 var(--fg-strong)/var(--fg)/var(--muted), 선 var(--line), 바탕 var(--panel)/var(--bg-raised), 빈 막대 var(--track), 눌림·강조 var(--accent-soft). 흰색·검정 반투명 대신 이 토큰이나 rgba(91, 157, 255, a) 처럼 파랑 계열. 글자 흐리기는 opacity 말고 색 토큰.';

/** 무채색(회색)인가: 채널 차 ≤ 28 이고 HSL 채도 < 0.30. 순수 #000/#fff(불투명) 와 거의 검정은 회색이 아니다. */
export const isGrayRgb = ({ r, g, b }) => {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), ch = mx - mn;
  if (ch === 0 && (mx === 0 || mx === 255)) return false;
  if (mx < 0x10) return false;
  const L = (mx + mn) / 510, d = 1 - Math.abs(2 * L - 1);
  return ch <= 28 && (d === 0 ? 0 : ch / 255 / d) < 0.3;
};

const FADE_OK_SELECTOR = /:disabled|\[disabled\]|aria-disabled|data-disabled|\.disabled|\.off\b|\.held\b|::?(?:before|after)|:hover|:focus|:active|prefers-reduced-motion/;
const FADE_DECOR_BODY = /\b(?:background(?:-color|-image)?|fill|stroke|border(?:-color)?|box-shadow|animation|transition|content|mask|filter)\s*:/;

/** CSS: `opacity: .x` 로 글자를 흐리게 하는 줄. 비활성(:disabled)·애니메이션·막대/점/선(배경·fill·stroke 가 같이 있는 규칙)은 글자 흐리기가 아니다. */
function* dimmedText(text) {
  const re = /([^{}]*)\{([^{}]*)\}/g;
  for (const m of text.matchAll(re)) {
    const sel = m[1].replace(/@keyframes[^{]*$/, ''), body = m[2];
    if (/keyframes/.test(m[1])) continue;
    for (const o of body.matchAll(/(?:^|[;\s])opacity\s*:\s*(\.\d+|0\.\d+)\s*(?:!important)?/g)) {
      const v = Number(o[1]);
      if (v < 0.3 || v >= 0.96) continue;
      if (/^(?:[\d.]+%|from|to)(?:\s*,\s*(?:[\d.]+%|from|to))*$/.test(sel.trim().split('\n').pop().trim())) continue; // @keyframes 단계
      if (FADE_OK_SELECTOR.test(sel) || FADE_DECOR_BODY.test(body)) continue;
      yield { index: m.index + m[0].indexOf(o[0]) + o[0].indexOf('opacity'), v, sel: sel.trim().split('\n').pop().trim().slice(0, 80) };
    }
  }
}

export default {
  id: 'no-gray',
  title: '회색 금지 — 모든 화면 파일 (회색 hex·rgb·hsl·이름 색·Tailwind 회색·흰색/검정 반투명·grayscale·글자 opacity)',
  evidence: ['abf59eaa 12/7 회색 없애기', 'b6372eb0 12/8 QUANT 게임판 흰색 투명 shine 제거', '12/8 인프라 구조도 회색 두 번 지적(오너)', '12/8 사용량 창 회색 — "처음부터 전체 없애라고 했는데"(오너)'],
  ratchet: false,
  appliesTo: isSurfaceSource,
  scan(path, raw) {
    const text = stripComments(raw, path);
    const isCss = path.endsWith('.css');
    const out = [];
    const add = (line, found, why) => out.push({ line, found: `${found} — ${why}`, fix: FIX });
    for (const { line, m } of matchLines(text, /#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g)) {
      const h = m[1];
      if (h.length <= 4 && !isCss && !/['"`(:=]\s*$/.test(text.slice(Math.max(0, m.index - 3), m.index))) continue; // TSX 의 "#123" 같은 글자는 색이 아님
      if (h.length <= 4 && isCss && /[.\w-]#$/.test(text.slice(Math.max(0, m.index - 2), m.index + 1))) continue;
      const c = rgbOfHex(h);
      if (isGrayRgb(c)) add(line, m[0], '무채색 회색 hex');
      else if ((h.length === 4 || h.length === 8) && c.a < 255 && c.r >= 0xfa && c.g >= 0xfa && c.b >= 0xfa) add(line, m[0], '흰색 반투명 hex');
      else if ((h.length === 4 || h.length === 8) && c.a < 255 && c.r <= 4 && c.g <= 4 && c.b <= 4) add(line, m[0], '검정 반투명 hex');
    }
    for (const { line, m } of matchLines(text, /rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*([\d.]+%?)\s*)?\)/gi)) {
      const [r, g, b] = [m[1], m[2], m[3]].map(Number);
      const a = m[4];
      const translucent = a !== undefined && !/^(1|1\.0+|100%)$/.test(a);
      const ctx = text.slice(Math.max(0, m.index - 160), m.index);
      if (r >= 0xfa && g >= 0xfa && b >= 0xfa && translucent) { if (!/lightbox|img-crop/.test(ctx)) add(line, m[0], '흰색 반투명'); }
      else if (r <= 4 && g <= 4 && b <= 4 && translucent) add(line, m[0], '검정 반투명');
      else if (isGrayRgb({ r, g, b })) add(line, m[0], '무채색 회색 rgb');
    }
    for (const { line, m } of matchLines(text, /hsla?\(\s*[\d.]+(?:deg)?\s*[, ]\s*(\d+(?:\.\d+)?)%/gi)) if (Number(m[1]) <= 12) add(line, m[0], '채도 낮은 hsl = 회색');
    for (const { line, m } of matchLines(text, /(?:oklch|oklab|lch|lab)\(\s*[\d.]+%?\s+(-?[\d.]+)(?:\s+(-?[\d.]+))?/gi)) {
      const chroma = /^ok?lch|^lch/i.test(m[0]) ? Math.abs(Number(m[1])) : Math.hypot(Number(m[1]), Number(m[2] ?? 0));
      if (chroma < (/^oklch|^oklab/i.test(m[0]) ? 0.02 : 4)) add(line, m[0], '채도 없는 oklch/lab = 회색');
    }
    for (const { line, m } of matchLines(text, /color-mix\([^;{}]*\b(white|black)\b[^;{}]*\)/gi)) add(line, m[0].slice(0, 60), `${m[1]} 섞기`);
    for (const { line, m } of matchLines(text, /(?:^|[;{\s"'`])(?:color|background(?:-color)?|border(?:-[a-z]+)*|outline(?:-color)?|fill|stroke|caret-color|text-decoration-color)\s*[:=]\s*\{?\s*['"`]?(white|black)\b/gi)) add(line, `${m[1]} 이름 색`, '이름 색 white/black 대신 토큰');
    const named = isCss
      ? new RegExp(`(?<![\\w#.=\\-"'\\[])(${NAMED})(?![\\w-])(?=\\s*(?:[;,)}!]|$))`, 'gim')
      : new RegExp(`(?:color|fill|stroke|background|border)\\w*\\s*[:=]\\s*\\{?\\s*['"\`](${NAMED})['"\`]`, 'gi');
    for (const { line, m } of matchLines(text, named)) add(line, m[1], '이름 있는 회색');
    for (const { line, m } of matchLines(text, TAILWIND)) add(line, m[0], 'Tailwind 회색 계열');
    for (const { line, m } of matchLines(text, /(?:grayscale|saturate)\(\s*(?:1|100%|0(?:\.\d+)?)\s*\)|\bgrayscale\s*\(\s*\.?\d+/gi)) {
      if (/^saturate/i.test(m[0]) && !/saturate\(\s*0(?:\.\d+)?\s*\)/.test(m[0])) continue;
      add(line, m[0], '화면을 회색으로 만드는 filter');
    }
    if (isCss) for (const d of dimmedText(text)) add(text.slice(0, d.index).split('\n').length, `opacity: ${d.v} (${d.sel})`, '글자를 opacity 로 흐리게 함(회색으로 보임)');
    for (const { line, m } of matchLines(text, /style=\{\{[^}]*?\bopacity\s*:\s*(0?\.\d+)/g)) if (Number(m[1]) >= 0.3 && Number(m[1]) < 0.96) add(line, `style opacity ${m[1]}`, '인라인 opacity 로 글자를 흐리게 함');
    return out;
  },
};
