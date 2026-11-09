/** 낡은 lazy chunk 방어 — chunk 오류만 골라, 1분에 한 번만 새로 읽는다(무한 새로고침 없음). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHUNK_RELOAD_WINDOW_MS, _resetChunkReload, isChunkLoadError, reloadOnceForStaleChunk, withChunkRetry, type ChunkReloadDeps } from './chunkReload';

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
const deps = (now = 1_000_000, storage = mem()) => { const reload = vi.fn<() => void>(); const d: ChunkReloadDeps = { storage, reload, now: () => now }; return Object.assign(d, { reload }); };
const STALE = new TypeError('Failed to fetch dynamically imported module: http://x/assets/page-5aV2Hknh.js');

afterEach(() => _resetChunkReload());

describe('chunkReload', () => {
  it('chunk 오류 문구만 알아본다', () => {
    expect(isChunkLoadError(STALE)).toBe(true);
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/a.css'))).toBe(true);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  it('처음 한 번은 새로 읽고, 1분 안에 또 깨지면 다시 안 읽는다', () => {
    const storage = mem();
    const a = deps(1_000_000, storage);
    expect(reloadOnceForStaleChunk(STALE, a)).toBe(true);
    expect(a.reload).toHaveBeenCalledTimes(1);
    _resetChunkReload(); // 새로 읽은 뒤의 새 페이지
    const b = deps(1_000_000 + 5_000, storage);
    expect(reloadOnceForStaleChunk(STALE, b)).toBe(false);
    expect(b.reload).not.toHaveBeenCalled();
    _resetChunkReload();
    const c = deps(1_000_000 + CHUNK_RELOAD_WINDOW_MS + 1, storage);
    expect(reloadOnceForStaleChunk(STALE, c)).toBe(true);
  });

  it('같은 순간 여러 chunk 가 깨져도 새로 읽기는 한 번', () => {
    const d = deps();
    expect(reloadOnceForStaleChunk(STALE, d)).toBe(true);
    expect(reloadOnceForStaleChunk(STALE, d)).toBe(true);
    expect(d.reload).toHaveBeenCalledTimes(1);
  });

  it('withChunkRetry: 다른 오류는 그대로 던지고, 두 번째 chunk 오류도 던진다(오류 화면으로)', async () => {
    const storage = mem();
    const boom = new Error('render bug');
    await expect(withChunkRetry(() => Promise.reject(boom), deps(1, storage))()).rejects.toBe(boom);
    const d = deps(10, storage);
    let settled = false;
    void withChunkRetry(() => Promise.reject(STALE), d)().then(() => { settled = true; }, () => { settled = true; });
    await new Promise((r) => setTimeout(r, 10));
    expect(d.reload).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false); // 새로 읽는 동안은 끝나지 않음(깜빡임 없음)
    _resetChunkReload();
    await expect(withChunkRetry(() => Promise.reject(STALE), deps(20, storage))()).rejects.toBe(STALE);
  });
});
