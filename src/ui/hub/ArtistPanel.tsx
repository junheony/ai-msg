import '@fontsource-variable/hahmlet/wght.css';
import { TabTop } from './controls/TabNext';
import { Fold, type TabFocusFacts } from './controls/TabFocus';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ARTIST_STAGES, type ArtistConcept, type ArtistDoc, type ArtistMetric, type ArtistPrompt, type ArtistReference,
  type ArtistResponse, type ArtistRound, type ArtistStage, type ArtistTrack,
} from '../../shared/artist-types';
import { ExternalIcon, HubIcon, ReloadIcon } from './HubIcons';
import { loadErrorText } from './plain';
import { ownerText } from '../../shared/devtext';
import './artist.css';

export interface ArtistApi { get(round?: string | null): Promise<ArtistResponse> }

const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? v as T[] : []);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const ROUND_KEYS = ['references', 'concepts', 'prompts', 'tracks', 'metrics', 'lessons', 'docs'] as const;

/** The page never trusts the shape: a server from another build, or a half-written field, still renders, with gaps as 미수집. */
export function normalizeResponse(body: unknown): ArtistResponse {
  if (typeof body !== 'object' || body === null) throw new Error('서버 응답을 읽지 못했어요. 잠시 뒤 다시 불러와 보세요.');
  const b = body as Partial<ArtistResponse>;
  const r = b.round && typeof b.round === 'object' ? b.round : null;
  const round: ArtistRound | null = r === null ? null : {
    ...r,
    ...Object.fromEntries(ROUND_KEYS.map((k) => [k, arr(r[k])])),
    stage: (ARTIST_STAGES as readonly string[]).includes(r.stage as string) ? r.stage : null,
    skipped: typeof r.skipped === 'number' ? r.skipped : 0,
  } as ArtistRound;
  return {
    rounds: arr<ArtistResponse['rounds'][number]>(b.rounds).filter((x) => x && typeof x.id === 'string'),
    round,
    roundState: b.roundState ?? (round ? 'ok' : 'missing'),
    playbook: { state: b.playbook?.state ?? 'missing', markdown: strOrNull(b.playbook?.markdown) },
    pipeline: {
      state: b.pipeline?.state ?? 'missing',
      docs: arr<ArtistResponse['pipeline']['docs'][number]>(b.pipeline?.docs).filter((d) => d && typeof d.title === 'string' && typeof d.markdown === 'string'),
    },
    updatedAt: strOrNull(b.updatedAt),
  };
}

export const liveArtistApi: ArtistApi = {
  async get(round) {
    const q = round ? `?round=${encodeURIComponent(round)}` : '';
    const response = await fetch(`/api/hub/artist${q}`, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(7_000), headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`서버가 응답하지 않았어요 (${response.status}). 잠시 뒤 다시 불러와 보세요.`);
    return normalizeResponse(await response.json());
  },
};

const REFRESH_MS = 60_000;
const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' } as const;
const NIL = '미수집';

/** The six steps of one round, in the owner's words. */
export const STAGE_LABEL: Record<ArtistStage, string> = {
  reference: '레퍼런스 분석', concept: '컨셉 선정', prompt: '프롬프트·가사', generate: 'Suno 생성', measure: '반응 측정', learn: '학습',
};
const STAGE_NOW: Record<ArtistStage, string> = {
  reference: '레퍼런스를 분석하고 있어요', concept: '컨셉을 고르는 중이에요', prompt: '프롬프트와 가사를 다듬고 있어요',
  generate: 'Suno로 트랙을 만들고 있어요', measure: '공개한 트랙의 반응을 모으고 있어요', learn: '다음 라운드에 넘길 교훈을 정리하고 있어요',
};

/** "round3" reads as 3라운드; any other id is the bot's own and stays off the page. */
export function roundLabel(id: string): string {
  const n = /(\d+)\s*$/.exec(id);
  return n ? `${Number(n[1])}라운드` : '이번 라운드';
}

