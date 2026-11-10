/**
 * /opwallets 허브판(OpWalletsNative.tsx)의 순수 계산 — 지갑 이름 짧게 · 확신 칩 하나 · % 한 자리.
 * 확신은 라벨러 등급(grade)과 라벨 위생을 합쳐 하나로(오너 2026-11-11: 칩 + 따로 칸 말고 줄마다 칩 하나):
 *  - 확인: 라벨러 등급 proven(확인됨).
 *  - 추정: observed(관측됨) · inferred(추정) — 행동은 봤지만 주인은 확인 안 됨(라벨 ≠ 소유).
 *  - 미확인: 라벨 위생 대상(옛 DWF·Loan 계열 포함), 등급 없음(장부 등).
 */
import type { Evidence } from '../homeHero';

export type WalletRow = { role: string; grade: string; label: string; hygiene?: string | null; source: string };

/** 위생 검사에서 다른 정체(거래소 입금 등)가 드러난 옛 계열 — 확인 전까지 미확인. */
const SUSPECT_ROLES = new Set(['loan', 'dwf_linked', 'dwf_labs']);

export function walletEvidence(r: Pick<WalletRow, 'role' | 'grade' | 'hygiene'>): Evidence {
  if (r.hygiene || SUSPECT_ROLES.has(r.role)) return '미확인';
  if (r.grade === 'proven') return '확인';
  if (r.grade === 'observed' || r.grade === 'inferred') return '추정';
  return '미확인';
}

const VENUE_RE = /\b(upbit|bithumb|binance|bybit|bitget|okx|gateio|gate|mexc|kucoin|coinbase|kraken|htx)\b/gi;

/** 짧은 이름 먼저(굵게), 옛 라벨·근거는 흐린 둘째 줄. tone 은 이름 색(운전 의심 = down, KOL = warn, 미확인 = un). */
export function walletName(r: WalletRow, roleKo: Record<string, string>, venueKo: Record<string, string> = {}): { name: string; sub: string; tone: string } {
  const ko = roleKo[r.role] ?? r.role;
  const paren = /\(([^)]*)\)/.exec(ko)?.[1] ?? '';
  const venue = (s: string) => s.replace(VENUE_RE, (m) => venueKo[m.toLowerCase()] ?? m);
  if (r.hygiene || SUSPECT_ROLES.has(r.role)) {
    const why = r.hygiene ? venue(r.hygiene) : '라벨 위생 대상';
    return { name: '미확인 지갑', sub: [r.label ? `옛 라벨 ${r.label}` : '', why].filter(Boolean).join(' · '), tone: 'un' };
  }
  const name = ko.split('(')[0]!.trim() || r.role;
  const sub = r.label && r.label !== name ? r.label : paren || '라벨 원문 없음';
  return { name, sub, tone: r.role === 'operator_suspect' ? 'down' : r.source === 'KOL' ? 'warn' : '' };
}

/** 보유 % 한 자리. 0 보다 크지만 0.05 미만은 '0.0%' 대신 '<0.1%'(0 과 갈리게). */
export function pct1(v: number): string {
  const x = Math.max(0, v);
  return x > 0 && x < 0.05 ? '<0.1%' : `${x.toFixed(1)}%`;
}
