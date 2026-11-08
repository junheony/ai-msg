/**
 * The Trading room's inner views. 요약 (the default: 내 바이낸스 first, then the room's own boards) is the page itself; the
 * 연구소 views show one lab gateway page through the protected `/lab` relay, chosen by the hash: `#lab=chart`. Only a
 * plain path segment travels in the hash — it is turned into `/lab/<segment>` here, never taken as a URL — and the
 * relay checks the path again on the server.
 */
export interface TradingLabTab { seg: string; label: string; hint: string }

/** The lab pages the Trading room offers as tabs; the gateway's remaining pages stay reachable through its own tab row inside the frame. */
export const TRADING_LAB_TABS: readonly TradingLabTab[] = [
  { seg: 'chart', label: '차트', hint: '연구소 차트 (연구소 서버)' },
  { seg: 'oi', label: 'OI 스캔', hint: '전 종목 OI 패턴 스캐너 (연구소 서버)' },
  { seg: 'ledger', label: '장부', hint: '인증 원장 — 해시 체인 기록 (연구소 서버)' },
  { seg: 'live', label: '페이퍼', hint: '모의 거래 — PAPER ONLY (연구소 서버)' },
];

export const LAB_HOME_SEG = 'home';
const SEG_RE = /^[a-z][a-z0-9_-]{0,31}$/;

/** `#lab=chart` → `chart`; `#lab` or `#lab=home` → `home` (the gateway's front page); any other hash → null (the 요약). */
export function labSegFromHash(hash: string): string | null {
  const m = /^#lab(?:=([^&]*))?$/.exec(hash);
  if (!m) return null;
  const seg = (m[1] ?? '').toLowerCase();
  if (!seg || seg === LAB_HOME_SEG) return LAB_HOME_SEG;
  return SEG_RE.test(seg) ? seg : LAB_HOME_SEG;
}

/** The relay path of a segment: `home` → `/lab`, `chart` → `/lab/chart`. */
export const labPathOf = (seg: string): string => (seg === LAB_HOME_SEG ? '/lab' : `/lab/${seg}`);

/** The segment of a frame location: `/lab` → `home`, `/lab/oi?x=1` → `oi`; anything outside the relay → null. */
export function labSegOfPath(pathname: string): string | null {
  if (pathname === '/lab' || pathname === '/lab/') return LAB_HOME_SEG;
  const m = /^\/lab\/([^/?#]+)/.exec(pathname);
  if (!m) return null;
  const seg = m[1]!.toLowerCase();
  return SEG_RE.test(seg) ? seg : null;
}

export const labHash = (seg: string): string => `#lab=${seg}`;
/** The 요약 tab's link: an empty hash, which also clears a chosen `#sr=` symbol — the room starts over at the top. */
export const SUMMARY_HASH = '#';
