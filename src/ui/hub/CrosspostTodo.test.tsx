// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CHANNELS, CROSSPOST, HISTORY, NOW, PROBES_OK, STATUS, XP_BLOCKERS } from '../../server/hub/__fixtures__/shorts';
import { buildShortsView } from '../../server/hub/shorts';
import { createCtlApi } from './controls/api';
import { CrosspostTodo, howSteps, remaining, urlLabel } from './CrosspostTodo';
import { ShortsFactoryHome } from './ShortsFactoryHome';

const copied: string[] = [];
vi.mock('../clipboard', () => ({ copyText: async (s: string) => { copied.push(s); return true; } }));

const j = (v: unknown) => JSON.stringify(v);
const SF = buildShortsView({ status: j({ ...STATUS, blockers: XP_BLOCKERS, crosspost_todo: CROSSPOST }), channels: j(CHANNELS), history: HISTORY, probes: PROBES_OK, probeNote: null }, NOW);
const txt = (el: Element | null): string => el?.textContent ?? '';
const fakeApi = () => ({ crosspost: vi.fn(async (b: { id: string; op: 'done' | 'retry' | 'decide'; choice?: string }) => ({ ok: true as const, id: b.id, op: b.op, result: 'ok' as const })) });

beforeEach(() => { copied.length = 0; });
afterEach(cleanup);

