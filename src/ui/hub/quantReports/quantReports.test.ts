// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { guestMayRequest } from '../../../server/guest';
import { quantReportRoot, resolveHubFile } from '../../../server/hub/files';
import { isSaleHiddenApi, SALE_HIDDEN_MODES } from '../../../shared/edition';
import { cleanDecls, prepareDoc, scopeCss } from './doc';
import { parseReportIndex, reportIdFromHash } from './model';

const repo = `${process.cwd()}/`;
const scope = { tabs: ['nexus', 'trading', 'quant'], owners: [] };

describe('quant report index', () => {
  it('keeps well-formed entries and drops the rest', () => {
    const out = parseReportIndex({ reports: [{ id: 'a-1', title: ' T ', headline: 'H', file: 'report.html' }, { id: '../x', title: 'bad', file: 'r.html' }, { id: 'b', title: 'x', file: '../r.html' }, { id: 'a-1', title: 'dup', file: 'r.html' }, null] });
    expect(out).toEqual([{ id: 'a-1', title: 'T', headline: 'H', file: 'report.html' }]);
  });
  it('the shipped index.json lists the 11/15 report and its folder exists', () => {
    const list = parseReportIndex(JSON.parse(readFileSync(`${repo}quant-reports/index.json`, 'utf8')));
    expect(list[0]?.title).toBe('3계정 전략 비교 (11/15)');
    for (const e of list) expect(readFileSync(`${repo}quant-reports/${e.id}/${e.file}`, 'utf8')).toContain('<h1>');
  });
  it('hash route accepts only plain ids', () => {
    expect(reportIdFromHash('#report=2026-11-15-3acct')).toBe('2026-11-15-3acct');
    expect(reportIdFromHash('#report=../x')).toBeNull();
    expect(reportIdFromHash('#sr=BTC')).toBeNull();
  });
});

describe('report css scoping', () => {
  it('puts every selector under the wrapper and lifts small fonts to 12px', () => {
    const r = scopeCss(':root{--a:1} html{background:red} body{font:15px x;color:#fff} h1,.a > b{font-size:11px} @media (max-width:720px){.wrap{padding:0} .t{font-size:10.5px}} @import url(x.css); @font-face{font-family:x;src:url(http://e/x)}');
    expect(r).toEqual([
      '.qrp-doc{--a:1}', '.qrp-doc{background:red}', '.qrp-doc{font:15px x;color:#fff}',
      '.qrp-doc h1,.qrp-doc .qr-a > b{font-size:12px}',
      '@media (max-width:720px){.qrp-doc .qr-wrap{padding:0}.qrp-doc .qr-t{font-size:12px}}',
    ]);
  });
  it('drops external urls and script-ish values', () => {
    expect(cleanDecls('background:url(https://e/x.png);color:red;width:expression(1)')).toBe('color:red');
    expect(cleanDecls('position:fixed;font-size:13px')).toBe('position:absolute;font-size:13px');
  });
  it('the shipped report has no font under 12px after scoping', () => {
    const html = readFileSync(`${repo}quant-reports/2026-11-15-3acct/report.html`, 'utf8');
    const rules = prepareDoc(html).rules.join('\n');
    for (const m of rules.matchAll(/font-size:\s*([\d.]+)px/g)) expect(Number(m[1])).toBeGreaterThanOrEqual(12);
    expect(rules).not.toMatch(/(^|[,{}])\s*(body|html|:root)\b/);
  });
});

describe('report html cleaning', () => {
  it('removes scripts, handlers, links and inline styles (moved to a side list)', () => {
    const d = prepareDoc('<html><head><style>.a{color:red}</style><script>x()</script></head><body><main class="wrap"><script>bad()</script><a href="https://e/x" onclick="x()" id="q">t</a><iframe src="x"></iframe><p style="margin-top:18px;background:url(http://e/p)">hi</p><img src="https://e/i.png"></main></body></html>');
    const host = document.createElement('div');
    d.nodes.forEach((n) => host.appendChild(n));
    expect(host.innerHTML).not.toMatch(/script|iframe|onclick|https?:|href|id=|style=/);
    expect(host.querySelector('p')?.getAttribute('data-qrp-s')).toBe('0');
    expect(d.inline).toEqual(['margin-top:18px']);
    expect(d.mainClass).toBe('qr-wrap');
  });
  it('the shipped report keeps its text, charts and tables', () => {
    const d = prepareDoc(readFileSync(`${repo}quant-reports/2026-11-15-3acct/report.html`, 'utf8'));
    const host = document.createElement('div');
    d.nodes.forEach((n) => host.appendChild(n));
    expect(host.querySelector('h1')?.textContent).toContain('+36,898원');
    expect(host.querySelectorAll('svg').length).toBeGreaterThan(0);
    expect(host.innerHTML).not.toMatch(/<script|onclick|https?:\/\//);
  });
});

describe('report file visibility = QUANT tab', () => {
  const p = '/api/hub/file/qreports/index.json';
  it('guest with the quant tab may read, without it may not; sale edition hides it', () => {
    expect(guestMayRequest('GET', p, scope)).toBe(true);
    expect(guestMayRequest('GET', p, { tabs: ['nexus'], owners: [] })).toBe(false);
    expect(guestMayRequest('POST', p, scope)).toBe(false);
    expect(isSaleHiddenApi(p)).toBe(true);
  });
  it('report html and any other qreports path follow the same rule as an existing QUANT api', () => {
    const quantApi = '/api/hub/file/sjobs/q/x.json';
    const html = '/api/hub/file/qreports/2026-11-15-3acct/report.html';
    const noTab = { tabs: ['nexus'], owners: [] };
    for (const u of [html, '/api/hub/file/qreports/x/y.png']) {
      expect(guestMayRequest('GET', u, scope)).toBe(guestMayRequest('GET', quantApi, scope));
      expect(guestMayRequest('GET', u, noTab)).toBe(false);
      expect(guestMayRequest('GET', quantApi, noTab)).toBe(false);
      expect(isSaleHiddenApi(u)).toBe(true);
    }
    expect(SALE_HIDDEN_MODES).toContain('quant'); // the tab itself is hidden in the sale edition, so are its reports
    expect(guestMayRequest('GET', '/api/hub/file/qreportsx/a.html', scope)).toBe(false);
  });
  it('the shipped report has no inline style= (CSP: console stays clean)', async () => {
    const html = await (await import('node:fs/promises')).readFile(`${repo}quant-reports/2026-11-15-3acct/report.html`, 'utf8');
    expect(html).not.toMatch(/\sstyle\s*=/i);
  });
  it('only report files below quant-reports/ are served', async () => {
    const roots = { qreports: quantReportRoot(repo) };
    expect('file' in (await resolveHubFile(roots, '/api/hub/file/qreports/index.json'))).toBe(true);
    expect('file' in (await resolveHubFile(roots, '/api/hub/file/qreports/2026-11-15-3acct/report.html'))).toBe(true);
    expect('status' in (await resolveHubFile(roots, '/api/hub/file/qreports/README.md'))).toBe(true);
    expect('status' in (await resolveHubFile(roots, '/api/hub/file/qreports/../package.json'))).toBe(true);
  });
});
