/** 손익·금액 숫자의 부호. 색은 부호만 따른다(+ 초록, − 빨강). 부호 없는 숫자(34%, 64ms)는 zero. */
export type PnlSign = 'up' | 'down' | 'zero';

const SIGN = /([+＋−–-])\s*(?:₩|\$|USD|KRW)?\s*\d/i;

export function pnlSign(value: string | number | null | undefined): PnlSign {
  if (value == null || value === '') return 'zero';
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value === 0) return 'zero';
    return value > 0 ? 'up' : 'down';
  }
  const s = String(value).trim();
  if (/^\(\s*[\d$₩]/.test(s)) return 'down';
  const m = SIGN.exec(s) ?? /^(?:₩|\$)?\s*([+＋−–-])/.exec(s);
  if (!m) return 'zero';
  const sign = m[1];
  if (sign === '+' || sign === '＋') return 'up';
  if (sign === '−' || sign === '–' || sign === '-') return 'down';
  return 'zero';
}
