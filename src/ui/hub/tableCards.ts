import { useCallback, useRef } from 'react';

/**
 * BRIEF13: on a narrow page a hub table (`table.t`) of four or more columns is laid out as one card per row (hub-responsive.css). A card
 * cell has no header column above it, so each cell carries its header's text in `data-label`, shown before the value.
 * Display only: the cells, their text and their order are untouched, nothing is hidden. A table without a head of its
 * own (a folded "나머지 N건" continuation) borrows the head of the table before it in the same section.
 */
export function labelTable(table: HTMLTableElement, heads?: string[]): void {
  const labels = heads ?? headLabels(table) ?? borrowedLabels(table);
  if (!labels) return;
  for (const section of [...table.tBodies, ...(table.tFoot ? [table.tFoot] : [])]) {
    for (const row of section.rows) {
      let col = 0;
      for (const cell of row.cells) {
        const span = Math.max(1, cell.colSpan || 1);
        // a cell spanning the whole row (an empty "없음" line) is a note, not a field
        const label = span >= labels.length ? '' : (labels[col] ?? '');
        if (cell.dataset.label !== label) cell.dataset.label = label;
        col += span;
      }
    }
  }
  // two or three columns still read as a table at 300px; four or more become cards
  // a foldable table (hub-sections.css `fold`) is its own phone layout — tap a row to open it — so it never becomes cards
  if (labels.length >= CARD_COLUMNS && !table.classList.contains('foldable')) { if (table.dataset.cards !== '1') table.dataset.cards = '1'; }
  else if (table.dataset.cards !== undefined) delete table.dataset.cards;
}

export const CARD_COLUMNS = 4;

function headLabels(table: HTMLTableElement): string[] | null {
  const row = table.tHead?.rows[table.tHead.rows.length - 1];
  if (!row) return null;
  const out: string[] = [];
  for (const th of row.cells) {
    // the header's own words only: a th's secondary line (준비 2/3, 계획) stays in the head, not on every card
    const own = [...th.childNodes].filter((n) => n.nodeType === 3 || (n as Element).tagName === 'B').map((n) => n.textContent ?? '').join('').trim();
    const text = own || (th.textContent ?? '').trim();
    for (let i = 0; i < Math.max(1, th.colSpan || 1); i++) out.push(text);
  }
  return out;
}

function borrowedLabels(table: HTMLTableElement): string[] | null {
  const scope = table.closest('section, .sec, .b');
  if (!scope) return null;
  const tables = [...scope.querySelectorAll<HTMLTableElement>('table.t')];
  for (let i = tables.indexOf(table) - 1; i >= 0; i--) {
    const h = headLabels(tables[i]!);
    if (h) return h;
  }
  return null;
}

export function labelTables(root: ParentNode): void {
  for (const t of root.querySelectorAll<HTMLTableElement>('table.t')) labelTable(t);
}

/** A ref for the hub's main area: labels its tables now and again (once a frame at most) whenever its content changes. */
export function useTableLabels(): (el: HTMLElement | null) => void {
  const stop = useRef<(() => void) | null>(null);
  return useCallback((el: HTMLElement | null) => {
    stop.current?.();
    stop.current = null;
    if (!el) return;
    let frame = 0;
    const run = () => { frame = 0; labelTables(el); };
    run();
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(run); });
    mo.observe(el, { childList: true, subtree: true });
    stop.current = () => { mo.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, []);
}