const parts = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** KST; a date written without a time stays a date. */
export function whenText(value: string): string {
  const t = Date.parse(value);
  if (Number.isNaN(t)) return value;
  const p = Object.fromEntries(parts.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return value.includes('T') ? `${p.year}.${p.month}.${p.day} ${p.hour}:${p.minute}` : `${p.year}.${p.month}.${p.day}`;
}
const numText = (n: number | null): ReactNode => (n === null ? <Nil /> : n.toLocaleString('ko-KR'));

function Nil({ children = NIL }: { children?: ReactNode }) {
  return <span className="ar-nil">{children}</span>;
}

/** What the owner has to decide, if anything; shown right under the headline. */
export function decisionLine(round: ArtistRound): string | null {
  if (round.stage !== 'concept') return null;
  const named = round.concepts.filter((c) => c.name !== null);
  if (named.length === 0 || round.concepts.some((c) => c.chosen)) return null;
  return `컨셉 ${named.length}안 중 하나를 골라 아티스트 봇에게 알려 주세요. 고른 안의 프롬프트와 가사로 다음 단계가 이어져요.`;
}

/* ───────── markdown ───────── */

const MD_COMPONENTS: Components = {
  a: ({ href, children }) => (href && /^https?:/i.test(href) ? <a href={href} {...NEW_TAB}>{children}</a> : <span>{children}</span>),
  table: ({ children }) => <div className="ar-md-scroll"><table>{children}</table></div>,
  img: () => null,
};
type MdNode = { type: string; value?: string; url?: string; children?: MdNode[] };
/**
 * 개발자 글자 (2026-11-15): the documents are read by the owner — file names, paths, ids and raw URLs in the text are said
 * or taken out (ownerText), inline code becomes plain text, and a link written as its own URL reads as the site's name.
 */
function remarkOwnerText() {
  const walk = (n: MdNode): void => {
    if (!n.children) return;
    // neighbouring text and inline code read as one sentence: "`metrics` 에 `as_of` 와 함께" said piece by piece kept
    // the particles of the names it took out ("성과 기록 에 와 함께", P0-6)
    n.children = n.children.reduce<MdNode[]>((acc, c) => {
      const last = acc[acc.length - 1];
      if ((c.type === 'text' || c.type === 'inlineCode') && last && (last.type === 'text' || last.type === 'inlineCode')) {
        acc[acc.length - 1] = { type: 'text', value: (last.value ?? '') + (c.value ?? '') };
      } else acc.push(c.type === 'inlineCode' ? { type: 'text', value: c.value ?? '' } : c);
      return acc;
    }, []);
    n.children = n.children.flatMap((c): MdNode[] => {
      if (c.type === 'link' && c.children?.length === 1 && c.children[0]!.type === 'text' && /^(?:https?:\/\/|www\.)/i.test(c.children[0]!.value ?? '')) {
        let host = '링크';
        try { host = new URL(c.url ?? '').hostname.replace(/^www\./, '') || host; } catch { /* keep 링크 */ }
        return [{ ...c, children: [{ type: 'text', value: host }] }];
      }
      if (c.type === 'text' || c.type === 'inlineCode') {
        const v = ownerText(c.value ?? '');
        return v.trim() ? [{ type: 'text', value: /^\s/.test(c.value ?? '') && !/^\s/.test(v) ? ` ${v}` : v + (/\s$/.test(c.value ?? '') && !/\s$/.test(v) ? ' ' : '') }] : [];
      }
      walk(c);
      return [c];
    });
  };
  return (tree: MdNode) => walk(tree);
}
const REMARK = [remarkGfm, remarkOwnerText];
/** The bot's markdown, without raw HTML or images; links open outside. `dropTitle` hides a first heading the page already shows. */
export function Markdown({ text, dropTitle = false }: { text: string; dropTitle?: boolean }) {
  const body = dropTitle ? text.replace(/^\s*#\s+[^\n]*\n/, '') : text;
  return <div className="ar-md"><ReactMarkdown remarkPlugins={REMARK} components={MD_COMPONENTS} skipHtml>{body}</ReactMarkdown></div>;
}

/** A long document stays a page tall until asked; the toggle only changes what is shown. */
function Reader({ title, text, testId }: { title: ReactNode; text: string; testId?: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 2_400;
  return (
    <article className="ar-reader" data-open={open || !long || undefined} data-testid={testId}>
      {title}
      <div className="ar-reader-body"><Markdown text={text} dropTitle /></div>
      {long && <button type="button" className="ar-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? '접기' : '끝까지 읽기'}</button>}
    </article>
  );
}

/* ───────── the round ───────── */

function StageTrack({ stage }: { stage: ArtistStage | null }) {
  const at = stage === null ? -1 : ARTIST_STAGES.indexOf(stage);
  return (
    <ol className="ar-track" aria-label="라운드 진행 단계" data-testid="artist-stages">
      {ARTIST_STAGES.map((s, i) => {
        const state = i < at ? 'done' : i === at ? 'now' : 'next';
        return (
          <li key={s} className="ar-step" data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
            <span className="ar-step-n" aria-hidden="true">{i + 1}</span>
            <span className="ar-step-name">{STAGE_LABEL[s]}</span>
            <span className="ar-step-state">{state === 'done' ? '완료' : state === 'now' ? '진행 중' : '대기'}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Section({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    // the fold row above already says the title; the section keeps it for screen readers only
    <section className="ar-sec" aria-label={title} data-testid={`artist-${id}`}>
      {aside && <header className="ar-sec-head">{aside}</header>}
      {children}
    </section>
  );
}

const keyOf = (s: string | null): string => (s ?? '').replace(/\s+/g, '').toLowerCase();

function Concept({ concept, prompt, lyrics, index }: { concept: ArtistConcept; prompt: ArtistPrompt | null; lyrics: ArtistDoc | null; index: number }) {
  return (
    <li className="ar-concept" data-chosen={concept.chosen || undefined}>
      <div className="ar-concept-head">
        <span className="ar-concept-n">{index + 1}안</span>
        {concept.chosen && <span className="ar-chosen">선택됨</span>}
      </div>
      <h3 className="ar-concept-name">{concept.name ?? <Nil />}</h3>
      <p className="ar-concept-sum">{concept.summary ?? <Nil>요약 미수집</Nil>}</p>
      <details className="ar-fold">
        <summary>스타일 프롬프트</summary>
        {prompt?.stylePrompt ? <p className="ar-prompt" lang="en">{prompt.stylePrompt}</p> : <p className="ar-fold-empty"><Nil /></p>}
      </details>
      <details className="ar-fold">
        <summary>가사</summary>
        {lyrics ? <div className="ar-lyrics"><Markdown text={lyrics.markdown} dropTitle /></div> : <p className="ar-fold-empty"><Nil /></p>}
      </details>
    </li>
  );
}

function Concepts({ round }: { round: ArtistRound }) {
  const docOf = (name: string | null) => (name === null ? null : round.docs.find((d) => d.name === name) ?? null);
  const promptFor = (c: ArtistConcept) => round.prompts.find((p) => keyOf(p.concept) === keyOf(c.name)) ?? null;
  // a prompt written for a concept that is not on the list still belongs on the page
  const orphans = round.prompts.filter((p) => !round.concepts.some((c) => keyOf(c.name) === keyOf(p.concept)));
  const chosen = round.concepts.filter((c) => c.chosen).length;
  return (
    <Section id="concepts" title="컨셉과 프롬프트" aside={<span className="ar-aside">{round.concepts.length === 0 ? '' : chosen > 0 ? '선택 완료' : '아직 고르지 않음'}</span>}>
      {round.concepts.length === 0 && orphans.length === 0
        ? <p className="ar-empty"><Nil /> 컨셉 단계에 들어서면 후보가 여기에 올라와요.</p>
        : <ol className="ar-concepts">
          {round.concepts.map((c, i) => { const p = promptFor(c); return <Concept key={i} concept={c} prompt={p} lyrics={docOf(p?.lyricsDoc ?? null)} index={i} />; })}
          {orphans.map((p, i) => <Concept key={`o${i}`} concept={{ name: p.concept, summary: null, chosen: false }} prompt={p} lyrics={docOf(p.lyricsDoc)} index={round.concepts.length + i} />)}
        </ol>}
    </Section>
  );
}

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

function References({ refs }: { refs: ArtistReference[] }) {
  return (
    <Section id="references" title="레퍼런스 분석" aside={refs.length > 0 ? <span className="ar-aside">{refs.length}곡</span> : undefined}>
      {refs.length === 0
        ? <p className="ar-empty"><Nil /></p>
        : <ul className="ar-refs">
          {refs.map((r, i) => (
            <li key={i} className="ar-ref">
              <div className="ar-ref-who">
                <span className="ar-ref-artist">{r.artist ?? <Nil />}</span>
                <span className="ar-ref-track">{r.track ?? <Nil>곡명 미수집</Nil>}</span>
                {r.url !== null && <a className="ar-ref-link" href={r.url} {...NEW_TAB}>{hostOf(r.url) || '원문'}<ExternalIcon /></a>}
              </div>
              <p className="ar-ref-notes">{r.notes ?? <Nil>메모 미수집</Nil>}</p>
            </li>
          ))}
        </ul>}
    </Section>
  );
}

/** Tracks and their reactions in one table: a metric written for a title with no track still gets its row. */
export interface TrackRow { track: ArtistTrack | null; metric: ArtistMetric | null; title: string | null }
export function trackRows(tracks: ArtistTrack[], metrics: ArtistMetric[]): TrackRow[] {
  const rows: TrackRow[] = tracks.map((t) => ({ track: t, metric: metrics.find((m) => keyOf(m.title) === keyOf(t.title)) ?? null, title: t.title }));
  for (const m of metrics) if (!rows.some((r) => r.metric === m)) rows.push({ track: null, metric: m, title: m.title });
  return rows;
}

function Tracks({ tracks, metrics }: { tracks: ArtistTrack[]; metrics: ArtistMetric[] }) {
  const rows = trackRows(tracks, metrics);
  return (
    <Section id="tracks" title="Suno 트랙과 반응" aside={rows.length > 0 ? <span className="ar-aside">{rows.length}곡</span> : undefined}>
      <div className="ar-table-wrap">
        <table className="ar-table">
          <thead><tr><th scope="col">트랙</th><th scope="col">상태</th><th scope="col" className="n">재생</th><th scope="col" className="n">좋아요</th><th scope="col" className="n">댓글</th><th scope="col">집계 시각</th></tr></thead>
          <tbody>
            {rows.length === 0
              ? <tr className="ar-row-nil"><td data-label="트랙"><Nil>아직 만든 트랙 없음</Nil></td><td data-label="상태"><Nil /></td><td data-label="재생" className="n"><Nil /></td><td data-label="좋아요" className="n"><Nil /></td><td data-label="댓글" className="n"><Nil /></td><td data-label="집계 시각"><Nil /></td></tr>
              : rows.map((r, i) => (
                <tr key={i}>
                  <td data-label="트랙">
                    <span className="ar-track-title">{r.title ?? <Nil />}</span>
                    <span className="ar-track-links">
                      {r.track?.sunoUrl && <a href={r.track.sunoUrl} {...NEW_TAB}>Suno에서 듣기<ExternalIcon /></a>}
                      {r.track?.publishedUrl && <a href={r.track.publishedUrl} {...NEW_TAB}>공개 링크<ExternalIcon /></a>}
                    </span>
                  </td>
                  <td data-label="상태">{r.track?.status ?? <Nil />}</td>
                  <td data-label="재생" className="n">{numText(r.metric?.plays ?? null)}</td>
                  <td data-label="좋아요" className="n">{numText(r.metric?.likes ?? null)}</td>
                  <td data-label="댓글" className="n">{numText(r.metric?.comments ?? null)}</td>
                  <td data-label="집계 시각">{r.metric?.asOf ? <time dateTime={r.metric.asOf}>{whenText(r.metric.asOf)}</time> : <Nil />}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Lessons({ lessons }: { lessons: string[] }) {
  return (
    <Section id="lessons" title="다음 라운드에 넘길 교훈">
      {lessons.length === 0
        ? <p className="ar-empty"><Nil /> 반응을 모은 뒤 학습 단계에서 정리돼요.</p>
        : <ol className="ar-lessons">{lessons.map((l, i) => <li key={i}>{l}</li>)}</ol>}
    </Section>
  );
}

/** The playbook's chapters, for the line under its title. */
export function chapters(markdown: string): string[] {
  return [...markdown.matchAll(/^##\s+(?!#)(.+?)\s*$/gm)].map((m) => m[1]!.replace(/^\d+(\.\d+)*\.?\s*/, '').trim()).filter(Boolean).slice(0, 8);
}

function Playbook({ playbook }: { playbook: ArtistResponse['playbook'] }) {
  const text = playbook.markdown;
  return (
    <Section id="playbook" title="플레이북">
      {text === null
        ? <p className="ar-empty"><Nil /> {playbook.state === 'invalid' ? '플레이북을 읽지 못했어요.' : '아티스트 봇이 플레이북을 올리면 여기에 보여요.'}</p>
        : <Reader testId="artist-playbook-reader" text={text} title={<p className="ar-chapters">{chapters(text).join(', ')}</p>} />}
    </Section>
  );
}

function Pipeline({ pipeline }: { pipeline: ArtistResponse['pipeline'] }) {
  const docs = pipeline.docs;
  const [pick, setPick] = useState(0);
  const doc = docs[Math.min(pick, Math.max(docs.length - 1, 0))];
  return (
    <Section id="pipeline" title="파이프라인">
      {docs.length === 0 || !doc
        ? <p className="ar-empty"><Nil /></p>
        : <>
          {docs.length > 1 && (
            <div className="ar-doc-tabs" role="tablist" aria-label="파이프라인 문서">
              {docs.map((d, i) => <button key={d.name} type="button" role="tab" aria-selected={d === doc} className="ar-doc-tab" onClick={() => setPick(i)}>{ownerText(d.title)}</button>)}
            </div>
          )}
          <Reader key={doc.name} testId="artist-pipeline-reader" text={doc.markdown} title={<h3 className="ar-doc-title">{ownerText(doc.title)}</h3>} />
        </>}
    </Section>
  );
}

function Docs({ round }: { round: ArtistRound }) {
  // a lyrics document already sits under its concept; listing it again would show it twice
  const attached = new Set(round.prompts.map((p) => p.lyricsDoc).filter(Boolean));
  const docs = round.docs.filter((d) => !attached.has(d.name));
  const [pick, setPick] = useState(0);
  const doc = docs[Math.min(pick, docs.length - 1)];
  return (
    <Section id="docs" title="라운드 문서" aside={attached.size > 0 ? <span className="ar-aside">가사 {attached.size}편은 각 컨셉 안에</span> : undefined}>
      {docs.length === 0 || !doc
        ? <p className="ar-empty"><Nil /></p>
        : <>
          {docs.length > 1 && (
            <div className="ar-doc-tabs" role="tablist" aria-label="문서">
              {docs.map((d, i) => <button key={d.name} type="button" role="tab" aria-selected={d === doc} className="ar-doc-tab" onClick={() => setPick(i)}>{ownerText(d.title)}</button>)}
            </div>
          )}
          <Reader key={doc.name} testId="artist-doc-reader" text={doc.markdown} title={<h3 className="ar-doc-title">{ownerText(doc.title)}</h3>} />
        </>}
    </Section>
  );
}

/** 탭 개편 1차: 라운드의 각 부분은 접힌 줄 하나씩, 비어 있으면 줄도 없다 (빈 칸에 「미수집」만 있는 상자 금지). */
function Round({ round, playbook, pipeline }: { round: ArtistRound; playbook: ArtistResponse['playbook']; pipeline: ArtistResponse['pipeline'] }) {
  const rows = trackRows(round.tracks, round.metrics);
  const attached = new Set(round.prompts.map((p) => p.lyricsDoc).filter(Boolean));
  const docs = round.docs.filter((d) => !attached.has(d.name)).length;
  const concepts = round.concepts.length + round.prompts.filter((p) => !round.concepts.some((c) => keyOf(c.name) === keyOf(p.concept))).length;
  return (
    <div className="tf-pages">
      {round.stage !== null && <Fold title="라운드 단계" count={`${ARTIST_STAGES.indexOf(round.stage) + 1}/${ARTIST_STAGES.length} ${STAGE_LABEL[round.stage]}`} testid="artist-stages-fold"><StageTrack stage={round.stage} /></Fold>}
      {concepts > 0 && <Fold title="컨셉과 프롬프트" count={`${concepts}안`} testid="artist-concepts-fold"><Concepts round={round} /></Fold>}
      {round.references.length > 0 && <Fold title="참고 곡 목록" count={`${round.references.length}곡`} testid="artist-references-fold"><References refs={round.references} /></Fold>}
      {rows.length > 0 && <Fold title="Suno 트랙과 반응" count={`${rows.length}곡`} testid="artist-tracks-fold"><Tracks tracks={round.tracks} metrics={round.metrics} /></Fold>}
      {round.lessons.length > 0 && <Fold title="배운 점" count={round.lessons.length} testid="artist-lessons-fold"><Lessons lessons={round.lessons} /></Fold>}
      {docs > 0 && <Fold title="라운드 문서" count={`${docs}편`} testid="artist-docs-fold"><Docs round={round} /></Fold>}
      {playbook.markdown !== null && <Fold title="플레이북" testid="artist-playbook-fold"><Playbook playbook={playbook} /></Fold>}
      {pipeline.docs.length > 0 && <Fold title="파이프라인" count={`${pipeline.docs.length}편`} testid="artist-pipeline-fold"><Pipeline pipeline={pipeline} /></Fold>}
    </div>
  );
}

/** 맨 위 결론 · 숫자 (탭 개편 1차): 결론은 「N라운드, 지금 하는 일」, 숫자는 0 이 아닌 것만 — 단계는 늘 보인다. */
export function artistFacts(data: ArtistResponse | null, error: string | null): TabFocusFacts {
  if (data === null) return { say: error };
  const round = data.round;
  if (round === null) return { say: data.roundState === 'invalid' ? '라운드 기록을 읽지 못했어요.' : '아직 시작한 라운드가 없어요.' };
  const tracks = trackRows(round.tracks, round.metrics).length;
  const plays = round.metrics.reduce((n, m) => n + (m.plays ?? 0), 0);
  return {
    say: `${roundLabel(round.id)}, ${round.stage ? STAGE_NOW[round.stage] : '지금 단계는 아직 기록이 없어요'}`,
    decide: decisionLine(round),
    nums: [
      ...(round.stage ? [{ label: '단계', value: `${ARTIST_STAGES.indexOf(round.stage) + 1}/${ARTIST_STAGES.length}`, accent: true }] : []),
      ...(round.concepts.length > 0 ? [{ label: '컨셉', value: `${round.concepts.length}안` }] : []),
      ...(tracks > 0 ? [{ label: '만든 곡', value: `${tracks}곡` }] : []),
      ...(plays > 0 ? [{ label: '재생', value: plays }] : []),
      ...(round.references.length > 0 ? [{ label: '참고 곡', value: `${round.references.length}곡` }] : []),
    ],
    meta: [round.title, round.updatedAt ? `갱신 ${whenText(round.updatedAt)}` : null].filter(Boolean).join(' · ') || null,
  };
}

export function ArtistPage({ api = liveArtistApi }: { api?: ArtistApi }) {
  const [data, setData] = useState<ArtistResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setData(await api.get(asked)); setError(null); }
    catch (e) { setError(loadErrorText(e)); }
  }, [api, asked]);
  useEffect(() => { void load(); const t = setInterval(() => { void load(); }, REFRESH_MS); return () => clearInterval(t); }, [load]);
  const round = data?.round ?? null;
  return (
    <div className="hub-page" data-testid="hub-mode-artist" data-mode="artist">
      <header className="ph">
        <span className="mode-ico"><HubIcon name="note" size={18} /></span>
        <h1>AI 아티스트 (Suno 작곡)</h1>
        <span className="ph-end"><span className="pill">읽기 전용</span><button type="button" className="ar-reload" onClick={() => { void load(); }}><ReloadIcon />다시 불러오기</button></span>
      </header>
      <TabTop focus={artistFacts(data, error)} />
      <div className="ar" data-testid="artist-page">
        {data !== null && (data.rounds.length > 1 || error !== null || (round !== null && round.skipped > 0)) && (
          <div className="ar-hero">
            {round !== null && data.rounds.length > 1 && (
              <label className="ar-pick">라운드
                <select value={round.id} onChange={(e) => setAsked(e.target.value)}>
                  {data.rounds.map((r) => <option key={r.id} value={r.id}>{roundLabel(r.id)}{r.title ? ` ${r.title}` : ''}</option>)}
                </select>
              </label>
            )}
            {error !== null && <p className="ar-error" role="status">{error} 마지막으로 받은 내용을 보여 주고 있어요.</p>}
            {round !== null && round.skipped > 0 && <p className="ar-note">읽지 못한 항목 {round.skipped}개는 빼고 보여 주고 있어요.</p>}
          </div>
        )}
        {round !== null && data !== null && <Round round={round} playbook={data.playbook} pipeline={data.pipeline} />}
        {round === null && data !== null && (data.playbook.markdown !== null || data.pipeline.docs.length > 0) && (
          <div className="tf-pages">
            {data.playbook.markdown !== null && <Fold title="플레이북" testid="artist-playbook-fold"><Playbook playbook={data.playbook} /></Fold>}
            {data.pipeline.docs.length > 0 && <Fold title="파이프라인" count={`${data.pipeline.docs.length}편`} testid="artist-pipeline-fold"><Pipeline pipeline={data.pipeline} /></Fold>}
          </div>
        )}
      </div>
    </div>
  );
}
