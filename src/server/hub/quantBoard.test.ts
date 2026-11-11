import { describe, expect, it } from 'vitest';
import { boardSection, logSections, ownerDecisions } from './quantBoard';
import { plainJob } from './quantCardText';
import type { AgentCards, AgentJob } from './quantAgents';

const NOW = Date.parse('2026-11-11T14:00:00Z'); // 11/11 23:00 KST

function job(id: string, over: Partial<AgentJob> & { report?: string | null } = {}): AgentJob {
  const { report = null, ...rest } = over;
  const j: AgentJob = { id, name: id, stream: 'IOC 연구', agent: 'Claude Code', account: 'c', accountBasis: '', start: '2026-11-11 14:39', end: '2026-11-11 15:20', status: '완료', statusBasis: 'STATUS: DONE', what: '', result: '', evidence: `~/jobs/${id}/REPORT.md`, ...rest };
  j.plain = plainJob(j, report, null);
  return j;
}
const cardsOf = (items: AgentJob[]): AgentCards => ({ feed: { asOf: null, dropped: 0, groups: [{ key: 'claude', title: 'Claude', note: '', items }] }, reason: null });

describe('status judging', () => {
  it('"BLOCKED 아님" is not 막힘; a finished job with 판정 lines reads as its verdict', () => {
    const report = '# 발사 규칙 정제\n\n## 요약\n\n- 판정: 구간 A는 매도 정밀도 .163 재현율 .333 → 찾음.\n- 결론: **BLOCKED 아님.**\n\nSTATUS: DONE\n';
    const j = job('ioc-trigger-refine-20261111', { report, result: '결론: BLOCKED 아님.' });
    expect(j.plain!.conclusion).toBe('찾음');
  });
  it('a plain 실패 verdict is 실패, not 완료', () => {
    const j = job('ioc-pnl-20261111', { report: '# 손익\n\n- 판정: 실패 — 순손익이 음수입니다.\n\nSTATUS: DONE\n', result: '판정: 실패' });
    expect(j.plain!.conclusion).toBe('실패');
  });
  it('a conclusion is never cut mid-sentence by the card length', () => {
    const long = `${'IOC를 쏘는 규칙을 한 개로 합쳤고 '.repeat(8)}끝까지 읽힙니다.`;
    const j = job('x-20261111', { report: `# 제목\n\n- 결론: ${long}\n\nSTATUS: DONE\n`, result: `결론: ${long.slice(0, 120)}…` });
    expect(j.plain!.line).toContain('끝까지 읽힙니다');
    expect(j.plain!.line!.endsWith('…')).toBe(false);
  });
});

describe('전략 현황판 · 진행 기록', () => {
  const g1 = { pass: false, chip: '불통과', reasons: ['8개 기준 중 7개 충족 · 1개 미달', '7번 미달: 시간초과 청산 17.0% (기준 15% 이하)'], next: '조건을 고쳐 다시', at: '2026-11-10T00:45:00Z' };
  const items = [
    job('a-20261111', { start: '2026-11-11 22:00', end: null, status: '진행중', result: '진행 중' }),
    job('b-20261111', { report: '# 점검\n\n- 판정: 못 찾음 — 기준에 못 미칩니다.\n\nSTATUS: DONE\n' }),
    job('c-20261110', { end: '2026-11-10 10:00', report: '# 이전\n\n- 판정: 찾음 — 기준을 넘었습니다.\n\nSTATUS: DONE\n' }),
  ];
  const cards = cardsOf(items);

  it('has the four strategies, in order, each with a decision field', () => {
    const b = boardSection({ cards, g1, shadowAlive: true, now: NOW });
    expect(b.kind === 'board' && b.rows.map((r) => r.name)).toEqual(['빗썸 IOC', 'G1 · G2 페이퍼', 'OKX 메이킹', '퍼프 아비트라지']);
    expect(b.kind === 'board' && b.rows.every((r) => r.conclusion && r.next && r.decide)).toBe(true);
  });
  it('says so honestly when a strategy has no job on record, and asks the owner nothing then', () => {
    const b = boardSection({ cards, g1, shadowAlive: null, now: NOW });
    const perp = b.kind === 'board' ? b.rows[3]! : null;
    expect(perp).toMatchObject({ stage: '기록 없음', decide: '없음', numbers: [] });
    expect(ownerDecisions(b).some((d) => d.startsWith('퍼프'))).toBe(false);
  });
  it('marks a number older than a day as 지난 값 and a fresh one not', () => {
    const old = boardSection({ cards, g1, shadowAlive: null, now: NOW + 3 * 86_400_000 });
    const fresh = boardSection({ cards, g1: { ...g1, at: '2026-11-11T10:00:00Z' }, shadowAlive: null, now: NOW });
    const g = (s: typeof old) => (s.kind === 'board' ? s.rows[1]!.numbers[0] : undefined);
    expect(g(old)?.stale).toMatch(/^지난 값/);
    expect(g(fresh)?.stale).toBeUndefined();
  });
  it('puts running first, the rest newest first, and the headline count equals the rows', () => {
    const [log] = logSections(cards, NOW);
    const rows = log!.kind === 'log' ? log.rows : [];
    expect(rows.map((r) => r.running ?? false)).toEqual([true, false, false]);
    expect(rows.slice(1).map((r) => r.at)).toEqual(['11-11 15:20', '11-10 10:00']);
    expect(rows).toHaveLength(items.length); // the same set the feed holds
  });
  it('shows no job id, path or file name on the screen text, details included', () => {
    const text = JSON.stringify([boardSection({ cards, g1, shadowAlive: true, now: NOW }), ...logSections(cards, NOW)]);
    expect(text).not.toMatch(/\d{8}|~\/|\/home\/|REPORT\.md|STATUS:|\.json/);
  });
  it('without a feed the log says so', () => {
    expect(logSections({ feed: null, reason: '파일 없음' }, NOW)[0]).toMatchObject({ kind: 'text' });
  });
});
