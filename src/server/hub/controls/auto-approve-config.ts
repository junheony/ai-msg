// 자동 승인 스위치 (owner 2026-11-16): `~/.msg/auto-approve.json` `{ "auto_approve": "on" }` or `"off"`. No file is on —
// the default. Off, or a file that cannot be read as on/off, is off: every card waits for the owner again, as before.
import fs from 'node:fs/promises';
import path from 'node:path';

export const autoApproveFile = (root: string) => path.join(root, 'auto-approve.json');

export async function readAutoApprove(root: string): Promise<boolean> {
  let text: string;
  try { text = await fs.readFile(autoApproveFile(root), 'utf8'); } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT'; }
  return autoApproveOn(text);
}

/** The file's text → on? `"on"`/true is on; `"off"`/false and anything unreadable is off (a broken switch stops). */
export function autoApproveOn(text: string): boolean {
  try {
    const v = (JSON.parse(text) as Record<string, unknown> | null)?.auto_approve;
    return v === 'on' || v === true;
  } catch {
    return /^\s*auto_approve\s*[:=]\s*["']?on\b/m.test(text);
  }
}
