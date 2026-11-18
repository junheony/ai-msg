import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DESIGN_RULES, formatViolations, judgeDesign, staticFontViolations, tally, type DesignSnapshot, type Violation } from './design-lint';

const empty: DesignSnapshot = { fonts: [], chips: [], cols: [], blanks: [], panels: [], taps: [], cells: [], tabular: [] };
const flat = { innerWidth: 390, scrollWidth: 390, sticksOut: [] };

describe('judgeDesign', () => {
  it('a clean page has no violations', () => {
    expect(judgeDesign(empty, flat, [{ where: '요약', line: '오늘 들어온 돈 12만 원' }], 'overview', '390')).toEqual([]);
  });
  it('every row carries tab, viewport, selector, measured and expected', () => {
    const d: DesignSnapshot = { ...empty, fonts: [{ sel: 'span.tiny', text: '작다', value: 10 }], taps: [{ sel: 'button.x', text: '닫기', value: 24, extra: '24×24' }], cells: [{ sel: 'td', text: '긴 칸', value: 2 }] };
    const vs = judgeDesign(d, { innerWidth: 390, scrollWidth: 420, sticksOut: [{ what: 'div.wide', right: 900 }] }, [{ where: '카드', line: 'fetchHubStatus 실패' }], 'quant', '390');
    expect(vs.map((v) => v.rule).sort()).toEqual(['cell-one-line', 'font-min-12', 'no-devtext', 'no-overflow', 'no-overflow', 'tap-44']);
    for (const v of vs) for (const k of ['tab', 'viewport', 'selector', 'measured', 'expected', 'message'] as const) expect(v[k], `${v.rule}.${k}`).toBeTruthy();
    expect(vs.find((v) => v.rule === 'font-min-12')).toMatchObject({ measured: '10px', expected: '≥ 12px', selector: 'span.tiny' });
  });
  it('judges tap targets at 390 only — 1440 is reference', () => {
    const d: DesignSnapshot = { ...empty, taps: [{ sel: 'button', text: '', value: 20, extra: '20×20' }] };
    expect(judgeDesign(d, flat, [], 't', '1440')).toEqual([]);
    expect(judgeDesign(d, flat, [], 't', '390')).toHaveLength(1);
  });
  it('rows of one list are one finding with a count', () => {
    const h = { sel: 'li.row > span.t', text: '12:01', value: 11 };
    const vs = judgeDesign({ ...empty, fonts: [h, h, h] }, flat, [], 't', '390');
    expect(vs).toHaveLength(1);
    expect(vs[0]!.count).toBe(3);
  });
  it('NaN is the blank-value rule, not developer text twice', () => {
    const vs = judgeDesign({ ...empty, blanks: [{ sel: 'td', text: 'NaN', value: 0, extra: 'NaN' }] }, flat, [{ where: '', line: 'NaN' }], 't', '390');
    expect(vs.map((v) => v.rule)).toEqual(['no-blank-value']);
  });
  it('headline totals come from the same list as the rows', () => {
    const vs: Violation[] = [
      ...judgeDesign({ ...empty, fonts: [{ sel: 'a', text: '', value: 9 }], cells: [{ sel: 'td', text: '', value: 3 }] }, flat, [], 'quant', '390'),
      ...staticFontViolations([{ file: '/r/src/a.css', line: 3, what: 'font-size', value: '11px', px: 11 }], (f) => f.replace('/r/', '')),
    ];
    const t = tally(vs);
    expect(t.total).toBe(vs.length);
    expect(Object.values(t.byRule).reduce((a, b) => a + b, 0)).toBe(vs.length);
    expect(Object.values(t.byViewport).reduce((a, b) => a + b, 0)).toBe(vs.length);
    const listed = formatViolations(vs, 100).filter((l) => l.startsWith('- ')).length;
    expect(listed).toBe(vs.length);
    expect(vs.at(-1)).toMatchObject({ tab: '소스(정적)', viewport: '-', selector: 'src/a.css:3', source: 'static' });
  });
  it('has the nine surveyed rules', () => {
    expect(Object.keys(DESIGN_RULES)).toHaveLength(9);
  });
});

/* The collector and the CLI against a real browser, on a page that breaks every rule and one that breaks none. */
const PW = process.env.SCREEN_PLAYWRIGHT ?? (await (async () => { const d = path.join(os.homedir(), '.npm/_npx'); for (const n of await fs.readdir(d).catch(() => [])) { const f = path.join(d, n, 'node_modules/playwright/index.mjs'); if (await fs.access(f).then(() => true, () => false)) return f; } return ''; })());
const CHROME = await (async () => { const c = path.join(os.homedir(), '.cache/ms-playwright'); for (const n of (await fs.readdir(c).catch(() => [])).filter((x) => /^chromium_headless_shell-\d+$/.test(x)).sort().reverse()) { const f = path.join(c, n, 'chrome-headless-shell-linux64/chrome-headless-shell'); if (await fs.access(f).then(() => true, () => false)) return f; } return ''; })();

