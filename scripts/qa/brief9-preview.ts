/**
 * BRIEF9: isolated, read-only preview host for before/after screenshots of the whole hub.
 * Run: DIST=<dist/ui> node --import tsx scripts/qa/brief9-preview.ts   (BRIEF9_PORT, default 9391; never 9320/9377)
 * Data: the frozen hub snapshot (STATUS_JSON, default ../msg-hub-design/.demo/status.json) with 영상's Shorts 공장 view built
 * from the test fixture, a synthetic terminal transcript, synthetic usage. The only live read is the 연구소 frame, relayed
 * GET-only to the local lab gateway by the production relay. No runner, no mutation, no collectors.
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { checkUpgrade, isAuthed, loadOrCreateToken } from '../../src/server/auth';
import { testRegistry } from '../../src/shared/accounts.testkit';
import { accountInfos, type ServerMessage } from '../../src/shared/protocol';
import type { HubStatus } from '../../src/shared/hub-types';
import type { ProjectEntry, SessionEntry, TranscriptMessage } from '../../src/shared/session-types';
import { signedPctToBp } from '../../src/shared/bp';
import { buildShortsView } from '../../src/server/hub/shorts';
import { CHANNELS, HISTORY, LEDGER, NOW, PROBES_OK, STATUS } from '../../src/server/hub/__fixtures__/shorts';
import { isLabEmbedPath, relayLabRequest } from '../../src/server/hub/labEmbed';
import { createOrgService, orgDir } from '../../src/server/hub/org';
import { usageFixture } from './usage-fixture';
import { compressedFile, isCompressibleFile, isHashedAsset, MIN_COMPRESS_BYTES, pickEncoding, sendJson } from '../../src/server/compress';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const port = Number(process.env.BRIEF9_PORT ?? 9391);
if (!Number.isInteger(port) || [9320, 9377, 9310].includes(port) || port < 9380 || port > 9399) throw new Error('BRIEF9_PORT must be a free port in 9380–9399 (not a live service)');
const origin = `http://127.0.0.1:${port}`;
const uiDir = path.resolve(process.env.DIST ?? path.join(repo, 'dist/ui'));
const statusFile = path.resolve(process.env.STATUS_JSON ?? path.join(repo, '../msg-hub-design/.demo/status.json'));
await fs.access(path.join(uiDir, 'index.html'));
const status = JSON.parse(await fs.readFile(statusFile, 'utf8')) as HubStatus;
const j = (v: unknown) => JSON.stringify(v);
const shorts = buildShortsView({ status: j(STATUS), channels: j(CHANNELS), history: HISTORY, ledger: j(LEDGER), probes: PROBES_OK, probeNote: null }, NOW);
for (const m of status.modes) if (m.id === 'video') m.shorts = shorts;
// NEXUS_BP=1: the frozen snapshot was mapped before edges were shown in bp (BRIEF25). Re-read its NEXUS text the way the
// current server writes it — signed edge percents to bp, and the two unsigned ones (실행 기준, 일간 손익) — for after-shots.
if (process.env.NEXUS_BP === '1') {
  const nx = status.modes.find((m) => m.id === 'nexus');
  const bp = (v: unknown): unknown => typeof v === 'string' ? signedPctToBp(v.replace(/^실행 기준 (\d+(?:\.\d+)?)%$/, (_, n) => `실행 기준 ${Math.round(Number(n) * 100)}bp`).replace(/^0%$/, '0bp'))
    : Array.isArray(v) ? v.map(bp) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, bp(x)])) : v;
  if (nx) Object.assign(nx, bp(nx));
}

const ctl = process.env.CTL === '1';
const wire = process.env.WIRE ?? '';
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const ctlModes = Object.fromEntries(status.modes.map((m) => [m.id, { locked: m.id === 'trading' || m.id === 'quant', cwd: m.id === 'video' ? '~/engineering-shorts' : null, bot: null, pending: 0 }]));
const appr = (o: Record<string, unknown>) => ({ from: 'shorts-bot', kind: 'generic', detail: '', links: [], locked: null, hook: false, ...o });
const ctlState = {
  csrf: 'p'.repeat(64), home: '/home/preview', lockedLabel: 'QUANT/해당 채팅에서만 승인', lockedModes: ['trading', 'quant'], bots: ['shorts'], suggested: 'claude', modes: ctlModes,
  engines: [{ id: 'claude', label: 'Claude', available: true, limitedUntil: null, reason: null, quota: 'anthropic', detail: 'claude-pick' }, { id: 'codex', label: 'Codex', available: true, limitedUntil: null, reason: null, quota: 'openai', detail: 'codex exec' }, { id: 'hermes', label: 'Hermes', available: true, limitedUntil: null, reason: null, quota: 'openai', detail: 'hermes -z' }],
  approvals: { pending: [appr({ id: 'a1', mode: 'video', title: '5화 업로드', detail: '썸네일 두 장 중 B안으로 올릴까요?', createdAt: ago(12) }), appr({ id: 'q1', mode: 'quant', from: 'quant-bot', title: '포트폴리오 재조정', createdAt: ago(40), locked: 'mode quant', lockedLabel: 'QUANT/해당 채팅에서만 승인' })], decided: [] },
};
const run = (i: number, title: string, mode: string, alive: boolean, statusKind: string, min: number) => ({ id: `jobs:2026110${i}-x`, root: 'jobs', name: `2026110${i}-x`, path: `~/jobs/2026110${i}-x`, title, mode, engine: 'claude', account: 'b', launchedByMsg: true, pids: alive ? [{ pid: 4000 + i, alive: true, source: 'msg', file: 'msg-job.json', stoppable: true, why: null }] : [], alive, startedAt: ago(min + 30), endedAt: alive ? null : ago(min), elapsedMs: 30 * 60_000, status: statusKind === 'done' ? 'DONE' : statusKind === 'blocked' ? 'BLOCKED: 한도' : null, statusKind, limitHit: false, hasReport: !alive, hasLog: true, locked: null, cwd: null, updatedAt: ago(min) });
const ctlRuns = [run(4, '개요에서 실행 관리 치우기', 'msg', true, 'none', 0), run(3, '5화 썸네일 두 안 만들기', 'video', false, 'done', 90), run(2, 'SNS 성과 수집 오류 원인 찾기', 'yapping', false, 'blocked', 300), run(1, '게임 레벨 3 밸런스', 'game', false, 'done', 1500)];
if (wire === 'brief21') {
  // BRIEF21 shots: two more finished runs (one 배움, one 검증) and a SYNTHETIC HubGame — the demo snapshot carries none.
  // The `open` start times, the resolved items and the NEXUS flap count are made up for the preview; the alert texts are
  // the snapshot's own. The real hub fills these from ~/.config/deck/hub-history.json.
  ctlRuns.push(run(5, 'NEXUS 유닛 실패 원인 조사', 'nexus', false, 'done', 200), { ...run(6, '개요 화면 테스트 통과 확인', 'msg', false, 'done', 40), status: 'VALIDATED' });
  const at = (mode: string, nth: number, min: number) => { const m = status.modes.find((x) => x.id === mode)!; const a = m.alerts[nth]!; return { mode, modeName: m.name, text: a.text, level: a.level, since: ago(min) }; };
  status.game = {
    streak: 0, best: 4, since: '2026-10-02', resolvedToday: 1, achievements: [],
    limits: [{ id: 'a', label: 'Claude 1', weekly: 41, resetsAt: ago(-3 * 1440) }, { id: 'b', label: 'Claude 2', weekly: 86, resetsAt: ago(-2 * 1440) }],
    last7: ['10-26', '10-27', '10-28', '10-29', '10-30', '10-31', '11-01'].map((d, i) => ({ day: `2026-${d}`, state: i === 4 ? 'down' : i < 2 ? 'none' : 'ok' })) as never,
    open: [at('quant', 1, 20 * 1440), at('yapping', 0, 5 * 1440 + 200), at('trading', 0, 3 * 1440), at('nexus', 1, 2 * 1440 + 90), at('updown', 0, 6 * 60), at('video', 0, 26 * 60), at('msg', 0, 9 * 60)],
    resolved: [
      { mode: 'ops', modeName: 'OPS · 펍덱', text: '프린터 sub2 하트비트 정지', level: 'warn', since: ago(9 * 60), resolvedAt: ago(3 * 60), tookMs: 6 * 3600_000 },
      { mode: 'game', modeName: '게임 스튜디오', text: '빌드 실패 · 레벨 3', level: 'bad', since: ago(26 * 60), resolvedAt: ago(20 * 60), tookMs: 6 * 3600_000 },
    ],
    flaps: [{ mode: 'nexus', modeName: 'NEXUS', text: '스캔 정체 17개 전략 · 최대 9시간 5분 전', count: 7, lastAt: ago(25) }],
  } as unknown as HubStatus['game'];
}

if (wire === 'brief23') {
  // BRIEF23 shots: the worker runs and the health history are the REAL ones, read-only — the production jobs lister over
  // ~/jobs (reads files and /proc, starts nothing) and ~/.config/deck/hub-history.json through the production parser.
  // The approvals are the real (empty) queue. Bot states stay the frozen demo snapshot (the live hub is not touched).
  const { createJobs } = await import('../../src/server/hub/controls/jobs');
  const { parseHistory, gameOf } = await import('../../src/server/hub/history');
  const real = await createJobs({ home: os.homedir() }).list();
  ctlRuns.splice(0, ctlRuns.length, ...(real as never[]));
  const hist = parseHistory(await fs.readFile(path.join(os.homedir(), '.config/deck/hub-history.json'), 'utf8').catch(() => null));
  status.game = gameOf(hist, Date.now(), []);
  ctlState.approvals.pending = [];
}

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-brief9-qa-'));
await fs.chmod(dir, 0o700);
const tokenFile = path.join(dir, 'token');
const token = await loadOrCreateToken(tokenFile);
const registry = testRegistry(dir);

// A synthetic conversation exercising lists, links, inline/fenced code, four tool calls (one failing) and a finished answer.
const ts = '2026-11-04T05:20:00.000Z';
const mainId = 'qa-brief9-terminal';
const messages: TranscriptMessage[] = [
  { kind: 'user', text: '허브 상단 바가 너무 복잡해. 칩 정리하고, 터미널 입력창도 모바일에서 안 깨지게 봐 줘.', ts, n: 0 },
  { kind: 'assistant', model: 'claude-opus-5-5', text: '', thinking: '상단 바와 입력창 구조를 먼저 읽는다.', toolCalls: [{ id: 't1', name: 'Read', input: { file_path: 'src/ui/App.tsx' } }, { id: 't2', name: 'Grep', input: { pattern: 'usage-chip' } }], ts },
  { kind: 'tool_result', toolUseId: 't1', content: 'ok', isError: false, ts },
  { kind: 'tool_result', toolUseId: 't2', content: 'ok', isError: false, ts },
  { kind: 'assistant', model: 'claude-opus-5-5', text: '', toolCalls: [{ id: 't3', name: 'Edit', input: { file_path: 'src/ui/styles.css' } }, { id: 't4', name: 'Bash', input: { command: 'npm test' } }], ts },
  { kind: 'tool_result', toolUseId: 't3', content: 'ok', isError: false, ts },
  { kind: 'tool_result', toolUseId: 't4', content: '1 failed', isError: true, ts },
  { kind: 'assistant', model: 'claude-opus-5-5', text: '상단 바를 세 묶음으로 나눴습니다.\n\n### 바뀐 점\n\n- 상태 칩은 **정상·주의·장애** 세 가지 색만 씁니다.\n- 사용량은 남은 비율 하나만 보이고, 자세한 값은 눌러서 엽니다.\n- 입력창 아래 단축키 안내는 한 줄로 고정했습니다.\n\n테스트 한 건이 실패해 확인이 필요합니다. 실패한 항목은 `usage-chip` 문구 변경 때문이며, [변경 내역](https://example.com/diff)에서 볼 수 있습니다.\n\n```css\n.topbar { display: flex; gap: 8px; }\n```\n\n1. 실패 테스트 문구 갱신\n2. 모바일 폭에서 다시 확인', toolCalls: [], ts },
  { kind: 'user', text: '좋아. 모바일 폭 스크린샷도 남겨 줘.', ts, n: 1 },
  { kind: 'assistant', model: 'claude-opus-5-5', text: '390px 폭에서 확인했습니다. 입력창과 단축키 안내가 겹치지 않습니다.', toolCalls: [], ts },
];
const mk = (sessionId: string, engine: SessionEntry['engine'], account: string, title: string, preview: string, i: number): SessionEntry =>
  ({ sessionId, engine, account, title, preview, cwd: '/workspace/ai-msg', projectDir: '', file: '', lastModified: Date.parse(ts) - i * 7 * 60000, sizeBytes: 1 });
const sessions: SessionEntry[] = [
  mk(mainId, 'claude', 'a', '허브 상단 바와 입력창 정리', '390px 폭에서 확인했습니다', 0),
  mk('qa-b9-codex', 'codex', 'gpt', '트레이딩 대시보드 표 정렬과 숫자 자리 맞춤 — 아주 긴 제목이 말줄임되는지 확인', '정렬 기준을 정했습니다', 1),
  mk('qa-b9-gemini', 'gemini', 'g1', '리서치 요약', '자료 12건을 모았습니다', 3),
  mk('qa-b9-grok', 'grok', 'x1', '교차 검토', '다른 관점 세 가지', 9),
  mk('qa-b9-hermes', 'hermes', 'hermes', '영상 썸네일 문구', '후보 다섯 개', 30),
  mk('qa-b9-claude2', 'claude', 'b', '게임 스튜디오 빌드 오류', '원인을 찾았습니다', 200),
];
const projects: ProjectEntry[] = [{ cwd: '/workspace/ai-msg', name: 'ai-msg', pinned: false, sessions }];
const pins = [mainId, 'qa-b9-codex'];
const bootstrap = { usage: usageFixture, projects, pins, desktop: [], sessionIcons: {} };

const json = (res: http.ServerResponse, code: number, data: unknown) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', origin);
  // BRIEF10 (CTL=1): synthetic hub controls so the 개요 shows its 승인함 while 실행 관리 stays off the page. The one
  // write answered is a fake launch (nothing is started) so the composer can reach "실행 관리 보기".
  if (ctl && url.pathname === '/api/hub/ctl/jobs' && req.method === 'POST') { req.resume(); json(res, 200, { run: ctlRuns[0], jobDir: '~/jobs/20261104-preview' }); return; }
  if (ctl && url.pathname === '/api/hub/ctl/state') { json(res, 200, ctlState); return; }
  if (ctl && url.pathname === '/api/hub/ctl/runs') { json(res, 200, { runs: ctlRuns }); return; }
  if (req.method !== 'GET') { req.resume(); json(res, url.pathname === '/api/diag' ? 204 : 405, {}); return; }
  if (isLabEmbedPath(url.pathname)) { await relayLabRequest(req, res, url); return; }
  if (url.pathname.startsWith('/api/')) {
    if (url.pathname === '/api/me') { json(res, 200, { ok: true, preview: 'brief9-read-only' }); return; }
    if (!isAuthed(req.headers.cookie, token)) { json(res, 401, { error: 'unauthorized' }); return; }
    if (url.pathname === '/api/session-fork') { json(res, 200, { diverged: false }); return; }
    if (url.pathname === '/api/build') { json(res, 200, { build: null }); return; }
    if (url.pathname === '/api/bootstrap' || url.pathname === '/api/sessions') { json(res, 200, bootstrap); return; }
    if (url.pathname === '/api/usage') { json(res, 200, usageFixture); return; }
    // BRIEF23 addendum: the org loop's real state files, read the way the server reads them
    if (wire === 'brief23' && url.pathname === '/api/hub/org') { json(res, 200, await createOrgService(orgDir(os.homedir())).get()); return; }
    if (url.pathname === '/api/hub/status') { if (wire === 'brief21' || wire === 'brief23') await sendJson(req, res, 200, { ...status, generatedAt: new Date(NOW).toISOString() }); else json(res, 200, { ...status, generatedAt: new Date(NOW).toISOString() }); return; }
    json(res, 404, { error: 'not in preview' }); return;
  }
  const file = path.resolve(uiDir, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
  if (!file.startsWith(uiDir + path.sep)) { json(res, 403, {}); return; }
  try {
    // WIRE (BRIEF21 measurements): 'prod-before' answers with the production server's headers before BRIEF21 (assets
    // max-age=3600, nothing compressed); 'brief21' with its headers after (hashed assets immutable, brotli/gzip via the
    // production compress.ts). Unset keeps the old preview behaviour (no cache headers).
    const st = await fs.stat(file);
    const rel = path.relative(uiDir, file);
    const type = types[path.extname(file)] ?? 'application/octet-stream';
    if (wire === 'prod-before' || wire === 'brief21') {
      const cache = rel === 'index.html' ? 'no-store' : wire === 'brief21' && isHashedAsset(rel) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600';
      const enc = wire === 'brief21' && isCompressibleFile(file) && st.size >= MIN_COMPRESS_BYTES ? pickEncoding(req.headers['accept-encoding']) : null;
      if (enc) { const body = await compressedFile(file, st, enc); res.writeHead(200, { 'content-type': type, 'cache-control': cache, 'content-encoding': enc, vary: 'accept-encoding', 'content-length': String(body.length) }); res.end(body); return; }
      const body = await fs.readFile(file); res.writeHead(200, { 'content-type': type, 'cache-control': cache, 'content-length': String(body.length) }); res.end(body); return;
    }
    const body = await fs.readFile(file); res.writeHead(200, { 'content-type': type }); res.end(body);
  }
  catch { const body = await fs.readFile(path.join(uiDir, 'index.html')); res.writeHead(200, { 'content-type': 'text/html' }); res.end(body); }
});
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/ws' || !checkUpgrade(req, token).ok) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return; }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const send = (msg: ServerMessage) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
    send({ type: 'hello', ...bootstrap, running: [], activity: [], codex: { available: true }, hermes: { available: true }, grok: { bin: true }, features: ['accounts', 'sessionModel'], accounts: accountInfos(registry), build: null });
    ws.on('error', () => {});
    ws.on('message', (raw) => {
      let msg; try { msg = JSON.parse(String(raw)); } catch { return; }
      if (msg.type === 'refresh_index') { send({ type: 'index', projects, pins, desktop: [], sessionIcons: {} }); return; }
      if (msg.type !== 'open_session') return;
      const entry = sessions.find((s) => s.sessionId === msg.sessionId);
      if (!entry) return;
      send({ type: 'history', sessionId: entry.sessionId, cwd: entry.cwd, account: entry.account, engine: entry.engine, sandbox: null, accountPin: null, permissionMode: 'bypassPermissions', sessionModel: 'opus', messages, runningTurnId: null });
    });
  });
});
const close = async () => { for (const ws of wss.clients) ws.terminate(); wss.close(); server.closeAllConnections(); server.close(); await fs.rm(dir, { recursive: true, force: true }); };
process.once('SIGTERM', () => void close()); process.once('SIGINT', () => void close());
await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
console.log(JSON.stringify({ ready: true, origin, tokenFile, uiDir, mainId }));
