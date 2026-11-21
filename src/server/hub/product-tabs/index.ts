/**
 * `GET /api/hub/payback` and `GET /api/hub/stock`: the product tabs' read-only answer, read again on every request so a
 * new report or a job that just stopped shows up without a restart. Anything but GET is refused.
 *
 * Live Products already owns `GET /api/hub/products` (and `/api/hub/products/media/…`), so these tabs use their own paths
 * and live in this folder, not under `hub/products`.
 */
import type http from 'node:http';
import { PRODUCT_IDS, type ProductId, type ProductResponse } from '../../../shared/product-types';
import { execReadOnly, fetchJsonWithTimeout } from '../status';
import { type ProductDeps, readTextCapped } from './common';
import { readPayback } from './payback';
import { readStock } from './stock';

export const PAYBACK_PREFIX = '/api/hub/payback';
export const STOCK_PREFIX = '/api/hub/stock';

export type ProductTabsService = { get(id: ProductId): Promise<ProductResponse> };

export function productTabId(pathname: string): ProductId | null {
  const p = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (p === PAYBACK_PREFIX) return 'payback';
  if (p === STOCK_PREFIX) return 'stock';
  return null;
}

export function liveProductTabDeps(home: string): ProductDeps {
  return {
    home,
    now: () => Date.now(),
    readText: readTextCapped,
    exec: (cmd, args, timeoutMs) => execReadOnly(cmd, args, { timeoutMs }),
    fetchJson: (url, timeoutMs) => fetchJsonWithTimeout(url, timeoutMs),
  };
}

export function createProductTabsService(deps: ProductDeps): ProductTabsService {
  return { get: (id) => (id === 'payback' ? readPayback(deps) : readStock(deps)) };
}

export async function serveProductTab(service: ProductTabsService, url: URL, method: string, res: http.ServerResponse): Promise<void> {
  const send = (status: number, body: unknown, extra: Record<string, string> = {}): void => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra });
    res.end(JSON.stringify(body));
  };
  const id = productTabId(url.pathname);
  if (!id) return send(404, { error: 'not found' });
  if (method !== 'GET' && method !== 'HEAD') return send(405, { error: 'method not allowed' }, { allow: 'GET' });
  try {
    send(200, await service.get(id));
  } catch {
    send(500, { error: 'read failed' });
  }
}
