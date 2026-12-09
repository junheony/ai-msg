// @vitest-environment jsdom
/** 「전 북 페이퍼 기록」: 북마다 한 줄 비교, 표본 부족 표시, 펼치면 열린 건 · 종료 · 원인, 낡음 26시간, 파일 없음, 읽기 전용. */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { SrPaperBooks, provisionalText, sumBar } from './SrPaperBooks';
import { SrPaperCard } from './SrPaperCard';
import { cleanPaperBooks } from '../../shared/sr-paper-books';
import { BOOKS_DOC, BOOKS_NOW } from '../../shared/sr-paper-books.fixture';
import { buildBook, type SrPaperView } from '../../shared/sr-paper';

afterEach(cleanup);
const data = (o: Record<string, unknown> = {}) => cleanPaperBooks(BOOKS_DOC(o));

describe('sumBar', () => {
  it('0 기준: 이익은 오른쪽, 손실은 왼쪽, 가장 큰 쪽이 반쪽 폭', () => {
    expect(sumBar(2, 4)).toEqual({ side: 'gain', w: 25 }); expect(sumBar(-4, 4)).toEqual({ side: 'loss', w: 50 });
    expect(sumBar(0, 4)).toEqual({ side: null, w: 0 }); expect(sumBar(null, 4)).toEqual({ side: null, w: 0 });
  });
});

describe('SrPaperBooks', () => {
  it('배지 · 기록 시각 · BTC 종가 · 200일선 · 국면', () => {
    render(<SrPaperBooks data={data()} now={BOOKS_NOW} />);
    expect(screen.getByTestId('pb-paper').textContent).toBe('모의 거래만');
    expect(screen.getByTestId('pb-time').textContent).toContain('12/10 08:00');
    const btc = screen.getByTestId('pb-btc').textContent!;
    expect(btc).toContain('하락(200일선 아래)'); expect(btc).toContain('47,306.5'); expect(btc).toContain('70,438.5');
    expect(screen.queryByTestId('pb-stale')).toBeNull();
  });
  it('북마다 한 줄: 체결 · 표본 부족 n/30 · 승률 · 합계 R · 평균 R · 만료 · 열린', () => {
    render(<SrPaperBooks data={data()} now={BOOKS_NOW} />);
    const rows = screen.getAllByTestId('pb-book');
    expect(rows.map((r) => r.getAttribute('data-book'))).toEqual(['기준', '병렬', '하락장', '크라임', '루프 북 v9 (전진 시험)'.replace('v9', 'v9')]);
    const v1 = rows[0]!;
    expect(v1.textContent).toContain('체결 8'); expect(v1.textContent).toContain('표본 부족 8/30'); expect(v1.textContent).toContain('38%');
    expect(v1.textContent).toContain('+1.37R'); expect(v1.textContent).toContain('+0.17R'); expect(v1.textContent).toContain('2건'); expect(v1.textContent).toContain('4건');
    expect(rows[4]!.textContent).toContain('표본 충분');
    expect(within(rows[3]!).getByTestId('pb-sum').textContent).toContain('−1.68R');
  });
  it('펼치면 열린 건 · 최근 종료 · 원인 3개 (기본은 접힘)', () => {
    render(<SrPaperBooks data={data()} now={BOOKS_NOW} />);
    const first = screen.getAllByTestId('pb-book')[0]!;
    expect((first.querySelector('details') as HTMLDetailsElement).open).toBe(false);
    expect(within(first).getByTestId('pb-open').textContent).toContain('SOL'); expect(within(first).getByTestId('pb-open').textContent).toContain('진입 61.32');
    expect(within(first).getByTestId('pb-closed').textContent).toContain('보유 만료');
    const causes = within(first).getByTestId('pb-causes').querySelectorAll('li');
    expect(causes).toHaveLength(3); expect(causes[0]!.textContent).toContain('추세·국면 역행'); expect(causes[0]!.textContent).toContain('3건'); expect(causes[0]!.textContent).toContain('−3.05R');
  });
  it('감시기는 한 줄 요약만 (열린 목록은 되풀이하지 않음)', () => {
    render(<SrPaperBooks data={data()} now={BOOKS_NOW} />);
    const w = screen.getByTestId('pb-watcher');
    expect(w.textContent).toContain('체결 7'); expect(w.textContent).toContain('−0.02R'); expect(w.textContent).toContain('23건'); expect(w.textContent).toContain('위 감시 화면');
    expect(w.querySelector('details')).toBeNull(); expect(w.textContent).not.toContain('SOMI');
  });
  it('규칙 변경 기록은 최근 5건, 기본 접힘, 영어 이름표 없음', () => {
    render(<SrPaperBooks data={data()} now={BOOKS_NOW} />);
    const log = screen.getByTestId('pb-log') as HTMLDetailsElement;
    expect(log.open).toBe(false); expect(log.querySelectorAll('li')).toHaveLength(5);
    expect(log.textContent).toContain('감시기'); expect(log.textContent).toContain('12/10');
  });
  it('26시간 넘으면 낡음 띠', () => {
    render(<SrPaperBooks data={data()} now={BOOKS_NOW + 26 * 3_600_000} />);
    expect(screen.getByTestId('pb-stale').textContent).toContain('낡음'); expect(screen.getByTestId('pb').getAttribute('data-stale')).toBe('1');
  });
  it('파일이 없으면 낡음 띠만, 이 필드를 모르는 서버면 아무것도 안 그린다', () => {
    const { unmount } = render(<SrPaperBooks data={null} now={BOOKS_NOW} />);
    expect(screen.getByTestId('pb-stale').textContent).toContain('읽지 못했어요'); expect(screen.queryByTestId('pb-rows')).toBeNull(); expect(screen.getByTestId('pb-paper')).toBeTruthy();
    unmount();
    const { container } = render(<SrPaperBooks data={undefined} now={BOOKS_NOW} />);
    expect(container.textContent).toBe('');
  });
  it('읽기 전용: 버튼 · 입력 · 링크 없음, 개발자 문자열 · 알림 대상 없음', () => {
    const { container } = render(<SrPaperBooks data={data()} now={BOOKS_NOW} />);
    expect(container.querySelectorAll('button, form, input, select, textarea, a[href]').length).toBe(0);
    expect(container.textContent).not.toMatch(/주문|청산|PAPER|telegram|\.json|\.md|sr_|undefined|null|NaN|\bTP\d?\b|\bSL\b/);
  });
});

