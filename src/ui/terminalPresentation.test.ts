import { describe, expect, it } from 'vitest';
import { isFiller, leftoverProcesses, presentTranscript, previewRepeatsTitle, replyRuns, replyStatus, sessionDisplayTitle, sessionPreview, type AssistantItem } from './terminalPresentation';
import type { ChatItem } from './state';

const a = (text = '', extra: Partial<AssistantItem> = {}): AssistantItem => ({ kind: 'assistant', turnId: null, text, toolCalls: [], badge: null, streaming: false, error: null, notes: [], attempts: [], model: 'opus', ...extra });
const tool = (id: string) => ({ toolUseId: id, name: 'Bash', input: { command: id }, result: 'ok', isError: false });
const thought = { text: '먼저 확인', redacted: false, startedAt: null, ms: null };

describe('terminal presentation', () => {
  it('groups thinking and tools losslessly in source order, retaining original objects', () => {
    const first = a('', { thinking: thought, toolCalls: [tool('one')] });
    const second = a('', { thinking: { ...thought, text: '다음 확인' }, toolCalls: [tool('two')] });
    const final = a('결과', { toolCalls: [tool('three')] });
    const input = [first, second, final];
    const rows = presentTranscript(input);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.item).toBe(final);
    expect(rows[0]!.steps).toEqual(input);
    expect(rows[0]!.steps[0]).toBe(first);
    expect(first.toolCalls).toHaveLength(1);
  });
  it('does not cross users, system notices, model changes or turn boundaries', () => {
    const first = a('', { thinking: thought });
    for (const boundary of [{ kind: 'user', text: '다음', n: 5 } as const, { kind: 'system', source: 'hook', label: 'hook', text: '확인' } as const, a('답', { model: 'gpt' }), a('답', { turnId: 'next' })]) {
      expect(presentTranscript([first, boundary])).toHaveLength(2);
    }
  });
  it('keeps narrative, errors and notes as visible semantic boundaries', () => {
    const first = a('', { thinking: thought });
    expect(presentTranscript([a('확인 중'), first, a('결과')])).toHaveLength(2);
    expect(presentTranscript([first, a('', { error: '권한 오류' })])).toHaveLength(2);
    expect(presentTranscript([first, a('', { notes: ['계정 변경'] })])).toHaveLength(2);
  });
  it('marks a finished turn partial across commentary and model changes without mutating source text', () => {
    const failure = a('검사 중', { turnId: 't1', toolCalls: [{ ...tool('bad'), isError: true }] });
    const final = a('SUCCESS — 완료', { turnId: 't1', model: 'gpt-6-astra' });
    const rows = presentTranscript([failure, a('수정 확인', { turnId: 't1' }), final]);
    expect(rows.at(-1)?.statusOverride).toBe('PARTIAL');
    expect(rows[0]?.statusOverride).toBeUndefined();
    expect(final.text).toBe('SUCCESS — 완료');
  });
  it('isolates historical null-id turns by user and explicit turn ids without requiring a user boundary', () => {
    const failure = a('도구 오류', { toolCalls: [{ ...tool('bad'), isError: true }] });
    const history = presentTranscript([failure, a('SUCCESS — 일부 완료'), { kind: 'user', text: '다음 요청' }, a('SUCCESS — 전부 완료')]);
    expect(history[1]?.statusOverride).toBe('PARTIAL');
    expect(history.at(-1)?.statusOverride).toBeUndefined();
    const explicit = presentTranscript([{ ...failure, turnId: 'old' }, a('SUCCESS — 다음 작업', { turnId: 'new' })]);
    expect(explicit.at(-1)?.statusOverride).toBeUndefined();
  });
  it('preserves explicit-turn errors across steering user bubbles and waits for that turn to finish', () => {
    const failure = a('검토', { turnId: 'steered', toolCalls: [{ ...tool('bad'), isError: true }] });
    const items = [failure, { kind: 'user' as const, text: '검토를 더 해 줘' }, a('SUCCESS — 정리 완료', { turnId: 'steered' })];
    expect(presentTranscript(items, true, 'steered').every((row) => !row.statusOverride)).toBe(true);
    expect(presentTranscript(items).at(-1)?.statusOverride).toBe('PARTIAL');
    const next = [...items, { kind: 'user' as const, text: '새 작업' }, a('새 검토', { turnId: 'next', streaming: true })];
    expect(presentTranscript(next, true, 'next')[2]?.statusOverride).toBe('PARTIAL');
    expect(presentTranscript(next, true, 'next').at(-1)?.statusOverride).toBeUndefined();
  });

  it('retains BLOCKED and clean SUCCESS, and waits until streaming finishes to mark partial', () => {
    const failure = a('', { turnId: 't', toolCalls: [{ ...tool('bad'), isError: true }] });
    expect(presentTranscript([failure, a('BLOCKED — 권한 필요', { turnId: 't' })]).at(-1)?.statusOverride).toBeUndefined();
    expect(presentTranscript([a('SUCCESS — 확인 완료')]).at(-1)?.statusOverride).toBeUndefined();
    const live = a('SUCCESS — 작성 중', { turnId: 't', streaming: true });
    expect(presentTranscript([failure, live]).at(-1)?.statusOverride).toBeUndefined();
    expect(presentTranscript([failure, { ...live, streaming: false }], true).at(-1)?.statusOverride).toBeUndefined();
    expect(presentTranscript([failure, { ...live, streaming: false }]).at(-1)?.statusOverride).toBe('PARTIAL');
  });

  it('retains local streaming state and final model, while quieting repeated models', () => {
    const live = a('', { streaming: true, toolCalls: [{ ...tool('one'), result: null }] });
    const rows = presentTranscript([a('확인 중'), live]);
    expect(rows[0]!.quietModel).toBe(true);
    expect(rows[1]!.quietModel).toBe(false);
    expect(rows[1]!.steps[0]!.streaming).toBe(true);
    expect(presentTranscript([a('확인 중'), a('완료', { model: 'gpt' })])[0]!.quietModel).toBe(false);
  });
});

