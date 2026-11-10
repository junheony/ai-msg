/**
 * `GET /api/hub/products/<payback|stock>`: the product tabs' read-only answer, read again on every request so a new
 * report or a job that just stopped shows up without a restart. Anything but GET is refused.
 */
import type http from 'node:http';
import { PRODUCT_IDS, type ProductId, type ProductResponse } from '../../../shared/product-types';
import { execReadOnly, fetchJsonWithTimeout } from '../status';
import { type ProductDeps, readTextCapped } from './common';
import { readPayback } from './payback';
import { readStock } from './stock';

export const PRODUCTS_PREFIX = '/api/hub/products/';

export interface ProductsService { get(id: ProductId): Promise<ProductResponse> }

export function liveProductDeps(home: string): ProductDeps {
  return {
    home,
    now: () => Date.now(),
    readText: readTextCapped,
    exec: (cmd, args, timeoutMs) => execReadOnly(cmd, args, { timeoutMs }),
    fetchJson: (url, timeoutMs) => fetchJsonWithTimeout(url, timeoutMs),
  };
}

export function createProductsService(deps: ProductDeps): ProductsService {
  return { get: (id) => (id === 'payback' ? readPayback(deps) : readStock(deps)) };
}

const isProductId = (s: string): s is ProductId => (PRODUCT_IDS as readonly string[]).includes(s);

export async function serveProducts(service: ProductsService, url: URL, method: string, res: http.ServerResponse): Promise<void> {
  const send = (status: number, body: unknown, extra: Record<string, string> = {}): void => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra });
    res.end(JSON.stringify(body));
  };
  const id = url.pathname.slice(PRODUCTS_PREFIX.length).replace(/\/$/, '');
  if (!isProductId(id)) return send(404, { error: 'not found' });
  if (method !== 'GET' && method !== 'HEAD') return send(405, { error: 'method not allowed' }, { allow: 'GET' });
  try {
    send(200, await service.get(id));
  } catch {
    send(500, { error: 'read failed' });
  }
}
