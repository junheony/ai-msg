/**
 * 재배포 뒤 낡은 lazy chunk 방어. 열려 있던 탭은 옛 index 의 chunk 이름(`page-5aV2Hknh.js`)을 기억한다 — 새 빌드가 그 파일을
 * 지우면 동적 import 가 "Failed to fetch dynamically imported module" 로 깨지고 화면 하나가 멈춘다(2026-11-10 홈 > 알림).
 * 1차 방어는 빌드가 옛 chunk 를 며칠 남겨 두는 것(vite.config.ts keepOldAssets), 이것은 2차: chunk 를 못 받으면 페이지를
 * **한 번만** 새로 읽어 새 index 로 갈아탄다. 1분 안에 또 깨지면 다시 읽지 않고 오류를 그대로 올린다(무한 새로고침 없음).
 */

const KEY = 'msg:chunk-reload-at';
/** 이 시간 안에 이미 한 번 새로 읽었으면 다시 읽지 않는다. */
export const CHUNK_RELOAD_WINDOW_MS = 60_000;

const CHUNK_RE = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|Loading (?:CSS )?chunk [\w-]+ failed|ChunkLoadError|is not a valid JavaScript MIME type/i;

/** 동적 import·preload 가 파일을 못 받아서 난 오류인가(네트워크·404·HTML 이 대신 온 경우). */
export function isChunkLoadError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : typeof err === 'string' ? err : String((err as { message?: unknown }).message ?? '');
  return CHUNK_RE.test(msg);
}

export interface ChunkReloadDeps { storage: Pick<Storage, 'getItem' | 'setItem'> | null; reload: () => void; now: () => number }

const browserDeps = (): ChunkReloadDeps => {
  let storage: ChunkReloadDeps['storage'] = null;
  try { storage = window.sessionStorage; } catch { storage = null; }
  return { storage, reload: () => window.location.reload(), now: Date.now };
};

let reloading = false;

/**
 * chunk 오류면 페이지를 한 번 새로 읽고 true. 이미 새로 읽는 중이면 true(같은 순간 여러 chunk 가 깨져도 한 번).
 * chunk 오류가 아니거나, 1분 안에 이미 한 번 새로 읽었으면 false — 부른 쪽이 오류를 그대로 보여 준다.
 */
export function reloadOnceForStaleChunk(err: unknown, deps: ChunkReloadDeps = browserDeps()): boolean {
  if (!isChunkLoadError(err)) return false;
  if (reloading) return true;
  const now = deps.now();
  let last = 0;
  try { last = Number(deps.storage?.getItem(KEY) ?? 0) || 0; } catch { last = 0; }
  if (last && now - last < CHUNK_RELOAD_WINDOW_MS) return false;
  try { deps.storage?.setItem(KEY, String(now)); } catch { /* 저장 못 해도 한 번은 읽는다 */ }
  reloading = true;
  deps.reload();
  return true;
}

/** 테스트용: 모듈 안 '새로 읽는 중' 표시를 끈다. */
export function _resetChunkReload(): void { reloading = false; }

/**
 * 동적 import 를 감싼다: chunk 오류면 한 번 새로 읽고, 새로 읽는 동안은 끝나지 않는 약속을 돌려준다(오류 화면이 깜빡이지 않게).
 * 그 밖의 오류, 또는 이미 한 번 새로 읽은 뒤의 오류는 그대로 던진다.
 */
export function withChunkRetry<T>(load: () => Promise<T>, deps?: ChunkReloadDeps): () => Promise<T> {
  return () => load().catch((err: unknown) => {
    if (reloadOnceForStaleChunk(err, deps)) return new Promise<T>(() => {});
    throw err;
  });
}

/** Vite 의 `vite:preloadError`(감싸지 않은 import·CSS preload 실패)도 같은 규칙으로. 앱 시작 때 한 번. */
export function installChunkReload(win: Window = window): void {
  win.addEventListener('vite:preloadError', (e) => {
    // preventDefault 는 하지 않는다: 오류는 그대로 import 한 쪽으로 가고(withChunkRetry 가 받는다), 여기서는 새로 읽기만 건다.
    reloadOnceForStaleChunk((e as Event & { payload?: unknown }).payload);
  });
}
