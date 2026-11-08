/**
 * 영상 › Shorts 공장 › 공장 막힌 작업 (status.json `factory_blockers`, parsed in src/server/hub/shorts.ts) and its views plan, plus the
 * quiet 참고 트렌드 block (`trend_refs`). The same three groups as CrosspostTodo — 봇이 처리 중 · 오너가 할 일 · 결정 대기 — and the
 * same lacquer card styles (`sf-xp-*`); the rows differ (a factory item is one task with a why and a next step, not a channel).
 * Every button opens CtlConfirm first; only its confirm reaches POST /api/hub/ctl/shorts/factory. A retry only queues a request,
 * 완료 only records a mark, a decision only records the choice: nothing here renders, uploads, pushes or opens a browser.
 * After a success the answered counts move the badges at once and `onChanged` refetches the rebuilt status.json.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SfCrosspostGroup, SfCrosspostOp, SfFactoryBlockers, SfFactoryCard, SfFactoryItem, SfTrendRefs, SfViewsPlan } from '../../shared/hub-types';
import { SF_CROSSPOST_GROUPS } from '../../shared/hub-types';
import type { CtlApi } from './controls/api';
import { CtlConfirm } from './controls/Confirm';
import { Toast, XP_GROUP_KO, VideoText, videoTime } from './CrosspostTodo';
import { relTime } from './time';

export type FactoryApi = Pick<CtlApi, 'factory'>;

export const FB_GROUP_KO: Record<SfCrosspostGroup, { title: string; sub: string; empty: string }> = {
  bot: { title: XP_GROUP_KO.bot.title, sub: '봇 쪽 작업이에요. 재시도 요청은 대기열에만 들어가고, 렌더·업로드를 바로 돌리지 않아요.', empty: '봇이 붙잡고 있는 일이 없어요.' },
  owner: { title: XP_GROUP_KO.owner.title, sub: '직접 확인해야 하는 일이에요. 완료는 표시만 남기고 실제 반영을 대신하지 않아요.', empty: '지금 직접 할 일은 없어요.' },
  decision: { title: XP_GROUP_KO.decision.title, sub: '정해 주시면 선택만 기록해요. 유료 도구·계정·공개는 자동으로 실행되지 않아요.', empty: '기다리는 결정이 없어요.' },
};
export const FB_RETRY_QUEUED = '재시도 요청을 대기열에 넣었어요';
export const FB_REVIEW_WAIT = '시험편 영상과 장면표가 준비되면 완료할 수 있어요';
const isDefer = (c: string | undefined | null) => c === '보류' || c === 'defer';
const int = (v: number | null) => (v === null ? null : v.toLocaleString('en-US'));

type Settled = { op: SfCrosspostOp; choice?: string; result: 'ok' | 'noop' };
type Ask = { item: SfFactoryItem; op: SfCrosspostOp; choice?: string };

function confirmCopy(a: Ask): { title: string; body: string; label: string } {
  if (a.op === 'retry') {
    const after = a.item.blockedBy.length ? ' 먼저 끝나야 할 일이 남아 있어, 그 일이 끝난 뒤에 처리돼요.' : '';
    return { title: `${a.item.title} — 재시도를 요청할까요?`, body: `요청만 대기열에 넣어요. 자동 렌더·업로드는 하지 않아요.${after}`, label: '요청 넣기' };
  }
  if (a.op === 'done') return { title: `${a.item.title} — 완료로 표시할까요?`, body: '완료 표시만 기록해요. 실제 반영이나 연결을 대신 실행하지 않아요 — 직접 마친 뒤에만 눌러 주세요.', label: '완료로 표시' };
  return {
    title: `${a.item.title} — ‘${a.choice}’(으)로 기록할까요?`,
    body: isDefer(a.choice) ? '보류로 기록해요. 항목은 목록에 그대로 남아 나중에 다시 정할 수 있어요.' : '선택만 기록해요. 유료 도구·계정·공개·예약은 자동으로 실행되지 않고, 항목은 목록에 남아요.',
    label: isDefer(a.choice) ? '보류로 기록' : '선택 기록',
  };
}

/* ───────── 조회수 개선 계획 (factory_blockers.views_plan) ───────── */

