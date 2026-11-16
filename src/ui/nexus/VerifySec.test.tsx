// @vitest-environment jsdom
/** 홈 > 주장 검증 — 빈 원장은 조용한 한 줄, 판정이 있으면 적중률 한 줄 · 미등록 줄(헤드라인 바로 아래) · 최근 8건 + 더 보기. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { byAuthor, NO_AUTHOR, recentDays, verifyStats, type Verdict, type VerifyFeedView, type VerifyRecord } from '../../shared/verify-feed';
import { VerifySec, VerifyView, VERIFY_FIRST } from './VerifySec';

const NOW = Date.parse('2026-11-16T10:30:00+09:00');
const VS: Verdict[] = ['맞음', '맞음', '틀림', '일부', '미확인', '맞음', '틀림', '맞음', '맞음', '일부', '맞음', '틀림'];
const mk = (i: number, v: Verdict): VerifyRecord => ({
  id: `vf-nox-${i}`, date: i < 6 ? '2026-11-16' : '2026-11-02', verified_at: null,
  source: { author: '@0xNoxxx', url: `https://x.com/0xNoxxx/status/${1000 + i}`, posted_at: null },
  coin: `C${i}`, claim: `주장 ${i}`, verdict: v, reason: `근거 ${i}`, action: i === 0, action_note: i === 0 ? '감시 목록에 추가' : '', job: `nox-verify-${i}`, added_at: null,
});
const records = VS.map((v, i) => mk(i, v));
const view = (o: Partial<VerifyFeedView> = {}): VerifyFeedView => {
  const recs = o.records ?? records;
  return { ready: true, records: recs, stats: verifyStats(recs), week: verifyStats(recentDays(recs, NOW)), pending: [], file_mtime: null, skipped: 0, error: null, ...o };
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('VerifyView', () => {
  it('빈 원장: 헤드라인·목록 없이 조용한 한 줄', () => {
    render(<VerifyView v={view({ records: [], ready: false })} now={NOW} />);
    const sec = screen.getByTestId('nx-verify');
    expect(sec.textContent).toContain('판정 0건');
    expect(sec.textContent).toContain('아직 등록된 판정이 없어요');
    expect(screen.queryByTestId('nx-verify-head')).toBeNull();
    expect(screen.queryAllByTestId('nx-verify-row')).toHaveLength(0);
  });

  it('적중률 = 맞음/(맞음+틀림): 6/9 → 67%, 일부·미확인은 따로', () => {
    render(<VerifyView v={view()} now={NOW} />);
    const head = screen.getByTestId('nx-verify-head').textContent!;
    expect(head).toContain('적중률 67%');
    expect(head).toContain('맞음 6 / 틀림 3');
    expect(head).toContain('일부 2 · 미확인 1');
    expect(head).toContain('최근 7일 75% (3/4)'); // 앞 6건: 맞음 3 · 틀림 1
  });

  it('헤드라인 숫자 = 펼친 목록의 칩 수 (같은 배열)', () => {
    render(<VerifyView v={view()} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: /더 보기/ }));
    const rows = screen.getAllByTestId('nx-verify-row');
    expect(rows).toHaveLength(records.length);
    const chips = (v: string) => rows.filter((r) => r.querySelector('.vf-chip')!.textContent === v).length;
    const split = screen.getByTestId('nx-verify-split').textContent!;
    expect(split).toBe(`맞음 ${chips('맞음')} / 틀림 ${chips('틀림')}`);
    expect(screen.getByTestId('nx-verify').textContent).toContain(`판정 ${records.length}건`);
  });

  it('최근 8건 + 더 보기, 한 판정은 한 번만', () => {
    render(<VerifyView v={view()} now={NOW} />);
    expect(screen.getAllByTestId('nx-verify-row')).toHaveLength(VERIFY_FIRST);
    expect(screen.getByRole('button', { name: `판정 ${records.length - VERIFY_FIRST}건 더 보기` })).toBeTruthy();
    expect(screen.getByTestId('nx-verify').textContent!.split('주장 3').length - 1).toBe(1);
  });

  it('칩은 글자, 원문 링크는 새 탭, 액션은 표시 + 메모', () => {
    render(<VerifyView v={view()} now={NOW} />);
    const first = screen.getAllByTestId('nx-verify-row')[0]!;
    expect(first.querySelector('.vf-chip.ok')!.textContent).toBe('맞음');
    const a = first.querySelector('a.vf-src') as HTMLAnchorElement;
    expect(a.href).toBe('https://x.com/0xNoxxx/status/1000');
    expect(a.target).toBe('_blank');
    expect(a.rel).toContain('noopener');
    expect(first.querySelector('.vf-act')!.textContent).toBe('액션감시 목록에 추가');
    expect(first.querySelector('time')!.textContent).toBe('11/16');
    expect(screen.getAllByTestId('nx-verify-row')[1]!.querySelector('.vf-act')).toBeNull();
  });

  it('판정 미등록은 헤드라인 바로 다음 줄', () => {
    render(<VerifyView v={view({ pending: [{ job: 'nox-verify-q', why: 'REPORT.md 는 있는데 verdicts.json 없음' }] })} now={NOW} />);
    const head = screen.getByTestId('nx-verify-head');
    const pend = screen.getByTestId('nx-verify-pending');
    expect(head.nextElementSibling).toBe(pend);
    expect(pend.textContent).toContain('판정 미등록 1건');
  });

  it('분모 0 이면 —', () => {
    render(<VerifyView v={view({ records: [mk(1, '일부'), mk(2, '미확인')] })} now={NOW} />);
    expect(screen.getByTestId('nx-verify-head').textContent).toContain('적중률 —');
  });
});

describe('VerifySec', () => {
  it('API 응답을 그린다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(view()), { status: 200 })));
    render(<VerifySec now={NOW} />);
    await waitFor(() => expect(screen.getByTestId('nx-verify-head')).toBeTruthy());
  });
  it('어댑터 없는 서버(404)에서는 카드를 숨긴다', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 404 }));
    vi.stubGlobal('fetch', f);
    const { container } = render(<VerifySec now={NOW} />);
    await waitFor(() => expect(f).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.querySelector('[data-testid="nx-verify"]')).toBeNull();
  });
});

describe('출처별 적중률', () => {
  const mixed = records.map((r, i) => (i % 3 === 0 ? { ...r, source: { ...r.source, author: '@other_kol_with_a_really_long_handle_name' } } : i === 4 ? { ...r, source: { ...r.source, author: null } } : r));

  it('byAuthor 합 = 헤드라인(verifyStats) — 같은 records 에서', () => {
    const all = verifyStats(mixed);
    const rows = byAuthor(mixed);
    expect(rows.map((a) => a.author)).toEqual(['@0xNoxxx', '@other_kol_with_a_really_long_handle_name', NO_AUTHOR]);
    expect(rows.reduce((n, a) => n + a.total, 0)).toBe(all.total);
    for (const v of ['맞음', '틀림', '일부', '미확인'] as Verdict[]) expect(rows.reduce((n, a) => n + a.counts[v], 0)).toBe(all.counts[v]);
    expect(rows.reduce((n, a) => n + a.decided, 0)).toBe(all.decided);
  });

  it('출처 하나: 표 없이 헤드라인에 출처 이름만(적중률 두 번 안 보임)', () => {
    render(<VerifyView v={view()} now={NOW} />);
    expect(screen.queryByTestId('nx-verify-authors')).toBeNull();
    expect(screen.getByTestId('nx-verify-src1').textContent).toBe('출처 @0xNoxxx');
    expect(screen.getByTestId('nx-verify').textContent!.match(/67%/g)).toHaveLength(1);
  });

  it('출처 둘 이상: 표 행 수 = 출처 수, 행 숫자 합 = 헤드라인 맞음/틀림', () => {
    render(<VerifyView v={view({ records: mixed })} now={NOW} />);
    expect(screen.queryByTestId('nx-verify-src1')).toBeNull();
    const rows = screen.getAllByTestId('nx-verify-author');
    expect(rows).toHaveLength(3);
    const s = verifyStats(mixed);
    let ok = 0, bad = 0;
    for (const tr of rows) { const [o, b] = tr.querySelectorAll('td')[1]!.textContent!.split('/').map(Number); ok += o!; bad += b!; }
    expect([ok, bad]).toEqual([s.counts['맞음'], s.counts['틀림']]);
    expect(screen.getByTestId('nx-verify-head').textContent).toContain(`맞음 ${s.counts['맞음']} / 틀림 ${s.counts['틀림']}`);
  });
});
