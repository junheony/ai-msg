import { describe, expect, it } from 'vitest';
import type { HubCardItem, HubSection } from '../../shared/hub-types';
import { nextOf, plainJob } from './quantCardText';
import { AGENT_CARDS_FILE, agentSections, agentSource, jobCard, parseAgentFeed, readAgentCards, useTitleStore } from './quantAgents';
import type { HubDeps } from './shared';

const NOW = Date.parse('2026-11-09T07:00:00Z'); // 11-09 16:00 KST
const HOME = '/Users/alice';
const job = (o: Record<string, unknown>) => ({ id: 'x', stream: 'IOC 연구', agent: 'Claude Code', account: 'b', account_basis: 'account.txt', start_kst: '2026-11-09 14:46', end_kst: '2026-11-09 15:33', status: '완료', status_basis: 'STATUS: DONE', what: '한 일', result: '결과 숫자', evidence: '/mnt/data/re_live_ioc/x/REPORT.md', ...o });
const FEED = {
  schema: 1, as_of: '2026-11-09T06:55:00Z',
  groups: [
    { key: 'claude', title: 'Claude', note: 'Claude Code 워커', items: [
      job({ id: 'id-진행 작업', name: '진행 작업', status: '진행중', end_kst: null, status_basis: '프로세스 살아 있음 (PID 1)', evidence: '~/jobs/a-20261109' }),
      job({ id: 'id-막힌 작업', name: '막힌 작업', status: '실패', status_basis: 'STATUS: BLOCKED: no data', start_kst: '2026-11-08 21:22', end_kst: '2026-11-08 21:44' }),
      job({ id: 'id-방금 끝난 작업', name: '방금 끝난 작업' }),
      job({ id: 'id-오래된 작업', name: '오래된 작업', start_kst: '2026-11-02 01:35', end_kst: '2026-11-02 02:23', what: '/home/max/secret 를 읽음' }),
      job({ id: 'id-상태 이상', name: '상태 이상', status: 'RUNNING' }),
    ] },
    { key: 'gpt', title: 'GPT · Codex · Hermes', note: '', items: [job({ id: 'id-옛 Codex 작업', name: '옛 Codex 작업', agent: 'Codex', account: 'codex', start_kst: '2026-11-01 20:51', end_kst: '2026-11-01 23:30' })] },
    { key: 'quant', title: 'QUANT (Grok 봇)', note: '', items: [job({ id: 'id-기록 없는 작업', name: '기록 없는 작업', agent: '미확인', account: '미확인', account_basis: '워커 기록 없음', start_kst: '미확인', end_kst: '2026-11-08 23:44' })] },
  ],
};
function deps(files: Record<string, string>, spy: { reads: number } = { reads: 0 }): HubDeps {
  const rel = (p: string): string => (p.startsWith(HOME + '/') ? p.slice(HOME.length + 1) : p);
  return {
    fetchJson: async () => { throw new Error('no'); }, latestRender: async () => null, countEntries: async () => null, gitLastCommit: async () => null,
    readText: async (f) => files[rel(f)] ?? null,
    readTail: async (f, max) => { spy.reads += 1; const t = files[rel(f)]; return t === undefined ? null : t.slice(-max); },
    listDir: async () => null, fileMtime: async (f) => (files[rel(f)] === undefined ? null : NOW), fileSize: async (f) => (files[rel(f)] === undefined ? null : Buffer.byteLength(files[rel(f)]!)),
    systemdShow: async () => null, now: () => NOW, self: () => ({ uptimeMs: 1, sessions: 0, activeTurns: 0 }), host: 'h', home: HOME,
  };
}
const cardsOf = (s: HubSection | undefined): HubCardItem[] => (s as { items: HubCardItem[] }).items;
const saved: Record<string, string> = {};
useTitleStore(HOME, { load: async () => saved, keep: (id, t) => { saved[id] ??= t; }, flush: async () => {} });

