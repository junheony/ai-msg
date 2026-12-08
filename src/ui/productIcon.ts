import { HUB_MODES, type HubIconName } from './hub/modes';

/** Rail entries that are pages, not products: a session titled "리서치 …" is not that tab. */
const SKIP = new Set(['home', 'attn', 'research', 'design', 'wiki']);
/** Extra first words that name a product tab (lower case). */
const ALIASES: Record<string, HubIconName> = { msg: 'terminal', dwf: 'bars', 영상자동화: 'clapper', game: 'gamepad', trading: 'candles', 펍덱: 'wrench', suno: 'note' };

const norm = (s: string) => s.trim().toLowerCase();

/**
 * The product tab's own icon when a session's title names that tab (its label, short name or a known alias as the
 * title's first word, or the whole label at its start), else null and the row keeps its monogram.
 */
export function productIcon(title: string): HubIconName | null {
  const t = norm(title);
  if (!t) return null;
  const first = t.split(/[\s·:/|—-]+/)[0] ?? '';
  for (const m of HUB_MODES) {
    if (SKIP.has(m.id)) continue;
    const label = norm(m.label);
    const short = norm(m.short);
    if (first === short || first === label || t === label || t.startsWith(`${label} `)) return m.icon;
  }
  return ALIASES[first] ?? null;
}