describe('report markers and session previews', () => {
  it('recognizes repeated instruction headings across title and preview truncation limits', () => {
    const headline = '# 작업 지시 — Reverse-engineer the existing session layout and improve the reading space with preserved controls';
    expect(previewRepeatsTitle(`✦ ${headline.slice(2)}`, headline.slice(0, 80))).toBe(true);
    expect(previewRepeatsTitle(`✦ ${headline.slice(2, 82)}…`, headline)).toBe(true);
    expect(previewRepeatsTitle('검색 개선: 결과를 최신순으로 정리했어요.', '검색 개선')).toBe(false);
    expect(previewRepeatsTitle('검색 개선\n결과를 최신순으로 정리했어요.', '검색 개선')).toBe(false);
  });
  it('cleans instruction headings for display without shortening meaningful titles', () => {
    expect(sessionDisplayTitle('# 작업 지시 — 터미널 읽기 폭 개선\n상세 내용')).toBe('터미널 읽기 폭 개선');
    expect(sessionDisplayTitle('## **작업 지시: 검색 유지**')).toBe('검색 유지');
    expect(sessionDisplayTitle('작업 지시')).toBe('작업 지시');
    expect(sessionDisplayTitle('문서 없는 상황의 대응')).toBe('문서 없는 상황의 대응');
  });
  it.each([
    ['Read /home/max/jobs/20261208-quant-g1-g2-g3/BRIEF.md and carry it out completely', 'QUANT 작업 · 12월 8일'],
    ['Read /home/max/jobs/20261207-quant-g1-g2-g3-2/BRIEF.md and carry it out complete', 'QUANT 작업 · 12월 7일 · 2차'],
    ['Read /home/max/jobs/20261207-quant-g1-g2-g3/BRIEF.md and carry it out completely', 'QUANT 작업 · 12월 7일'],
    ['Read /home/max/jobs/20261207-feat-studios-sha-stale-main/BRIEF.md and carry it o', '자동 작업 · 12월 7일'],
  ])('names an automated task without exposing its source path: %s', (title, expected) => {
    expect(sessionDisplayTitle(title)).toBe(expected);
  });
  it('does not mistake an ordinary file-reading request for the automated wrapper', () => {
    expect(sessionDisplayTitle('Read /home/max/jobs/20261208-quant-g1-g2-g3/BRIEF.md and summarize it')).not.toBe('QUANT 작업 · 12월 8일');
  });
  it('omits boundary-cut English words and unfinished parentheses at the 80-character prompt title limit', () => {
    const phrase = "# 작업 지시 — Reverse-engineer friend's LIVE TurboFlow rules from 26 live trades, ";
    const partial = `${phrase}based on evidence`.slice(0, 80);
    expect(partial).toHaveLength(80);
    expect(sessionDisplayTitle(partial)).toBe("Reverse-engineer friend's LIVE TurboFlow rules from 26 live trades,…");
    const long = 'Improve the session title readability and preserve the original task information';
    expect(sessionDisplayTitle(`${long} for search`.slice(0, 80))).not.toMatch(/informati…$/);
    const withParen = 'A useful task title '.padEnd(79, ' ') + '(';
    expect(sessionDisplayTitle(withParen)).toBe('A useful task title…');
    expect(sessionDisplayTitle('Read a book')).toBe('Read a book');
    const sentence = 'An exact eighty-character custom title ends with a full sentence'.padEnd(79, ' ') + '.';
    expect(sessionDisplayTitle(sentence)).toBe(sentence);
  });
  it('shows the task after an automated execution wrapper without rewriting ordinary titles', () => {
    expect(sessionDisplayTitle('Read and carry it out completely. # 작업 지시 — 검색 경험 개선')).toBe('검색 경험 개선');
    expect(sessionDisplayTitle('Read and carry it out completely:\n## 세션 목록 정리')).toBe('세션 목록 정리');
    expect(sessionDisplayTitle('Read and carry it out completely — 모바일 읽기 폭 개선')).toBe('모바일 읽기 폭 개선');
    expect(sessionDisplayTitle('Read and carry it out completely')).toBe('Read and carry it out completely');
    expect(sessionDisplayTitle('How to read and carry it out completely')).toBe('How to read and carry it out completely');
  });
  it.each(['문서는 없어서 확인하지 못했어요.', '(단, 문서는 없음...)', '문서는 없어서...', 'SUCCESS (일부만 확인): `~/wiki/a.md` 는 없어서(`~/wiki/b.md` 없음) `~/wiki/c.md` 만 읽었어요.'])('omits filler preview %s', (text) => {
    expect(sessionPreview(text).text).toBe('');
  });
  it('keeps the next meaningful sentence after filler and retains important blocker status', () => {
    expect(sessionPreview('문서는 없어서 확인하지 못했어요. 검색 속도를 개선했어요.').text).toBe('검색 속도를 개선했어요.');
    expect(sessionPreview('(단, 문서는 없음...)\n모바일 목록을 정리했어요.').text).toBe('모바일 목록을 정리했어요.');
    expect(sessionPreview('문서는 없어서...\n목록을 넓혔어요.').text).toBe('목록을 넓혔어요.');
    expect(sessionPreview('BLOCKED — 문서는 없어서 확인하지 못했어요. 권한 승인이 필요해요.')).toEqual({ status: 'BLOCKED', text: '권한 승인이 필요해요.' });
    expect(sessionPreview('문서 검색을 고쳤어요.').text).toBe('문서 검색을 고쳤어요.');
    expect(sessionPreview('결과가 없어서 검색 범위를 넓혔어요.').text).toBe('결과가 없어서 검색 범위를 넓혔어요.');
    expect(sessionPreview('(다음 주) 검색 화면 검토').text).toBe('(다음 주) 검색 화면 검토');
  });
  it('drops truncated document-absence asides while preserving a later concrete result', () => {
    expect(sessionPreview('(단, 문서는 없음. 문서가 대…').text).toBe('');
    expect(sessionPreview('(단, 문서는 없음. 문서가 따로 없어서 확인은 못 했고…').text).toBe('');
    expect(sessionPreview('(단, 문서는 없음. 문서가 따로 없습니다. 검색 화면을 고쳤어요.').text).toBe('검색 화면을 고쳤어요.');
    expect(sessionPreview('(단, 문서는 없음.\n목록을 넓혔어요.').text).toBe('목록을 넓혔어요.');
    expect(sessionPreview('문서가 대시보드에서 열려요.').text).toBe('문서가 대시보드에서 열려요.');
  });
  it.each(['PARTIAL. 수정 중', '**PARTIAL:** 수정 중', '**PARTIAL**: 수정 중', 'PARTIAL 수정 중', 'PARTIAL — 수정 중', '**PARTIAL** — 수정 중'])('extracts explicit marker %s', (text) => {
    expect(replyStatus(text)).toEqual({ status: 'PARTIAL', text: '수정 중' });
  });
  it.each(['SUCCESS is a variable', '작업 결과는 BLOCKED: 입니다', '`SUCCESS`', '> BLOCKED: quoted', '```\nPARTIAL.\n```', 'SUCCESSFUL', '**BLOCKEDNESS**', '**SUCCESS**ful'])('does not reinterpret ordinary prose/code %s', (text) => {
    expect(replyStatus(text)).toEqual({ status: null, text });
  });
  it('strips markdown while retaining meaningful preview words and extracting status separately', () => {
    expect(sessionPreview('**BLOCKED:** **영상** [링크](https://example.test) 확인\n- 다음 단계')).toEqual({ status: 'BLOCKED', text: '영상 링크 확인 다음 단계' });
    expect(sessionPreview('```css\nbody{}\n```\n`source.css` **수정** 완료')).toEqual({ status: null, text: '수정 완료' });
    // R2: report leads and table rows leave the preview; the conclusion is what is left
    expect(sessionPreview('완료 · (일부만 확인): 배포 끝났어요').text).toBe('배포 끝났어요');
    expect(sessionPreview('C가 여유가 제일 많아요.\n\n| 계정 | 주간 |\n|---|---|\n| A | 8% |').text).toBe('C가 여유가 제일 많아요.');
  });
  it('R2: "남긴 프로세스: 없음" is cut from an answer; a real leftover comes back as one line', () => {
    expect(leftoverProcesses('끝났어요.\n남긴 프로세스: 없음')).toEqual({ text: '끝났어요.', left: null });
    expect(leftoverProcesses('유지). 남긴 프로세스: 없음. 커밋: abc')).toEqual({ text: '유지). 커밋: abc', left: null });
    expect(leftoverProcesses('끝.\n- **남긴 프로세스:** `PID 123 (vite :5173)`')).toEqual({ text: '끝.', left: 'PID 123 (vite :5173)' });
  });
});

