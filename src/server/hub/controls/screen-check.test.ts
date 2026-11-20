import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { judgeSnapshot, MAX_FIX_ROUNDS, nextRound, RESULT_FILE, screenFact, screenFooter, summarize, touchesScreen, type PageSnapshot } from './screen-check';
import { rulesFooter } from './jobs';

const snap = (o: Partial<PageSnapshot> = {}): PageSnapshot => ({ innerWidth: 390, scrollWidth: 390, sticksOut: [], overlaps: [], textLength: 400, errors: [], ...o });

describe('judgeSnapshot', () => {
  it('a clean page has no issues', () => expect(judgeSnapshot(snap(), '390')).toEqual([]));
  it('names sideways overflow, overlap, console errors and an empty page in plain Korean, without ids or paths', () => {
    const issues = judgeSnapshot(snap({ scrollWidth: 520, sticksOut: [{ what: 'table.ov-grid', right: 520 }], overlaps: [{ a: 'span.name "삼성전자"', b: 'span.price "1,234"', area: 300 }], errors: ['TypeError: x is undefined'], textLength: 3 }), '390');
    expect(issues.map((i) => i.kind).sort()).toEqual(['console', 'empty', 'overlap', 'sideways', 'sideways']);
    expect(issues.map((i) => i.text).join('\n')).toMatch(/130px 넘쳐서 가로 스크롤/);
    expect(issues.map((i) => i.text).join('\n')).toMatch(/글자가 겹쳐요/);
    expect(issues.map((i) => i.text).join('\n')).not.toMatch(/~\/|\/home|jobs:/);
  });
  it('developer text in what the owner reads fails the check, said in Korean with where it is', () => {
    const issues = judgeSnapshot(snap({ lines: [{ where: 'ov-leaks', line: '검증 미달 3회 · today_pnl_krw 확인' }, { where: 'tr-sl', line: 'BTCUSDT 4h 1.5x · 오늘 손익 +12,300원' }] }), '1440');
    expect(issues.map((i) => i.kind)).toEqual(['devtext']);
    expect(issues[0]!.text).toMatch(/^1440: 개발자 글자 「검증 미달」 「today_pnl_krw」 \(ov-leaks\)/);
    expect(judgeSnapshot(snap({ lines: [{ where: '', line: '모의 거래만 · 실전 꺼짐' }] }), '390')).toEqual([]);
  });
  it('one pixel of rounding is not overflow', () => expect(judgeSnapshot(snap({ scrollWidth: 391 }), '390')).toEqual([]));
});

describe('rounds: the first run and at most two fixes', () => {
  const pages = (bad: boolean) => [{ page: '', viewport: '390', shot: 'a-390.png', issues: bad ? judgeSnapshot(snap({ scrollWidth: 500 }), '390') : [] }];
  it('counts up while the stored result keeps failing, and stops at the third', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sc-'));
    expect(await nextRound(dir)).toBe(1);
    for (const expected of [1, 2, 3]) {
      const round = await nextRound(dir);
      expect(round).toBe(expected);
      const r = summarize(pages(true), round, 't');
      expect(r.pass).toBe(false);
      expect(r.exhausted).toBe(round === MAX_FIX_ROUNDS + 1);
      await fs.writeFile(path.join(dir, RESULT_FILE), JSON.stringify(r));
    }
    expect(await nextRound(dir)).toBe(3);
    await fs.writeFile(path.join(dir, RESULT_FILE), JSON.stringify(summarize(pages(false), 3, 't')));
    expect(await nextRound(dir)).toBe(1);
  });
  it('the grader gets a short fact; junk gives none', () => {
    expect(screenFact(JSON.stringify(summarize(pages(true), 2, 't')))).toMatchObject({ pass: false, round: 2, exhausted: false, shots: 1 });
    expect(screenFact('nope')).toBeNull();
    expect(screenFact(null)).toBeNull();
  });
});

describe('footer', () => {
  it('only a screen brief gets the rule, with the command and the two-fix limit', () => {
    expect(touchesScreen('빗썸 화면을 다시 정리')).toBe(true);
    expect(touchesScreen('디스크 정리')).toBe(false);
    const ui = rulesFooter('/h/jobs/j', '/h/jobs/j/wt', '/h', '메인 화면 리디자인');
    expect(ui).toMatch(/npm run screen:verify/);
    expect(ui).toMatch(/최대 2번/);
    expect(ui).toMatch(/--out ~\/jobs\/j\/shots/);
    expect(rulesFooter('/h/jobs/j', '/h/jobs/j/wt', '/h', '디스크 정리')).not.toMatch(/screen:verify/);
    expect(screenFooter('/h/jobs/j', '/h').join('\n')).toMatch(/STATUS: PARTIAL/);
  });
});

/* The collector and the CLI against a real browser, on three small pages. Skipped where no Playwright/Chromium is installed. */
const PW = process.env.SCREEN_PLAYWRIGHT ?? (await (async () => { const d = path.join(os.homedir(), '.npm/_npx'); for (const n of await fs.readdir(d).catch(() => [])) { const f = path.join(d, n, 'node_modules/playwright/index.mjs'); if (await fs.access(f).then(() => true, () => false)) return f; } return ''; })());
const CHROME = await (async () => { const c = path.join(os.homedir(), '.cache/ms-playwright'); for (const n of (await fs.readdir(c).catch(() => [])).filter((x) => /^chromium_headless_shell-\d+$/.test(x)).sort().reverse()) { const f = path.join(c, n, 'chrome-headless-shell-linux64/chrome-headless-shell'); if (await fs.access(f).then(() => true, () => false)) return f; } return ''; })();