describe('QUANT agent work cards', () => {
  it('reads the feed into a count table and per-agent card groups with status badges', async () => {
    const c = await readAgentCards(deps({ [AGENT_CARDS_FILE]: JSON.stringify(FEED) }));
    const secs = agentSections(c, NOW);
    const table = secs[0] as { kind: string; title: string; rows: string[][]; note: string };
    expect(table.kind).toBe('table');
    expect(table.rows).toEqual([['Claude', '1', '2', '1', '4'], ['GPT · Codex · Hermes', '0', '1', '0', '1'], ['QUANT (Grok 봇)', '0', '1', '0', '1'], ['합계', '1', '4', '1', '6']]);
    expect(table.note).toContain('기준 11-09 15:55');
    expect(table.note).toContain('형식 오류 1건 제외'); // the RUNNING item: said, not silently lost
    expect(table.note).not.toContain('늦음');
    const claude = secs.find((s) => s.title === 'Claude')!;
    expect(claude.note).toBe('진행중 1 · 완료 2 · 실패 1'); // counts beside the title: a title never wraps on a phone
    expect(claude.open).toBe(true);
    // the badge is the conclusion in plain words (진행 중 · 막힘 · 완료 when the result names no verdict)
    expect(cardsOf(claude).map((x) => [x.title, x.badge, x.badgeTone])).toEqual([['진행 작업', '진행 중', 'info'], ['막힌 작업', '막힘', 'bad'], ['방금 끝난 작업', '완료', 'info']]);
    expect(cardsOf(claude).every((x) => x.state === undefined && x.stack === true)).toBe(true); // no 정상/장애 pill on a job
    const old = secs.find((s) => s.title === 'Claude 이전 완료')!;
    expect(old.open).toBe(false);
    expect(cardsOf(old)).toHaveLength(1);
    expect(secs.filter((s) => s.note === '진행중 0 · 완료 1 · 실패 0').map((s) => s.title)).toEqual(['GPT · Codex · Hermes', 'QUANT (Grok 봇)']);
  });

  it('a card says who and when, then what was checked, the conclusion and what next; ids, paths and status basis fold into 근거', () => {
    const feed = parseAgentFeed(FEED)!;
    const [run, blocked, , oldJob] = feed.groups[0]!.items.map(jobCard);
    expect(run!.sub).toBe('Claude Code · 계정 b · 11-09 14:46 → 진행 중 KST');
    expect(run!.rows.map((r) => r.label)).toEqual(['무엇을 확인했나', '결론', '다음 할 일']); // no strategy named → no 어느 전략 row
    expect(run!.rows.find((r) => r.label === '결론')!.value).toBe('진행 중 — 결과 숫자');
    expect(run!.detail).toContain('보고서: jobs/a-20261109');
    expect(blocked!.sub).toBe('Claude Code · 계정 b · 11-08 21:22 → 21:44 KST');
    expect(blocked!.note).toBeUndefined(); // no 「IOC 연구 · 상태 근거: STATUS: …」 line on the face of the card
    expect(blocked!.detail).toBe('원래 이름: 막힌 작업\n보고서: /mnt/data/re_live_ioc/x/REPORT.md\n상태 근거: STATUS: BLOCKED: no data\n계정 근거: account.txt\n분류: IOC 연구');
    expect(oldJob!.rows[0]!.value).not.toMatch(/home\/max|secret/); // a path in 「what」 never reaches the card face
    const unknown = jobCard(feed.groups[2]!.items[0]!);
    expect(unknown.sub).toBe('에이전트 미확인 · 미확인 → 11-08 23:44 KST');
    expect(JSON.stringify(feed)).not.toMatch(/\/home\/|~\//);
  });

  it('names a job from its id by rule, reads the REPORT for numbers and next step, and offers a read-only run only for research', async () => {
    const report = '# 원가 분석\n\n## 요약\n\n- 결론: NOT FOUND — 평단 규칙이 아닙니다.\n- 홀드아웃 P .029, R .089 로 기준 미달입니다.\n- 평균 손익 +3.1bp (보이면 안 됨)\n\n## 다음 할 일\n\n- 기존 FIFO 코드와 `walk_fifo.py` 를 같은 체결표로 돌려 차이를 계정별로 분해합니다.\n';
    const live = '# 실거래\n\n## 다음\n\n- 소액 실거래 시작은 오너 승인 후에 합니다.\n';
    const feed = { ...FEED, groups: [{ key: 'claude', title: 'Claude', note: '', items: [
      job({ id: 'home-max-jobs-20261110-1-2-ioc-cost-basis-analysis-quant', name: '20261110-1-2-ioc-cost-basis-analysis-quant', what: 'IOC cost-basis analysis (QUANT)', result: 'REPORT 첫 문장 인용 — 평단 규칙이 아닙니다.', evidence: '~/jobs/cb/REPORT.md', stream: '인접 연구' }),
      job({ id: 'g2', name: 'G2 준비', evidence: '~/jobs/g2/REPORT.md' }),
    ] }] };
    const c = await readAgentCards(deps({ [AGENT_CARDS_FILE]: JSON.stringify(feed), 'jobs/cb/REPORT.md': report, 'jobs/g2/REPORT.md': live }));
    const [cb, g2] = c.feed!.groups[0]!.items.map(jobCard);
    expect(cb).toMatchObject({ title: '빗썸 IOC 원가 분석', badge: '못 찾음', badgeTone: 'warn' });
    expect(cb!.rows.find((r) => r.label === '핵심 숫자')!.value).toBe('홀드아웃 P .029, R .089 로 기준 미달입니다.');
    expect(JSON.stringify(cb!.rows)).not.toMatch(/평균|walk_fifo|REPORT 첫 문장|\d{8}/);
    expect(cb!.rows.find((r) => r.label === '어느 전략')!.value).toBe('빗썸 IOC');
    expect(cb!.run).toMatchObject({ mode: 'quant', key: 'quant:job:home-max-jobs-20261110-1-2-ioc-cost-basis-analysis-quant', label: '다음 단계 실행' });
    expect(cb!.run!.brief).toContain('분석·백테스트만');
    expect(saved['home-max-jobs-20261110-1-2-ioc-cost-basis-analysis-quant']).toBe('빗썸 IOC 원가 분석'); // kept: the title never changes once made
    expect(g2!.run).toBeUndefined(); // a live-money next step stays the owner's, in the QUANT chat
    expect(g2!.rows.find((r) => r.label === '다음 할 일')!.value).toMatch(/오너 승인 필요 \(QUANT 채팅\)$/);
  });

  it('a correcting job marks the older card discarded (FIFO numbers off the conclusion) or history (newest result linked)', async () => {
    const sup = (by: string, kind: string) => ({ by, kind, reason: kind === 'history' ? '최신 재탐색에서 찾음' : 'FIFO 짝짓기 오류' });
    const feed = { ...FEED, groups: [{ key: 'claude', title: 'Claude', note: '', items: [
      job({ id: 'fix', name: '재고 상태와 보유 시간', evidence: '~/jobs/fix/REPORT.md', result: '재고 상태를 직접 셈' }),
      job({ id: 'new', name: '발사 규칙 재탐색', evidence: '~/jobs/new/REPORT.md', result: 'FOUND — 매도 P .185' }),
      job({ id: 'old', name: '재고 상한 모방', result: '발화 규칙 NOT FOUND (짝 손익 숫자는 폐기)', result_discarded: '242,153쌍 순 +3,881만원, 보유 486초', superseded: sup('fix', 'discarded'), evidence: '~/jobs/old/REPORT.md' }),
      job({ id: 'hist', name: '옛 재탐색', result: 'NOT FOUND', superseded: sup('new', 'history'), evidence: '~/jobs/hist/REPORT.md' }),
    ] }] };
    const c = await readAgentCards(deps({ [AGENT_CARDS_FILE]: JSON.stringify(feed), 'jobs/old/REPORT.md': '# 모방\n\n## 요약\n\n- 242,153쌍 순 +3,881만원, 보유 486초\n\n## 다음\n\n- 보유 시간별로 다시 나눈다.\n' }));
    const [, , old, hist] = c.feed!.groups[0]!.items.map(jobCard);
    expect(old).toMatchObject({ badge: '폐기됨', badgeTone: 'bad' });
    expect(old!.rows.find((r) => r.label === '결론')!.value).toBe('폐기됨: FIFO 짝짓기 오류 — 「재고 상태와 보유 시간」 결과 참고');
    expect(old!.rows.map((r) => r.label)).not.toContain('핵심 숫자');
    expect(JSON.stringify(old!.rows)).not.toMatch(/3,881|486/);
    expect(old!.detail).toContain('3,881만원'); // the discarded text stays in the folded 근거
    expect(old!.run).toBeUndefined();
    expect(hist).toMatchObject({ badge: '이력', badgeTone: 'info' });
    expect(hist!.rows.find((r) => r.label === '이력')!.value).toBe('당시 결과입니다. 최신: 「발사 규칙 재탐색」 결과 — 찾음 (최신 재탐색에서 찾음)');
    expect(JSON.stringify([old!.rows, hist!.rows])).not.toMatch(/\bfix\b|\bnew\b|jobs\//);
  });

  it('keeps hashes, STATUS stamps and English-only lines off the card face', () => {
    expect(nextOf('## 다음\n\n- 완료/DONE. REPORT sha256 fc134d2df6546d2717a1e0eb91 REVIEW 693c81c934419917e671…\n- Collector health completeness: `PROCS` omits bybit, so health.json is ignored.\n- 타이머 설치는 오너 승인 후에 합니다.\n')).toBe('타이머 설치는 오너 승인 후에 합니다.');
    expect(plainJob({ id: 'x', name: '탭 스펙', what: '요구사항 정리', result: 'STATUS: 스펙 문서만 작성', status: '완료', statusBasis: 'STATUS: DONE' }, null).line).toBe('스펙 문서만 작성');
    expect(plainJob({ id: 'x', name: '탭 스펙', what: '요구사항 정리', result: '진행 중·결과 미정', status: '진행중', statusBasis: 'PID 1' }, null).line).toMatch(/^아직 끝나지 않음/);
  });

  it('fails closed: a missing, malformed or oversized feed is a reason, never zero counts; a late feed says so', async () => {
    const missing = await readAgentCards(deps({}));
    expect(missing).toEqual({ feed: null, reason: '파일 없음' });
    const secs = agentSections(missing, NOW);
    expect(secs).toHaveLength(1);
    expect(secs[0]!.kind).toBe('text');
    expect((secs[0] as { body: string }).body).toContain('작업 카드 자료 없음 (파일 없음)');
    expect(agentSource(missing, NOW, 3)).toEqual({ name: 'quant_agent_cards.json', ok: false, ms: 3, error: '파일 없음' });
    expect((await readAgentCards(deps({ [AGENT_CARDS_FILE]: '{"groups": [' }))).reason).toBe('형식 오류 (잘린 파일?)');
    expect((await readAgentCards(deps({ [AGENT_CARDS_FILE]: '{"groups": []}' }))).reason).toBe('형식 오류');
    expect((await readAgentCards(deps({ [AGENT_CARDS_FILE]: JSON.stringify({ ...FEED, pad: 'x'.repeat(600_000) }) }))).reason).toBe('파일이 너무 큼');
    const late = await readAgentCards(deps({ [AGENT_CARDS_FILE]: JSON.stringify({ ...FEED, as_of: '2026-11-09T04:00:00Z' }) }));
    expect((agentSections(late, NOW)[0] as { note: string }).note).toMatch(/3시간.*10분 주기보다 늦음/);
    expect(agentSource(late, NOW, 1).ok).toBe(false);
  });

  it('reads the feed file once per deps within the slow cache window', async () => {
    const spy = { reads: 0 };
    const d = deps({ [AGENT_CARDS_FILE]: JSON.stringify(FEED) }, spy);
    await readAgentCards(d);
    const first = spy.reads;
    await readAgentCards(d);
    expect(first).toBeGreaterThan(0);
    expect(spy.reads).toBe(first);
  });
});
