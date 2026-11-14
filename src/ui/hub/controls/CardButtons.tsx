import { useState, type ReactNode } from 'react';
import { CtlConfirm } from './Confirm';
import { useCtl } from './context';
import { RunViewer } from './Runs';
import { MoreIcon } from '../HubIcons';
import type { CardAction, CardActRecord, CardBody, ControlsState, RunItem } from './types';

/**
 * 개요 카드 버튼 (owner, 2026-11-10: "누를 게 없잖아"): every problem or waiting card gets its own buttons, and the card
 * itself says how the last press is going — 진행 중, 끝남 with the report, 막힘. A button that starts work (조사, 수리, 다시
 * 시도, 이렇게 해 줘) goes through the confirm with one sentence of what happens; hiding (알림 끄기, 치우기) is one press
 * and can be undone in place.
 */
export const CARD_LABEL: Record<CardAction, string> = {
  investigate: '원인 조사 맡기기', repair: '고쳐서 다시', retry: '다시 시도', custom: '이렇게 해 줘',
  mute: '알림 끄기', unmute: '알림 다시 켜기', tidy: '치우기', untidy: '되돌리기', regrade: '새 코드로 다시 채점', assign: '담당에게 맡기기',
};
/** What a press does, in the owner's words: the confirm's sentence and the button's tooltip. */
export const CARD_WHAT: Record<CardAction, string> = {
  investigate: '에이전트가 이 문제를 읽기만 하며 원인을 찾고, 고칠 방법을 보고서로 남겨요. 아무것도 바꾸지 않아요.',
  repair: '에이전트가 따로 떼어 낸 작업 폴더에서 고치고 시험해요. 합치기·배포·재시작은 다시 승인을 받아요.',
  retry: '같은 지시로 작업을 한 번 더 돌려요. 이전 기록은 그대로 남아요.',
  custom: '적은 한 줄을 지시서에 붙여 새 작업을 시작해요. 합치기·배포·삭제가 들어 있으면 시작하지 않고 정하실 일로 올려요.',
  mute: '하루 동안 이 알림을 개요에서 빼요. 언제든 다시 켤 수 있어요.',
  unmute: '숨긴 알림을 다시 보여요.',
  tidy: '개요에서 치워요. 승인 요청이면 승인함 기록으로 옮기고, 언제든 되돌릴 수 있어요.',
  untidy: '치운 카드를 다시 꺼내요.',
  regrade: '수리가 합쳐진 뒤, 멈춘 작업을 지금 돌고 있는 채점 코드로 한 번 더 채점해요. 통과하면 멈춤이 풀리고, 못 하거나 미달이면 그대로 둬요. 작업은 새로 시작하지 않아요.',
  assign: '이 현장의 열린 알림을 담당 에이전트에게 맡겨요. 다음 점검(최대 10분)에 시작하고, 조사하고 고칠 수 있는 것만 고쳐요. 같은 알림은 하루 두 번까지, 두 번 막히면 멈추고 정하실 일로 올려요. 합치기·배포·재시작·삭제·실거래는 하지 않아요.',
};
const STARTS: ReadonlySet<CardAction> = new Set(['investigate', 'repair', 'retry', 'custom', 'regrade', 'assign']);

/** The newest press on a card. */
export function lastAct(st: ControlsState | null, key: string): CardActRecord | null {
  const acts = st?.cards?.acts ?? [];
  for (let i = acts.length - 1; i >= 0; i--) if (acts[i]!.card === key) return acts[i]!;
  return null;
}

/** How the job a press started is going, in a word: 진행 중 → 끝남 / 막힘. */
export function actState(a: CardActRecord | null, runs: RunItem[] | null): { word: string; tone: 'go' | 'ok' | 'bad' | 'info'; run: RunItem | null } | null {
  if (!a) return null;
  if (a.queued) return { word: '정하실 일에 올림', tone: 'info', run: null };
  if (!a.runId) return null;
  const r = runs?.find((x) => x.id === a.runId) ?? null;
  if (!r) return { word: '시작함', tone: 'go', run: null };
  if (r.live ?? r.alive) return { word: '진행 중', tone: 'go', run: r };
  if (r.statusKind === 'done') return { word: '끝남', tone: 'ok', run: r };
  if (r.statusKind === 'blocked') return { word: '막힘', tone: 'bad', run: r };
  if (r.statusKind === 'partial') return { word: '일부만 끝남', tone: 'bad', run: r };
  return { word: r.hasReport ? '끝남' : '멈춤', tone: r.hasReport ? 'ok' : 'bad', run: r };
}

