import { useEffect, useRef, useState } from 'react';
import type { GameStudio, StudioAgent, StudioArtifact, StudioEvent, StudioGame, StudioStage } from '../../../shared/hub-types';
import { TabRunButton } from '../controls/TabButtons';
import { Fold, type TabFocusFacts } from '../controls/TabFocus';
import { ExternalIcon } from '../HubIcons';
import { relTime } from '../time';
import { AgentAvatar, agentStateText } from './AgentAvatar';
import './game-studio.css';
import { StageCells } from '../game/StageCells';
import '../game/game.css';

const KST = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
export function kst(iso: string | null): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '기록 없음';
  const p = Object.fromEntries(KST.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.month}-${p.day} ${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
}
function Stamp({ at, now }: { at: string | null; now: number }) {
  return at && Number.isFinite(Date.parse(at)) ? <time dateTime={at}>{kst(at)} KST · {relTime(at, now)}</time> : <span>시각 미보고</span>;
}
function Original({ text }: { text: string | null | undefined }) {
  return text ? <details className="gs-original"><summary>원문 보기</summary><p>{text}</p></details> : null;
}
const STATUS_LABEL: Record<StudioGame['status'], string> = { live: '출시됨', candidate: '출시 후보', building: '제작 중', concept: '기획 중', paused: '보류', unknown: '상태 확인 불가' };
const STAGE_LABEL: Record<StudioStage['id'], string> = { concept: '기획', assets: '게임 자료 준비', build: '게임 제작', test: '플레이 점검', preview: '미리보기', approval: '오너 승인', release: '출시' };
const STAGE_STATE: Record<StudioStage['state'], string> = { done: '완료', active: '진행 중', blocked: '막힘', todo: '대기' };
const GROUP_LABEL: Record<StudioArtifact['group'], string> = { screenshots: '개발 화면', concept: '콘셉트 아트', builds: '게임 결과물', video: '영상', cover: '표지' };

/** Only translate recognizable owner actions; preserve unknown instructions in the opt-in original. */
function nextStep(g: StudioGame): string {
  const text = g.nextAction?.text ?? '';
  if (/라이선스|license/i.test(text)) return '게임에 쓰인 자료의 사용 권한을 확인해 주세요.';
  if (/모바일|휴대폰|mobile/i.test(text)) return '휴대폰에서 플레이를 확인해 주세요.';
  if (/만료|expired/i.test(text)) return '배포 상태와 새 플레이 주소를 확인해 주세요.';
  if (g.nextAction?.owner) return '플레이 결과를 확인하고 다음 진행 여부를 결정해 주세요.';
  if (g.stages.some((s) => s.state === 'blocked')) return '진행을 막는 항목을 확인해 주세요.';
  return '다음 작업 내용을 확인해 주세요.';
}
function taskOf(a: StudioAgent): string {
  const t = a.title ?? '';
  if (/QA|검증|테스트|test/i.test(t)) return '플레이 점검';
  if (/배포|출시|deploy|release/i.test(t)) return '출시 준비';
  if (/에셋|아트|asset|art/i.test(t)) return '게임 자료 준비';
  return '게임 제작';
}

