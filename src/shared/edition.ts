/**
 * Edition: one codebase, two builds of the same product. `owner` is the owner's own MSG (Korean first, Korean exchange
 * trading data on screen); `sale` is the edition sold to others (English first with a Korean toggle, no Korean-exchange
 * or KRW trading data, no Korea-only payment or hosting integrations). The flag only hides — nothing is deleted.
 * Server: `MSG_EDITION=sale`. The UI learns it from `/api/me`.
 */
export type Edition = 'owner' | 'sale';

export const parseEdition = (v: unknown): Edition => (v === 'sale' ? 'sale' : 'owner');

/** Rail tabs the sale edition does not show: they carry Bithumb / Upbit / KRW trading and wallet data, or (라이브 프로덕트)
 * the owner's own products. */
export const SALE_HIDDEN_MODES: readonly string[] = ['nexus', 'trading', 'updown', 'quant', 'products', 'wiki'];

export const isModeShown = (edition: Edition, id: string): boolean => edition === 'owner' || !SALE_HIDDEN_MODES.includes(id);

/** API paths only the hidden tabs (and the owner's own exchange account) use: the sale edition answers 404 for them. */
export const SALE_HIDDEN_API: readonly RegExp[] = [
  /^\/api\/hub\/(aws-health|sr|edge-vc|risk|flow|flow\/universe|entry|entry\/cycle|entry\/proposals|pump|crime-ledger|lab|updown|quant|nexus|binance|products|wiki)(\/|$)/,
  /^\/api\/hub\/(pump\/chart|crime-ledger\/chart|crime-ledger\/case)\/[^/]+$/,
  /^\/api\/replay(\/|$)/,
  /^\/lab(\/|$)/,
  /^\/hub\/p\/(nexus|quant|trading|updown)(\/|$)/,
  /^\/api\/hub\/file\/qreports\//,
];
export const isSaleHiddenApi = (pathname: string): boolean => SALE_HIDDEN_API.some((r) => r.test(pathname));

/** `/api/hub/status` for the sale edition: the hidden tabs' modes are left out. */
export function filterStatusForEdition<T extends { modes?: Array<{ id: string }> }>(status: T, edition: Edition): T {
  return edition === 'owner' || !Array.isArray(status.modes) ? status : { ...status, modes: status.modes.filter((m) => isModeShown(edition, m.id)) };
}
