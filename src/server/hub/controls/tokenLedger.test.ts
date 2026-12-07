import { describe, expect, it } from 'vitest';
import { codexTokens, groups, kindOf, ledgerMarkdown, rank, repeatedInputs, screenMisjudged, tokensPerMinute, type LedgerFacts, type LedgerJob } from './tokenLedger';

const job = (o: Partial<LedgerJob>): LedgerJob => ({ name: 'j', startedAt: '2026-12-06T00:00:00Z', engine: 'codex', mode: 'ops', title: 't', kind: '목표 실행', tab: 'blog', root: 'goal:blog:2026-12-06:1', tokens: 100, minutes: 10, hasReport: true, noChange: false, noOutput: false, status: 'done', ...o });

describe('tokenLedger', () => {
  it('kindOf: 돌려보냄 > 목표 실행 > 담당 점검 > 이어서 > 직접', () => {
    expect(kindOf({ root: 'goal:blog:x:1', fix: 1 }, undefined)).toBe('돌려보냄');
    expect(kindOf({ root: 'goal:blog:x:1' }, undefined)).toBe('목표 실행');
    expect(kindOf({ root: 'assign:k:d:1' }, undefined)).toBe('담당 점검');
    expect(kindOf(undefined, 'jobs:x')).toBe('이어서');
    expect(kindOf(undefined, undefined)).toBe('직접');
  });
  it('codexTokens reads the number after the last `tokens used`', () => {
    expect(codexTokens('x\ntokens used\n12,345\nmore\ntokens used\n9,000\n')).toBe(9000);
    expect(codexTokens('no count')).toBeNull();
  });
  it('groups sum tokens, minutes and the jobs that changed nothing; the saving bound counts only those', () => {
    const g = groups([job({}), job({ tokens: 300, noChange: true }), job({ tokens: null, minutes: 20, noOutput: true, engine: 'claude' })]);
    const cx = g.find((x) => x.engine === 'codex')!;
    expect(cx).toMatchObject({ jobs: 2, tokens: 400, noChange: 1, saveTokens: 300 });
    expect(g.find((x) => x.engine === 'claude')).toMatchObject({ jobs: 1, tokens: 0, saveMinutes: 20, noOutput: 1 });
  });
  it('rank puts the heaviest first and prices Claude minutes at the Codex rate', () => {
    const jobs = [job({ tokens: 1000, minutes: 10 }), job({ engine: 'claude', tab: 'msg', tokens: null, minutes: 500 })];
    const tpm = tokensPerMinute(jobs);
    expect(tpm).toBe(100);
    expect(rank(groups(jobs), tpm)[0]!.engine).toBe('claude');
  });
  it('repeatedInputs: the same title 3+ times, cost counted from the 2nd run', () => {
    const r = repeatedInputs([job({ title: '목표 실행: blog — 다음 후보 5개', tokens: 10 }), job({ title: '목표 실행: blog — 다음 후보 5개', tokens: 20 }), job({ title: '목표 실행: blog — 다음 후보 5개', tokens: 30 }), job({ title: '다른 일 하나' })]);
    expect(r).toEqual([{ title: '목표 실행: blog — 다음 후보 5개', n: 3, tokens: 50, minutes: 20 }]);
  });
  it('screenMisjudged: a live-shot cap on a REPORT that denies screen work counts as wrong, one that changed the screen does not', async () => {
    const reports: Record<string, string> = { a: '화면 변경 없음\nSTATUS: DONE', b: '- 화면: 상세 패널 줄바꿈 수정\nSTATUS: DONE' };
    const v = (run: string) => ({ run: `jobs:${run}`, tab: 'blog', pass: false, score: 55, grader: 'rules:cap', issues: ['화면 항목인데 라이브 샷 부족: 1440'], at: '2026-12-06T00:00:00Z' });
    const f: LedgerFacts = { now: 0, jobs: [], decisions: [], verdicts: [v('a'), v('b')], reportOf: async (j) => reports[j] ?? null };
    expect(await screenMisjudged(f)).toEqual({ total: 2, wrong: 1, byTab: { blog: 1 } });
  });
  it('the markdown names every section and keeps the Claude-has-no-tokens caveat', async () => {
    const f: LedgerFacts = { now: Date.parse('2026-12-07T00:00:00Z'), jobs: [job({}), job({ kind: '돌려보냄', noChange: true })], decisions: [{ act: 'graded', ts: '' }], verdicts: [], reportOf: async () => null };
    const md = await ledgerMarkdown(f, '2026-12-07');
    for (const h of ['## 상위 10개 묶음', '## 시작 경위별', '## 예상 절감', '## 화면 오판', '## 같은 입력을 다시 돌린 것']) expect(md).toContain(h);
    expect(md).toContain('Claude 잡은 잡별 토큰 기록이 없어');
  });
});
