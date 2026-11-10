import '@fontsource-variable/hahmlet/wght.css';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LaunchItem } from '../../shared/launch-checklist';
import { STABLE_STAGES, type StableResponse, type StableStage } from '../../shared/stable-types';
import { whenText } from './ArtistPanel';
import { ExternalIcon, HubIcon, ReloadIcon } from './HubIcons';
import './stable.css';

export interface StableApi { get(): Promise<StableResponse> }

const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? v as T[] : []);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/** The page never trusts the shape: a server from another build, or a half-written note, still renders, gaps as 미수집. */
export function normalizeStable(body: unknown): StableResponse {
  if (typeof body !== 'object' || body === null) throw new Error('서버 응답을 읽지 못했어요. 잠시 뒤 다시 불러와 보세요.');
  const b = body as Partial<StableResponse>;
  const launch = b.launch && typeof b.launch === 'object' ? { items: arr<LaunchItem>(b.launch.items), done: Number(b.launch.done) || 0, total: Number(b.launch.total) || 0 } : null;
  return {
    name: strOrNull(b.name), oneLine: strOrNull(b.oneLine), status: strOrNull(b.status),
    stage: (STABLE_STAGES as readonly string[]).includes(b.stage as string) ? b.stage as StableStage : null,
    design: arr<string>(b.design), recent: arr<StableResponse['recent'][number]>(b.recent).filter((e) => e && typeof e.text === 'string'),
    blocked: arr<string>(b.blocked), decisions: arr<string>(b.decisions),
    similar: arr<StableResponse['similar'][number]>(b.similar).filter((s) => s && typeof s.name === 'string'),
    code: b.code && typeof b.code === 'object' ? { commits: Number(b.code.commits) || 0, lastAt: strOrNull(b.code.lastAt) } : null,
    goals: arr<string>(b.goals),
    launch: launch && launch.total ? launch : null,
    loop: b.loop && typeof b.loop === 'object' ? { at: strOrNull(b.loop.at), now: strOrNull(b.loop.now), next: strOrNull(b.loop.next) } : null,
    productState: b.productState ?? 'missing',
    updatedAt: strOrNull(b.updatedAt),
  };
}

export const liveStableApi: StableApi = {
  async get() {
    const response = await fetch('/api/hub/stable', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(7_000), headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`서버가 응답하지 않았어요 (${response.status}). 잠시 뒤 다시 불러와 보세요.`);
    return normalizeStable(await response.json());
  },
};

const REFRESH_MS = 60_000;
const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' } as const;

export const STAGE_LABEL: Record<StableStage, string> = { idea: '아이디어', design: '설계', build: '개발', test: '테스트', launch: '출시' };

/** The code line: none yet, or how much and how recent (never a path or a commit subject). */
export function codeLine(code: StableResponse['code']): string {
  if (code === null || code.commits === 0) return '아직 코드가 없어요';
  return `커밋 ${code.commits.toLocaleString('ko-KR')}개${code.lastAt ? ` · 마지막 ${whenText(code.lastAt)}` : ''}`;
}

/** A note's `2026-11-09 19:38` is KST wall time; a bare date stays a date. */
export function eventWhen(v: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(v.trim());
  return whenText(m ? `${m[1]}T${m[2]}:00+09:00` : v.trim());
}

function Nil({ children = '미수집' }: { children?: ReactNode }) {
  return <span className="st-nil">{children}</span>;
}

function Section({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="st-sec" aria-labelledby={`st-${id}`} data-testid={`stable-${id}`}>
      <header className="st-sec-head"><h2 id={`st-${id}`}>{title}</h2>{aside}</header>
      {children}
    </section>
  );
}