describe('one flow: wakes stay in the run, idle wakes fold (2026-11-11)', () => {
  const wake = (label = '모니터 이벤트', at?: number): ChatItem => ({ kind: 'system', source: 'task', label, text: 'event', ...(at ? { at } : {}) });
  const user = (text: string, at?: number): ChatItem => ({ kind: 'user', text, ...(at ? { at } : {}) });
  it('knows a waiting line from an answer', () => {
    for (const t of ['Waiting for the next event.', 'Turn ended to wait for flash events.', 'No response requested.', 'Waiting on the full pytest run.', '대기 중입니다.', '']) expect(isFiller(a(t))).toBe(true);
    for (const t of ['기다리는 동안 인수인계 문서를 작성하겠습니다.', 'Precheck passed; writing in progress.', 'Waiting for the build.\n\n결과: 통과']) expect(isFiller(a(t))).toBe(false);
    expect(isFiller(a('Waiting for the next event.', { toolCalls: [tool('x')] }))).toBe(false);
    expect(isFiller(a('', { streaming: true }))).toBe(false);
    expect(isFiller(a('', { thinking: thought }))).toBe(false);
  });
  it('one card per run: a wake between replies is a divider in it, the head only on the first row', () => {
    const rows = presentTranscript([user('해줘', 1000), a('시작', { ctx: { at: 2000 } as never }), wake('모니터 이벤트', 3000), a('Precheck passed; writing in progress.'), wake('백그라운드 작업 완료', 5000), a('끝')]);
    const runs = replyRuns(rows);
    expect(runs.map((r) => r && [r.lead, r.end])).toEqual([undefined, [true, false], [false, false], [false, false], [false, false], [false, true]]);
    expect(runs[2]!.at).toBe(3000);
    expect(runs.filter((r) => r?.lead)).toHaveLength(1);
  });
  it('folds idle wakes and their waiting lines into one row that keeps them all, in order', () => {
    const w1 = wake('모니터 이벤트', 3000);
    const f1 = a('Waiting for the next event.');
    const w2 = wake('모니터 이벤트', 4000);
    const f2 = a('Turn ended to wait for flash events.');
    const rows = presentTranscript([user('해줘'), a('시작'), w1, f1, w2, f2, wake('백그라운드 작업 완료'), a('결과입니다')]);
    expect(rows.map((r) => (r.wait ? 'wait' : r.item.kind))).toEqual(['user', 'assistant', 'wait', 'system', 'assistant']);
    expect(rows[2]!.wait).toEqual([w1, f1, w2, f2]);
    expect(rows[2]!.item).toBe(f1);
  });
  it('the run state is its last real answer, none while it streams; a trailing wake ends the card', () => {
    const done = presentTranscript([user('해줘'), a('SUCCESS — 됐어요'), wake(), a('Waiting for the next event.'), wake('백그라운드 작업 중단됨')]);
    const runs = replyRuns(done);
    expect(runs[1]).toMatchObject({ lead: true, status: 'SUCCESS' });
    expect(runs.at(-1)).toMatchObject({ end: true });
    const live = replyRuns(presentTranscript([user('해줘'), a('SUCCESS — 됐어요'), wake(), a('다시', { streaming: true })], true));
    expect(live[1]).toMatchObject({ lead: true, status: null, live: true });
  });
  it("the owner's message still starts a new card; a wake right after it stays a row of its own", () => {
    const rows = presentTranscript([user('하나'), a('답1'), user('둘'), wake(), a('답2')]);
    const runs = replyRuns(rows);
    expect(runs.map((r) => r?.lead ?? null)).toEqual([null, true, null, null, true]);
    expect(rows.some((r) => r.wait)).toBe(false);
  });
});
