/** Real-shape /api/hub_summary (built by the bot's own helpers, no secrets); tests and opt-in previews only, never a live fallback. */
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Repo-relative (jsdom test files see a non-file import.meta.url); tests and previews run from the repository root.
const raw = readFileSync(path.join(process.cwd(), 'tests/fixtures/yapping-hub-summary.json'), 'utf8');
/** A fresh deep copy each call, so a test may break one section without touching the next. */
export const summaryFixture = (): Record<string, any> => JSON.parse(raw);
/** The fixture's own clock: 2026-11-06 22:45 KST, two minutes after it was generated. */
export const SUMMARY_NOW = Date.parse('2026-11-06T13:45:00Z');
