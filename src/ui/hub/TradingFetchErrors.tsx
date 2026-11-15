/**
 * Trading 요약: the account, 리스크 and 코어 홀드 reads failing together (say a browser timeout) used to print the same
 * English error three times under three empty headings. Those reads are named once in one Korean line and their empty
 * sections are not drawn. The room has no controls (read-only, tested), so there is no retry button: the reads poll on
 * their own and the line says so.
 */
import type { BinanceFeed } from './binance/api';
import type { RiskFeed } from './risk/api';
import type { EdgeVcFeed } from './vc/api';
import './trading.css';

type Feed = { view: unknown; error: string | null };
/** A read that failed and has nothing to show (a stale view still shows, with its own note). */
export const failedEmpty = (f: Feed | null | undefined): boolean => !!f && !f.view && !!f.error;

/** The names of the failed reads, in the page's order; empty when every read has something to show. */
export function failedReads(f: { binance: BinanceFeed | null; risk: RiskFeed; vc: EdgeVcFeed }): string[] {
  return [failedEmpty(f.binance) && '내 계좌', failedEmpty(f.risk) && '위험', failedEmpty(f.vc) && '홀드'].filter((x): x is string => !!x);
}

export function fetchErrorLine(names: readonly string[]): string {
  return `거래소 응답이 없어 ${names.join('·')} 숫자를 못 불러왔어요`;
}

export function TradingFetchErrors({ names }: { names: readonly string[] }) {
  if (!names.length) return null;
  return (
    <p className="tr-fetch-err" role="status" data-testid="tr-fetch-err">
      <span>{fetchErrorLine(names)}</span>
      {names.length > 1 && <span className="tr-fetch-n"> · {names.length}곳</span>}
      <span className="tr-fetch-n"> · 잠시 뒤 저절로 다시 읽어요</span>
    </p>
  );
}