function Member({ a, now }: { a: StudioAgent; now: number }) {
  const [expanded, setExpanded] = useState(false);
  return <li className={`gs-member st-${a.state}`} data-testid="gs-agent">
    <details open={expanded} onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary className="gs-member-btn" aria-expanded={expanded}>
        <AgentAvatar account={a.account} state={a.state} size={44} title={`${taskOf(a)} · ${agentStateText(a)}`} />
        <span className="gs-member-name">{a.gameTitle ?? '게임 미지정'} · {taskOf(a)}</span>
        <span className="gs-member-state"><b>{agentStateText(a)}</b></span>
      </summary>
      <div className="gs-member-detail"><p>마지막 활동 <Stamp at={a.lineAt} now={now} /></p>
        <Original text={[a.title, a.reason, a.line, a.job, a.successor].filter(Boolean).join('\n')} />
      </div>
    </details>
  </li>;
}
const IDLE_PAST_MS = 3 * 60 * 60_000;
const isPast = (a: StudioAgent, now: number): boolean => a.state === 'done' || a.state === 'superseded' || a.state === 'stopped' || (a.state === 'idle' && !!a.lineAt && now - Date.parse(a.lineAt) > IDLE_PAST_MS);
function Party({ studio, now }: { studio: GameStudio; now: number }) {
  const [showPast, setShowPast] = useState(false);
  const current = studio.agents.filter((a) => !isPast(a, now));
  const past = studio.agents.filter((a) => isPast(a, now));
  return <section className="gs-sec gs-party" aria-label="제작 작업">
    {current.length ? <ul className="gs-members">{current.map((a) => <Member key={a.job} a={a} now={now} />)}</ul> : <p className="gs-muted">{studio.error ? '제작 작업 확인 불가' : studio.agents.length ? '지금 작업 중인 에이전트 없음' : '연결된 에이전트 없음'}</p>}
    {past.length > 0 && <button type="button" className="gs-link-btn" aria-expanded={showPast} onClick={() => setShowPast(!showPast)}>지난 작업 ({past.length})</button>}
    {showPast && <ul className="gs-members" data-testid="gs-past">{past.map((a) => <Member key={a.job} a={a} now={now} />)}</ul>}
    {studio.others.count > 0 && <p className="gs-muted">다른 프로젝트 에이전트 {studio.others.count}</p>}
  </section>;
}
export function statusLine(stages: StudioStage[], ownerCall: boolean): string {
  if (!stages.length) return '진행 단계 미등록';
  const cur = stages.find((s) => s.state === 'active' || s.state === 'blocked');
  if (!cur) return stages.every((s) => s.state === 'done') ? '모든 단계 완료' : '진행 대기';
  if (cur.state === 'blocked') return `${STAGE_LABEL[cur.id]}에서 막힘`;
  if (cur.id === 'approval') return ownerCall ? '오너 승인 기다리는 중' : '승인 요청 전';
  return `${STAGE_LABEL[cur.id]} 진행 중`;
}
function QuestTrack({ stages, ownerCall }: { stages: StudioStage[]; ownerCall: boolean }) {
  const done = stages.filter((s) => s.state === 'done').length;
  return <div className="gs-quest">
    {stages.length > 0 && <ol className="gs-track" aria-label={`진행 단계 ${done}/${stages.length}`}>
      {stages.map((s) => <li key={s.id} className={`gs-dot ${s.state}`} aria-label={`${STAGE_LABEL[s.id]} ${STAGE_STATE[s.state]}`} />)}
    </ol>}
    <StageCells stages={stages} testId="gm-game-stage-cells" />
    <p className="gs-quest-now"><b>{statusLine(stages, ownerCall)}</b>{stages.length > 0 && <span> {done}/{stages.length}</span>}</p>
  </div>;
}

