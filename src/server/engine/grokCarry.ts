import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GROK_LABEL, type GrokAccount } from '../../shared/accounts';
import { codexHandoffExcerpt, grokSeatHandoffMessage } from '../../shared/handoff';
import { findGrokSessionDir, readGrokTranscriptTail } from './grokHistory';

/** Grok's own per-session lock files: never copied (the target seat's grok takes its own). */
const isLock = (name: string) => name.endsWith('.lock');

/** `src` into a new `out` (0700 dirs, files keep their mode): `*.lock` skipped, a symlink anywhere throws, other non-files are left out. */
async function copyTree(src: string, out: string, rel = ''): Promise<void> {
  await fs.mkdir(out, { mode: 0o700 });
  await fs.chmod(out, 0o700);
  for (const d of await fs.readdir(src, { withFileTypes: true })) {
    if (isLock(d.name)) continue;
    const from = path.join(src, d.name);
    const st = await fs.lstat(from);
    const r = rel ? `${rel}/${d.name}` : d.name;
    if (st.isSymbolicLink()) throw new Error(`심볼릭 링크는 옮기지 않음 — ${r}`);
    if (st.isDirectory()) await copyTree(from, path.join(out, d.name), r);
    else if (st.isFile()) await fs.copyFile(from, path.join(out, d.name), fs.constants.COPYFILE_EXCL);
  }
}

/** `summary.json`'s `grok_home` set to the target seat's home (no summary = nothing to rewrite; an unreadable one throws). */
async function rewriteSummary(dir: string, grokHome: string): Promise<void> {
  const file = path.join(dir, 'summary.json');
  let raw: string;
  try { raw = await fs.readFile(file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw e; }
  const r: unknown = JSON.parse(raw);
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw new Error('summary.json 형식이 아님');
  await fs.writeFile(file, JSON.stringify({ ...(r as Record<string, unknown>), grok_home: grokHome }, null, 2), { mode: 0o600 });
}

/**
 * Copies a Grok session to another seat so the target seat's grok can resume the same id: `<fromHome>/sessions/<cwd-
 * encoded>/<id>/` → the same relative path under `toHome` (lock files skipped, symlinks refused, 0700 dirs), built in a
 * temp dir beside it and renamed into place (a stale copy there is replaced), with `summary.json`'s `grok_home` rewritten.
 * The original is never touched. Returns the new dir; throws (leaving no temp dir) when it cannot.
 */
export async function carryGrokSession(o: { fromHome: string; toHome: string; sessionId: string }): Promise<string> {
  const src = await findGrokSessionDir(o.fromHome, o.sessionId);
  if (!src) throw new Error('원래 세션 폴더 없음');
  const fromRoot = await fs.realpath(path.join(o.fromHome, 'sessions'));
  const parts = path.relative(fromRoot, src).split(path.sep);
  if (parts.length !== 2 || parts[1] !== o.sessionId || !parts[0] || parts[0] === '..') throw new Error('세션 폴더 위치가 예상과 다름');
  const group = parts[0];
  const toHome = await fs.realpath(o.toHome);
  const toRoot = path.join(toHome, 'sessions');
  await fs.mkdir(path.join(toRoot, group), { recursive: true, mode: 0o700 });
  for (const p of [toRoot, path.join(toRoot, group)]) {
    const st = await fs.lstat(p);
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`대상 폴더가 디렉터리가 아님 — ${path.relative(toHome, p)}`);
  }
  const groupDir = path.join(toRoot, group);
  const target = path.join(groupDir, o.sessionId);
  const tmp = path.join(groupDir, `.${o.sessionId}.carry-${randomUUID()}`);
  try {
    await copyTree(src, tmp);
    await rewriteSummary(tmp, toHome);
    const old = await fs.lstat(target).then(() => path.join(groupDir, `.${o.sessionId}.old-${randomUUID()}`), () => null);
    if (old) await fs.rename(target, old);
    try {
      await fs.rename(tmp, target);
    } catch (e) {
      if (old) await fs.rename(old, target).catch(() => {});
      throw e;
    }
    if (old) await fs.rm(old, { recursive: true, force: true }).catch(() => {});
    return target;
  } catch (e) {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}

/** The carried-over notice: `X1 한도 → X2 로 이어서 진행` (`logout` = the seat has no login rather than a limit). */
export function grokCarryNotice(from: GrokAccount, to: GrokAccount, why: 'limit' | 'logout'): string {
  return `${GROK_LABEL[from]} ${why === 'limit' ? '한도' : '로그인 없음'} → ${GROK_LABEL[to]} 로 이어서 진행`;
}

/** The notice when the copy failed and a new session on `to` starts with an excerpt instead. */
export function grokCarryFallbackNotice(from: GrokAccount, to: GrokAccount, why: 'limit' | 'logout', error: string): string {
  return `${grokCarryNotice(from, to, why)} — 세션을 옮기지 못해(${error}) 새 세션에 이전 대화 발췌를 붙여 시작`;
}

/** The fallback's first prompt: the earlier conversation (from the source seat's chat_history, when readable) before `request`. */
export async function grokCarryFallbackPrompt(o: { fromHome: string; sessionId: string; from: GrokAccount; to: GrokAccount; request: string }): Promise<string> {
  const dir = await findGrokSessionDir(o.fromHome, o.sessionId).catch(() => null);
  const messages = dir ? await readGrokTranscriptTail(path.join(dir, 'chat_history.jsonl')).catch(() => []) : [];
  return grokSeatHandoffMessage(GROK_LABEL[o.from], GROK_LABEL[o.to], codexHandoffExcerpt(messages, 'Grok'), o.request);
}
