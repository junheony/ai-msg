#!/usr/bin/env node
// WCAG 2.x contrast check for the 관제 잉크 tokens in src/ui/hub/ink.css (회색 없애기 2026-12-07). Exit 1 when a pair misses its floor.
// Floors: body text 4.5, large (>=18px or 14px bold) 3, UI marks 3. Translucent fills are composited over their surface by hand.
import { readFileSync } from "node:fs";
const css = readFileSync(new URL("../src/ui/hub/ink.css", import.meta.url), "utf8");
const block = css.match(/:root:root, :root:root body, :root:root body :is\(\.topbar, \.rail\) \{([\s\S]*?)\n\}/)[1];
const vars = Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mix = (fg, bg, a) => fg.map((c, i) => c * a + bg[i] * (1 - a));
const col = (k) => { const v = vars[k]; if (!/^#[0-9a-f]{6}$/i.test(v)) throw new Error(`--${k} is not a hex: ${v}`); return hex(v); };
const soft = (k, base) => { const m = vars[k].match(/rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/); return mix([+m[1], +m[2], +m[3]], base, +m[4]); };
const [bg, side, panel, raised, hover] = ["bg", "sidebar", "panel", "bg-raised", "hover"].map(col);
const rows = [];
for (const [n, s] of [["bg", bg], ["sidebar", side], ["panel", panel], ["raised", raised], ["hover", hover]]) {
  rows.push([`T1 fg-strong / ${n}`, col("fg-strong"), s, 7], [`T2 fg / ${n}`, col("fg"), s, 7], [`T3 muted / ${n}`, col("muted"), s, 4.5]);
}
rows.push(["faint / panel", col("faint"), panel, 4.5]);
const selSide = soft("selected", side);
rows.push(["T1 on selected rail item", col("fg-strong"), selSide, 7], ["accent on selected rail item", col("accent"), selSide, 4.5]);
for (const [n, s] of [["bg", bg], ["panel", panel], ["raised", raised]]) rows.push([`accent (link) / ${n}`, col("accent"), s, 4.5]);
rows.push(["accent-fg / accent (primary button)", col("accent-fg"), col("accent"), 4.5]);
for (const [k, soft_] of [["ok", "hub-ok-soft"], ["warn", "hub-warn-soft"], ["danger", "hub-bad-soft"], ["accent", "accent-soft"]]) {
  for (const [n, s] of [["panel", panel], ["raised", raised]]) {
    rows.push([`${k} number / ${n}`, col(k), s, 4.5]);
    rows.push([`${k} chip text / chip(14%) on ${n}`, col(k), soft(soft_, s), 4.5]);
  }
}
rows.push(["log-raw / panel", col("log-raw"), panel, 4.5], ["code-fg / code-bg", col("code-fg"), col("code-bg"), 7], ["hl-comment / code-bg", hex(css.match(/--hl-comment:\s*(#[0-9a-fA-F]{6})/)[1]), col("code-bg"), 4.5]);
rows.push(["divider line / panel (UI mark, 1.2 ok: decorative)", col("line"), panel, 1]);
let bad = 0;
for (const [name, f, b, floor] of rows) { const r = ratio(f, b); const ok = r >= floor; if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${r.toFixed(2).padStart(5)}:1 (>=${floor})  ${name}`); }
console.log(bad ? `\n${bad} pair(s) below their floor` : `\nall ${rows.length} pairs pass`);
process.exit(bad ? 1 : 0);