describe.skipIf(!PW || !CHROME)('screen-verify in a real browser', () => {
  const page = (body: string, script = '') => `<!doctype html><meta charset="utf-8"><style>body{margin:0;font:16px sans-serif}.row{display:flex;gap:12px}.box{position:relative;width:200px;height:40px}</style><body>${body}<script>${script}</script>`;
  const fixtures = {
    ok: page('<h1>정상 화면입니다</h1><p>여기에는 겹치는 글자도 넘치는 표도 없고 설명이 충분히 길게 이어집니다.</p><div class="row"><span>왼쪽 칸</span><span>오른쪽 칸</span></div>'),
    wide: page('<h1>넘치는 화면입니다</h1><p>이 화면에는 폭이 고정된 표가 있습니다.</p><div style="width:900px;background:#ddd">너무 넓은 상자 안의 글자입니다</div>'),
    overlap: page('<h1>겹치는 화면입니다</h1><div class="box"><span style="position:absolute;left:0;top:0">첫째 글자 첫째 글자</span><span style="position:absolute;left:10px;top:4px">둘째 글자 둘째 글자</span></div><p>그 밖의 설명 글이 충분히 길게 이어집니다.</p>'),
    inertCovered: page('<h1>정상 화면입니다</h1><div inert style="position:absolute;left:0;top:0"><span style="position:absolute;left:0;top:0">가려진 목록 글자입니다</span><span style="position:absolute;left:10px;top:4px">같은 자리 다른 글자입니다</span></div><p>그 밖의 설명 글이 충분히 길게 이어집니다.</p>'),
    closedFold: page('<h1>정상 화면입니다</h1><details><summary>접힌 칸</summary><h2>접힌 안쪽 제목입니다</h2></details><h2>접힌 칸 바로 아래 제목입니다</h2><p>그 밖의 설명 글이 충분히 길게 이어집니다.</p>'),
    scrolledOut: page('<h1>정상 화면입니다</h1><div style="position:absolute;left:0;top:200px;width:300px;height:60px;overflow:auto"><span style="position:absolute;left:0;top:100px">스크롤 안쪽 아래 글자입니다</span></div><span style="position:absolute;left:0;top:304px">스크롤 칸 바깥 글자입니다</span><p>그 밖의 설명 글이 충분히 길게 이어집니다.</p>'),
    overlapInScroller: page('<h1>겹치는 화면입니다</h1><div style="position:absolute;left:0;top:200px;width:300px;height:60px;overflow:auto"><span style="position:absolute;left:0;top:100px">첫째 글자 첫째 글자</span><span style="position:absolute;left:10px;top:104px">둘째 글자 둘째 글자</span></div><p>그 밖의 설명 글이 충분히 길게 이어집니다.</p>'),
    errs: page('<h1>오류가 나는 화면입니다</h1><p>콘솔에 오류를 남기는 화면의 본문 설명입니다.</p>', 'console.error("boom: 값을 읽지 못함")'),
  };
  const run = async (name: keyof typeof fixtures) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), `sv-${name}-`));
    const html = path.join(dir, 'p.html');
    await fs.writeFile(html, fixtures[name]);
    const r = spawnSync(process.execPath, ['--import', 'tsx', path.resolve('scripts/screen-verify.ts'), '--url', pathToFileURL(html).href, '--out', path.join(dir, 'shots'), '--tag', 'abc1234'], { env: { ...process.env, SCREEN_PLAYWRIGHT: PW, SCREEN_CHROMIUM: CHROME }, encoding: 'utf8', timeout: 90_000 });
    const result = JSON.parse(await fs.readFile(path.join(dir, 'shots', RESULT_FILE), 'utf8')) as ReturnType<typeof summarize>;
    return { code: r.status, result, dir, out: r.stdout };
  };

  it('passes a clean page and saves both shots with the commit in the name', async () => {
    const r = await run('ok');
    expect(r.out).toMatch(/통과/);
    expect(r.result.failed).toEqual([]);
    expect(r.code).toBe(0);
    expect((await fs.readdir(path.join(r.dir, 'shots'))).sort()).toEqual(['abc1234-1440.png', 'abc1234-390.png', RESULT_FILE]);
  }, 120_000);
  it('fails sideways overflow at 390 only', async () => {
    const r = await run('wide');
    expect(r.code).toBe(1);
    expect(r.result.failed.some((f) => f.startsWith('390:') && /넘쳐서 가로 스크롤/.test(f))).toBe(true);
    expect(r.result.failed.some((f) => f.startsWith('1440:'))).toBe(false);
  }, 120_000);
  it('fails text laid over text', async () => {
    const r = await run('overlap');
    expect(r.code).toBe(1);
    expect(r.result.failed.some((f) => /글자가 겹쳐요/.test(f))).toBe(true);
  }, 120_000);
  it('does not count text inside an inert subtree (a list kept behind the screen or off-canvas)', async () => {
    const r = await run('inertCovered');
    expect(r.result.failed).toEqual([]);
    expect(r.code).toBe(0);
  }, 120_000);
  it('does not count text inside a closed fold', async () => {
    const r = await run('closedFold');
    expect(r.result.failed).toEqual([]);
    expect(r.code).toBe(0);
  }, 120_000);
  it('does not count text scrolled out of its box', async () => {
    const r = await run('scrolledOut');
    expect(r.result.failed).toEqual([]);
    expect(r.code).toBe(0);
  }, 120_000);
  it('still fails two texts that overlap inside one scroller', async () => {
    const r = await run('overlapInScroller');
    expect(r.code).toBe(1);
    expect(r.result.failed.some((f) => /글자가 겹쳐요/.test(f))).toBe(true);
  }, 120_000);
  it('fails a console error', async () => {
    const r = await run('errs');
    expect(r.code).toBe(1);
    expect(r.result.failed.some((f) => /콘솔 오류 — boom/.test(f))).toBe(true);
  }, 120_000);
});