/** A cover that is one flat colour (a white canvas the build left behind) is no picture: true when 16×16 samples barely vary. */
export function isBlankImage(img: HTMLImageElement): boolean {
  try {
    const c = document.createElement('canvas');
    c.width = 16; c.height = 16;
    const ctx = c.getContext('2d');
    if (!ctx || !img.naturalWidth) return false;
    ctx.drawImage(img, 0, 0, 16, 16);
    const d = ctx.getImageData(0, 0, 16, 16).data;
    let sum = 0, sq = 0;
    const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) { const y = 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!; sum += y; sq += y * y; }
    const mean = sum / n;
    return Math.sqrt(Math.max(0, sq / n - mean * mean)) < 4;
  } catch { return false; }
}
function Preview({ a, onOpen, viewer = false, onBlank }: { a: StudioArtifact; onOpen?: (a: StudioArtifact) => void; viewer?: boolean; onBlank?: () => void }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [a.src]);
  if (failed) return <div className="gs-image-fallback" role="status"><b>{a.gameTitle}</b><p>미리보기를 불러오지 못했어요</p><a href={a.src} target="_blank" rel="noopener noreferrer">원본 열기 <ExternalIcon /></a></div>;
  const media = a.kind === 'video' ? <video src={a.src} controls={viewer} preload="metadata" muted playsInline onError={() => setFailed(true)} /> : <img src={a.src} alt={viewer ? `${a.gameTitle} ${GROUP_LABEL[a.group]}` : ''} loading="lazy" onError={() => setFailed(true)} onLoad={onBlank ? (e) => { if (isBlankImage(e.currentTarget)) onBlank(); } : undefined} />;
  return onOpen ? <button type="button" className="gs-thumb" onClick={() => onOpen(a)} aria-label={`${a.gameTitle} ${GROUP_LABEL[a.group]} 크게 보기`}>{media}</button> : media;
}
/** The server's rule-made next step: what, done-when, and the button (a run, or 출시·머지 승인 요청 filed to 정하실 일). */
function NextStep({ g, next, solid = false }: { g: StudioGame; next: NonNullable<StudioGame['next']>; solid?: boolean }) {
  const approval = next.kind === 'approval';
  return <div className="gs-nextstep" data-testid="gs-next" data-next-kind={next.kind}>
    <p className="gs-next"><b>{approval ? (next.release ? '출시 승인' : '승인 요청') : next.kind === 'working' ? '작업 중' : '다음 단계'}</b> {next.step}</p>
    {next.kind !== 'working' && <p className="gs-done">끝나면: {next.done}</p>}
    {next.kind !== 'working' && next.brief && <TabRunButton mode="game" itemKey={`game:${g.id}`} title={next.title} why={next.why} brief={next.brief}
      label={approval ? (next.release ? '출시 승인 요청' : '승인 요청') : '실행'}
      what={approval ? '바로 진행하지 않고 오너의 정하실 일로 올려요. 승인하면 그때 진행돼요.' : undefined} solid={solid} />}
  </div>;
}
function Cartridge({ g, now, onOpen, pinned }: { g: StudioGame; now: number; onOpen: (a: StudioArtifact) => void; pinned: boolean }) {
  const ownerCall = !!g.nextAction?.owner;
  const [blank, setBlank] = useState(false);
  useEffect(() => setBlank(false), [g.cover?.src]);
  // no picture, or a flat one-colour picture: no thumbnail cell at all (an empty box reads as broken)
  const cover = g.cover && !blank ? g.cover : null;
  const original = [g.nextAction?.text, ...g.stages.filter((s) => s.note).map((s) => `${s.label}: ${s.note}`), ...g.tests.map((t) => `${t.label}: ${t.found ? `${kst(t.at)}${t.at && Number.isFinite(Date.parse(t.at)) ? ' KST' : ''}` : '기록 없음'}`), g.facts?.tests].filter(Boolean).join('\n');
  const facts = [g.titleKo && <div key="ko"><dt>이름</dt><dd>{g.titleKo}</dd></div>, g.referenceTitle && <div key="ref"><dt>참고 게임</dt><dd>{g.referenceTitle}</dd></div>, g.facts && <div key="at"><dt>마지막 점검</dt><dd><Stamp at={g.facts.verifiedAt} now={now} /></dd></div>].filter(Boolean);
  const more = !!cover || g.stages.length > 0 || facts.length > 0 || !!original || g.previews.length > 0;
  return <article className="gs-cart" data-testid="gs-cart" data-thumb={cover ? 'y' : undefined}>
    <div className="gs-cart-row">
      {cover && <div className="gs-cart-thumb"><Preview a={cover} onOpen={onOpen} onBlank={() => setBlank(true)} /></div>}
      <div className="gs-cart-body"><h3>{g.title}</h3><span className="gs-badge">{STATUS_LABEL[g.status]}</span>
        <p className="gs-meta">마지막 활동 <Stamp at={g.lastAt} now={now} /></p>
        {pinned && g.next
          ? <p className="gs-next" data-testid="gs-next"><b>{g.next.kind === 'approval' ? (g.next.release ? '출시 승인' : '승인 요청') : '다음 단계'}</b> 맨 위 카드에 있어요</p>
          : g.next && (!ownerCall || g.next.kind === 'approval') ? <NextStep g={g} next={g.next} />
          : g.nextAction && <p className="gs-next" data-testid="gs-next"><b>{ownerCall ? '오너 확인' : g.stages.some((s) => s.state === 'blocked') ? '막힘 해결' : '다음 행동'}</b> {nextStep(g)}</p>}
      </div>
      {g.play && <a className="gs-btn play" href={g.play.href} target="_blank" rel="noopener noreferrer">플레이</a>}
    </div>
    {/* 내용이 없으면 「진행 자세히」 자체를 그리지 않는다; 기본은 접힘 */}
    {more && <details className="gs-more">
      <summary>진행 자세히</summary>
      <div className="gs-cart-expanded">
        {cover && <div className="gs-cart-art"><Preview a={cover} onOpen={onOpen} /><span>{GROUP_LABEL[cover.group]}</span></div>}
        <QuestTrack stages={g.stages} ownerCall={ownerCall} />
        {facts.length > 0 && <dl>{facts}</dl>}
        <Original text={original} />
        {g.previews.length > 0 && <p className="gs-more-links">{g.previews.map((p, i) => <a key={p.href} href={p.href} target="_blank" rel="noopener noreferrer">미리보기 {i + 1} <ExternalIcon /></a>)}</p>}
      </div>
    </details>}
  </article>;
}
function Loot({ studio, onOpen }: { studio: GameStudio; onOpen: (a: StudioArtifact) => void }) {
  const [more, setMore] = useState(false);
  const shown = more ? studio.loot : studio.loot.slice(0, 4);
  return <section className="gs-sec gs-loot" aria-label="결과물">
    {!shown.length ? <p className="gs-muted">{studio.error ? '결과물 확인 불가' : '결과물 기록 없음'}</p> : <ul className="gs-loot-grid">{shown.map((a) => <li key={a.src}><Preview a={a} onOpen={onOpen} /><p className="gs-thumb-cap">{a.gameTitle} · {GROUP_LABEL[a.group]}</p></li>)}</ul>}
    {studio.loot.length > 4 && <button type="button" className="gs-link-btn" aria-expanded={more} onClick={() => setMore(!more)}>{more ? '접기' : `더 보기 (${studio.loot.length - 4})`}</button>}
  </section>;
}
function Viewer({ a, now, onClose }: { a: StudioArtifact; now: number; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const d = ref.current;
    if (d && typeof d.showModal === 'function' && !d.open) d.showModal();
    return () => { if (d?.open && typeof d.close === 'function') d.close(); previous?.focus(); };
  }, []);
  return <dialog ref={ref} className="gs-viewer" onClose={onClose} onCancel={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} aria-label={`${a.gameTitle} ${GROUP_LABEL[a.group]}`}>
    <div className="gs-viewer-in"><Preview a={a} viewer /><div className="gs-viewer-cap"><b>{a.gameTitle}</b><span>{GROUP_LABEL[a.group]}</span><Stamp at={a.at} now={now} /><a href={a.src} target="_blank" rel="noopener noreferrer">원본 열기 <ExternalIcon /></a><button type="button" className="gs-link-btn" onClick={onClose}>닫기</button></div></div>
  </dialog>;
}
function QuestLog({ studio, now }: { studio: GameStudio; now: number }) {
  const [more, setMore] = useState(false);
  const eventLabel: Record<StudioEvent['kind'], string> = { stage: '진행 단계 기록', loot: '결과물 기록', agent: '제작 작업 기록', report: '진행 보고', approval: '승인 기록' };
  return <section className="gs-sec gs-log" aria-label="최근 활동">
    {!studio.feed.length ? <p className="gs-muted">{studio.error ? '활동 기록 확인 불가' : '활동 기록 없음'}</p> : <ol className="gs-feed">{(more ? studio.feed : studio.feed.slice(0, 5)).map((e, i) => <li key={i} className={e.level ?? ''}>
      <p>{studio.games.find((g) => g.id === e.game)?.title ?? '게임 미지정'} · {eventLabel[e.kind]}{e.level === 'bad' ? ' — 문제 확인 필요' : e.level === 'warn' ? ' — 확인 필요' : ''}</p>
      <Stamp at={e.at} now={now} /><Original text={e.text} />
    </li>)}</ol>}
    {studio.feed.length > 5 && <button type="button" className="gs-link-btn" aria-expanded={more} onClick={() => setMore(!more)}>{more ? '접기' : `더 보기 (${studio.feed.length - 5})`}</button>}
  </section>;
}
const FILTERS = ['진행 중', '출시 후보', '제작 중', '출시됨', '기획·보류'] as const;
type Filter = typeof FILTERS[number];
function matches(g: StudioGame, filter: Filter): boolean {
  return filter === '진행 중' ? g.status !== 'live' : filter === '출시 후보' ? g.status === 'candidate' : filter === '제작 중' ? g.status === 'building' : filter === '출시됨' ? g.status === 'live' : ['concept', 'paused', 'unknown'].includes(g.status);
}
/** The one game the top card is about: an owner check first, then a release ask, then the first step that can run. */
export function pinnedGame(studio: GameStudio): StudioGame | null {
  if (studio.error) return null;
  return studio.games.find((g) => g.nextAction?.owner)
    ?? studio.games.find((g) => !g.nextAction?.owner && g.next?.kind === 'approval')
    ?? studio.games.find((g) => !g.nextAction?.owner && g.next?.kind === 'run' && !!g.next.brief)
    ?? null;
}

