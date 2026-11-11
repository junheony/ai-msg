import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDesignRefsService, sortRefs } from './designRefs';

let dir = '';
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'design-refs-')); });
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

const entry = (name: string, over: Record<string, unknown> = {}) => ({ name, url: `https://example.com/${name}`, stars: 10, license: 'MIT', category: '모션', desc_ko: `${name} 설명`, use_ko: '쓸모', source: 'test', ...over });
const write = (v: unknown) => fs.writeFile(path.join(dir, 'r.json'), typeof v === 'string' ? v : JSON.stringify(v));
const get = () => createDesignRefsService(path.join(dir, 'r.json')).get();

describe('design refs service', () => {
  it('maps the file keys to the page keys and sorts by stars, star-less last', async () => {
    await write([entry('a', { stars: 5 }), entry('b', { stars: null, license: null }), entry('c', { stars: 99, thumbnail_url: 'https://example.com/c.png' })]);
    const r = await get();
    expect(r.file).toBe('ok');
    expect(r.items.map((i) => i.name)).toEqual(['c', 'a', 'b']);
    expect(r.items[0]).toMatchObject({ descKo: 'c 설명', useKo: '쓸모', thumbnailUrl: 'https://example.com/c.png' });
    expect(r.items[2]).toMatchObject({ stars: null, license: null });
  });

  it('leaves out bad entries, javascript: links and repeated links, and counts them', async () => {
    await write([entry('ok'), entry('js', { url: 'javascript:alert(1)' }), { name: 'no-url' }, entry('ok')]);
    const r = await get();
    expect(r.items.map((i) => i.name)).toEqual(['ok']);
    expect(r.skipped).toBe(3);
  });

  it('says missing for no file and invalid for broken or non-array JSON', async () => {
    expect((await get()).file).toBe('missing');
    await write('{nope');
    expect((await get()).file).toBe('invalid');
    await write({ a: 1 });
    expect((await get()).file).toBe('invalid');
  });

  it('keeps file order among equal stars', () => {
    const mk = (name: string, stars: number | null) => ({ name, url: name, stars, license: null, category: 'x', descKo: 'd', useKo: '', source: '' });
    expect(sortRefs([mk('x', null), mk('y', 3), mk('z', 3)]).map((r) => r.name)).toEqual(['y', 'z', 'x']);
  });

  it('reads the real list in the wiki when it is there', async () => {
    const real = path.join(os.homedir(), 'wiki', 'research', 'design-references.json');
    if (!(await fs.stat(real).catch(() => null))) return;
    const r = await createDesignRefsService(real).get();
    expect(r.file).toBe('ok');
    expect(r.skipped).toBe(0);
    expect(r.items.length).toBeGreaterThan(30);
  });
});