describe.skipIf(!PW || !CHROME)('design-lint in a real browser', () => {
  const page = (body: string) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:0;font:16px sans-serif}button{min-height:48px;min-width:48px}.row{display:flex;gap:8px}</style><body>${body}`;
  const rows = (times: string[]) => `<ul class="feed" style="list-style:none;padding:0">${times.map((t) => `<li class="row"><span>${t}</span><span>들어온 거래 내용</span></li>`).join('')}</ul>`;
  const fixtures = {
    bad: page([
      '<h1>위반 모음 화면</h1>',
      '<p style="font-size:10px">아주 작은 글자입니다</p>',
      '<span class="chip" style="display:inline-block;width:40px">아주 긴 칩 이름</span>',
      rows(['9:01', '12:01:30', '10:05']),
      '<div style="width:900px">너무 넓은 상자</div>',
      '<p>fetchHubStatus 실패</p>',
      '<table><tr><th style="width:40px">아주 긴 열 머리 글자입니다</th><th>값</th></tr><tr><td>가</td><td>NaN</td></tr><tr><td>나</td><td>1,200</td></tr><tr><td>다</td><td>3,400</td></tr><tr><td>라</td><td></td></tr></table>',
      '<section class="panel" style="width:300px;height:120px"><h3>빈 패널 제목</h3></section>',
      '<div style="border:2px dashed #999;width:200px;height:100px"></div>',
      '<button style="min-height:0;height:24px">작은 버튼</button>',
    ].join('')),
    ok: page([
      '<h1>정상 화면</h1><p>본문 설명이 충분히 이어집니다.</p>',
      '<span class="chip" style="white-space:nowrap">상태 좋음</span>',
      '<ul class="feed" style="list-style:none;padding:0">' + ['09:01', '12:01', '10:05'].map((t) => `<li class="row"><span style="width:96px;flex:none">${t}</span><span>들어온 거래 내용</span></li>`).join('') + '</ul>',
      '<table><tr><th>이름</th><th>값</th></tr><tr><td>가</td><td>자료 없음</td></tr><tr><td>나</td><td>1,200</td></tr><tr><td>다</td><td>3,400</td></tr></table>',
      '<section class="panel" style="width:300px;height:120px"><h3>패널 제목</h3><p>오늘 들어온 돈은 12만 원입니다.</p></section>',
      '<div style="border:2px dashed #999;width:200px;height:100px">아직 자료가 없어요</div>',
      '<button>충분히 큰 버튼</button>',
      // boundaries that must pass: a number column that is the last one (nothing after it to push out of line),
      // a titled panel inside a closed fold, an intended empty list that says so in Korean
      '<ul class="sums" style="list-style:none;padding:0">' + ['7', '1,200', '34,500'].map((n) => `<li class="row"><span style="width:120px;flex:none">항목</span><span>${n}</span></li>`).join('') + '</ul>',
      '<details><summary style="min-height:48px">더 보기</summary><section class="panel" style="width:300px;height:120px"><h3>접힌 안의 제목</h3></section></details>',
      '<section class="panel" style="width:300px;height:120px"><h3>알림 목록</h3><p>아직 알림이 없어요</p></section>',
    ].join('')),
  };
  const run = async (name: keyof typeof fixtures) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), `dl-${name}-`));
    const html = path.join(dir, 'p.html');
    await fs.writeFile(html, fixtures[name]);
    const r = spawnSync(process.execPath, ['--import', 'tsx', path.resolve('scripts/design-lint.ts'), '--url', pathToFileURL(html).href, '--out', path.join(dir, 'out'), '--no-static'], { env: { ...process.env, SCREEN_PLAYWRIGHT: PW, SCREEN_CHROMIUM: CHROME, DESIGN_LINT_WAIT: '100' }, encoding: 'utf8', timeout: 90_000 });
    const vs = JSON.parse(await fs.readFile(path.join(dir, 'out', 'violations.json'), 'utf8')) as Violation[];
    return { code: r.status, vs, err: r.stderr };
  };

  it('finds every rule on the bad page, each row with its measured and expected value', async () => {
    const r = await run('bad');
    expect(r.code, r.err).toBe(1);
    const at390 = new Set(r.vs.filter((v) => v.viewport === '390').map((v) => v.rule));
    expect([...at390].sort()).toEqual(Object.keys(DESIGN_RULES).sort());
    expect(r.vs.some((v) => v.viewport === '1440' && v.rule === 'tap-44')).toBe(false);
    expect(r.vs.find((v) => v.rule === 'font-min-12')).toMatchObject({ measured: '10px', expected: '≥ 12px' });
    expect(r.vs.filter((v) => v.viewport === '390' && v.rule === 'no-blank-value').map((v) => v.measured).sort()).toEqual(['NaN', '빈 칸']);
    expect(r.vs.filter((v) => v.viewport === '390' && v.rule === 'no-empty-panel')).toHaveLength(2);
  }, 120_000);
  it('passes the clean page at both widths', async () => {
    const r = await run('ok');
    expect(r.vs, JSON.stringify(r.vs, null, 1)).toEqual([]);
    expect(r.code).toBe(0);
  }, 120_000);
});
