// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CHANNELS, CROSSPOST, FACTORY, FACTORY_FAILED, HISTORY, NOW, PROBES_OK, STATUS, TREND_FAILED, TREND_OK } from '../../server/hub/__fixtures__/shorts';
import { buildShortsView } from '../../server/hub/shorts';
import { createCtlApi } from './controls/api';
import { FactoryBlockers } from './FactoryBlockers';
import { ShortsFactoryHome } from './ShortsFactoryHome';

vi.mock('../clipboard', () => ({ copyText: async () => true }));

const j = (v: unknown) => JSON.stringify(v);
const sfOf = (extra: Record<string, unknown>) => buildShortsView({ status: j({ ...STATUS, crosspost_todo: CROSSPOST, ...extra }), channels: j(CHANNELS), history: HISTORY, probes: PROBES_OK, probeNote: null }, NOW);
const SF = sfOf({ factory_blockers: FACTORY, trend_refs: TREND_FAILED });
const txt = (el: Element | null): string => el?.textContent ?? '';
type Body = { id: string; op: 'done' | 'retry' | 'decide'; choice?: string };
const fakeApi = (extra: Record<string, unknown> = {}) => ({ factory: vi.fn(async (b: Body) => ({ ok: true as const, id: b.id, op: b.op, result: 'ok' as const, ...extra })) });

afterEach(cleanup);

