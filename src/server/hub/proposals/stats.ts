/** Small pure statistics for the backtest and the promotion guard (normal approximation; trades are treated as independent — a stated limit). */
export const mean = (a: readonly number[]): number => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
export function sd(a: readonly number[]): number {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1));
}
/** Inverse standard normal CDF (Acklam's approximation, |error| < 1.2e-9). */
export function zInv(p: number): number {
  if (p <= 0 || p >= 1) throw new Error('p in (0,1)');
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1); }
  if (p > 1 - lo) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1); }
  const q = p - 0.5, r = q * q;
  return ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}
export interface Ci { n: number; mean: number; lo: number; hi: number }
/** Two-sided normal CI of the mean at confidence 1 − alpha. */
export function meanCi(a: readonly number[], alpha = 0.05): Ci {
  const m = mean(a), se = a.length > 1 ? sd(a) / Math.sqrt(a.length) : Infinity, z = zInv(1 - alpha / 2);
  return { n: a.length, mean: m, lo: m - z * se, hi: m + z * se };
}
/** Lower bound of (mean a − mean b) at one-sided level alpha (Welch standard error). */
export function diffLower(a: readonly number[], b: readonly number[], alpha: number): number {
  if (a.length < 2 || b.length < 2) return -Infinity;
  const se = Math.sqrt((sd(a) ** 2) / a.length + (sd(b) ** 2) / b.length);
  return mean(a) - mean(b) - zInv(1 - alpha) * se;
}