describe('크로스포스팅 할 일', () => {
  it('draws the three groups with their counts, one card per merge_key, and folds only the uncovered blockers', () => {
    render(<ShortsFactoryHome sf={SF} now={NOW} crosspostApi={fakeApi()} />);
    const panel = screen.getByTestId('sf-crosspost');
    expect(['bot', 'owner', 'decision'].map((g) => txt(screen.getByTestId(`sf-xp-tally-${g}`)))).toEqual(['봇이 처리 중 보기6', '오너가 할 일 보기7', '결정 대기 보기2']);
    expect(within(screen.getByTestId('sf-xp-group-owner')).getAllByRole('article').map((a) => a.getAttribute('data-testid'))).toEqual(['sf-xp-card-ig-youtube-link', 'sf-xp-card-archi-thumb-verify']);
    expect(within(screen.getByTestId('sf-xp-card-ig-youtube-link')).getAllByRole('listitem').filter((li) => li.dataset.testid?.startsWith('sf-xp-row-'))).toHaveLength(6);
    // the shared steps once on the card, without the URL; the handle on each row
    expect(within(screen.getByTestId('sf-xp-card-ig-youtube-link')).getByRole('list', { name: '하는 법' }).textContent).toBe('인스타 앱프로필 편집링크 추가유튜브 주소 붙여넣기');
    expect(txt(screen.getByTestId('sf-xp-row-ig-youtube-link:sseol'))).toContain('@sseol_hanspoon');
    // no raw JSON, paths, or English errors
    expect(txt(panel)).not.toMatch(/Traceback|\/home\/|locked until|tiktok-name|\{"/);
    expect(txt(screen.getByTestId('sf-xp-row-tiktok-name-save:gunggeum-1min'))).toContain('다시 시도가 필요해요');
    const other = screen.getByTestId('sf-blockers');
    expect(txt(other)).toContain('기타 막힘');
    expect(txt(other)).toContain('음원 라이선스');
    expect(txt(other)).not.toContain('휴대폰 인증');
  });

  it('완료 asks first; only the dialog\'s confirm calls the api, then the row is marked', async () => {
    const api = fakeApi();
    const onRefresh = vi.fn();
    render(<ShortsFactoryHome sf={SF} now={NOW} crosspostApi={api} onRefresh={onRefresh} />);
    const row = screen.getByTestId('sf-xp-row-ig-youtube-link:sseol');
    fireEvent.click(within(row).getByRole('button', { name: '완료로 표시' }));
    const dlg = screen.getByRole('alertdialog');
    expect(txt(dlg)).toContain('썰 한 스푼');
    expect(api.crosspost).not.toHaveBeenCalled();
    fireEvent.click(within(dlg).getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.crosspost).not.toHaveBeenCalled();
    fireEvent.click(within(row).getByRole('button', { name: '완료로 표시' }));
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '완료로 표시' })); });
    expect(api.crosspost).toHaveBeenCalledWith({ id: 'ig-youtube-link:sseol', op: 'done' });
    expect(onRefresh).toHaveBeenCalledTimes(1); // ShortsFactoryHome hands HubPage's refresh to the panel
    await waitFor(() => expect(txt(screen.getByTestId('sf-xp-row-ig-youtube-link:sseol'))).toContain('완료로 표시했어요'));
    expect(txt(screen.getByTestId('sf-xp-card-ig-youtube-link'))).toContain('6개 중 5개 남음');
  });

  it('locked bot rows are disabled with a countdown; an open one retries after the confirm', async () => {
    const api = fakeApi();
    render(<ShortsFactoryHome sf={SF} now={NOW} crosspostApi={api} />);
    const card = screen.getByTestId('sf-xp-card-tiktok-name-lock');
    expect(txt(card)).toContain('11-08(일) 00:00');
    expect(txt(card)).toContain('6일 4시간 남음');
    for (const b of within(card).getAllByRole('button')) expect((b as HTMLButtonElement).disabled).toBe(true);
    // a locked card keeps its countdown and never claims the 11:00 run
    expect(txt(card)).not.toContain('11:00');
    expect(screen.queryByTestId('sf-xp-next-tiktok-name-lock')).toBeNull();
    const row = screen.getByTestId('sf-xp-row-tiktok-name-save:gunggeum-1min');
    expect(txt(row)).toContain('시도 2회');
    expect(txt(screen.getByTestId('sf-xp-next-tiktok-name-save'))).toBe('다음 자동 재시도 11:00');
    fireEvent.click(within(row).getByRole('button', { name: '재시도 요청' }));
    const dlg = screen.getByRole('alertdialog');
    expect(txt(dlg)).toContain('대기열');
    expect(txt(dlg)).toContain('11:00 정기 작업');
    expect(txt(dlg)).not.toContain('순서가 오면');
    await act(async () => { fireEvent.click(within(dlg).getByRole('button', { name: '대기열에 넣기' })); });
    expect(api.crosspost).toHaveBeenCalledWith({ id: 'tiktok-name-save:gunggeum-1min', op: 'retry' });
    await waitFor(() => expect(txt(screen.getByTestId('sf-xp-row-tiktok-name-save:gunggeum-1min'))).toContain('11:00 재시도 대기열에 넣었어요'));
    expect(txt(screen.getByTestId('sf-xp-row-tiktok-name-save:gunggeum-1min'))).toContain('다음 자동 재시도 11:00');
  });

  it('after a successful action: badges take the answered counts at once, onChanged refetches, and the refreshed todo owns the rows', async () => {
    const todo = SF.crosspostTodo!;
    const api = { crosspost: vi.fn(async (b: { id: string; op: 'done' | 'retry' | 'decide' }) => ({ ok: true as const, id: b.id, op: b.op, result: 'ok' as const, counts: { bot: 6, owner: 6, decision: 2, total: 14 } })) };
    const onChanged = vi.fn();
    const { rerender } = render(<CrosspostTodo todo={todo} now={NOW} api={api} onChanged={onChanged} />);
    fireEvent.click(within(screen.getByTestId('sf-xp-row-ig-youtube-link:sseol')).getByRole('button', { name: '완료로 표시' }));
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '완료로 표시' })); });
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(txt(screen.getByTestId('sf-xp-tally-owner'))).toBe('오너가 할 일 보기6');
    // counts alone never remove a row; the old footer note is gone
    expect(screen.getByTestId('sf-xp-row-ig-youtube-link:sseol')).toBeTruthy();
    expect(screen.queryByTestId('sf-xp-pending')).toBeNull();
    // the refetch lands: the row is gone and the badges come from the new todo
    const items = todo.items.filter((it) => it.id !== 'ig-youtube-link:sseol');
    const cards = todo.cards.map((c) => ({ ...c, itemIds: c.itemIds.filter((id) => id !== 'ig-youtube-link:sseol') }));
    rerender(<CrosspostTodo todo={{ ...todo, items, cards, counts: { ...todo.counts, owner: 5 } }} now={NOW} api={api} onChanged={onChanged} />);
    expect(screen.queryByTestId('sf-xp-row-ig-youtube-link:sseol')).toBeNull();
    expect(txt(screen.getByTestId('sf-xp-tally-owner'))).toBe('오너가 할 일 보기5');
  });

  it('without counts in the answer the badges wait for the refetch; a failed action does not refetch', async () => {
    const onChanged = vi.fn();
    render(<CrosspostTodo todo={SF.crosspostTodo!} now={NOW} api={fakeApi()} onChanged={onChanged} />);
    fireEvent.click(within(screen.getByTestId('sf-xp-row-ig-youtube-link:sseol')).getByRole('button', { name: '완료로 표시' }));
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '완료로 표시' })); });
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(txt(screen.getByTestId('sf-xp-tally-owner'))).toBe('오너가 할 일 보기7');
    cleanup();
    const bad = vi.fn();
    render(<CrosspostTodo todo={SF.crosspostTodo!} now={NOW} api={{ crosspost: vi.fn(async () => { throw new Error('처리 중 문제가 생겼어요'); }) }} onChanged={bad} />);
    fireEvent.click(within(screen.getByTestId('sf-xp-row-ig-youtube-link:sseol')).getByRole('button', { name: '완료로 표시' }));
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '완료로 표시' })); });
    expect(bad).not.toHaveBeenCalled();
  });

  it('a decision has one button per option, shows the kept choice, and sends the chosen one', async () => {
    const api = fakeApi();
    render(<ShortsFactoryHome sf={SF} now={NOW} crosspostApi={api} />);
    const xfb = screen.getByTestId('sf-xp-card-x-fb-accounts');
    expect(within(xfb).getAllByRole('button').map((b) => b.textContent)).toEqual(['개설 진행 선택 기록', '보류 선택 기록']);
    expect(txt(xfb)).toContain('보류 중');
    expect(within(xfb).getByRole('button', { name: '보류 선택 기록' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(xfb).getByRole('button', { name: '개설 진행 선택 기록' }));
    const dlg = screen.getByRole('alertdialog');
    expect(txt(dlg)).toContain('계정을 대신 만들지는 않아요');
    await act(async () => { fireEvent.click(within(dlg).getByRole('button', { name: '이대로 정하기' })); });
    expect(api.crosspost).toHaveBeenCalledWith({ id: 'x-fb-accounts', op: 'decide', choice: '개설 진행' });
    await waitFor(() => expect(txt(screen.getByTestId('sf-xp-card-x-fb-accounts'))).toContain('‘개설 진행’(으)로 기록됨'));
  });

  it('shows the server\'s Korean refusal in the dialog and keeps it open', async () => {
    const api = { crosspost: vi.fn(async () => { throw new Error('아직 잠금 중이에요 · 잠금이 풀린 뒤 다시 시도해 주세요'); }) };
    render(<ShortsFactoryHome sf={SF} now={NOW} crosspostApi={api} />);
    fireEvent.click(within(screen.getByTestId('sf-xp-row-tiktok-name-save:yeoksa-banjeon')).getByRole('button', { name: '재시도 요청' }));
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '대기열에 넣기' })); });
    expect(txt(screen.getByRole('alert'))).toContain('아직 잠금 중');
  });

  it('주소 복사 copies the YouTube URL and says 복사됨', async () => {
    render(<ShortsFactoryHome sf={SF} now={NOW} crosspostApi={fakeApi()} />);
    await act(async () => { fireEvent.click(within(screen.getByTestId('sf-xp-row-ig-youtube-link:gunggeum-1min')).getByRole('button', { name: /유튜브 주소 복사/ })); });
    expect(copied).toEqual(['https://www.youtube.com/@gunggeum_1min']);
    expect(screen.getByRole('status').textContent).toBe('복사됨');
  });

  it('without hub controls the buttons are off and say why', () => {
    render(<ShortsFactoryHome sf={SF} now={NOW} crosspostApi={null} />);
    expect(txt(screen.getByTestId('sf-crosspost'))).toContain('허브 제어가 연결된 화면');
    expect((within(screen.getByTestId('sf-xp-row-ig-youtube-link:sseol')).getByRole('button', { name: '완료로 표시' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('helpers: steps, handles, remaining time', () => {
    expect(howSteps('휴대폰으로 YouTube Studio 로그인 > 설정 > https://www.youtube.com/@archi.ddeudeo 맞춤 썸네일 확인')).toEqual(['휴대폰으로 YouTube Studio 로그인', '설정', '맞춤 썸네일 확인']);
    expect(urlLabel('https://www.youtube.com/@yeoksa.banjeon')).toBe('@yeoksa.banjeon');
    expect([remaining(30_000), remaining(12 * 60_000), remaining(3 * 3_600_000 + 5 * 60_000), remaining(26 * 3_600_000)]).toEqual(['1분 미만', '12분', '3시간 5분', '1일 2시간']);
  });
});

describe('CtlApi.crosspost', () => {
  it('posts with the CSRF value and x-msg-confirm, and sends a choice only for decide', async () => {
    const sent: { url: string; init?: RequestInit }[] = [];
    const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      sent.push({ url: String(url), init });
      if (String(url).endsWith('/state')) return new Response(JSON.stringify({ csrf: 'c5rf', approvals: { pending: [], decided: [] }, engines: [], modes: {} }));
      return new Response(JSON.stringify({ ok: true, id: 'x', op: 'done', result: 'ok' }));
    }) as unknown as typeof fetch;
    const api = createCtlApi(fetchFn);
    await api.crosspost({ id: 'ig-youtube-link:sseol', op: 'done', choice: 'ignored' });
    await api.crosspost({ id: 'x-fb-accounts', op: 'decide', choice: '보류' });
    const posts = sent.filter((s) => s.init?.method === 'POST');
    expect(posts.map((p) => p.url)).toEqual(['/api/hub/ctl/shorts/crosspost', '/api/hub/ctl/shorts/crosspost']);
    expect(posts.map((p) => JSON.parse(String(p.init!.body)))).toEqual([{ id: 'ig-youtube-link:sseol', op: 'done' }, { id: 'x-fb-accounts', op: 'decide', choice: '보류' }]);
    expect(posts[0]!.init!.headers).toMatchObject({ 'x-msg-csrf': 'c5rf', 'x-msg-confirm': 'yes', 'content-type': 'application/json' });
  });
});