export function ViewsPlan({ plan, now }: { plan: SfViewsPlan; now: number }) {
  const applied = plan.changes.filter((c) => c.status === 'applied').length;
  const stats = [
    plan.videos !== null && `공개 영상 ${int(plan.videos)}편`,
    plan.totalViews !== null && `조회 합계 ${int(plan.totalViews)}`,
    plan.maxViews !== null && `최고 ${int(plan.maxViews)}`,
  ].filter(Boolean) as string[];
  return (
    <div className="sf-vp" data-testid="sf-views-plan">
      <div className="sf-vp-head">
        <span className="sf-vp-k">조회수 개선 계획</span>
        {plan.changes.length > 0 && <span className="sf-vp-tally">적용 {applied} · 대기 {plan.changes.length - applied}</span>}
      </div>
      {plan.headline && <p className="sf-vp-headline">{plan.headline}</p>}
      <p className="sf-vp-stats">{stats.length ? stats.join(' · ') : '조회 수치 미수집'}{plan.collectedAt && ` · ${relTime(plan.collectedAt, now)} 수집`}</p>
      {plan.changes.length > 0 ? (
        <ol className="sf-vp-list" aria-label="바꾸는 다섯 가지">
          {plan.changes.map((c) => (
            <li key={c.id} className={`sf-vp-row ${c.status}`} data-testid={`sf-vp-${c.id}`} data-status={c.status}>
              <span className="sf-vp-state">{c.status === 'applied' ? '적용' : '대기'}</span>
              <div className="sf-vp-txt"><b>{c.title}</b>{c.why && <span>{c.why}</span>}</div>
            </li>
          ))}
        </ol>
      ) : <div className="sf-xp-none">정리된 변경 항목이 아직 없어요.</div>}
      <p className="sf-rule">적용은 제작 규칙에 반영됐다는 뜻이에요 · 새 영상의 조회 성과를 입증한 건 아니에요.{plan.limitations ? ' 클릭률·시청 유지율은 아직 없어요.' : ''}</p>
    </div>
  );
}

/* ───────── cards ───────── */

function ItemBody({ it, byId, settled, onAsk, can }: { it: SfFactoryItem; byId: Map<string, SfFactoryItem>; settled?: Settled; onAsk: (op: SfCrosspostOp, choice?: string) => void; can: boolean }) {
  const before = it.blockedBy.map((id) => byId.get(id)?.title ?? null);
  const known = before.filter((t): t is string => t !== null);
  const unknown = before.length - known.length;
  const reviewWait = it.group === 'owner' && it.reviewReady === false;
  const choice = settled?.choice ?? it.choice;
  const deferred = settled ? isDefer(settled.choice) : it.deferred;
  return (
    <div className="sf-fb-body" data-testid={`sf-fb-row-${it.id}`}>
      <dl className="sf-fb-facts">
        {it.nextStep && <div><dt>다음 단계</dt><dd><VideoText text={it.nextStep} /></dd></div>}
        {before.length > 0 && <div className="wait"><dt>먼저 끝나야 할 일</dt><dd>{known.length ? known.join(' · ') : '선행 작업'}{unknown > 0 && known.length > 0 ? ` 외 ${unknown}건` : ''}</dd></div>}
        {it.waitFor && <div className="wait"><dt>기다리는 조건</dt><dd><VideoText text={it.waitFor} /></dd></div>}
        {it.waitingCount !== null && it.waitingCount > 0 && <div><dt>대기 영상</dt><dd>{int(it.waitingCount)}편</dd></div>}
        {it.scope && <div><dt>범위</dt><dd><VideoText text={it.scope} /></dd></div>}
      </dl>
      {it.lastError && <div className="sf-xp-err"><VideoText text={it.lastError} fallback="이전 작업을 마치지 못했어요. 다음 단계를 확인해 주세요." /></div>}
      {it.targetKey === 'crosspost_todo' && <a className="sf-fb-ptr" href="#sf-xp-owner" data-testid={`sf-fb-ptr-${it.id}`}>크로스포스팅 할 일에서 채널별로 보기</a>}
      {reviewWait && !settled && <p className="sf-fb-note" data-testid={`sf-fb-review-${it.id}`}>{FB_REVIEW_WAIT}</p>}
      {it.group === 'decision' ? (
        <>
          <p className={`sf-xp-decstate${choice ? (deferred ? ' deferred' : ' chosen') : ''}`}>{!choice ? '아직 정하지 않았어요' : deferred ? '보류 중' : `‘${choice}’(으)로 기록됨`}</p>
          {it.ops.includes('decide') && (
            <div className="sf-xp-opts" role="group" aria-label={`${it.title} 선택지`}>
              {(it.options ?? []).map((o, index) => {
                const on = choice === o;
                return <button key={o} type="button" className={`ctl-btn sm ${on || (!choice && index === 0 && !isDefer(o)) ? 'solid' : 'ghost'}${on ? ' on' : ''}`} aria-pressed={on} disabled={!can} onClick={() => onAsk('decide', o)}>{o} 선택 기록</button>;
              })}
            </div>
          )}
        </>
      ) : (
        <div className="sf-fb-acts">
          {it.group === 'bot' && <span className="sf-xp-state">{it.attempts ? `요청 ${it.attempts}회 · 처리 대기` : '봇 차례를 기다리는 중'}</span>}
          {settled
            ? <span className="sf-xp-ok">{settled.op === 'retry' ? (settled.result === 'noop' ? '이미 대기열에 있어요' : FB_RETRY_QUEUED) : settled.result === 'noop' ? '이미 완료돼 있어요' : '완료로 표시했어요'}</span>
            : it.ops.includes('retry') ? <button type="button" className="ctl-btn ghost sm" disabled={!can} onClick={() => onAsk('retry')}>재시도 요청</button>
            : it.ops.includes('done') ? <button type="button" className="ctl-btn solid sm" disabled={!can || reviewWait} aria-label={reviewWait ? `완료로 표시 · ${FB_REVIEW_WAIT}` : undefined} onClick={() => onAsk('done')}>완료로 표시</button>
            : null}
        </div>
      )}
    </div>
  );
}

