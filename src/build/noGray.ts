/**
 * 회색 → 남색 잉크 (빌드 단계). 우리가 쓰는 CSS·TSX 는 scripts/guards 의 no-gray 규칙이 막지만, 우리가 고칠 수 없는 코드는 막을 수 없다:
 * NEXUS 대시보드 소스(~/arbitrage-nexus, 허브 번들에 그대로 들어감), recharts·lightweight-charts 같은 라이브러리의 기본 색, 그리고
 * keepOldAssets 가 7일 남겨 두는 옛 chunk. 12/8 오너가 빌드된 CSS 를 직접 훑어 `#8b949e #6e7681 #888 #333 #9ca3af rgb(156,163,175)…` 를
 * 찾아냈다 — 전부 여기서 나온 것. 그래서 "무엇을 쓰든 번들에는 회색 값이 없다"를 빌드가 보장한다:
 * 무채색(채도 < 0.12, 밝기 0.15~0.85)이면 같은 밝기의 남색(hue 222°)으로 바꾼다. 글자 대비는 그대로, 색만 푸른 쪽.
 * 순수 흰색·검정과 이미 푸른 색은 건드리지 않는다. 흰색 반투명(가짜 회색)은 허브 파랑 rgba(143, 174, 242, a) 로.
 */
export const INK_HUE = 222;
export const INK_SAT = 0.55;
/** 오너의 기준 (12/8 빌드 CSS 훑기): HSL 채도 < 0.12, 0.15 < 밝기 < 0.85. */
export const GRAY_SAT = 0.12;
export const GRAY_L_MIN = 0.15;
export const GRAY_L_MAX = 0.85;

export type Rgb = readonly [number, number, number];

export function hslOf([r, g, b]: Rgb): { h: number; s: number; l: number } {
  const R = r / 255, G = g / 255, B = b / 255;
  const mx = Math.max(R, G, B), mn = Math.min(R, G, B), l = (mx + mn) / 2, d = mx - mn;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}

export function rgbOfHsl(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

/** 회색인가 (오너 기준). */
export function isGray(rgb: Rgb): boolean {
  const { s, l } = hslOf(rgb);
  return s < GRAY_SAT && l > GRAY_L_MIN && l < GRAY_L_MAX;
}

/** 같은 밝기의 남색. 회색이 아니면 null. */
export function tintGray(rgb: Rgb): [number, number, number] | null {
  if (!isGray(rgb)) return null;
  return rgbOfHsl(INK_HUE, INK_SAT, hslOf(rgb).l);
}

const hex2 = (n: number) => n.toString(16).padStart(2, '0');
const isWhite = (c: Rgb) => c[0] >= 245 && c[1] >= 245 && c[2] >= 245;

function parseHex(h: string): { rgb: [number, number, number]; a: number | null } {
  const full = h.length <= 4 ? [...h].map((c) => c + c).join('') : h;
  return { rgb: [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)], a: full.length === 8 ? parseInt(full.slice(6, 8), 16) : null };
}