describe('공장 막힌 작업', () => {
  it('sits above the crosspost panel: owner groups first, with the views plan folded afterwards with recounted badges', () => {
    render(<ShortsFactoryHome sf={SF} now={NOW} factoryApi={fakeApi()} crosspostApi={null} />);
    const fb = screen.getByTestId('sf-factory');
    const xp = screen.getByTestId('sf-crosspost');
    expect(fb.compareDocumentPosition(xp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const vp = within(fb).getByTestId('sf-views-plan');
    expect(within(fb).getByTestId('sf-fb-group-bot').compareDocumentPosition(vp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(['bot', 'owner', 'decision'].map((g) => txt(screen.getByTestId(`sf-fb-tally-${g}`)))).toEqual(['봇이 처리 중 보기3', '오너가 할 일 보기3', '결정 대기 보기3']);
    // no raw JSON, paths, ids-as-text or English codes
    expect(txt(fb)).not.toMatch(/Traceback|\/home\/|\{"|factory_blockers|mystery-test-render|ytdlp/);
  });

  it('views plan: the headline and exactly five changes, 적용 / 대기', () => {
    render(<FactoryBlockers fb={SF.factoryBlockers!} now={NOW} api={null} />);
    const vp = screen.getByTestId('sf-views-plan');
    expect(txt(vp)).toContain('신규 채널의 작은 공개 조회 표본·반전 소재와 롱폼 연결 강화');
    expect(txt(vp)).toContain('적용 4 · 대기 1');
    expect(txt(vp)).toContain('공개 영상 50편 · 조회 합계 48,082 · 최고 1,600');
    const rows = within(vp).getAllByRole('listitem');
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.querySelector('.sf-vp-state')?.textContent)).toEqual(['적용', '적용', '적용', '적용', '대기']);
    expect(txt(vp)).not.toContain('여섯 번째');
  });

  it('a pointer item links to the crosspost panel without copying its rows; blocked items say what they wait on', () => {
    render(<FactoryBlockers fb={SF.factoryBlockers!} now={NOW} api={fakeApi()} />);
    const ptr = screen.getByTestId('sf-fb-ptr-crosspost-setup');
    expect(ptr.getAttribute('href')).toBe('#sf-xp-owner');
    expect(screen.getByTestId('sf-fb-card-crosspost-setup').querySelectorAll('[data-testid^="sf-xp-row-"]')).toHaveLength(0);
    const split = screen.getByTestId('sf-fb-row-mystery-cron-split');
    expect(txt(split)).toContain('먼저 끝나야 할 일미스터리 시험편과 장면표 검토');
    expect(txt(split)).toContain('기다리는 조건시험편 오너 검토 완료');
    // review not ready: 완료 is off with the reason; the unknown blocker ids are not printed
    const review = screen.getByTestId('sf-fb-row-mystery-test-review');
    expect((within(review).getByRole('button', { name: /완료/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(txt(review)).toContain('시험편 영상과 장면표가 준비되면 완료할 수 있어요');
    expect(txt(review)).toContain('미스터리 시험편 패키지 완성 외 2건');
  });

  it('재시도 요청 asks first, says it only queues (no render/upload), then marks the row and refreshes', async () => {
    const api = fakeApi({ counts: { bot: 2, owner: 3, decision: 3, total: 8 } });
    const onRefresh = vi.fn();
    render(<ShortsFactoryHome sf={SF} now={NOW} factoryApi={api} crosspostApi={null} onRefresh={onRefresh} />);
    const row = screen.getByTestId('sf-fb-row-mystery-test-package');
    fireEvent.click(within(row).getByRole('button', { name: '재시도 요청' }));
    const dlg = screen.getByRole('alertdialog');
    expect(txt(dlg)).toContain('요청만 대기열에 넣어요. 자동 렌더·업로드는 하지 않아요.');
    expect(api.factory).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(dlg).getByRole('button', { name: '요청 넣기' })); });
    expect(api.factory).toHaveBeenCalledWith({ id: 'mystery-test-package', op: 'retry' });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(txt(screen.getByTestId('sf-fb-row-mystery-test-package'))).toContain('재시도 요청을 대기열에 넣었어요'));
    expect(txt(screen.getByTestId('sf-fb-tally-bot'))).toBe('봇이 처리 중 보기2'); // answered counts at once
  });

  it('완료 says it is a mark only; a decision records the choice only', async () => {
    const api = fakeApi();
    render(<FactoryBlockers fb={SF.factoryBlockers!} now={NOW} api={api} />);
    fireEvent.click(within(screen.getByTestId('sf-fb-row-unpushed-commits')).getByRole('button', { name: '완료로 표시' }));
    expect(txt(screen.getByRole('alertdialog'))).toContain('완료 표시만 기록해요. 실제 반영이나 연결을 대신 실행하지 않아요');
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '완료로 표시' })); });
    expect(api.factory).toHaveBeenLastCalledWith({ id: 'unpushed-commits', op: 'done' });
    fireEvent.click(within(screen.getByTestId('sf-fb-row-paid-gen')).getByRole('button', { name: '진행 선택 기록' }));
    expect(txt(screen.getByRole('alertdialog'))).toContain('선택만 기록해요');
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '선택 기록' })); });
    expect(api.factory).toHaveBeenLastCalledWith({ id: 'paid-gen', op: 'decide', choice: '진행' });
    await waitFor(() => expect(txt(screen.getByTestId('sf-fb-row-paid-gen'))).toContain('‘진행’(으)로 기록됨'));
  });

  it('a refused action keeps the dialog open with the Korean reason', async () => {
    const api = { factory: vi.fn(async () => { throw new Error('아직 전제 조건이 갖춰지지 않았어요'); }) };
    const onRefresh = vi.fn();
    render(<FactoryBlockers fb={SF.factoryBlockers!} now={NOW} api={api} onChanged={onRefresh} />);
    fireEvent.click(within(screen.getByTestId('sf-fb-row-unpushed-commits')).getByRole('button', { name: '완료로 표시' }));
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '완료로 표시' })); });
    expect(txt(screen.getByRole('alertdialog'))).toContain('전제 조건');
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('without hub controls every button is drawn but off', () => {
    render(<FactoryBlockers fb={SF.factoryBlockers!} now={NOW} api={null} />);
    const buttons = within(screen.getByTestId('sf-factory')).getAllByRole('button');
    expect(buttons.length).toBeGreaterThan(5);
    expect(buttons.every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
  });

  it('counts:null shows a plain Korean error — no tally, no 0건 — while the views plan can still show', () => {
    render(<ShortsFactoryHome sf={sfOf({ factory_blockers: { ...FACTORY_FAILED, views_plan: FACTORY.views_plan } })} now={NOW} factoryApi={fakeApi()} crosspostApi={null} />);
    const fb = screen.getByTestId('sf-factory');
    expect(txt(screen.getByTestId('sf-fb-error'))).toContain('막힌 작업을 불러오지 못했어요');
    expect(within(fb).queryByTestId('sf-fb-tally-bot')).toBeNull();
    expect(txt(fb)).not.toMatch(/0건|unavailable/);
    expect(within(fb).getByTestId('sf-views-plan')).toBeTruthy();
    cleanup();
    render(<ShortsFactoryHome sf={sfOf({ factory_blockers: 'broken' })} now={NOW} factoryApi={fakeApi()} crosspostApi={null} />);
    expect(txt(screen.getByTestId('sf-fb-error'))).toContain('막힌 작업을 불러오지 못했어요');
  });

  it('no factory_blockers key: no panel at all; crosspost stays', () => {
    render(<ShortsFactoryHome sf={sfOf({})} now={NOW} factoryApi={fakeApi()} crosspostApi={null} />);
    expect(screen.queryByTestId('sf-factory')).toBeNull();
    expect(screen.getByTestId('sf-crosspost')).toBeTruthy();
  });

  it('createCtlApi posts to shorts/factory with only id/op(/choice)', async () => {
    const seen: { url: string; body: unknown }[] = [];
    const fetchFn = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).endsWith('/state')) return new Response(j({ csrf: 'c', home: '/h', lockedLabel: '', lockedModes: [], approvals: { pending: [], decided: [] }, engines: [], suggested: 'claude', modes: {}, bots: [] }), { status: 200 });
      seen.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response(j({ ok: true, id: 'paid-gen', op: 'decide', result: 'ok' }), { status: 200 });
    });
    const api = createCtlApi(fetchFn as unknown as typeof fetch);
    await api.factory({ id: 'paid-gen', op: 'decide', choice: '보류' });
    await api.factory({ id: 'unpushed-commits', op: 'done', choice: 'x' });
    expect(seen).toEqual([
      { url: '/api/hub/ctl/shorts/factory', body: { id: 'paid-gen', op: 'decide', choice: '보류' } },
      { url: '/api/hub/ctl/shorts/factory', body: { id: 'unpushed-commits', op: 'done' } },
    ]);
  });
});

