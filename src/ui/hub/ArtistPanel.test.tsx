// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ArtistResponse, ArtistRound } from '../../shared/artist-types';
import { TabTopProvider } from './controls/TabNext';
import { CtlProvider } from './controls/context';
import type { CtlApi } from './controls/api';
import { filledLabels, tabView } from './__fixtures__/onePrimary';
import { ArtistPage, artistFacts, chapters, decisionLine, normalizeResponse, roundLabel, trackRows, whenText } from './ArtistPanel';

afterEach(cleanup);

const round = (over: Partial<ArtistRound> = {}): ArtistRound => ({
  id: 'round1', title: 'Suno 작곡 1라운드', startedAt: '2026-11-10T16:39:00+09:00', updatedAt: '2026-11-10T16:46:00+09:00', stage: 'concept',
  references: [{ artist: '머무르', track: '꿈꾸던 어른이 되었나요?', url: 'https://www.khan.co.kr/article/1', notes: '록 발라드' }],
  concepts: [{ name: '남겨진 사람', summary: '골목에 남은 사람', chosen: false }, { name: '식은 밥을 데우며', summary: '어른의 밤', chosen: false }],
  prompts: [{ concept: '남겨진 사람', stylePrompt: 'Midtempo Korean traditional-fusion hip-hop', lyricsDoc: 'lyrics-a.md' }],
  tracks: [], metrics: [], lessons: [],
  docs: [{ name: 'round1.md', title: '1라운드 정리', markdown: '# 1라운드 정리\n\n본문 [기사](https://example.com) <script>x</script>' }, { name: 'lyrics-a.md', title: '남겨진 사람', markdown: '# 남겨진 사람\n\n[Verse]\n골목 끝에 등잔만 남고' }],
  skipped: 0, ...over,
});
const response = (over: Partial<ArtistResponse> = {}): ArtistResponse => ({
  rounds: [{ id: 'round1', title: 'Suno 작곡 1라운드' }], round: round(), roundState: 'ok',
  playbook: { state: 'ok', markdown: '# 플레이북\n\n## 1. 핵심 교훈 요약\n\n## 2. Suno 프롬프트 플레이북\n' }, pipeline: { state: 'missing', docs: [] }, updatedAt: null, ...over,
});
/** The hub always gives the page its tab context (HubView); the conclusion and numbers live in TabTop. */
const inTab = (api: Parameters<typeof ArtistPage>[0]['api']) => render(<TabTopProvider value={{ mode: 'artist', now: Date.now() }}><ArtistPage api={api} /></TabTopProvider>);
const page = async (r: ArtistResponse = response()) => { inTab({ get: async () => r }); return screen.findByTestId('artist-stages'); };

describe('artist helpers', () => {
  it('names rounds by number and never shows an id that is not one', () => {
    expect([roundLabel('round1'), roundLabel('round12'), roundLabel('pilot')]).toEqual(['1라운드', '12라운드', '이번 라운드']);
  });
  it('asks for a concept only while none is chosen', () => {
    expect(decisionLine(round())).toMatch(/^컨셉 2안 중 하나를 골라/);
    expect(decisionLine(round({ concepts: [{ name: 'a', summary: null, chosen: true }] }))).toBeNull();
    expect(decisionLine(round({ stage: 'generate' }))).toBeNull();
  });
  it('puts a metric with no track on its own row', () => {
    const rows = trackRows([{ title: 'A', status: '생성됨', sunoUrl: null, publishedUrl: null }], [{ title: 'A', plays: 1, likes: null, comments: null, asOf: null }, { title: 'B', plays: 2, likes: null, comments: null, asOf: null }]);
    expect(rows.map((r) => [r.title, r.metric?.plays ?? null, r.track !== null])).toEqual([['A', 1, true], ['B', 2, false]]);
  });
  it('lists the playbook chapters without their numbers', () => {
    expect(chapters('# T\n## 1. 핵심 교훈 요약\n### 1.1 x\n## 2. 플레이북\n')).toEqual(['핵심 교훈 요약', '플레이북']);
  });
  it('shows KST', () => { expect(whenText('2026-11-10T07:46:00Z')).toBe('2026.11.10 16:46'); });
  it('fills a half-written response instead of failing', () => {
    const r = normalizeResponse({ round: { id: 'round1', stage: 'weird', concepts: 'x' } });
    expect(r.round).toMatchObject({ stage: null, concepts: [], tracks: [], docs: [] });
    expect(r.playbook).toEqual({ state: 'missing', markdown: null });
    expect(r.pipeline).toEqual({ state: 'missing', docs: [] });
    expect(() => normalizeResponse(null)).toThrow();
  });
});

