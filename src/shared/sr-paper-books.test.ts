import { describe, expect, it } from 'vitest';
import { SR_BOOKS_STALE_H, booksAgeH, booksStale, cleanPaperBooks, cleanProvisional, watcherCounts } from './sr-paper-books';
import { BOOKS_DOC, BOOKS_NOW } from './sr-paper-books.fixture';

describe('cleanPaperBooks', () => {
  it('books in plain Korean, in order, bad rows dropped', () => {
    const v = cleanPaperBooks(BOOKS_DOC())!;
    expect(v.books.map((b) => b.name)).toEqual(['기준', '병렬', '하락장', '크라임', '루프 북 v9 (전진 시험)'.replace('v9', 'v9')]);
    expect(v.books[0]).toMatchObject({ filled: 8, winRate: 0.375, sumR: 1.365, meanR: 0.1706, expired: 2, openN: 4, thin: true, desc: '손절 0.5ATR' });
    expect(v.books[2]!.desc).toBe('하락장 롱 금지·손절 1.5ATR');
    expect(v.books[3]!.desc).toBe('분할 숏');
    expect(v.books[4]).toMatchObject({ thin: false, filled: 31 });
  });
  it('open / closed / causes: cleaned and capped; no ids', () => {
    const b = cleanPaperBooks(BOOKS_DOC())!.books[0]!;
    expect(b.open).toEqual([{ base: 'SOL', side: 'short', entry: 61.32, sl: 64.565, tp: 54.83, rr: 2, proposedKst: '2026-12-07 09:20 KST', provisional: null }]);
    expect(b.closed).toEqual([{ base: 'LIT', side: 'short', status: 'time', r: 0.784, exitKst: '2026-12-07 14:14 KST' }]);
    expect(b.causes.map((c) => c.ko)).toEqual(['추세·국면 역행', '손절 너무 좁음', '보유기간 만료(손실)']);
  });
  it('watcher summary and the last 5 changes', () => {
    const v = cleanPaperBooks(BOOKS_DOC())!;
    expect(v.watcher).toMatchObject({ active: 23, open: 6, pending: 17, closedFilled: 1, totalR: -0.017, winRate: 0 });
    expect(v.changelog).toHaveLength(5);
    expect(v.changelog[0]).toMatchObject({ book: '감시기', dateKst: '2026-12-10' });
    expect(v.changelog[0]!.change).toBe('시간별 감시기 + 가상 지정가 추적 시작 (1틱 체결, 목표1 절반 익절→본절, 만료)');
    expect(v.btc).toMatchObject({ close: 47306.5, regime: 'down' });
  });
  it('nothing developer-ish or target-ish reaches the view', () => {
    const t = JSON.stringify(cleanPaperBooks(BOOKS_DOC()));
    expect(t).not.toMatch(/sr_paper_books|paper_books_status|\.md|\.json|telegram|chat 123|6fda40b|PAPER ONLY|v1\b|v4\b|\bTP\d?\b/);
  });
  it('rule-change text loses file paths, extensions and hashes', () => {
    const doc = BOOKS_DOC({ changelog: [{ date_kst: '2026-12-10', book: 'v1', change_ko: '업그레이드 후보 5개 → 탈락, 손절 풀이 (자세히 reviews/diagnosis_2026-12-10.md)', why_ko: 'a/b/c.json 확인 6fda40b' }] });
    const c = cleanPaperBooks(doc)!.changelog[0]!;
    expect(c.change).toBe('업그레이드 후보 5개 → 탈락, 손절 풀이');
    expect(c.why).toBe('확인');
  });
  it('unknown shape → null', () => {
    expect(cleanPaperBooks(null)).toBeNull(); expect(cleanPaperBooks({ schema: 'x', books: [] })).toBeNull(); expect(cleanPaperBooks({ schema: 'sr_paper_books_v1' })).toBeNull();
  });
  it('stale after 26 hours (or unknown time)', () => {
    const v = cleanPaperBooks(BOOKS_DOC())!;
    expect(SR_BOOKS_STALE_H).toBe(26);
    expect(booksAgeH(v, BOOKS_NOW)).toBeCloseTo(1, 5);
    expect(booksStale(v, BOOKS_NOW + 24 * 3_600_000)).toBe(false);
    expect(booksStale(v, BOOKS_NOW + 26 * 3_600_000)).toBe(true);
    expect(booksStale({ generatedAtMs: null, staleAfterH: 26 }, BOOKS_NOW)).toBe(true);
  });
});

describe('잠정 · 수수료 뺀 합계 · 중복 제외 (2026-12-10)', () => {
  const watcher = (summary: Record<string, unknown>, open: unknown[] = []) => ({ generated_kst: '2026-12-10 07:15 KST', summary: { active: 24, open: 16, pending: 8, closed_filled: 2, expired: 0, wins: 0, total_R: -1.017, ...summary }, win_rate: 0, mean_R: -0.5, open, closed: [] });
  it('열린 건의 임시 결과를 읽는다 (판정된 R · 체결 전 · 진행 중), 실패하거나 모르면 null', () => {
    expect(cleanProvisional({ status: 'sl', net_R: -1.021, as_of_kst: '2026-12-10 08:00 KST', note: '일일 판정 전 임시 재계산(레저 미반영)' })).toEqual({ state: 'sl', r: -1.021, asOfKst: '2026-12-10 08:00 KST' });
    expect(cleanProvisional({ status: 'open' })).toEqual({ state: 'open', r: null, asOfKst: null });
    expect(cleanProvisional({ status: null, net_R: null, error: 'HTTPError' })).toBeNull();
    expect(cleanProvisional({ status: 'weird' })).toBeNull(); expect(cleanProvisional(null)).toBeNull();
    const doc = BOOKS_DOC();
    (doc.books[0] as { open: unknown[] }).open = [{ id: 'x', symbol: 'SOLUSDT', side: 'short', entry: 61.32, sl: 64.565, tp: 54.83, rr: 2, provisional: { status: 'tp', net_R: 1.9, as_of_kst: 'k' } }];
    expect(cleanPaperBooks(doc)!.books[0]!.open[0]!.provisional).toEqual({ state: 'tp', r: 1.9, asOfKst: 'k' });
  });
  it('감시기: 수수료 뺀 합계 · 중복 개수 (기록 값 우선, 없으면 열린 건 표시를 센다)', () => {
    const dups = [{ symbol: 'A', status: 'open', dup_of: 'x' }, { symbol: 'B', status: 'pending', dup_of: 'y' }, { symbol: 'C', status: 'open' }];
    const w = cleanPaperBooks(BOOKS_DOC({ watcher: watcher({ total_net_R: -1.2, dups_active: 6 }, dups) }))!.watcher!;
    expect(w).toMatchObject({ totalR: -1.017, totalNetR: -1.2, dupsActive: 6, dupsOpen: 1 });
    expect(watcherCounts(w)).toEqual({ active: 18, filled: 15 + 2, dups: 6 });
    const w2 = cleanPaperBooks(BOOKS_DOC({ watcher: watcher({}, dups) }))!.watcher!;
    expect(w2).toMatchObject({ totalNetR: null, dupsActive: 2 });
  });
  it('예전 기록(새 필드 없음)은 지금과 같다', () => {
    const w = cleanPaperBooks(BOOKS_DOC())!.watcher!;
    expect(w).toMatchObject({ totalNetR: null, dupsActive: 0, dupsOpen: 0 });
    expect(watcherCounts(w)).toEqual({ active: 23, filled: 7, dups: 0 });
  });
});