describe('참고 트렌드', () => {
  it('a failed collection says 수집 실패 with a plain reason — never 0개', () => {
    render(<ShortsFactoryHome sf={SF} now={NOW} factoryApi={null} crosspostApi={null} />);
    const tr = screen.getByTestId('sf-trend-refs');
    expect(txt(screen.getByTestId('sf-tr-fail'))).toContain('수집 실패');
    expect(txt(tr)).toContain('공개 영상 정보를 가져오지 못했어요');
    expect(txt(tr)).not.toMatch(/0개|ytdlp/);
  });
  it('eligible refs show as reference titles only; no copy / use-as-script button', () => {
    render(<ShortsFactoryHome sf={sfOf({ factory_blockers: FACTORY, trend_refs: TREND_OK })} now={NOW} factoryApi={null} crosspostApi={null} />);
    const tr = screen.getByTestId('sf-trend-refs');
    expect(txt(tr)).toContain('고양이가 상자를 좋아하는 진짜 이유');
    expect(txt(tr)).not.toContain('키보드');
    expect(within(tr).queryAllByRole('button')).toHaveLength(0);
    expect(txt(tr)).toContain('참고용');
  });
});

describe('video audit owner priority', () => {
  it('ends the page with the owner queue (items, then decisions) after the channel progress and folds the plan', () => {
    render(<ShortsFactoryHome sf={SF} now={NOW} factoryApi={fakeApi()} crosspostApi={null} />);
    const queue = screen.getByTestId('sf-owner-queue');
    expect(queue.tagName).toBe('DETAILS');
    expect(txt(queue)).toMatch(/확인할 일 \d+/);
    expect(within(queue).getByTestId('sf-owner-items').children.length).toBeGreaterThan(0);
    expect(within(queue).getByTestId('sf-owner-decisions')).toBeTruthy();
    expect(queue.compareDocumentPosition(screen.getByTestId('sf-ypp')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(screen.getByTestId('sf-views-plan').closest('details')?.open).toBe(false);
  });
  it('moves an answered decision out of pending work into the recorded fold', async () => {
    const api = fakeApi();
    render(<ShortsFactoryHome sf={SF} now={NOW} factoryApi={api} />);
    fireEvent.click(within(screen.getByTestId('sf-fb-row-paid-gen')).getByRole('button', { name: '진행 선택 기록' }));
    expect(api.factory).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '선택 기록' })); });
    const recorded = screen.getByTestId('sf-fb-row-paid-gen');
    expect(recorded.closest<HTMLDetailsElement>('details.sf-recorded')?.open).toBe(false);
    expect(txt(screen.getByTestId('sf-fb-tally-decision'))).toBe('결정 대기 보기2');
    expect(within(screen.getByTestId('sf-fb-group-decision')).queryByTestId('sf-fb-row-paid-gen')).toBeNull();
  });
});