/** Hidden from the 개요: muted (until a time) or tidied. */
export const isHidden = (st: ControlsState | null, key: string, now: number): boolean => {
  const until = st?.cards?.mutes[key];
  return (!!until && Date.parse(until) > now) || !!st?.cards?.tidied[key];
};

const errText = (err: unknown): string => (err instanceof Error && /[가-힣]/.test(err.message) ? err.message : '보내지 못했어요');

/**
 * One card's buttons: `main` up front (one or two), the rest and the 이렇게 해 줘 line under 더. `lead` comes first (a
 * 정하실 일 card's 승인·보류). Renders nothing without controls (read-only hub).
 */
export function CardButtons({ card, main, more = [], lead, onDetail, labels, solid = true, iconMore = false }: {
  card: CardBody; main: CardAction[]; more?: CardAction[]; lead?: ReactNode; onDetail?: () => void;
  /** A screen's own word for a button (NEXUS 홈: repair → '수리 맡기기'); the action and its confirm text stay the same. */
  labels?: Partial<Record<CardAction, string>>;
  /** The first button filled (the area's one main button); false keeps every button outlined. */
  solid?: boolean;
  /** 더 as a ⋯ icon button (시간이 새는 곳: a word on every row read as one more button). */
  iconMore?: boolean;
}) {
  const label = (a: CardAction) => labels?.[a] ?? CARD_LABEL[a];
  const ctl = useCtl();
  const [ask, setAsk] = useState<CardAction | null>(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [said, setSaid] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<RunItem | null>(null);
  const api = ctl?.feed.api;
  if (!ctl || !api?.cardAct) return lead ? <span className="cb">{lead}</span> : null;
  const st = ctl.feed.state;
  const last = lastAct(st, card.key);
  const state = actState(last, ctl.feed.runs);
  const send = async (action: CardAction) => {
    setBusy(true);
    try {
      const out = await api.cardAct!({ action, card, ...(action === 'custom' || (action !== 'regrade' && action !== 'assign' && STARTS.has(action) && note.trim()) ? { note: note.trim() } : {}) });
      setSaid({ text: out.say, tone: 'ok' });
      if (action === 'custom') { setNote(''); setOpen(false); }
      ctl.feed.refresh();
    } catch (err) { setSaid({ text: errText(err), tone: 'bad' }); throw err; } finally { setBusy(false); }
  };
  const press = (a: CardAction) => { if (busy) return; if (STARTS.has(a)) setAsk(a); else void send(a).catch(() => undefined); };
  const btn = (a: CardAction, solid = false) => (
    <button key={a} type="button" className={`cb-btn${solid ? ' solid' : ''}`} data-card-act={a} disabled={busy} title={CARD_WHAT[a]} onClick={() => press(a)}>{label(a)}</button>
  );
  const rest = [...more.filter((a) => a !== 'custom')];
  return (
    <span className="cb" data-card={card.key}>
      <span className="cb-row">
        {lead}
        {main.map((a, i) => btn(a, solid && i === 0 && !lead))}
        {iconMore
          ? <button type="button" className="cb-btn more icon" aria-expanded={open} aria-label={open ? '메뉴 접기' : '더 보기'} title={open ? '메뉴 접기' : '더 보기'} onClick={() => setOpen((o) => !o)}><MoreIcon /></button>
          : <button type="button" className="cb-btn more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? '접기' : '더'}</button>}
        {state && (
          <span className={`cb-state ${state.tone}`} role="status" data-card-state={state.word}>
            {state.tone === 'go' && <i className="ov-pulse" aria-hidden="true" />}{label(last!.action)} · {state.word}
            {state.run?.hasReport && <button type="button" className="ov-link" onClick={() => setReport(state.run)}>보고서</button>}
          </span>
        )}
      </span>
      {said && !state && <span className={`cb-said ${said.tone}`} role="status">{said.text}</span>}
      {said?.tone === 'bad' && state && <span className="cb-said bad" role="status">{said.text}</span>}
      {open && (
        <span className="cb-more">
          {(rest.length > 0 || onDetail) && <span className="cb-row">{rest.map((a) => btn(a))}{onDetail && <button type="button" className="cb-btn" onClick={onDetail}>자세히</button>}</span>}
          <form className="cb-say" onSubmit={(e) => { e.preventDefault(); if (note.trim()) setAsk('custom'); }}>
            <input type="text" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="이렇게 해 줘: 한 줄로 지시" aria-label={`${card.text ?? card.key} 지시`} />
            <button type="submit" className="cb-btn solid" disabled={!note.trim() || busy} data-card-act="custom">보내기</button>
          </form>
        </span>
      )}
      {ask && (
        <CtlConfirm title={`${label(ask)}: ${card.text ?? ''}`.slice(0, 90)} confirmLabel={ask === 'custom' ? '이대로 시작' : ask === 'regrade' ? '다시 채점' : ask === 'assign' ? '맡기기' : '시작'} onClose={() => setAsk(null)} onConfirm={() => send(ask)}>
          <p>{CARD_WHAT[ask]}</p>
          {ask === 'regrade'
            ? <p className="ctl-muted">채점은 다른 계정의 모델을 한 번 써요. 수리의 합치기·재시작이 끝나기 전에 누르면 같은 점수가 나올 수 있어요.</p>
            : ask === 'assign'
              ? <p className="ctl-muted">Claude Sonnet 으로 시작하고, 자리가 없으면 기다려요.</p>
              : <>{note.trim() && <p className="ctl-muted">덧붙일 지시: {note.trim()}</p>}<p className="ctl-muted">Claude(Fable, 한도가 차면 Opus)로 시작하고, 쓸 수 없으면 Codex·Hermes 로 넘겨요.</p></>}
        </CtlConfirm>
      )}
      {report && <RunViewer run={report} what="report" onClose={() => setReport(null)} />}
    </span>
  );
}

/** A group card's word for a button: the same action on every card under it. */
export const GROUP_LABEL: Partial<Record<CardAction, string>> = { repair: '한꺼번에 고쳐서 다시', regrade: '한꺼번에 다시 채점', tidy: '모두 치우기', mute: '모두 알림 끄기' };

/**
 * One set of buttons for cards that stopped for the same reason (시간이 새는 곳 묶음): `main` is one button, the rest is under
 * the ⋯ menu. A press sends the action to each card in turn, after one confirm when it starts work, and says how many went.
 */
export function GroupButtons({ cards, main, more = [], solid = true }: { cards: CardBody[]; main: CardAction; more?: CardAction[]; solid?: boolean }) {
  const ctl = useCtl();
  const [ask, setAsk] = useState<CardAction | null>(null);
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);
  const [busy, setBusy] = useState(false);
  const api = ctl?.feed.api;
  if (!ctl || !api?.cardAct || !cards.length) return null;
  const label = (a: CardAction) => GROUP_LABEL[a] ?? CARD_LABEL[a];
  const send = async (action: CardAction) => {
    setBusy(true);
    let ok = 0, last: unknown = null;
    try {
      for (const card of cards) { try { await api.cardAct!({ action, card }); ok++; } catch (err) { last = err; } }
      if (!ok) throw last instanceof Error ? last : new Error('보내지 못했어요');
      setSaid({ text: ok === cards.length ? `${ok}건 모두 보냈어요` : `${cards.length}건 중 ${ok}건 보냈어요${last ? ` · ${errText(last)}` : ''}`, tone: ok === cards.length ? 'ok' : 'bad' });
      ctl.feed.refresh();
    } catch (err) { setSaid({ text: errText(err), tone: 'bad' }); throw err; } finally { setBusy(false); }
  };
  const press = (a: CardAction) => { if (busy) return; if (STARTS.has(a)) setAsk(a); else void send(a).catch(() => undefined); };
  const btn = (a: CardAction, fill = false) => (
    <button key={a} type="button" className={`cb-btn${fill ? ' solid' : ''}`} data-card-act={a} data-group-act={a} disabled={busy} title={CARD_WHAT[a]} onClick={() => press(a)}>{label(a)}</button>
  );
  return (
    <span className="cb" data-card-group={cards.length}>
      <span className="cb-row">
        {btn(main, solid)}
        {more.length > 0 && <button type="button" className="cb-btn more icon" aria-expanded={open} aria-label={open ? '메뉴 접기' : '더 보기'} title={open ? '메뉴 접기' : '더 보기'} onClick={() => setOpen((o) => !o)}><MoreIcon /></button>}
        {said && <span className={`cb-said ${said.tone}`} role="status">{said.text}</span>}
      </span>
      {open && <span className="cb-more"><span className="cb-row">{more.map((a) => btn(a))}</span></span>}
      {ask && (
        <CtlConfirm title={`${label(ask)}: ${cards.length}건`} confirmLabel={ask === 'regrade' ? `${cards.length}건 다시 채점` : `${cards.length}건 시작`} onClose={() => setAsk(null)} onConfirm={() => send(ask)}>
          <p>{CARD_WHAT[ask]}</p>
          <p className="ctl-muted">{cards.length}건에 하나씩 따로 보내요: {cards.map((c) => c.who ?? c.text).filter(Boolean).join(', ')}</p>
        </CtlConfirm>
      )}
    </span>
  );
}
