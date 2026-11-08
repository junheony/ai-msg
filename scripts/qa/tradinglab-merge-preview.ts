/**
 * Trading ↔ 연구소 merge: fully synthetic, read-only screenshot host. Every figure is a test fixture (labelled 예시);
 * the `/lab` relay points at a stand-in gateway started here, never at the real one (:8792). No login, no live service.
 * Run: node --import tsx scripts/qa/tradinglab-merge-preview.ts <state-file>   (ports 9387 app · 9388 stand-in gateway)
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequestHandler } from '../../src/server/http';
import { loadOrCreateToken } from '../../src/server/auth';
import { SessionIndex } from '../../src/server/sessions/SessionIndex';
import { UsageService } from '../../src/server/usage/UsageService';
import { rootsOf, testRegistry } from '../../src/shared/accounts.testkit';
import { createLabService } from '../../src/server/hub/lab';
import { hubStatusFixture } from '../../src/ui/hub/__fixtures__/status';
import { labFixture } from '../../src/test/labFixture';
import { srSnap } from '../../src/test/srFixture';
import { bnView } from '../../src/test/binanceFixture';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const APP_PORT = 9387, GW_PORT = 9388;
const uiDir = path.resolve(process.env.DIST ?? path.join(repo, 'dist/ui'));
const stateFile = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), `msg-tlm-state-${process.pid}.json`));
await fs.access(path.join(uiDir, 'index.html'));
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-tlm-'));
await fs.chmod(dir, 0o700);
const tokenFile = path.join(dir, 'token');
const token = await loadOrCreateToken(tokenFile);
const NOW = Date.now();
const status = hubStatusFixture(NOW);
for (const m of status.modes) if (m.id === 'trading') m.tag = `${m.tag ?? 'PAPER ONLY'} · 예시`;

// ── stand-in 연구소 gateway: the real one's tab row, 예시 figures, nothing else ──
const GW_TABS: [string, string][] = [['/lab', '홈'], ['/lab/chart', '차트'], ['/lab/entry', '타점'], ['/lab/ledger', '인증 원장'], ['/lab/live', '모의 거래'], ['/lab/verify', '검증'], ['/lab/oi', 'OI 스캔'], ['/lab/coach', '포지션 코치'], ['/lab/positions', '내 포지션']];
const gwPage = (p: string): string => {
  const title = GW_TABS.find(([h]) => h === p)?.[1] ?? '홈';
  const rows = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT', 'LINKUSDT'].map((s, i) => `<tr><td>${s}</td><td class=n>${(1.8 + i * 0.37).toFixed(2)}x</td><td class=n>${(12 + i * 3.1).toFixed(1)}%</td><td class=n>${(-0.021 + i * 0.009).toFixed(3)}%</td><td>예시</td></tr>`).join('');
  return `<!doctype html><html lang=ko><head><meta charset=utf-8><title>연구소 · ${title}</title><style>body{margin:0;font:14px/1.5 system-ui,sans-serif;background:#0d0f12;color:#dfe3ea}.head{padding:14px 32px 0}.head h1{margin:0 0 8px;font-size:16px}.tabs{display:flex;gap:4px;padding:0 32px;border-bottom:1px solid #2a2f38}.tabs a{display:inline-block;padding:10px;color:#9aa3b2;text-decoration:none}.tabs a.on{color:#fff;border-bottom:2px solid #e2b96a}main{padding:24px 32px}.panel{border:1px solid #2a2f38;border-radius:12px;padding:16px;margin-bottom:16px}.panel-h h2{margin:0 0 10px;font-size:15px}table{width:100%;border-collapse:collapse}td,th{padding:8px 10px;border-top:1px solid #1f242c;text-align:left}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}.tag{display:inline-block;padding:2px 8px;border-radius:999px;background:#2a2f38;font-size:12px;margin-left:8px}</style></head><body><div class=head><h1>연구소</h1></div><nav class=tabs>${GW_TABS.map(([h, l]) => `<a href="${h}"${h === p ? ' class=on aria-current=page' : ''}>${l}</a>`).join('')}</nav><main><div class=panel><div class=panel-h><h2>${title} <span class=tag>예시 데이터</span> <span class=tag>PAPER ONLY</span></h2></div><p>연구소 서버 화면의 자리입니다. 이 미리보기의 모든 숫자는 예시이며 실제 데이터가 아닙니다.</p><table><thead><tr><th>심볼</th><th class=n>OI 변화 4h</th><th class=n>가격 변화</th><th class=n>펀딩</th><th>표시</th></tr></thead><tbody>${rows}</tbody></table></div></main></body></html>`;
};
const gw = http.createServer((req, res) => {
  const p = new URL(req.url ?? '/', `http://127.0.0.1:${GW_PORT}`).pathname.replace(/\/$/, '') || '/lab';
  if (p === '/lab/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true,"example":true}'); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(gwPage(p));
});

// ── the app, through the production request handler, with fixture services ──
const registry = testRegistry(dir);
const roots = Object.fromEntries(['a', 'b', 'c'].map((id) => [id, path.join(dir, id)]));
const index = new SessionIndex({ roots: rootsOf(roots), pinnedFile: path.join(dir, 'pins.json') });
await index.refresh();
const usage = new UsageService({ accounts: registry, mode: 'cli', deckUrl: `http://127.0.0.1:${APP_PORT}`, fetchFn: async () => { throw new Error('preview: no usage network'); } });
const lab = createLabService({ fetchJson: async () => labFixture() as never });
const bn = await bnView({ now: NOW });
const handler = createRequestHandler({
  token, uiDir, home: dir, index, usage,
  hub: { status: { status: async () => status } as never, sr: { get: async (s: string | null) => srSnap(s) } as never, lab, binance: { get: async () => bn }, proxyTargets: {}, fileRoots: {}, labEmbedPort: GW_PORT },
} as never);
const app = http.createServer((req, res) => {
  const pathname = new URL(req.url ?? '/', `http://127.0.0.1:${APP_PORT}`).pathname;
  if (pathname === '/api/diag' && req.method === 'POST') { req.resume(); res.writeHead(204); res.end(); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { req.resume(); res.writeHead(405, { 'content-type': 'application/json' }); res.end('{"error":"read-only preview"}'); return; }
  handler(req, res);
});
app.on('upgrade', (_req, socket) => { socket.end('HTTP/1.1 501 Not Implemented\r\nConnection: close\r\n\r\n'); });

await new Promise<void>((r) => gw.listen(GW_PORT, '127.0.0.1', r));
await new Promise<void>((r) => app.listen(APP_PORT, '127.0.0.1', r));
await fs.writeFile(stateFile, JSON.stringify({ server: `http://127.0.0.1:${APP_PORT}`, tokenFile, uiDir, example: true }), { mode: 0o600 });
console.log(`tlm preview: app http://127.0.0.1:${APP_PORT}  stand-in gateway :${GW_PORT}  state ${stateFile}`);
const close = async () => { gw.closeAllConnections(); app.closeAllConnections(); gw.close(); app.close(); await fs.rm(dir, { recursive: true, force: true }); process.exit(0); };
process.once('SIGTERM', () => { void close(); });
process.once('SIGINT', () => { void close(); });
