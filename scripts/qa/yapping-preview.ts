/**
 * BRIEF_YAPPING: fixture-driven SNS 성과 tab for screenshots. Builds the yapping mode with the real collector, where
 * /api/hub_summary answers from tests/fixtures/yapping-hub-summary.json (or HTTP 404 with SUMMARY=404), daily/Rising
 * come from their test fixtures and the local projection is synthetic. Nothing live is read or called; no bot, no
 * systemd. The page is then served by brief9-preview.ts (read-only host) on BRIEF9_PORT (default 9393, never 9320).
 * TG=derived answers /api/tg_status from tests/fixtures/yapping-telegram.ts; TG=summary also adds the planned
 * hub_summary.telegram. Either moves the clock to that fixture's moment (2026-11-07 15:05 KST).
 * Run: node --import tsx scripts/qa/yapping-preview.ts   then   node scripts/qa/yapping-capture.mjs <outDir>
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { HubStatus } from '../../src/shared/hub-types';
import { collectYapping } from '../../src/server/hub/yapping';
import { HUB_URLS, type HubDeps } from '../../src/server/hub/shared';
import { summaryFixture, SUMMARY_NOW } from '../../tests/fixtures/yapping-hub-summary';
import { dailyFixture } from '../../tests/fixtures/yapping-daily';
import { risingFixture } from '../../tests/fixtures/yapping-rising';
import { TG_NOW, tgStatusFixture, tgSummaryFixture } from '../../tests/fixtures/yapping-telegram';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const port = process.env.BRIEF9_PORT ?? '9393';
if (port === '9320') throw new Error('never the live hub port');
const tg = process.env.TG ?? '';
const now = tg ? TG_NOW : SUMMARY_NOW;
const raw = summaryFixture();
if (tg === 'summary') raw.telegram = tgSummaryFixture();
const kst = new Date(now + 9 * 3_600_000).toISOString().slice(0, 10);
const day = new Date(now + 6 * 3_600_000).toISOString().slice(0, 10);
// Synthetic local projection (the read script's shape): lanes and recent posts only; ids are the fixture's own public posts.
const projection = {
  at: new Date(now).toISOString(), day, errors: [], caps: { breaking: 5, report: 2, total: 7, replies: 50 },
  plan: { day, breaking: 5, report: 2, posted: raw.posts.qt.posted_today, reserved: 0 }, replies: raw.replies.done_today,
  posts: raw.posts.top.map((p: { tweet_id: string; text: string }, i: number) => ({ tweet_id: p.tweet_id, text: p.text, posted_at: new Date(now - (i + 1) * 47 * 60_000).toISOString() })),
  mirrors: [], channel: null,
  self_improve: { enabled: true, last_run: new Date(now - 42 * 60_000).toISOString(), mode: 'real', followers_delta_24h: 7, active_experiments: 1, top_insight: '답글 중앙 노출은 mid 36회(99건), small 15회(84건), large 2회(87건)로 mid가 가장 높다.', kill_switch: 'config/targets.yaml self_improve.enabled', file: 'data/improve/latest.json' },
};
const deps: HubDeps = {
  exec: async () => JSON.stringify(projection),
  fetchJson: async (url: string) => {
    if (url === HUB_URLS.yappingHubSummary) { if (process.env.SUMMARY === '404') throw new Error('HTTP 404'); return raw; }
    if (url === HUB_URLS.yappingDaily) return dailyFixture(kst);
    if (url === HUB_URLS.yappingRising) return risingFixture();
    if (url === HUB_URLS.yappingTgStatus && tg) return tgStatusFixture();
    throw new Error('HTTP 404');
  },
  latestRender: async () => null, countEntries: async () => null, gitLastCommit: async () => null, readText: async () => null, readTail: async () => null,
  listDir: async () => null, fileMtime: async () => null, systemdShow: async () => ({ LoadState: 'loaded', ActiveState: 'active', SubState: 'running' }),
  now: () => now, self: () => ({ uptimeMs: 0, sessions: 0, activeTurns: 0 }), host: 'preview', home: '/home/preview',
};
const yapping = await collectYapping(deps);
const statusFile = path.resolve(process.env.STATUS_JSON ?? path.join(repo, '../msg-hub-design/.demo/status.json'));
const status = JSON.parse(await fs.readFile(statusFile, 'utf8')) as HubStatus;
status.modes = status.modes.map((m) => m.id === 'yapping' ? yapping : m);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-yapping-qa-'));
const out = path.join(dir, 'status.json');
await fs.writeFile(out, JSON.stringify(status));
const child = spawn(process.execPath, ['--import', 'tsx', path.join(repo, 'scripts/qa/brief9-preview.ts')], { cwd: repo, stdio: 'inherit', env: { ...process.env, BRIEF9_PORT: port, STATUS_JSON: out, DIST: path.join(repo, 'dist/ui') } });
const stop = () => { child.kill('SIGTERM'); void fs.rm(dir, { recursive: true, force: true }); };
process.once('SIGTERM', stop); process.once('SIGINT', stop);
child.once('exit', (code) => { void fs.rm(dir, { recursive: true, force: true }).then(() => process.exit(code ?? 0)); });