function StageTrack({ stage }: { stage: StableStage | null }) {
  const at = stage === null ? -1 : STABLE_STAGES.indexOf(stage);
  return (
    <ol className="st-track" aria-label="제품 단계" data-testid="stable-stages">
      {STABLE_STAGES.map((s, i) => {
        const state = i < at ? 'done' : i === at ? 'now' : 'next';
        return (
          <li key={s} className="st-step" data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
            <span className="st-step-n" aria-hidden="true">{i + 1}</span>
            <span className="st-step-name">{STAGE_LABEL[s]}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Launch({ launch }: { launch: StableResponse['launch'] }) {
  const groups = useMemo(() => {
    const m = new Map<string, LaunchItem[]>();
    for (const it of launch?.items ?? []) m.set(it.group, [...(m.get(it.group) ?? []), it]);
    return [...m.entries()];
  }, [launch]);
  if (launch === null) return <Section id="launch" title="출시 체크리스트"><p className="st-empty"><Nil /></p></Section>;
  const next = launch.items.find((i) => !i.done) ?? null;
  return (
    <Section id="launch" title="출시 체크리스트" aside={<span className="st-aside">{launch.done} / {launch.total} 완료</span>}>
      <div className="st-bar" role="progressbar" aria-label="출시 체크리스트 진행" aria-valuemin={0} aria-valuemax={launch.total} aria-valuenow={launch.done}>
        <span style={{ width: `${launch.total ? (launch.done / launch.total) * 100 : 0}%` }} />
      </div>
      <div className="st-groups">
        {groups.map(([g, items]) => (
          <div key={g} className="st-group">
            <h3>{g}<span>{items.filter((i) => i.done).length}/{items.length}</span></h3>
            <ul>
              {items.map((it) => (
                <li key={it.text} data-done={it.done || undefined} data-next={it === next || undefined}>
                  <span className="st-box" aria-label={it.done ? '완료' : '남음'} />
                  <span className="st-item">
                    <span>{it.text}{it === next && <em className="st-next">루프가 다음에 집을 항목</em>}</span>
                    {it.note && <small>{it.note}</small>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  );
}

function Loop({ loop }: { loop: StableResponse['loop'] }) {
  return (
    <Section id="loop" title="자가 개선 루프" aside={<span className="st-aside">{loop?.at ? `마지막 점검 ${whenText(loop.at)}` : '아직 점검 전'}</span>}>
      {loop === null
        ? <p className="st-empty">자가 개선 루프가 다음 회차에 이 탭을 집어 출시 체크리스트의 다음 항목부터 점검해요.</p>
        : <dl className="st-dl">
          <div><dt>지금</dt><dd>{loop.now ?? <Nil>점검 중이거나 보고 전이에요</Nil>}</dd></div>
          <div><dt>다음</dt><dd>{loop.next ?? <Nil />}</dd></div>
        </dl>}
    </Section>
  );
}

function List({ id, title, items, empty }: { id: string; title: string; items: string[]; empty: string }) {
  return (
    <Section id={id} title={title}>
      {items.length ? <ul className="st-list">{items.map((t) => <li key={t}>{t}</li>)}</ul> : <p className="st-empty">{empty}</p>}
    </Section>
  );
}

export function StablePage({ api = liveStableApi }: { api?: StableApi }) {
  const [data, setData] = useState<StableResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setData(await api.get()); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [api]);
  useEffect(() => { void load(); const t = setInterval(() => { void load(); }, REFRESH_MS); return () => clearInterval(t); }, [load]);
  const headline = data === null ? error ?? '제품 상태를 불러오는 중이에요.'
    : data.productState === 'missing' ? '이 제품의 기록을 아직 찾지 못했어요.'
      : data.status ?? '상태 미수집';
  return (
    <div className="hub-page" data-testid="hub-mode-stable" data-mode="stable">
      <header className="ph">
        <span className="mode-ico"><HubIcon name="coin" size={18} /></span>
        <h1>{data?.name ?? '스테이블 후원'}</h1>
        <span className="ph-end"><span className="pill">읽기 전용</span><button type="button" className="st-reload" onClick={() => { void load(); }}><ReloadIcon />다시 불러오기</button></span>
      </header>
      <div className="st" data-testid="stable-page">
        <div className="st-hero">
          {data?.oneLine && <p className="st-kicker">{data.oneLine}</p>}
          <p className="st-voice" data-testid="stable-headline">{headline}</p>
          {data !== null && data.decisions.length > 0 && (
            <div className="st-decide" data-testid="stable-decision">
              <b>정하실 일</b>
              <ol>{data.decisions.map((d) => <li key={d}>{d}</li>)}</ol>
            </div>
          )}
          {data !== null && (
            <div className="st-meta">
              <span>{codeLine(data.code)}</span>
              <span>기록 갱신 {data.updatedAt ? whenText(data.updatedAt) : <Nil />}</span>
            </div>
          )}
          {data !== null && error !== null && <p className="st-error" role="status">{error} 마지막으로 받은 내용을 보여 주고 있어요.</p>}
        </div>
        {data !== null && (
          <>
            <StageTrack stage={data.stage} />
            <Launch launch={data.launch} />
            <Loop loop={data.loop} />
            <List id="blocked" title="막힌 것" items={data.blocked} empty="막힌 것이 없어요." />
            <Section id="recent" title="최근 작업">
              {data.recent.length
                ? <ol className="st-events">{data.recent.map((e) => <li key={`${e.when}${e.text}`}><time>{e.when ? eventWhen(e.when) : ''}</time><span>{e.text}</span></li>)}</ol>
                : <p className="st-empty"><Nil /></p>}
            </Section>
            <List id="design" title="어떻게 돌아가나" items={data.design} empty="구조가 아직 정해지지 않았어요." />
            <Section id="similar" title="비슷한 서비스">
              {data.similar.length
                ? <ul className="st-similar">{data.similar.map((s) => (
                  <li key={s.name}>
                    {s.url ? <a href={s.url} {...NEW_TAB}>{s.name}<ExternalIcon /></a> : <b>{s.name}</b>}
                    {s.note && <span>{s.note}</span>}
                  </li>
                ))}</ul>
                : <p className="st-empty"><Nil /></p>}
            </Section>
            {data.goals.length > 0 && <List id="goal" title="목표" items={data.goals} empty="" />}
          </>
        )}
      </div>
    </div>
  );
}
