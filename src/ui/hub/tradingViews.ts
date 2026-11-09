/**
 * The Trading room's inner views. 요약 (the default: 내 바이낸스 first, then the room's own boards) is the page itself; the
 * 연구소 views show one lab gateway page through the protected `/lab` relay, chosen by the hash: `#lab=chart`. Only a
 * plain path segment travels in the hash — it is turned into `/lab/<segment>` here, never taken as a URL — and the
 * relay checks the path again on the server.
 */
export interface TradingLabTab { seg: string; label: string; hint: string }

/**
 * Every page of the gateway's own tab row (`nav.tabs[aria-label="화면"]`: 홈 · 차트 · 타점 · 인증 원장 · 모의 거래 · 검증 ·
 * OI 스캔 · 포지션 코치 · 내 포지션). That row is hidden inside the Trading room (labSkin.ts), so this list is the only
 * way to each view there — a page missing here would be unreachable.
 */
export const TRADING_LAB_TABS: readonly TradingLabTab[] = [
  { seg: 'home', label: '홈', hint: '연구소 첫 화면 — 현재 상태 요약 (연구소 서버)' },
  { seg: 'chart', label: '차트', hint: '연구소 차트 (연구소 서버)' },
  { seg: 'oi', label: 'OI 스캔', hint: '전 종목 OI 패턴 스캐너 (연구소 서버)' },
  { seg: 'ledger', label: '장부', hint: '인증 원장 — 해시 체인 기록 (연구소 서버)' },
  { seg: 'live', label: '페이퍼', hint: '모의 거래 — PAPER ONLY (연구소 서버)' },
  // 타점 (`entry`) is no longer a frame: the room's own 타점 view (`#entry`, entry/EntryView.tsx) grew out of that page and
  // links back to it; `#lab=entry` still opens the original frame for anyone holding the old link.
  { seg: 'verify', label: '검증', hint: '원장 검증 — 누구나 다시 계산할 수 있는 지문 (연구소 서버)' },
  { seg: 'coach', label: '포지션 코치', hint: '포지션 코치 — 열린 자리의 점검표 (연구소 서버)' },
  { seg: 'positions', label: '내 포지션', hint: '내 포지션 (연구소 서버, 별도 로그인)' },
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
/** The 타점 tab's link; `#entry=SYM&tf=…` keeps a coin and the chart options (entry/entryModel.ts). */
export const ENTRY_HASH = '#entry';