describe('SR 페이퍼 카드 안에서', () => {
  const view = (o: Partial<SrPaperView> = {}): SrPaperView => ({
    generatedAt: new Date(BOOKS_NOW).toISOString(),
    snapshots: { ops: { name: 'o', createdAt: new Date(BOOKS_NOW - 3_600_000).toISOString(), fromFile: true }, loop: null },
    maxAgeH: 30, books: [buildBook('v1', { label: '기준 북 v1 (비교용)', rule: '손절 0.5ATR' }, null, null, BOOKS_NOW)], notes: [], loop: null, research: null, ...o,
  });
  it('기록이 있으면 새 비교표가 나오고 옛 북 카드는 접힌다', () => {
    render(<SrPaperCard view={view({ paperBooks: data() })} now={BOOKS_NOW} />);
    expect(screen.getByTestId('pb')).toBeTruthy();
    const old = screen.getByTestId('sp-oldbooks') as HTMLDetailsElement;
    expect(old.open).toBe(false); expect(old.querySelector('[data-testid="sp-book-v1"]')).toBeTruthy();
  });
  it('기록이 없으면(읽지 못함) 낡음 띠가 나오고 옛 북 카드가 그대로 보인다', () => {
    render(<SrPaperCard view={view({ paperBooks: null })} now={BOOKS_NOW} />);
    expect(screen.getByTestId('pb-stale')).toBeTruthy(); expect(screen.queryByTestId('sp-oldbooks')).toBeNull(); expect(screen.getByTestId('sp-book-v1')).toBeTruthy();
  });
  it('필드가 없으면 카드는 예전과 같다', () => {
    render(<SrPaperCard view={view()} now={BOOKS_NOW} />);
    expect(screen.queryByTestId('pb')).toBeNull(); expect(screen.getByTestId('sp-book-v1')).toBeTruthy();
  });
});

describe('감시기 줄 · 잠정 (2026-12-10)', () => {
  const dupDoc = (over: Record<string, unknown> = {}) => data({ watcher: { generated_kst: 'k', summary: { active: 24, open: 16, pending: 8, closed_filled: 2, expired: 0, wins: 0, total_R: -1.017, total_net_R: -1.2, dups_active: 6 }, win_rate: 0, mean_R: -0.5, open: [], closed: [], ...over } });
  it('열린 수에서 중복을 빼고 「중복 N개 제외」 를 따로, 수수료 뺀 합계를 함께', () => {
    render(<SrPaperBooks data={dupDoc()} now={BOOKS_NOW} />);
    const w = screen.getByTestId('pb-watcher');
    expect(w.textContent).toContain('18건'); expect(w.textContent).not.toContain('24건');
    expect(screen.getByTestId('pb-dup').textContent).toBe('중복 6개 제외');
    expect(screen.getByTestId('pb-net').textContent).toContain('수수료 뺀'); expect(screen.getByTestId('pb-net').textContent).toContain('−1.20R'); expect(w.textContent).toContain('−1.02R');
  });
  it('새 필드가 없으면 예전 그대로 (중복 문구 · 수수료 문구 없음)', () => {
    render(<SrPaperBooks data={data()} now={BOOKS_NOW} />);
    expect(screen.queryByTestId('pb-dup')).toBeNull(); expect(screen.queryByTestId('pb-net')).toBeNull(); expect(screen.queryByTestId('pb-prov')).toBeNull();
    expect(screen.getByTestId('pb-watcher').textContent).toContain('23건');
  });
  it('열린 건에 「잠정」 표시와 판정 전 결과', () => {
    const doc = BOOKS_DOC();
    (doc.books[0] as { open: unknown[] }).open = [{ id: 'x', symbol: 'SOLUSDT', side: 'short', entry: 61.32, sl: 64.565, tp: 54.83, rr: 2, provisional: { status: 'sl', net_R: -1.021, as_of_kst: 'k' } }, { id: 'y', symbol: 'ARBUSDT', side: 'long', entry: 1, sl: 0.9, tp: 1.2, rr: 2, provisional: { status: 'open', net_R: null } }];
    render(<SrPaperBooks data={cleanPaperBooks(doc)} now={BOOKS_NOW} />);
    const p = screen.getAllByTestId('pb-prov');
    expect(p[0]!.textContent).toContain('잠정'); expect(p[0]!.textContent).toContain('손절'); expect(p[0]!.textContent).toContain('−1.02R');
    expect(p[1]!.textContent).toContain('잠정'); expect(p[1]!.textContent).toContain('진행 중');
    expect(provisionalText({ state: 'pending', r: 0, asOfKst: null })).toBe('아직 체결 전');
  });
});
