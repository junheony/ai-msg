import '@fontsource-variable/hahmlet/wght.css';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { nextOpen, type LaunchItem } from '../../shared/launch-checklist';
import { STABLE_CHOICE_KEYS, STABLE_STAGES, type StableChoiceKey, type StableOption, type StableResponse, type StableStage } from '../../shared/stable-types';
import { whenText } from './ArtistPanel';
import { useCtl } from './controls/context';
import { TabTop } from './controls/TabNext';
import type { FocusNum } from './controls/TabFocus';
import { TabChoice, TabRunButton, TabRunState, useTab, type ChoiceOpt } from './controls/TabButtons';
import { ExternalIcon, HubIcon, ReloadIcon } from './HubIcons';
import { loadErrorText } from './plain';
import { screenWords } from './screenWords';
import './stable.css';
import { ownerText } from '../../shared/devtext';
import { Ring } from './game/Ring';
import './game/game.css';

export interface StableApi { get(): Promise<StableResponse> }

const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? v as T[] : []);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

function choicesOf(v: unknown): Record<StableChoiceKey, StableOption[]> {
  const o = v && typeof v === 'object' ? v as Record<string, unknown> : {};
  const out = {} as Record<StableChoiceKey, StableOption[]>;
  for (const k of STABLE_CHOICE_KEYS) {
    out[k] = arr<StableOption>(o[k]).filter((x) => x && typeof x.label === 'string' && x.label.trim())
      .map((x) => ({ label: x.label, hint: strOrNull(x.hint), recommended: x.recommended === true }));
  }
  return out;
}

