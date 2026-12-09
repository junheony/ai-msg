/** SR 카드들이 같이 쓰는 숫자 · 시각 모양 (R `+0.12R`, 가격, 한국시간 `12/04 09:14`, 나이). SrPaperCard 가 다시 내보낸다. */
export const fix = (v: number, d: number): string => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmtR = (v: number | null | undefined): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${fix(Math.abs(v), 2)}R`);
export const fmtPct = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : `${Math.round(v)}%`);
export const fmtN = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : `${v.toLocaleString('en-US')}건`);
/** 가격: 크기에 맞는 소수 자리 (BTC 77,257.6 · 1.2819 · 0.006623). */
export const fmtPx = (v: number | null | undefined): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  return a >= 1000 ? fix(v, 1) : a >= 10 ? fix(v, 2) : a >= 1 ? fix(v, 4) : a >= 0.1 ? fix(v, 5) : fix(v, 6);
};
export const KST = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** `12/04 09:14` (한국시간). 읽지 못하면 —. */
export const fmtStamp = (iso: string | null | undefined): string => {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '—';
  const p = Object.fromEntries(KST.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return `${p.month}/${p.day} ${p.hour}:${p.minute}`;
};
/** `2026-12-04` → `12/04` */
export const fmtDay = (d: string | null): string => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}` : '—');
/** ISO 시각 → 한국시간 `12/04` */
export const kstDay = (iso: string): string => { const p = Object.fromEntries(KST.formatToParts(new Date(iso)).map((x) => [x.type, x.value])); return `${p.month}/${p.day}`; };
/** 시간 단위 나이: 1시간 미만은 분, 2일 넘으면 일. */
export const fmtAge = (h: number | null): string => (h === null ? '나이 모름' : h < 1 ? `${Math.max(1, Math.round(h * 60))}분 전` : Math.round(h) < 48 ? `${Math.round(h)}시간 전` : `${Math.floor(Math.round(h) / 24)}일 전`);
export const tone = (v: number | null | undefined): '' | 'up' | 'down' => (v === null || v === undefined || v === 0 ? '' : v > 0 ? 'up' : 'down');
