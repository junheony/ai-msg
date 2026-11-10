/**
 * A product's 출시 체크리스트 (~/wiki/goals/<tab>-launch.md): `## 구역` headings over `- [ ] 항목 — 완료 조건` lines
 * (`[x]` = done). The 자가 개선 루프 hands its goal job the first open item; the product tab shows the whole list.
 * Read leniently: any other line is ignored, an item with no heading goes under 기타.
 */
export interface LaunchItem { group: string; text: string; note: string | null; done: boolean }
export interface LaunchChecklist { items: LaunchItem[]; done: number; total: number; next: LaunchItem | null }

export function parseLaunch(markdown: string): LaunchChecklist {
  const items: LaunchItem[] = [];
  let group = '기타';
  for (const raw of markdown.split(/\r?\n/)) {
    const h = /^\s*##\s+(.+?)\s*$/.exec(raw);
    if (h) { group = h[1]!.slice(0, 60); continue; }
    const m = /^\s*[-*]\s*\[([ xX])\]\s*(.+?)\s*$/.exec(raw);
    if (!m) continue;
    const [text, ...rest] = m[2]!.split(/\s+—\s+/);
    if (!text) continue;
    items.push({ group, text: text.slice(0, 160), note: rest.length ? rest.join(' — ').slice(0, 240) : null, done: m[1] !== ' ' });
  }
  const done = items.filter((i) => i.done).length;
  return { items, done, total: items.length, next: items.find((i) => !i.done) ?? null };
}