/** The page never trusts the shape: a server from another build, or a half-written note, still renders, gaps as 미수집. */
export function normalizeStable(body: unknown): StableResponse {
  if (typeof body !== 'object' || body === null) throw new Error('서버 응답을 읽지 못했어요. 잠시 뒤 다시 불러와 보세요.');
  const b = body as Partial<StableResponse>;
  const launch = b.launch && typeof b.launch === 'object' ? { items: arr<LaunchItem>(b.launch.items), done: Number(b.launch.done) || 0, total: Number(b.launch.total) || 0 } : null;
  return {
    name: strOrNull(b.name), oneLine: strOrNull(b.oneLine), status: strOrNull(b.status),
    stage: (STABLE_STAGES as readonly string[]).includes(b.stage as string) ? b.stage as StableStage : null,
    design: arr<string>(b.design), recent: arr<StableResponse['recent'][number]>(b.recent).filter((e) => e && typeof e.text === 'string'),
    blocked: arr<string>(b.blocked), decisions: arr<string>(b.decisions), choices: choicesOf(b.choices),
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


const SHORT_NAME: Record<StableChoiceKey, string> = { brand: '이름', entity: '법인', fee: '수수료', start: '시작 시점' };
/** The headline: the stage and what is left to decide — `아이디어 단계예요 — 이름·법인·수수료 3가지를 정하면 다음으로 넘어가요`. Null with nothing open. */
export function stableHeadline(stage: StableStage | null, open: string[]): string | null {
  if (stage === null || open.length === 0) return null;
  const names = [...new Set(open.map(decisionKind).filter((k): k is StableChoiceKey => k !== null).map((k) => SHORT_NAME[k]))];
  const what = names.length === open.length ? `${names.join('·')} ${open.length}가지` : `${open.length}가지`;
  return `${STAGE_LABEL[stage]} 단계예요 — ${what}를 정하면 다음으로 넘어가요`;
}


/* ───────── 정하실 일과 체크리스트의 버튼 (tab API: 실행 = 잡 시작, 정하기 = 답 기록 + 반영 잡) ───────── */

const MODE = 'stable';
const NOTE = '~/wiki/projects/stable-donation.md';
const LAUNCH = '~/wiki/goals/stable-launch.md';
const READ_FIRST = `- 먼저 읽기: ~/wiki/goals/stable.md, ${LAUNCH}, ${NOTE} (구조·막힌 것·정하실 일 후보·결정 줄).`;
/** What every stable job keeps to (no money, no outside contact; a testnet uses only test coins and a fresh test wallet). */
const STABLE_FENCE = '- 실제 돈·메인넷·외부 공개·결제·유료 의뢰·법인 설립, 변호사나 업체에 연락하는 일은 하지 않는다. 테스트넷은 테스트넷 코인과 이번에 새로 만든 테스트 전용 지갑만 쓰고, 그 지갑 정보는 화면·REPORT 에 적지 않는다.';

/** Which candidate list a `정하실 일:` line is about (null = a plain line). */
export function decisionKind(q: string): StableChoiceKey | null {
  if (/브랜드/.test(q)) return 'brand';
  if (/법인|나라/.test(q)) return 'entity';
  if (/수수료|체인/.test(q)) return 'fee';
  if (/시작 시점|메인넷|파일럿/.test(q)) return 'start';
  return null;
}
export const choiceKey = (k: StableChoiceKey | 'legal'): string => `stable:${k}`;
export const itemKey = (it: LaunchItem): string => `launch:${it.text}`.replace(/[^A-Za-z0-9가-힣:._@/ -]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);

const SHORT_Q: Record<StableChoiceKey | 'legal', string> = { brand: '브랜드 이름', entity: '법인 국가', fee: '수수료·코인·체인', start: '실제 돈 시작 시점', legal: '변호사 의견서' };
/** The checklist's `[오너]` line a decision closes (none for the start date, which gates several). */
const OWNER_LINE: Partial<Record<StableChoiceKey | 'legal', string>> = { brand: '브랜드 이름과 도메인 고르기', fee: '수수료율과 코인·체인 고르기' };

/** What choosing an answer changes: a `결정:` line in the note (the loop's jobs read it), the owner line closed, the follow-up. */
export function applyBrief(k: StableChoiceKey | 'legal', choice: string): string {
  const out = [
    `- 상품 메모 ${NOTE} 에 \`결정: ${SHORT_Q[k]} = ${choice} (오너, MSG 허브 버튼)\` 한 줄과 \`최근:\` 한 줄을 더한다. 같은 항목의 결정 줄이 이미 있으면 새 답으로 바꾼다.`,
  ];
  if (OWNER_LINE[k]) out.push(`- ${LAUNCH} 의 \`[오너] ${OWNER_LINE[k]}\` 줄을 \`- [x]\` 로 바꾼다.`);
  if (k === 'entity' || k === 'legal') out.push(`- 법인 국가와 변호사 의견서 결정 줄이 둘 다 있으면 ${LAUNCH} 의 \`[오너] 법인 국가 고르기와 변호사 의견서 의뢰 여부\` 줄을 \`- [x]\` 로 바꾼다.`);
  if (k === 'brand') out.push(`- 상품 메모의 \`이름:\` 줄을 '${choice}' 로 바꾼다("(가칭)" 없이). 도메인 .com·.io·.gg 가 비어 있는지 조회만 해서 결정 줄 뒤에 적는다(사지는 않음).`);
  if (k === 'fee') out.push('- 분배 컨트랙트 초안이 이미 있으면 기본 비율·토큰을 이 답에 맞추고 테스트를 다시 돌린다.');
  out.push(STABLE_FENCE);
  return out.join('\n');
}

/** The brief for one checklist item: the item and its done-condition, assumptions marked, the line closed when done. */
export function itemBrief(it: LaunchItem): string {
  return [
    // the group is left out: a heading like 배포·보안·모니터링 would read as a deploy ask and file a staging job to 정하실 일
    `- 체크리스트 항목 하나를 끝낸다: "${it.text}"`,
    `- 완료 조건: ${it.note ?? it.text}`,
    READ_FIRST,
    '- 아직 안 정한 값(브랜드·법인 국가·수수료·코인·체인)은 상품 메모의 추천안(`| 추천` 붙은 후보)을 가정으로 쓰고, 결과물에 "가정"이라고 적는다.',
    '- 결과물: 문서는 ~/wiki/projects/stable-<짧은 영문 이름>.md, 코드는 ~/stable-donation 폴더(없으면 새 git 저장소, 로컬 커밋만). 웹에서 확인한 자료는 원문 링크와 확인 날짜를 붙인다.',
    `- 끝나면 ${LAUNCH} 의 그 줄을 \`- [x]\` 로 바꾸고, ${NOTE} 에 \`최근: YYYY-MM-DD HH:MM | 한 줄\` 을 더한다(코드를 시작했으면 \`저장소:\` 줄도).`,
    STABLE_FENCE,
  ].join('\n');
}

/** 법인 국가 후보 비교 (읽기·조사만): the table, then `법인 후보:` lines so the tab grows its 고르기 buttons. */
export const ENTITY_TITLE = '법인 국가 후보 비교';
export function entityBrief(): string {
  return [
    '- 법인 국가 후보 비교표를 쓴다(읽기·웹 조사만): 싱가포르, 아랍에미리트(두바이·아부다비), 홍콩, 미국(델라웨어·와이오밍) 중 3~4곳, 더 나은 곳이 보이면 한 곳 더.',
    '- 나라마다: 설립 비용·기간, 법인세와 코인으로 받는 수수료 수익의 과세, 스테이블코인 정산·가상자산 사업 규제(돈을 맡지 않는 분배 컨트랙트가 라이선스 대상인지), 은행 계좌 열기 난이도, 한국 사용자 대상 영업 때 걸리는 점. 칸마다 공식 자료 원문 링크와 확인 날짜.',
    READ_FIRST,
    '- 결과: ~/wiki/projects/stable-entity-compare.md (비교표 + 나라별 한 단락 + "정식 법률·세무 의견 아님").',
    `- ${NOTE} 의 정하실 일 후보 줄 아래에 \`법인 후보: 나라 | 한 줄 근거\` 를 2~4줄 더하고, 가장 나은 한 곳 줄 끝에만 \`| 추천\` 을 붙인다(탭에 고르기 버튼이 생긴다).`,
    `- ${LAUNCH} 의 "${ENTITY_TITLE}" 줄을 \`- [x]\` 로 바꾸고 \`최근:\` 한 줄을 더한다.`,
    STABLE_FENCE,
  ].join('\n');
}

const LEGAL_OPTS: ChoiceOpt[] = [
  { label: '질문지가 나오면 견적만 받아 보기', hint: '법률 질문지가 끝나면 변호사 2~3곳 견적을 정하실 일로 올려요. 비용은 그때 정해요.', recommended: true },
  { label: '지금은 받지 않기', hint: '공개 자료 조사로만 진행하고, 실제 돈을 열기 전에 다시 여쭤요.' },
  { label: '바로 의뢰하기', hint: '비용이 들어요. 의뢰 자체는 정하실 일에서 한 번 더 확인해요.' },
];

const toOpts = (k: StableChoiceKey | 'legal', opts: StableOption[] | ChoiceOpt[]): ChoiceOpt[] =>
  opts.map((o) => ({ label: o.label, ...(o.hint ? { hint: o.hint } : {}), ...(o.recommended ? { recommended: true } : {}), apply: applyBrief(k, o.label) }));

/** The recommended answer's reason, visible (a button's title is not). */
function Why({ opts }: { opts: ChoiceOpt[] }) {
  const r = opts.find((o) => o.recommended && o.hint);
  return r ? <small className="st-why" title={r.hint}>추천 이유 · {r.hint}</small> : null;
}
/** A folded decision keeps its candidates but not the filled 추천 button — the page has one main button (the current decision's). */
const plainOpts = (opts: ChoiceOpt[]): ChoiceOpt[] => opts.map(({ recommended: _r, ...o }) => o);

/** A name of the owner's own (브랜드): typed, then recorded like a button answer. Hidden once decided. */
function OwnInput({ question }: { question: string }) {
  const ctl = useCtl();
  const { view, refresh } = useTab(MODE);
  const [v, setV] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const api = ctl?.feed.api;
  if (!ctl || !api?.tabDecide || view?.decisions[choiceKey('brand')]) return null;
  const name = v.trim();
  return (
    <form className="st-own" onSubmit={(e) => {
      e.preventDefault();
      if (!name || busy) return;
      setBusy(true);
      void api.tabDecide!({ mode: MODE, key: choiceKey('brand'), question, choice: name.slice(0, 60), note: '직접 입력', apply: applyBrief('brand', name.slice(0, 60)) })
        .then(() => { setV(''); setErr(null); refresh(); ctl.feed.refresh(); }, (e2: unknown) => setErr(e2 instanceof Error && /[가-힣]/.test(e2.message) ? e2.message : '보내지 못했어요'))
        .finally(() => setBusy(false));
    }}>
      <input type="text" value={v} maxLength={60} onChange={(e) => setV(e.target.value)} placeholder="직접 입력" aria-label="브랜드 이름 직접 입력" />
      <button type="submit" className="cb-btn" disabled={!name || busy}>이 이름으로 정하기</button>
      {err && <span className="cb-said bad" role="status">{err}</span>}
    </form>
  );
}

/** One 정하실 일: the question, then its buttons (candidates, a comparison to run, a name to type). */
function Decision({ q, choices, lead = false }: { q: string; choices: StableResponse['choices']; lead?: boolean }) {
  const ctl = useCtl();
  const k = decisionKind(q);
  // without controls (read-only hub) the line stays a line
  if (k === null || !ctl?.feed.api.tabDecide) return <li><span className="st-q">{q}</span></li>;
  const all = toOpts(k, choices[k]);
  const opts = lead ? all : plainOpts(all);
  const legal = toOpts('legal', LEGAL_OPTS);
  return (
    <li data-decision={k}>
      <span className="st-q">{q}</span>
      <div className="st-act">
        {k === 'entity' && (
          <>
            <TabRunButton mode={MODE} itemKey={itemKey({ group: '법·구조', text: ENTITY_TITLE, note: null, done: false })} title={ENTITY_TITLE} label={opts.length ? '후보 다시 비교' : '후보 비교 실행'} solid={lead && !opts.length}
              why="나라를 고르려면 세금·규제·스테이블코인 정산을 나란히 봐야 해요" brief={entityBrief()}
              what="에이전트가 후보 나라들의 세금·규제·스테이블코인 정산을 조사해 비교표를 쓰고, 끝나면 여기에 고르기 버튼이 생겨요. 읽기·조사만 해요." />
            {opts.length > 0 && <TabChoice mode={MODE} itemKey={choiceKey('entity')} question="법인을 둘 나라" options={opts} />}
            <span className="st-sub">변호사 의견서</span>
            <TabChoice mode={MODE} itemKey={choiceKey('legal')} question="변호사 의견서를 받을까요" options={plainOpts(legal)} />
            <Why opts={LEGAL_OPTS} />
          </>
        )}
        {k !== 'entity' && opts.length > 0 && (
          <>
            <TabChoice mode={MODE} itemKey={choiceKey(k)} question={SHORT_Q[k]} options={opts} />
            {k === 'brand' && <OwnInput question={SHORT_Q.brand} />}
            <Why opts={all} />
          </>
        )}
      </div>
    </li>
  );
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
  const next = nextOpen(launch.items);
  return (
    <Section id="launch" title="출시 체크리스트" aside={<span className="st-aside">{launch.done} / {launch.total} 완료</span>}>
      <Ring value={launch.total ? (launch.done / launch.total) * 100 : null} goal={100} label="출시 체크리스트" sub={`${launch.done} / ${launch.total}`} emptyText="출시 항목이 아직 없어요" size={56} pulseKey="stable.launch" testId="gm-stable-launch" />
      <div className="st-bar" role="progressbar" aria-label="출시 체크리스트 진행" aria-valuemin={0} aria-valuemax={launch.total} aria-valuenow={launch.done}>
        <span style={{ width: `${launch.total ? (launch.done / launch.total) * 100 : 0}%` }} />
      </div>
      <p className="st-legend">표시 없는 일은 루프가 순서대로 알아서 하고, <b>오너가 정함</b>만 위 정하실 일에서 답하시면 돼요. [지금 실행]을 누르면 기다리지 않고 바로 시작해요.</p>
      <div className="st-groups">
        {groups.map(([g, items]) => (
          <div key={g} className="st-group">
            <h3>{g}<span>{items.filter((i) => i.done).length}/{items.length}</span></h3>
            <ul>
              {items.map((it) => (
                <li key={it.text} data-done={it.done || undefined} data-next={it === next || undefined} data-lane={it.done ? undefined : it.owner ? 'owner' : 'auto'}>
                  <span className="st-box" aria-label={it.done ? '완료' : '남음'} />
                  <span className="st-item">
                    <span>{ownerText(it.text)}{!it.done && <em className="st-next" data-tone={it === next ? 'next' : it.owner ? 'owner' : 'auto'}>{it === next ? '루프가 다음에 집을 항목' : it.owner ? '오너가 정함' : '루프가 알아서 진행'}</em>}</span>
                    {it.note && <small>{ownerText(it.note)}</small>}
                    {!it.done && !it.owner && (it.text === ENTITY_TITLE
                      ? <span className="st-run"><TabRunState mode={MODE} itemKey={itemKey(it)} /></span>
                      : <span className="st-run"><TabRunButton mode={MODE} itemKey={itemKey(it)} title={it.text} label="지금 실행" solid={false}
                        why={it === next ? '루프가 다음에 집을 항목이에요 — 기다리지 않고 지금 시작해요' : '루프가 순서대로 집을 항목이에요 — 먼저 시작해요'} brief={itemBrief(it)} /></span>)}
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
          <div><dt>지금</dt><dd>{screenWords(loop.now) ?? <Nil>점검 중이거나 보고 전이에요</Nil>}</dd></div>
          <div><dt>다음</dt><dd>{screenWords(loop.next) ?? <Nil />}</dd></div>
        </dl>}
    </Section>
  );
}

function List({ id, title, items, empty }: { id: string; title: string; items: string[]; empty: string }) {
  return (
    <Section id={id} title={title}>
      {items.length ? <ul className="st-list">{items.map((t) => <li key={t}>{screenWords(t)}</li>)}</ul> : <p className="st-empty">{empty}</p>}
    </Section>
  );
}

/** 핵심 숫자 두 개: 출시 준비 몇 / 몇, 남은 정하실 일 (0 이면 빼요). */
function stableNums(data: StableResponse | null, open: number): FocusNum[] {
  if (data === null) return [];
  return [
    ...(data.launch ? [{ label: '출시 준비', value: `${data.launch.done} / ${data.launch.total}` }] : []),
    ...(open > 0 ? [{ label: '정하실 일', value: `${open}건`, accent: true }] : []),
  ];
}

export function StablePage({ api = liveStableApi }: { api?: StableApi }) {
  const ctl = useCtl();
  const [data, setData] = useState<StableResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setData(await api.get()); setError(null); }
    catch (e) { setError(loadErrorText(e)); }
  }, [api]);
  useEffect(() => { void load(); const t = setInterval(() => { void load(); }, REFRESH_MS); return () => clearInterval(t); }, [load]);
  const { view } = useTab(MODE);
  const decided = (q: string): boolean => { const k = decisionKind(q); return k !== null && !!view?.decisions[choiceKey(k)]; };
  const open = data?.decisions.filter((d) => !decided(d)) ?? [];
  const done = data?.decisions.filter(decided) ?? [];
  const lead = open[0] ?? null;
  const decideCard = data !== null && data.decisions.length > 0 ? (
    <div className="st-decide" data-testid="stable-decision">
      <b>{lead ? `지금 정하실 일${open.length > 1 ? ` · 1 / ${open.length}` : ''}` : '정하실 일 모두 정했어요'}</b>
      {lead && <ol className="st-lead"><Decision q={lead} choices={data.choices} lead /></ol>}
      {open.length + done.length - (lead ? 1 : 0) > 0 && (
        <details className="st-rest" data-testid="stable-decision-rest">
          <summary>{[open.length > 1 ? `다음 결정 ${open.length - 1}건` : '', done.length ? `정한 것 ${done.length}건` : ''].filter(Boolean).join(' · ')}</summary>
          <ol>{[...open.slice(1), ...done].map((d) => <Decision key={d} q={d} choices={data.choices} />)}</ol>
        </details>
      )}
    </div>
  ) : null;
  const headline = data === null ? error ?? '제품 상태를 불러오는 중이에요.'
    : data.productState === 'missing' ? '이 제품의 기록을 아직 찾지 못했어요.'
      : stableHeadline(data.stage, open) ?? ownerText(data.status) ?? '상태 미수집';
  return (
    <div className="hub-page" data-testid="hub-mode-stable" data-mode="stable">
      <header className="ph">
        <span className="mode-ico"><HubIcon name="coin" size={18} /></span>
        <h1>{data?.name ?? '스테이블 후원'}</h1>
        <span className="ph-end">{ctl === null && <span className="pill">읽기 전용</span>}<button type="button" className="st-reload" onClick={() => { void load(); }}><ReloadIcon />다시 불러오기</button></span>
      </header>
      <div className="st" data-testid="stable-page">
        <div className="st-hero">
          {data?.oneLine && <p className="st-kicker">{data.oneLine}</p>}
          <p className="st-voice" data-testid="stable-headline">{headline}</p>
          {/* 정하실 일이 남았으면 그 카드가 공통 블록의 고정 카드 1장(이 화면의 채운 버튼 하나), 추천은 「나머지 할 일」로 접힘 */}
          <TabTop focus={{ say: '', nums: stableNums(data, open.length), pin: lead ? decideCard : undefined }} />
          {!lead && decideCard}
          {data?.status && data.status !== headline && <p className="st-status">{data.status}</p>}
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
                ? <ol className="st-events">{data.recent.map((e) => <li key={`${e.when}${e.text}`}><time>{e.when ? eventWhen(e.when) : ''}</time><span>{screenWords(e.text)}</span></li>)}</ol>
                : <p className="st-empty"><Nil /></p>}
            </Section>
            <List id="design" title="어떻게 돌아가나" items={data.design} empty="구조가 아직 정해지지 않았어요." />
            <Section id="similar" title="비슷한 서비스">
              {data.similar.length
                ? <ul className="st-similar">{data.similar.map((s) => (
                  <li key={s.name}>
                    {s.url ? <a href={s.url} {...NEW_TAB}>{s.name}<ExternalIcon /></a> : <b>{s.name}</b>}
                    {s.note && <span>{screenWords(s.note)}</span>}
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
