// Where the weekly bot audit leaves its pick-list for the hub, and the picked items → 승인함 (never applied here).
import fs from 'node:fs/promises';
import path from 'node:path';
import { type BotFinding, botFindings, collectBotFacts } from './botAudit';

export const botAuditPath = (root: string) => path.join(root, 'usage-audit', 'bot-audit.json');

export interface BotAuditState { at: string; items: BotFinding[] }

export async function readBotAudit(root: string): Promise<BotAuditState | null> {
  try {
    const j = JSON.parse(await fs.readFile(botAuditPath(root), 'utf8')) as BotAuditState;
    return Array.isArray(j.items) ? { at: String(j.at), items: j.items.slice(0, 40) } : null;
  } catch { return null; }
}

/** The owner's picks → one approvals card each (the existing flow decides; nothing here changes a bot). Unknown ids are ignored. */
export async function pickBotAudit(
  root: string,
  ids: string[],
  approvals: { request(o: { title: string; detail: string; from: string; mode?: string; key?: string }): Promise<string> },
): Promise<{ filed: { id: string; approval: string }[]; ignored: string[] }> {
  const state = await readBotAudit(root);
  const filed: { id: string; approval: string }[] = [];
  const ignored: string[] = [];
  for (const id of [...new Set(ids)].slice(0, 10)) {
    const it = state?.items.find((x) => x.id === id);
    if (!it) { ignored.push(id); continue; }
    const approval = await approvals.request({
      title: `봇 감사: ${it.problem}`.slice(0, 120), from: 'msg-bot-audit', mode: 'msg', key: `bot-audit:${it.id}`.slice(0, 120),
      detail: [`근거: ${it.evidence}`, it.saving ? `예상 절감: ${it.saving}` : '', `제안: ${it.action}`, '', '승인해도 자동으로 바뀌는 것은 없어요. 하실 일을 정해 지시하세요.'].filter(Boolean).join('\n'),
    });
    filed.push({ id, approval });
  }
  return { filed, ignored };
}

/** The weekly pass: facts → findings → the file the hub reads. Failure here must not fail the usage audit. */
export async function writeBotAudit(home: string, root: string, now = Date.now()): Promise<BotFinding[]> {
  const items = botFindings(await collectBotFacts(home, now));
  const file = botAuditPath(root);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await fs.writeFile(file, JSON.stringify({ at: new Date(now).toISOString(), items }, null, 2) + '\n', { mode: 0o600 });
  return items;
}