const HEX = /(?<![\w&#-])(?<!url\()#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g;
// rgb(140 140 140 / var(--tw-bg-opacity)) 처럼 알파 자리에 var() 가 와도 잡는다
const RGB = /rgba?\(\s*(\d{1,3}(?:\.\d+)?)[\s,]+(\d{1,3}(?:\.\d+)?)[\s,]+(\d{1,3}(?:\.\d+)?)((?:\s*[,/]\s*(?:var\([^)]*\)|[\d.]+%?))?)\s*\)/g;
const NAMED = /(?<![\w-])(gr[ae]y|silver|gainsboro|lightgr[ae]y|darkgr[ae]y|dimgr[ae]y|slategr[ae]y|lightslategr[ae]y)(?![\w-])/gi;
const NAMED_RGB: Record<string, Rgb> = { gray: [128, 128, 128], grey: [128, 128, 128], silver: [192, 192, 192], gainsboro: [220, 220, 220], lightgray: [211, 211, 211], lightgrey: [211, 211, 211], darkgray: [169, 169, 169], darkgrey: [169, 169, 169], dimgray: [105, 105, 105], dimgrey: [105, 105, 105], slategray: [112, 128, 144], slategrey: [112, 128, 144], lightslategray: [119, 136, 153], lightslategrey: [119, 136, 153] };

export interface RewriteOpts {
  /** CSS 선언 값(색 이름도 바꾼다). JS 소스에서는 끈다 — 'gray' 는 흔한 단어. */
  css?: boolean;
}

/** 텍스트 안의 회색 색 값(hex·rgb()·css 색 이름)을 남색으로. 바뀐 게 없으면 같은 문자열. */
export function rewriteGrayColors(text: string, opts: RewriteOpts = {}): string {
  let out = text.replace(HEX, (m, h: string) => {
    const { rgb, a } = parseHex(h);
    const t = tintGray(rgb);
    if (t) return `#${hex2(t[0])}${hex2(t[1])}${hex2(t[2])}${a === null ? '' : hex2(a)}`;
    if (a !== null && a > 8 && a < 247 && isWhite(rgb)) return `#8faef2${hex2(a)}`;
    return m;
  });
  out = out.replace(RGB, (m, r: string, g: string, b: string, tail: string) => {
    const c: Rgb = [Math.round(Number(r)), Math.round(Number(g)), Math.round(Number(b))];
    const t = tintGray(c) ?? (isWhite(c) && /[\d.]/.test(tail) && !/var\(/.test(tail) && !/^\s*[,/]\s*1(\.0*)?\s*$/.test(tail) ? ([143, 174, 242] as const) : null);
    if (!t) return m;
    const sep = !m.includes(',') ? ' ' : m.includes(', ') ? ', ' : ',';
    return `${m.startsWith('rgba') ? 'rgba' : 'rgb'}(${t[0]}${sep}${t[1]}${sep}${t[2]}${tail})`;
  });
  if (opts.css) {
    out = out.replace(NAMED, (m) => {
      const c = NAMED_RGB[m.toLowerCase()];
      const t = c ? tintGray(c) : null;
      return t ? `#${hex2(t[0])}${hex2(t[1])}${hex2(t[2])}` : m;
    });
  }
  return out;
}

/**
 * JS 소스용: 문자열 안의 색 값 — `'#ccc'`, `"rgb(130,130,130)"`, `` `1px solid #ccc` `` 모두. (recharts 툴팁 테두리는 템플릿 문자열 속 `#ccc`.)
 * id 선택자 `#abc` 가 우연히 3·6자리 hex 와 같은 경우는 쓰지 않는다고 본다; `url(#id)`·`&#999;` 는 건드리지 않는다.
 */
export function rewriteGrayLiterals(code: string): string {
  return rewriteGrayColors(code);
}

/** keepOldAssets 가 남긴 옛 chunk 도 같은 규칙으로 — 오너가 dist 를 훑으면 7일 묵은 chunk 의 회색까지 나온다. */
export function rewriteKeptAsset(file: string, text: string): string {
  if (file.endsWith('.css')) return rewriteGrayColors(text, { css: true });
  if (file.endsWith('.js')) return rewriteGrayLiterals(text);
  return text;
}

/** Vite 플러그인: 대시보드 소스(전체)와 node_modules 의 색 문자열에서 회색을 뺀다. */
export function noGrayPlugin(opts: { dashDir: string }): import('vite').Plugin {
  const dash = opts.dashDir.endsWith('/') ? opts.dashDir : `${opts.dashDir}/`;
  return {
    name: 'msg-no-gray',
    enforce: 'post',
    transform(code, id) {
      const file = id.split('?')[0]!.replace(/\\/g, '/');
      if (!/\.(?:[mc]?[jt]sx?)$/.test(file)) return null;
      const next = file.startsWith(dash) ? rewriteGrayColors(code) : file.includes('/node_modules/') ? rewriteGrayLiterals(code) : code;
      return next === code ? null : { code: next, map: null };
    },
  };
}
