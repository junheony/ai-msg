import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { clearCompressedFiles, compressedFile, isCompressibleFile, isHashedAsset, pickEncoding } from './compress';

afterEach(clearCompressedFiles);

describe('compress', () => {
  it('picks brotli over gzip, honours q=0 and *, and falls back to identity', () => {
    expect(pickEncoding('gzip, deflate, br, zstd')).toBe('br');
    expect(pickEncoding('gzip, br;q=0')).toBe('gzip');
    expect(pickEncoding(['deflate', 'gzip;q=0.5'])).toBe('gzip');
    expect(pickEncoding('*')).toBe('br');
    expect(pickEncoding('*, br;q=0, gzip;q=0')).toBeNull();
    expect(pickEncoding('identity')).toBeNull();
    expect(pickEncoding(undefined)).toBeNull();
  });

  it('only vite-hashed assets are immutable; only text is compressed', () => {
    expect(isHashedAsset('assets/main-Bd4y5qBU.js')).toBe(true);
    expect(isHashedAsset(path.join('assets', 'HubPage-a_b-C9xz.css'))).toBe(true);
    expect(isHashedAsset('index.html')).toBe(false);
    expect(isHashedAsset('assets/logo.png')).toBe(false);
    expect(isHashedAsset('sw.js')).toBe(false);
    expect(isCompressibleFile('a/b.JS')).toBe(true);
    expect(isCompressibleFile('font.woff2')).toBe(false);
  });

  it('compresses a file once per (mtime, size) and the bytes round-trip', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'deck-cmp-'));
    const file = path.join(dir, 'a.js');
    const text = 'const x = 1;\n'.repeat(500);
    await fs.writeFile(file, text);
    const st = await fs.stat(file);
    const [a, b] = await Promise.all([compressedFile(file, st, 'br'), compressedFile(file, st, 'br')]);
    expect(a).toBe(b);
    expect(a.length).toBeLessThan(text.length / 10);
    expect(zlib.brotliDecompressSync(a).toString()).toBe(text);
    expect(zlib.gunzipSync(await compressedFile(file, st, 'gzip')).toString()).toBe(text);
    await fs.writeFile(file, 'let y = 2;\n'.repeat(400));
    const st2 = await fs.stat(file);
    expect(zlib.brotliDecompressSync(await compressedFile(file, st2, 'br')).toString()).toContain('let y');
    await expect(compressedFile(path.join(dir, 'gone.js'), st, 'br')).rejects.toThrow();
  });
});
