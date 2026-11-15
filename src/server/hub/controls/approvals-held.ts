// 보류 on the server (2026-11-15 tg-decide-sync): the 개요's 보류 used to live only in the browser, so Telegram never saw it.
// `<root>/approvals-held.json` = { held: { <card id>: { at, by } } }. Nothing else reads or moves the card: 보류 is not a
// decision, the card stays in pending/ and 「다시 꺼내기」 takes it back out.
import fs from 'node:fs/promises';
import path from 'node:path';

export interface HeldMark { at: string; by: string }
export type HeldMap = Record<string, HeldMark>;

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const fileOf = (root: string): string => path.join(root, 'approvals-held.json');

export async function readHeld(root: string): Promise<HeldMap> {
  try {
    const raw = JSON.parse(await fs.readFile(fileOf(root), 'utf8')) as { held?: Record<string, { at?: unknown; by?: unknown }> };
    const out: HeldMap = {};
    for (const [id, v] of Object.entries(raw.held ?? {})) {
      if (ID.test(id) && v && typeof v.at === 'string') out[id] = { at: v.at, by: typeof v.by === 'string' ? v.by.slice(0, 40) : 'owner' };
    }
    return out;
  } catch { return {}; }
}

let chain: Promise<unknown> = Promise.resolve();

/** Puts one card aside (`on`) or takes it back; `ids: 'all'` with `on=false` takes every one back. Writes are serialized. */
export function setHeld(root: string, ids: string[] | 'all', on: boolean, by: string, now = new Date()): Promise<HeldMap> {
  const run = async (): Promise<HeldMap> => {
    const cur = await readHeld(root);
    if (ids === 'all') { if (!on) for (const k of Object.keys(cur)) delete cur[k]; }
    else for (const id of ids) { if (!ID.test(id)) continue; if (on) cur[id] = { at: now.toISOString(), by: by.slice(0, 40) }; else delete cur[id]; }
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    const tmp = `${fileOf(root)}.${process.pid}.tmp`;
    await fs.writeFile(tmp, `${JSON.stringify({ held: cur }, null, 2)}\n`, { mode: 0o600 });
    await fs.rename(tmp, fileOf(root));
    return cur;
  };
  const p = chain.then(run, run);
  chain = p.catch(() => undefined);
  return p;
}