function Card({ card, items, byId, now, settled, onAsk, can }: { card: SfFactoryCard; items: SfFactoryItem[]; byId: Map<string, SfFactoryItem>; now: number; settled: Record<string, Settled>; onAsk: (a: Ask) => void; can: boolean }) {
  const first = items[0]!;
  const done = items.every((it) => settled[it.id] && card.group !== 'decision');
  return (
    <article className={`sf-xp-card sf-fb-card g-${card.group}${done ? ' settled' : ''}`} data-testid={`sf-fb-card-${card.mergeKey}`}>
      <header className="sf-xp-ch">
        <h4>{card.title}</h4>
        {first.since && <span className="sf-xp-sum">{videoTime(first.since, now)}부터</span>}
      </header>
      {(card.summary ?? first.why) && <div className="sf-fb-why"><VideoText text={card.summary ?? first.why} /></div>}
      {items.map((it) => <ItemBody key={it.id} it={it} byId={byId} settled={settled[it.id]} can={can} onAsk={(op, choice) => onAsk({ item: it, op, ...(choice !== undefined ? { choice } : {}) })} />)}
    </article>
  );
}

export function FactoryBlockers({ fb, now, api, onChanged }: { fb: SfFactoryBlockers; now: number; /** null = no hub controls here: the buttons are drawn but off. */ api: FactoryApi | null; onChanged?: () => void }) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [settled, setSettled] = useState<Record<string, Settled>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [countsOverride, setCountsOverride] = useState<SfFactoryBlockers['counts']>(null);
  useEffect(() => { setCountsOverride(null); }, [fb]);
  useEffect(() => { setSettled((s) => { const keep = Object.fromEntries(Object.entries(s).filter(([id]) => fb.items.some((it) => it.id === id))); return Object.keys(keep).length === Object.keys(s).length ? s : keep; }); }, [fb]);
  const toastT = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (toastT.current) clearTimeout(toastT.current); }, []);
  const say = useCallback((t: string) => { setToast(t); if (toastT.current) clearTimeout(toastT.current); toastT.current = setTimeout(() => setToast(null), 1800); }, []);
  const byId = useMemo(() => new Map(fb.items.map((it) => [it.id, it])), [fb.items]);
  const counts = countsOverride ?? fb.counts;
  const isRecorded = (it: SfFactoryItem) => { const choice = settled[it.id]?.choice ?? it.choice; return it.group === 'decision' && !!choice && !isDefer(choice); };
  const can = api !== null;
  const groupCount = (g: SfCrosspostGroup) => g === 'decision' ? fb.items.filter((it) => it.group === 'decision' && !isRecorded(it)).length : counts?.[g] ?? 0;
  const copy = ask ? confirmCopy(ask) : null;
  return (
    <section className="sec open-static sf-sec sf-xp sf-fb" data-testid="sf-factory" aria-label="공장 막힌 작업">
      <div className="sh"><span className="sec-title">공장 막힌 작업</span>{fb.updatedAt && <span className="n">{videoTime(fb.updatedAt, now)} 정리</span>}</div>
      <div className="b">

        {fb.error || !counts ? <div className="sec-empty sf-fb-error" data-testid="sf-fb-error">{fb.error ?? '막힌 작업을 불러오지 못했어요'}</div> : (
          <>
            <nav className="sf-xp-tally" aria-label="묶음별 개수">
              {SF_CROSSPOST_GROUPS.map((g) => (
                <a key={g} href={`#sf-fb-${g}`} className={`sf-xp-tile g-${g}${groupCount(g) ? '' : ' zero'}`} data-testid={`sf-fb-tally-${g}`}>
                  <span className="sf-xp-tile-l">{FB_GROUP_KO[g].title} 보기</span>
                  <b>{groupCount(g)}</b>
                </a>
              ))}
            </nav>
            {!can && <p className="sf-rule">버튼은 허브 제어가 연결된 화면에서 쓸 수 있어요.</p>}
            {(['owner', 'decision', 'bot'] as const).map((g) => {
              const cards = fb.cards.filter((c) => c.group === g && c.itemIds.some((id) => { const it = byId.get(id); return it && !isRecorded(it); }));
              return (
                <div key={g} className={`sf-xp-group g-${g}`} id={`sf-fb-${g}`} data-testid={`sf-fb-group-${g}`}>
                  <div className="sf-xp-gh">
                    <h3>{FB_GROUP_KO[g].title}</h3>
                    <span className="sf-xp-badge" aria-label={`${groupCount(g)}건`}>{groupCount(g)}</span>
                    <p>{FB_GROUP_KO[g].sub}</p>
                  </div>
                  {!cards.length ? <div className="sf-xp-none">{FB_GROUP_KO[g].empty}</div> : (
                    <div className="sf-xp-cards">
                      {cards.map((c) => {
                        const items = c.itemIds.map((id) => byId.get(id)).filter((x): x is SfFactoryItem => !!x && !isRecorded(x));
                        return items.length ? <Card key={c.mergeKey} card={c} items={items} byId={byId} now={now} settled={settled} onAsk={setAsk} can={can} /> : null;
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {fb.items.some(isRecorded) && <details className="sf-recorded"><summary>기록한 결정</summary>{fb.cards.filter((c) => c.group === 'decision').map((c) => {
              const items = c.itemIds.map((id) => byId.get(id)).filter((x): x is SfFactoryItem => !!x && isRecorded(x));
              return items.length ? <Card key={c.mergeKey} card={c} items={items} byId={byId} now={now} settled={settled} onAsk={setAsk} can={can} /> : null;
            })}</details>}
          </>
        )}
        {fb.viewsPlan && <details className="sf-plan-fold"><summary>조회수 개선 계획</summary><ViewsPlan plan={fb.viewsPlan} now={now} /></details>}
      </div>
      <Toast text={toast} />
      {ask && copy && api && (
        <CtlConfirm title={copy.title} confirmLabel={copy.label} onClose={() => setAsk(null)}
          onConfirm={async () => {
            const r = await api.factory(ask.op === 'decide' ? { id: ask.item.id, op: 'decide', choice: ask.choice! } : { id: ask.item.id, op: ask.op });
            setSettled((s) => ({ ...s, [ask.item.id]: { op: ask.op, ...(ask.choice !== undefined ? { choice: ask.choice } : {}), result: r.result } }));
            if (r.counts) setCountsOverride(r.counts);
            say(ask.op === 'done' ? (r.result === 'noop' ? '이미 완료돼 있어요' : '완료로 표시했어요') : ask.op === 'retry' ? (r.result === 'noop' ? '이미 대기열에 있어요' : FB_RETRY_QUEUED) : '선택을 기록했어요');
            onChanged?.();
          }}>
          <p>{copy.body}</p>
        </CtlConfirm>
      )}
    </section>
  );
}

/* ───────── 참고 트렌드 (trend_refs) ───────── */

/** Reference only: a failed collection says 수집 실패 (never "0개"); titles are shown for structure, never offered as script material. */
export function TrendRefs({ tr, now }: { tr: SfTrendRefs; now: number }) {
  return (
    <section className="sec open-static sf-sec sf-tr" data-testid="sf-trend-refs" aria-label="참고 트렌드">
      <div className="sh"><span className="sec-title">참고 트렌드</span><span className="n">참고용 · 제목·소재를 그대로 쓰지 않아요</span></div>
      <div className="b">
        {tr.error ? (
          <p className="sf-tr-fail" data-testid="sf-tr-fail"><b>수집 실패</b><span>{tr.error}{tr.generatedAt ? ` · ${relTime(tr.generatedAt, now)} 시도` : ''}</span></p>
        ) : tr.refs.length ? (
          <ul className="sf-tr-list">
            {tr.refs.map((r) => (
              <li key={r.id} data-testid={`sf-tr-${r.id}`}>
                <span className="sf-tr-title">{r.title}</span>
                <span className="sf-tr-meta">{[r.channel, r.views !== null ? `조회 ${int(r.views)}` : null, r.publishedAt ? relTime(r.publishedAt, now) : null].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
        ) : <p className="sf-xp-none">이번 수집에서 보여 줄 참고 영상이 없었어요.</p>}
        {!tr.error && tr.withheld > 0 && <p className="sf-rule">주제가 맞지 않는 영상은 참고에서 뺐어요.</p>}
      </div>
    </section>
  );
}
