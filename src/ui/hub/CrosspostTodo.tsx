/**
 * 영상 › Shorts 공장 › 크로스포스팅 할 일 (status.json `crosspost_todo`, parsed in src/server/hub/shorts.ts).
 * Three groups — 봇이 처리 중 · 오너가 할 일 · 결정 대기 — each a set of cards (one per merge_key) with a row per channel.
 * Every button opens CtlConfirm first; only its confirm button reaches POST /api/hub/ctl/shorts/crosspost. The script rebuilds
 * status.json and may answer with fresh counts: those show on the badges at once, and `onChanged` refetches so the list itself
 * comes from the rebuilt file — a handled row stays marked only until that refresh drops it. Bot retries are queued for the
 * daily 11:00 KST routine; nothing drives a browser right away.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SfCrosspostCard, SfCrosspostGroup, SfCrosspostItem, SfCrosspostOp, SfCrosspostTodo } from '../../shared/hub-types';
import { SF_CROSSPOST_GROUPS } from '../../shared/hub-types';
import { copyText } from '../clipboard';
import type { CtlApi } from './controls/api';
import { CtlConfirm } from './controls/Confirm';
import { relTime } from './time';

export type CrosspostApi = Pick<CtlApi, 'crosspost'>;

/** Keep diagnostic strings available, but outside the normal reading flow. */
export function VideoText({ text, fallback = '세부 내용 확인이 필요해요' }: { text: string | null | undefined; fallback?: string }) {
  if (!text) return null;
  const diagnostic = /(?:\b[\w.-]+\.(?:jsonl?|py|md|mp4|sh)\b|[\w.-]+\/[\w.-]+|\b[a-z]+_[a-z_]+\b|\b(?:queued|invalid|unknown|timeout|stale|SDK|Schema|commit|push)\b)/i.test(text) || !/[가-힣]/.test(text);
  return diagnostic ? <><span>{fallback}</span><details className="sf-raw"><summary>원문 보기</summary><pre>{text}</pre></details></> : <>{text}</>;
}

export const videoTime = (iso: string | null | undefined, now: number): string => !iso || !Number.isFinite(Date.parse(iso)) ? '시각 미보고' : `${kstDay(iso).replace(/\(.\)/, '')} KST · ${relTime(iso, now)}`;

