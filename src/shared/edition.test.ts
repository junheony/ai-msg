import { describe, expect, it } from 'vitest';
import { filterStatusForEdition, isModeShown, isSaleHiddenApi, parseEdition } from './edition';

describe('edition', () => {
  it('only the exact word sale selects the sale edition', () => {
    expect(parseEdition('sale')).toBe('sale');
    for (const v of [undefined, '', 'owner', 'SALE', 'sale ', 1, null]) expect(parseEdition(v)).toBe('owner');
  });
  it('the owner edition shows every tab; the sale edition drops the four Korean-exchange tabs and the owner\'s own products', () => {
    for (const id of ['nexus', 'trading', 'updown', 'quant', 'msg', 'products']) expect(isModeShown('owner', id)).toBe(true);
    for (const id of ['nexus', 'trading', 'updown', 'quant', 'products']) expect(isModeShown('sale', id)).toBe(false);
    for (const id of ['home', 'msg', 'video', 'game', 'ops', 'blog', 'artist', 'stable', 'payback', 'stock', 'research', 'design', 'x', 'telegram']) expect(isModeShown('sale', id)).toBe(true);
    expect(isModeShown('sale', 'wiki')).toBe(false);
    expect(isModeShown('owner', 'wiki')).toBe(true);
  });
  it('hidden API paths are matched narrowly', () => {
    for (const p of ['/api/hub/binance', '/api/hub/binance/coach', '/api/hub/flow/universe', '/api/hub/pump/chart/a', '/api/replay/x', '/lab', '/hub/p/nexus/a', '/api/hub/products', '/api/hub/wiki']) expect(isSaleHiddenApi(p), p).toBe(true);
    for (const p of ['/api/hub/status', '/api/hub/blog', '/api/sessions', '/api/hub/ctl/runs', '/api/hub/riskless', '/hub/p/blog/x', '/api/hub/productsx']) expect(isSaleHiddenApi(p), p).toBe(false);
  });
  it('filterStatusForEdition leaves the owner status untouched', () => {
    const st = { modes: [{ id: 'trading' }, { id: 'blog' }] };
    expect(filterStatusForEdition(st, 'owner')).toBe(st);
    expect(filterStatusForEdition(st, 'sale').modes).toEqual([{ id: 'blog' }]);
  });
});
