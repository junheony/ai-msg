import { describe, expect, it } from 'vitest';
import type { HubCardItem, HubSection } from '../../shared/hub-types';
import { AGENT_CARDS_FILE, agentSections, agentSource, jobCard, parseAgentFeed, readAgentCards } from './quantAgents';
import type { HubDeps } from './shared';

const NOW = Date.parse('2026-11-09T07:00:00Z'); // 11-09 16:00 KST
const HOME = '/Users/alice';
const job = (o: Record<string, unknown>) => ({ id: 'x', stream: 'IOC 연구', agent: 'Claude Code', account: 'b', account_basis: 'account.txt', start_kst: '2026-11-09 14:46', end_kst: '2026-11-09 15:33', status: '완료', status_basis: 'STATUS: DONE', what: '한 일', result: '결과 숫자', evidence: '/mnt/data/re_live_ioc/x/REPORT.md', ...o });
const FEED = {
  schema: 1, as_of: '2026-11-09T06:55:00Z',
  groups: [
    { key: 'claude', title: 'Claude', note: 'Claude Code 워커', items: [
      job({ name: '진행 작업', status: '진행중', end_kst: null, status_basis: '프로세스 살아 있음 (PID 1)', evidence: '~/jobs/a-20261109' }),
      job({ name: '막힌 작업', status: '실패', status_basis: 'STATUS: BLOCKED: no data', start_kst: '2026-11-08 21:22', end_kst: '2026-11-08 21:44' }),
      job({ name: '방금 끝난 작업' }),
      job({ name: '오래된 작업', start_kst: '2026-11-02 01:35', end_kst: '2026-11-02 02:23', what: '/home/max/secret 를 읽음' }),
      job({ name: '상태 이상', status: 'RUNNING' }),
    ] },
    { key: 'gpt', title: 'GPT · Codex · Hermes', note: '', items: [job({ name: '옛 Codex 작업', agent: 'Codex', account: 'codex', start_kst: '2026-11-01 20:51', end_kst: '2026-11-01 23:30' })] },
    { key: 'quant', title: 'QUANT (Grok 봇)', note: '', items: [job({ name: '기록 없는 작업', agent: '미확인', account: '미확인', account_basis: '워커 기록 없음', start_kst: '미확인', end_kst: '2026-11-08 23:44' })] },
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
    expect(cardsOf(claude).map((x) => [x.title, x.badge, x.badgeTone])).toEqual([['진행 작업', '진행중', 'info'], ['막힌 작업', '실패', 'bad'], ['방금 끝난 작업', '완료', 'ok']]);
    expect(cardsOf(claude).every((x) => x.state === undefined && x.stack === true)).toBe(true); // no 정상/장애 pill on a job
    const old = secs.find((s) => s.title === 'Claude 이전 완료')!;
    expect(old.open).toBe(false);
    expect(cardsOf(old)).toHaveLength(1);
    expect(secs.filter((s) => s.note === '진행중 0 · 완료 1 · 실패 0').map((s) => s.title)).toEqual(['GPT · Codex · Hermes', 'QUANT (Grok 봇)']);
  });

  it('a card says who, when (KST), what, the result and where the evidence is — never a home path', () => {
    const feed = parseAgentFeed(FEED)!;
    const [run, blocked, , oldJob] = feed.groups[0]!.items.map(jobCard);
    expect(run!.sub).toBe('Claude Code · 계정 b · 11-09 14:46 → 진행 중 KST');
    expect(run!.rows.map((r) => r.label)).toEqual(['무엇을 했나', '결과', '근거']);
    expect(run!.rows[2]!.value).toBe('jobs/a-20261109');
    expect(blocked!.sub).toBe('Claude Code · 계정 b · 11-08 21:22 → 21:44 KST');
    expect(blocked!.note).toBe('IOC 연구 · 상태 근거: STATUS: BLOCKED: no data · 계정 근거: account.txt');
    expect(oldJob!.rows[0]!.value).toBe('… 를 읽음');
    const unknown = jobCard(feed.groups[2]!.items[0]!);
    expect(unknown.sub).toBe('에이전트·계정 미확인 · 미확인 → 11-08 23:44 KST');
    expect(JSON.stringify(feed)).not.toMatch(/\/home\/|~\//);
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