/** 탭 맨 위 (탭 개편 1차): 결론은 예전 머리줄, 숫자는 0 이 아닌 것만, 「출시 N · 게임 N」은 12px 한 줄. 고정 카드는 pinnedGame. */
export function gameFacts(studio: GameStudio, now: number): TabFocusFacts {
  const approvals = studio.games.filter((g) => g.nextAction?.owner);
  const releaseAsks = studio.games.filter((g) => !g.nextAction?.owner && g.next?.kind === 'approval').length;
  const runnable = studio.games.filter((g) => !g.nextAction?.owner && g.next?.kind === 'run').length;
  if (studio.error) return { say: '게임 진행 상태를 확인할 수 없어요', meta: '마지막으로 받은 자료 기준' };
  const say = !studio.games.length ? '아직 등록된 게임이 없어요'
    : approvals.length ? `진행 전 확인할 게임 ${approvals.length}개`
    : releaseAsks ? `승인 요청할 게임 ${releaseAsks}개 · 바로 실행할 다음 단계 ${runnable}개`
    : runnable ? `바로 실행할 다음 단계 ${runnable}개`
    : '지금 오너가 확인할 게임은 없어요';
  const s = studio.summary;
  const nums = [
    { label: '오너 확인', value: s.owner, accent: true },
    { label: '출시 승인 요청', value: releaseAsks, accent: true },
    { label: '바로 실행', value: runnable },
    { label: '작업 중', value: s.working },
    { label: '막힘', value: s.blocked },
  ].filter((n) => n.value > 0).map((n) => ({ ...n, value: `${n.value}개` }));
  const pin = pinnedGame(studio);
  return {
    say,
    nums,
    meta: [s.released > 0 && `출시 ${s.released}`, s.games > 0 && `게임 ${s.games}`, studio.generatedAt && `수집 ${kst(studio.generatedAt)}`].filter(Boolean).join(' · '),
    pin: pin ? <GamePin g={pin} more={approvals.length > 1 ? approvals.length - 1 : 0} now={now} /> : undefined,
  };
}