export const XP_GROUP_KO: Record<SfCrosspostGroup, { title: string; sub: string; empty: string }> = {
  bot: { title: '봇이 처리 중', sub: '손대지 않아도 봇이 이어서 해요. 재시도는 매일 11:00 정기 작업이 대기열에서 꺼내 처리해요.', empty: '봇이 붙잡고 있는 일이 없어요.' },
  owner: { title: '오너가 할 일', sub: '앱에서 직접 해야 하는 일이에요. 마친 채널은 완료로 표시해 주세요.', empty: '지금 직접 할 일은 없어요.' },
  decision: { title: '결정 대기', sub: '정해 주시면 기록해 둬요. 계정을 대신 만들지는 않아요.', empty: '기다리는 결정이 없어요.' },
};
const PLATFORM_KO: Record<string, string> = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube', x: 'X', facebook: 'Facebook' };
export const platformKo = (p: string | null): string | null => (p ? p.split('/').map((x) => PLATFORM_KO[x.trim()] ?? x.trim()).filter(Boolean).join(' · ') : null);

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const KST_PARTS = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false });
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
/** `11-08(일) 00:00` in Seoul time. */
export function kstDay(iso: string): string {
  const p: Record<string, string> = {};
  for (const x of KST_PARTS.formatToParts(new Date(iso))) p[x.type] = x.value;
  return `${p.month}-${p.day}(${DOW[WD[p.weekday ?? ''] ?? 0]}) ${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
}
/** What is left until `ms`: `1일 5시간` · `3시간 12분` · `12분` · `1분 미만`. */
export function remaining(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 1) return '1분 미만';
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d) return h ? `${d}일 ${h}시간` : `${d}일`;
  if (h) return mm ? `${h}시간 ${mm}분` : `${h}시간`;
  return `${mm}분`;
}
/** The daily KST routine that drains the retry queue. */
export const XP_RETRY_AT = '11:00';
export const XP_RETRY_NEXT = `다음 자동 재시도 ${XP_RETRY_AT}`;
export const XP_RETRY_QUEUED = `${XP_RETRY_AT} 재시도 대기열에 넣었어요`;
const lockLeft = (it: SfCrosspostItem, now: number): number | null => {
  const ms = it.blockedUntil ? Date.parse(it.blockedUntil) : NaN;
  return Number.isFinite(ms) && ms > now ? ms - now : null;
};

const URL_IN = /https?:\/\/\S+/g;
/** `how` as steps without the URL (the URL has its own copy button); an emptied last step becomes "유튜브 주소 붙여넣기". */
export function howSteps(how: string | null): string[] {
  if (!how) return [];
  return how.split(/\s*>\s*/).map((s) => { const had = URL_IN.test(s); URL_IN.lastIndex = 0; const t = s.replace(URL_IN, '').replace(/\s+/g, ' ').trim(); return t || (had ? '유튜브 주소 붙여넣기' : ''); }).filter(Boolean);
}
/** `@gunggeum_1min` from a YouTube channel URL; the host + path otherwise. */
export const urlLabel = (u: string): string => { try { const x = new URL(u); const seg = x.pathname.split('/').filter(Boolean); return seg.find((s) => s.startsWith('@')) ?? `${x.host}${x.pathname}`.replace(/\/$/, ''); } catch { return u; } };

type Settled = { op: SfCrosspostOp; choice?: string; result: 'ok' | 'noop' };
type Ask = { item: SfCrosspostItem; card: SfCrosspostCard; op: SfCrosspostOp; choice?: string };

function confirmCopy(a: Ask): { title: string; body: string; label: string } {
  const who = a.item.channelId ? a.item.channel ?? '채널 미확인' : a.card.title;
  if (a.op === 'done') return { title: `${who} — 완료로 표시할까요?`, body: `${a.card.title}을(를) 마쳤을 때만 눌러 주세요. 표시하면 이 채널은 할 일 목록에서 빠져요.`, label: '완료로 표시' };
  if (a.op === 'retry') return { title: `${who} — 재시도 대기열에 넣을까요?`, body: `재시도 대기열에 넣어요. 바로 실행되지는 않고, 매일 ${XP_RETRY_AT} 정기 작업이 대기열을 꺼내 다시 시도해요. (${XP_RETRY_NEXT})`, label: '대기열에 넣기' };
  const defer = a.choice === '보류' || a.choice === 'defer';
  return { title: `${a.card.title} — ‘${a.choice}’(으)로 정할까요?`, body: defer ? '보류로 기록해요. 항목은 목록에 그대로 남아 나중에 다시 정할 수 있어요.' : '선택만 기록해요. 계정을 대신 만들지는 않아요 — 만든 뒤 완료로 닫아 주세요.', label: defer ? '보류로 기록' : '이대로 정하기' };
}

export function Toast({ text }: { text: string | null }) {
  return <div className={`sf-xp-toast${text ? ' on' : ''}`} role="status" aria-live="polite">{text ?? ''}</div>;
}

function OwnerRow({ it, steps, settled, onAsk, onCopy, can }: { it: SfCrosspostItem; steps: string[] | null; settled?: Settled; onAsk: (op: SfCrosspostOp) => void; onCopy: (u: string) => void; can: boolean }) {
  return (
    <li className={`sf-xp-row${settled ? ' settled' : ''}`} data-testid={`sf-xp-row-${it.id}`}>
      <div className="sf-xp-who">
        <b>{it.channel ?? '전체 채널'}</b>
        {it.youtubeUrl && <span className="sf-xp-handle">{urlLabel(it.youtubeUrl)}</span>}
        {steps && steps.length > 0 && <span className="sf-xp-how">{steps.join(' › ')}</span>}
      </div>
      <div className="sf-xp-acts">
        {it.youtubeUrl && <button type="button" className="ctl-btn ghost sm" onClick={() => onCopy(it.youtubeUrl!)} aria-label={`${it.channel ?? ''} 유튜브 주소 복사`}>주소 복사</button>}
        {settled ? <span className="sf-xp-ok">완료로 표시했어요</span>
          : it.ops.includes('done') && <button type="button" className="ctl-btn solid sm" disabled={!can} onClick={() => onAsk('done')}>완료로 표시</button>}
      </div>
    </li>
  );
}

function BotRow({ it, now, settled, onAsk, can, showLock }: { it: SfCrosspostItem; now: number; settled?: Settled; onAsk: (op: SfCrosspostOp) => void; can: boolean; showLock: boolean }) {
  const left = lockLeft(it, now);
  const state = left !== null ? (showLock ? `잠금 · ${remaining(left)} 남음` : '잠금 대기') : settled ? XP_RETRY_NEXT : it.attempts ? '다시 시도할 수 있어요' : '봇 차례를 기다리는 중';
  return (
    <li className={`sf-xp-row${settled ? ' settled' : ''}`} data-testid={`sf-xp-row-${it.id}`} data-locked={left !== null ? 'yes' : 'no'}>
      <div className="sf-xp-who">
        <b>{it.channel ?? '전체 채널'}</b>
        <span className={`sf-xp-state${left !== null ? ' lock' : ''}`}>{state}{it.attempts > 0 && ` · 시도 ${it.attempts}회`}</span>
        {it.lastError && <div className="sf-xp-err"><VideoText text={it.lastError} fallback="이전 시도를 마치지 못했어요. 조건을 확인한 뒤 재시도를 요청해 주세요." /></div>}
      </div>
      <div className="sf-xp-acts">
        {settled ? <span className="sf-xp-ok">{XP_RETRY_QUEUED}</span>
          : it.ops.includes('retry') && (left !== null
            ? <button type="button" className="ctl-btn ghost sm sf-xp-locked" disabled aria-label={`잠금 중 · ${remaining(left)} 남음`}>{remaining(left)} 뒤 가능</button>
            : <button type="button" className="ctl-btn ghost sm" disabled={!can} onClick={() => onAsk('retry')}>재시도 요청</button>)}
      </div>
    </li>
  );
}

function DecisionBody({ it, now, settled, onAsk, can }: { it: SfCrosspostItem; now: number; settled?: Settled; onAsk: (op: SfCrosspostOp, choice: string) => void; can: boolean }) {
  const choice = settled?.choice ?? it.choice;
  const deferred = settled ? settled.choice === '보류' || settled.choice === 'defer' : it.deferred;
  const status = !choice ? '아직 정하지 않았어요' : deferred ? `보류 중${!settled && it.decidedAt ? ` · ${videoTime(it.decidedAt, now)}` : ''}` : `‘${choice}’(으)로 기록됨${!settled && it.decidedAt ? ` · ${videoTime(it.decidedAt, now)}` : ''}`;
  const names = it.channels.length ? it.channels : it.channel ? it.channel.split(' · ') : [];
  return (
    <div className="sf-xp-dec" data-testid={`sf-xp-row-${it.id}`}>
      {names.length > 0 && <ul className="sf-xp-chans" aria-label="해당 채널">{names.map((n) => <li key={n}>{n}</li>)}</ul>}
      <p className={`sf-xp-decstate${choice ? (deferred ? ' deferred' : ' chosen') : ''}`}>{status}</p>
      {it.ops.includes('decide') && (
        <div className="sf-xp-opts" role="group" aria-label={`${it.title} 선택지`}>
          {(it.options ?? []).map((o, index) => {
            const on = choice === o;
            const defer = o === '보류';
            return <button key={o} type="button" className={`ctl-btn sm ${on || (!choice && index === 0 && !defer) ? 'solid' : 'ghost'}${on ? ' on' : ''}`} aria-pressed={on} disabled={!can} onClick={() => onAsk('decide', o)}>{o} 선택 기록</button>;
          })}
        </div>
      )}
    </div>
  );
}

function Card({ card, items, now, settled, onAsk, onCopy, can }: { card: SfCrosspostCard; items: SfCrosspostItem[]; now: number; settled: Record<string, Settled>; onAsk: (a: Ask) => void; onCopy: (u: string) => void; can: boolean }) {
  const first = items[0]!;
  const plat = platformKo(first.platform);
  const open = items.filter((it) => !settled[it.id] || card.group === 'decision').length;
  // owner: the steps once on the card when every channel shares them; per row otherwise
  const stepsBy = items.map((it) => howSteps(it.how));
  const shared = card.group === 'owner' && stepsBy.length > 0 && stepsBy.every((s) => s.join('>') === stepsBy[0]!.join('>')) ? stepsBy[0]! : null;
  // bot: a lock every row shares is said once, with the unlock time
  const locks = card.group === 'bot' ? [...new Set(items.map((it) => (lockLeft(it, now) !== null ? it.blockedUntil : null)))] : [];
  const sharedLock = locks.length === 1 && locks[0] ? locks[0] : null;
  // bot: once under the header when any row is unlocked (a locked row keeps its countdown and never claims 11:00)
  const anyUnlocked = card.group === 'bot' && items.some((it) => lockLeft(it, now) === null);
  return (
    <article className={`sf-xp-card g-${card.group}`} data-testid={`sf-xp-card-${card.mergeKey}`}>
      <header className="sf-xp-ch">
        {plat && <span className="sf-xp-plat">{plat}</span>}
        <h4>{card.title}</h4>
        <span className="sf-xp-sum">{card.group === 'decision' ? card.summary ?? `${first.channels.length}개 채널` : open === items.length ? (card.summary ?? `${items.length}개 채널`) : `${items.length}개 중 ${open}개 남음`}</span>
      </header>
      {shared && shared.length > 0 && <ol className="sf-xp-steps" aria-label="하는 법">{shared.map((s, i) => <li key={i}>{s}</li>)}</ol>}
      {anyUnlocked && <p className="sf-xp-next" data-testid={`sf-xp-next-${card.mergeKey}`}>{XP_RETRY_NEXT}</p>}
      {sharedLock && <p className="sf-xp-lock"><span>잠금 해제</span><b>{kstDay(sharedLock)}</b><span className="sf-xp-left">{remaining(Date.parse(sharedLock) - now)} 남음</span></p>}
      {card.group === 'decision'
        ? items.map((it) => <DecisionBody key={it.id} it={it} now={now} settled={settled[it.id]} can={can} onAsk={(op, choice) => onAsk({ item: it, card, op, choice })} />)
        : (
          <ul className="sf-xp-rows">
            {items.map((it, i) => card.group === 'owner'
              ? <OwnerRow key={it.id} it={it} steps={shared ? null : stepsBy[i]!} settled={settled[it.id]} can={can} onCopy={onCopy} onAsk={(op) => onAsk({ item: it, card, op })} />
              : <BotRow key={it.id} it={it} now={now} settled={settled[it.id]} can={can} showLock={!sharedLock} onAsk={(op) => onAsk({ item: it, card, op })} />)}
          </ul>
        )}
    </article>
  );
}

export function CrosspostTodo({ todo, now, api, onChanged }: { todo: SfCrosspostTodo; now: number; /** null = no hub controls here: the buttons are drawn but off. */ api: CrosspostApi | null; onChanged?: () => void }) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [settled, setSettled] = useState<Record<string, Settled>>({});
  const [toast, setToast] = useState<string | null>(null);
  // Counts the action answered with: the badges move at once; the next `todo` (the refetch) replaces them. Rows only change via todo.
  const [countsOverride, setCountsOverride] = useState<SfCrosspostTodo['counts'] | null>(null);
  useEffect(() => { setCountsOverride(null); }, [todo]);
  const counts = countsOverride ?? todo.counts;
  const toastT = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (toastT.current) clearTimeout(toastT.current); }, []);
  // A refreshed todo that no longer carries an id has nothing left to mark.
  useEffect(() => { setSettled((s) => { const keep = Object.fromEntries(Object.entries(s).filter(([id]) => todo.items.some((it) => it.id === id))); return Object.keys(keep).length === Object.keys(s).length ? s : keep; }); }, [todo]);
  const say = useCallback((t: string) => { setToast(t); if (toastT.current) clearTimeout(toastT.current); toastT.current = setTimeout(() => setToast(null), 1800); }, []);
  const onCopy = useCallback((u: string) => { void copyText(u).then((ok) => say(ok ? '복사됨' : '복사하지 못했어요')); }, [say]);
  const byId = useMemo(() => new Map(todo.items.map((it) => [it.id, it])), [todo.items]);
  const can = api !== null;

  const isRecorded = (it: SfCrosspostItem) => { const choice = settled[it.id]?.choice ?? it.choice; return it.group === 'decision' && !!choice && choice !== '보류' && choice !== 'defer'; };
  const groups = (['owner', 'decision', 'bot'] as const).map((g) => ({ g, cards: todo.cards.filter((c) => c.group === g && c.itemIds.some((id) => { const it = byId.get(id); return it && !isRecorded(it); })) }));
  const groupCount = (g: SfCrosspostGroup) => g === 'decision' ? todo.items.filter((it) => it.group === 'decision' && !isRecorded(it)).length : counts?.[g] ?? 0;
  const copy = ask ? confirmCopy(ask) : null;
  return (
    <section className="sec open-static sf-sec sf-xp" data-testid="sf-crosspost" aria-label="크로스포스팅 할 일">
      <div className="sh"><span className="sec-title">크로스포스팅 할 일</span>{todo.updatedAt && <span className="n">{videoTime(todo.updatedAt, now)} 정리</span>}</div>
      <div className="b">
        {todo.error ? <div className="sec-empty">{todo.error}</div> : (
          <>
            <nav className="sf-xp-tally" aria-label="묶음별 개수">
              {SF_CROSSPOST_GROUPS.map((g) => (
                <a key={g} href={`#sf-xp-${g}`} className={`sf-xp-tile g-${g}${groupCount(g) ? '' : ' zero'}`} data-testid={`sf-xp-tally-${g}`}>
                  <span className="sf-xp-tile-l">{XP_GROUP_KO[g].title} 보기</span>
                  <b>{groupCount(g)}</b>
                </a>
              ))}
            </nav>
            {!can && <p className="sf-rule">버튼은 허브 제어가 연결된 화면에서 쓸 수 있어요.</p>}
            {groups.map(({ g, cards }) => (
              <div key={g} className={`sf-xp-group g-${g}`} id={`sf-xp-${g}`} data-testid={`sf-xp-group-${g}`}>
                <div className="sf-xp-gh">
                  <h3>{XP_GROUP_KO[g].title}</h3>
                  <span className="sf-xp-badge" aria-label={`${groupCount(g)}건`}>{groupCount(g)}</span>
                  <p>{XP_GROUP_KO[g].sub}</p>
                </div>
                {!cards.length ? <div className="sf-xp-none">{XP_GROUP_KO[g].empty}</div> : (
                  <div className="sf-xp-cards">
                    {cards.map((c) => {
                      const items = c.itemIds.map((id) => byId.get(id)).filter((x): x is SfCrosspostItem => !!x && !isRecorded(x));
                      return items.length ? <Card key={c.mergeKey} card={c} items={items} now={now} settled={settled} onAsk={setAsk} onCopy={onCopy} can={can} /> : null;
                    })}
                  </div>
                )}
              </div>
            ))}
            {todo.items.some(isRecorded) && <details className="sf-recorded"><summary>기록한 결정</summary>{todo.cards.filter((c) => c.group === 'decision').map((c) => {
              const items = c.itemIds.map((id) => byId.get(id)).filter((x): x is SfCrosspostItem => !!x && isRecorded(x));
              return items.length ? <Card key={c.mergeKey} card={c} items={items} now={now} settled={settled} onAsk={setAsk} onCopy={onCopy} can={can} /> : null;
            })}</details>}
          </>
        )}
      </div>
      <Toast text={toast} />
      {ask && copy && api && (
        <CtlConfirm title={copy.title} confirmLabel={copy.label} onClose={() => setAsk(null)}
          onConfirm={async () => {
            const r = await api.crosspost(ask.op === 'decide' ? { id: ask.item.id, op: 'decide', choice: ask.choice! } : { id: ask.item.id, op: ask.op });
            setSettled((s) => ({ ...s, [ask.item.id]: { op: ask.op, ...(ask.choice !== undefined ? { choice: ask.choice } : {}), result: r.result } }));
            if (r.counts) setCountsOverride(r.counts);
            say(ask.op === 'done' ? (r.result === 'noop' ? '이미 완료돼 있어요' : '완료로 표시했어요') : ask.op === 'retry' ? XP_RETRY_QUEUED : '선택을 기록했어요');
            onChanged?.();
          }}>
          <p>{copy.body}</p>
        </CtlConfirm>
      )}
    </section>
  );
}
