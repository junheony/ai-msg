/**
 * A product's 출시 체크리스트 (~/wiki/goals/<tab>-launch.md): `## 구역` headings over `- [ ] 항목 — 완료 조건` lines
 * (`[x]` = done). An item that starts with `[오너]` is the owner's to decide or approve (a choice, a payment, mainnet):
 * the loop never takes it, the tab answers it with a button. The 자가 개선 루프 hands its goal job the first open item
 * that is not the owner's, so an owner item further up does not hold the rest back. Read leniently: any other line is
 * ignored, an item with no heading goes under 기타.
 */
export interface LaunchItem { group: string; text: string; note: string | null; done: boolean; owner?: boolean }
export interface LaunchChecklist { items: LaunchItem[]; done: number; total: number; next: LaunchItem | null }

const OWNER_TAG = /^\[오너\]\s*/;

/** The item the loop takes next: the first open one that is not the owner's. */
export const nextOpen = (items: readonly LaunchItem[]): LaunchItem | null => items.find((i) => !i.done && !i.owner) ?? null;

export function parseLaunch(markdown: string): LaunchChecklist {
  const items: LaunchItem[] = [];
  let group = '기타';
  for (const raw of markdown.split(/\r?\n/)) {
    const h = /^\s*##\s+(.+?)\s*$/.exec(raw);
    if (h) { group = h[1]!.slice(0, 60); continue; }
    const m = /^\s*[-*]\s*\[([ xX])\]\s*(.+?)\s*$/.exec(raw);
    if (!m) continue;
    const owner = OWNER_TAG.test(m[2]!);
    const [text, ...rest] = m[2]!.replace(OWNER_TAG, '').split(/\s+—\s+/);
    if (!text) continue;
    items.push({ group, text: text.slice(0, 160), note: rest.length ? rest.join(' — ').slice(0, 240) : null, done: m[1] !== ' ', owner });
  }
  const done = items.filter((i) => i.done).length;
  return { items, done, total: items.length, next: nextOpen(items) };
}