/** The screen's one card: the decision edge for an owner check or a release ask; its button is the only filled one. */
function GamePin({ g, more, now }: { g: StudioGame; more: number; now: number }) {
  const owner = !!g.nextAction?.owner;
  const decide = owner || g.next?.kind === 'approval';
  return <div className={`tf-pin gs-pin${decide ? ' decide' : ''}`} data-testid={decide ? 'owner-decision' : 'next-pinned'}>
    <p className="tf-k">{decide ? '정하실 일' : '지금 할 일'}</p>
    <p className="gs-pin-title">{g.title}</p>
    {owner || !g.next
      ? <>
        <p className="gs-pin-why">{nextStep(g)}</p>
        <p className="gs-pin-basis">마지막 활동 <Stamp at={g.lastAt} now={now} /></p>
        <span className="cb-row">{g.play && <a className="cb-btn solid" href={g.play.href} target="_blank" rel="noopener noreferrer">플레이 확인</a>}<Original text={g.nextAction?.text} /></span>
      </>
      : <NextStep g={g} next={g.next} solid />}
    {more > 0 && <p className="gs-pin-basis">확인할 게임이 {more}개 더 있어요 · 아래 게임 목록</p>}
  </div>;
}

export function GameStudioHome({ studio, now }: { studio: GameStudio; now: number }) {
  const [open, setOpen] = useState<StudioArtifact | null>(null);
  const [filter, setFilter] = useState<Filter>('진행 중');
  const games = studio.games.filter((g) => matches(g, filter));
  const pin = pinnedGame(studio)?.id;
  const current = studio.agents.filter((a) => !isPast(a, now)).length;
  const err = !!studio.error;
  return <div className="gs" data-testid="game-studio">
    {studio.error && <div className="gs-top"><div className="hub-notice" role="status"><p>게임 자료를 불러오지 못했어요. 현재 상태는 확인 불가입니다.</p>{studio.games.length > 0 && <p>아래는 마지막으로 받은 자료입니다.</p>}<Original text={studio.error} /></div></div>}
    <div className="tf-pages">
      {(err || studio.games.length > 0) && <Fold title="게임" count={err ? '확인 불가' : `${studio.games.length}개`} testid="gs-games-fold">
        <section className="gs-sec" aria-label="게임">
          <div className="gs-filters" role="group" aria-label="게임 상태 필터">{FILTERS.map((f) => <button type="button" key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f} ({err ? '확인 불가' : studio.games.filter((g) => matches(g, f)).length})</button>)}</div>
          {!games.length ? <p className="gs-muted">{err ? '게임 목록 확인 불가' : '선택한 상태의 게임이 없어요'}</p> : <div className="gs-cart-grid">{games.map((g) => <Cartridge key={g.id} g={g} now={now} onOpen={setOpen} pinned={g.id === pin} />)}</div>}
        </section>
      </Fold>}
      {(err || studio.agents.length > 0) && <Fold title="제작 작업" count={err ? '확인 불가' : current > 0 ? `지금 ${current}개` : '지금 없음'} testid="gs-party-fold"><Party studio={studio} now={now} /></Fold>}
      {(err || studio.loot.length > 0) && <Fold title="결과물" count={err ? '확인 불가' : studio.loot.length} testid="gs-loot-fold"><Loot studio={studio} onOpen={setOpen} /></Fold>}
      {(err || studio.feed.length > 0) && <Fold title="최근 활동" count={err ? '확인 불가' : studio.feed.length} testid="gs-log-fold"><QuestLog studio={studio} now={now} /></Fold>}
      <Fold title="새 게임 만들기" testid="gs-new-fold">
        <section className="gs-new" aria-label="새 게임 만들기">
          {studio.pipeline.doc && <a className="gs-new-link" href={studio.pipeline.doc} target="_blank" rel="noopener noreferrer">참고 게임 선택 안내 <ExternalIcon /></a>}
          <p>참고할 게임을 고르고 제작 계획을 확인하세요. 출시는 오너 승인 뒤에 진행됩니다.</p>
        </section>
      </Fold>
    </div>
    {open && <Viewer a={open} now={now} onClose={() => setOpen(null)} />}
  </div>;
}