describe('ArtistPage', () => {
  it('leads with the stage and the decision, then the six steps with 컨셉 in progress', async () => {
    const steps = await page();
    expect(screen.getByTestId('tab-say').textContent).toBe('1라운드, 컨셉을 고르는 중이에요');
    // the decision sits right under the headline
    expect(screen.getByTestId('tab-say').nextElementSibling).toBe(screen.getByTestId('tab-decide'));
    expect(screen.getByTestId('tab-nums').textContent).toBe('단계2/6컨셉2안참고 곡1곡');
    // every section is a folded row; the old big title is gone
    expect((screen.getByTestId('artist-stages-fold') as HTMLDetailsElement).open).toBe(false);
    expect(document.querySelector('.ar-voice, .ar-sec-head h2')).toBeNull();
    const items = within(steps).getAllByRole('listitem');
    expect(items.map((li) => li.dataset.state)).toEqual(['done', 'now', 'next', 'next', 'next', 'next']);
    expect(items[1]!.getAttribute('aria-current')).toBe('step');
  });

  it('hides tracks and lessons that do not exist yet (no empty 미수집 boxes)', async () => {
    await page();
    for (const id of ['artist-tracks', 'artist-lessons', 'artist-tracks-fold', 'artist-lessons-fold']) expect(screen.queryByTestId(id)).toBeNull();
    await page(response({ round: round({ tracks: [{ title: '남겨진 사람', status: 'generated', sunoUrl: null, publishedUrl: null }], lessons: ['훅은 짧게'] }) }));
    expect(screen.getAllByTestId('artist-tracks-fold').at(-1)!.textContent).toContain('1곡');
    expect(screen.getAllByTestId('artist-lessons-fold').at(-1)!.textContent).toContain('배운 점');
  });
  it('the 만든 곡 number is the track table\'s row count', () => {
    const r = round({ tracks: [{ title: 'a', status: 'generated', sunoUrl: null, publishedUrl: null }], metrics: [{ title: 'b', plays: 3, likes: null, comments: null, asOf: null }] });
    const f = artistFacts(response({ round: r }), null);
    expect(f.nums!.find((n) => n.label === '만든 곡')!.value).toBe(`${trackRows(r.tracks, r.metrics).length}곡`);
  });

  it('puts each prompt and its lyrics under its concept, and does not list the lyrics again with the documents', async () => {
    await page();
    const concepts = screen.getByTestId('artist-concepts');
    expect(concepts.textContent).toContain('Midtempo Korean traditional-fusion hip-hop');
    expect(concepts.textContent).toContain('골목 끝에 등잔만 남고');
    // the second concept has no prompt yet
    expect(within(concepts).getAllByRole('listitem')[1]!.textContent).toContain('미수집');
    const docs = screen.getByTestId('artist-docs');
    expect(docs.textContent).toContain('1라운드 정리');
    expect(docs.textContent).not.toContain('골목 끝에');
    expect(within(docs).queryAllByRole('tab')).toHaveLength(0);
  });

  it('renders markdown without raw HTML, and links open outside', async () => {
    await page();
    const doc = screen.getByTestId('artist-doc-reader');
    expect(doc.querySelector('script')).toBeNull();
    const link = within(doc).getByRole('link', { name: '기사' });
    expect(link.getAttribute('target')).toBe('_blank');
    expect(screen.getByTestId('artist-playbook').textContent).toContain('핵심 교훈 요약, Suno 프롬프트 플레이북');
  });

  it('is read-only: the only buttons reload or unfold, and no developer words reach the page', async () => {
    const long = '# 긴 문서\n\n' + '문단입니다. '.repeat(600);
    await page(response({ playbook: { state: 'ok', markdown: long } }));
    const labels = screen.getAllByRole('button').map((b) => b.textContent);
    expect(labels.every((l) => ['다시 불러오기', '끝까지 읽기', '접기'].includes(l ?? ''))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '끝까지 읽기' }));
    expect(screen.getByRole('button', { name: '접기' }).getAttribute('aria-expanded')).toBe('true');
    const text = document.body.textContent ?? '';
    for (const word of ['round1', 'round.json', '.md', '~/', '/api/', 'lyrics_file', 'style_prompt', 'undefined', 'null']) expect(text).not.toContain(word);
  });

  it('shows pipeline docs by their titles, hides the section when the folder is missing, and does not print a file path', async () => {
    const docs = [
      { name: 'README.md', title: 'Suno AI 아티스트 재귀 개선 파이프라인', markdown: '# Suno AI 아티스트 재귀 개선 파이프라인\n\n이 문서의 위치: `pipeline/README.md`. 운영 절차만 다룬다.\n' },
      { name: 'scoring.md', title: '테이크 선별 루브릭', markdown: '# 테이크 선별 루브릭\n\n점수는 사람 귀로 매긴다.\n' },
    ];
    await page(response({ pipeline: { state: 'ok', docs } }));
    fireEvent.click(screen.getByTestId('artist-pipeline-fold'));
    const box = screen.getByTestId('artist-pipeline');
    expect(box.textContent).toContain('Suno AI 아티스트 재귀 개선 파이프라인');
    expect(box.textContent).toContain('테이크 선별 루브릭');
    expect(box.textContent).not.toMatch(/README\.md/);
    expect(box.textContent).not.toMatch(/pipeline\//);
    cleanup();
    await page(response({ pipeline: { state: 'missing', docs: [] } }));
    expect(screen.queryByTestId('artist-pipeline-fold')).toBeNull();
  });

  it('says so when there is no round yet, and still shows the playbook', async () => {
    inTab({ get: async () => response({ rounds: [], round: null, roundState: 'missing' }) });
    expect((await screen.findByTestId('tab-say')).textContent).toBe('아직 시작한 라운드가 없어요.');
    expect(screen.getByTestId('artist-playbook')).toBeTruthy();
  });

  it('says what failed when the first load fails', async () => {
    inTab({ get: async () => { throw new Error('서버가 응답하지 않았어요 (500).'); } });
    expect((await screen.findByTestId('tab-say')).textContent).toMatch(/서버가 응답하지 않았어요/);
  });
});

describe('ArtistPage · 채운 버튼 하나 (재채점 P0-2)', () => {
  it('추천 3장이 와도 고정 카드의 「실행」 하나만 채운다', async () => {
    const api = { tab: async () => tabView('artist'), tabAct: async () => ({ say: '' }), tabRun: async () => ({ say: '' }) } as unknown as CtlApi;
    const { container } = render(<CtlProvider value={{ feed: { api, state: null, runs: [], error: null, refresh: () => {} }, compose: () => {} }}><TabTopProvider value={{ mode: 'artist', now: Date.now() }}><ArtistPage api={{ get: async () => response() }} /></TabTopProvider></CtlProvider>);
    await screen.findByTestId('artist-stages');
    await screen.findByTestId('next-pinned');
    expect(filledLabels(container)).toEqual(['실행']);
  });
});
