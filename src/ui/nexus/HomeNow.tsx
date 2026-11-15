/**
 * 홈 > 지금 의 맨 위(오너 2026-11-15 "그래서 뭐 하라는건지 모르겠어"): 주 행동 카드 하나 · 다음 행동 2~3개 · 다음 트리거 ·
 * 숫자 세 개와 그 '그래서'. 계산은 homeNow.ts(순수), 여기서는 모양과 버튼만.
 * 버튼은 이미 있는 것만 쓴다 — 승인(허브 승인함) · 책상 결정(TabChoice, /desk 와 같은 키) · 라이브 준비(CardButtons, LiveReady 와 같은 카드 키) · 화면 열기(Go).
 */
import type { ReactNode } from 'react';
import type { NexusHome } from '../../shared/hub-types';
import { CardButtons } from '../hub/controls/CardButtons';
import { useCtl } from '../hub/controls/context';
import { TabChoice } from '../hub/controls/TabButtons';
import { shortTitle } from '../hub/controls/Approvals';
import { isOldApproval } from '../hub/controls/types';
import { Go } from '../hub/nexusParts';
import { DESK_CHOICES, MODE as DESK_MODE, deskKey, deskOptions } from './desk/deskChoices';
import { Ev } from './HomeHero';
import { nowPlan, soWhats, waitHeadline, type NowApproval, type NowItem, type NowTrigger } from './homeNow';
import './home-now.css';

/** 허브 승인함에서 지금 여기서 정할 수 있는 것(이 모드 · 24시간 안 · 잠김 아님 · 자동 머지 아님) — 승인함 한 줄과 같은 거름. */
export function useNowApprovals(now: number): NowApproval[] {
  const ctl = useCtl();
  const pending = ctl?.feed.state?.approvals.pending ?? [];
  return pending.filter((a) => a.mode === 'nexus' && !a.locked && !a.autopilot && !isOldApproval(a, now)).map((a) => ({ id: a.id, title: shortTitle(a) }));
}

/** 접힌 '승인함 · 차트 · 원숫자' 를 펼치고 승인함 줄로 내려간다. */
export function openApprovals(): void {
  if (typeof document === 'undefined') return;
  const more = document.querySelector<HTMLDetailsElement>('[data-testid="nx-more"]');
  if (more) more.open = true;
  const inbox = document.querySelector<HTMLDetailsElement>('[data-testid="nx-more"] [data-testid="approval-inbox"]');
  if (inbox) { inbox.open = true; inbox.scrollIntoView?.({ block: 'start', behavior: 'smooth' }); }
}

function Cta({ it, home, big }: { it: NowItem; home: NexusHome; big?: boolean }) {
  const cls = big ? 'nxo-cta' : 'hnw-ghost';
  if (it.cta.kind === 'approve') return <button type="button" className={cls} onClick={openApprovals}>{it.cta.label}</button>;
  if (it.cta.kind === 'desk' && it.deskId) {
    const known = DESK_CHOICES[it.deskId]!;
    const q = it.title.replace(/^정하기:\s*/, '');
    return (
      <span className="hnw-desk">
        <TabChoice mode={DESK_MODE} itemKey={deskKey(it.deskId)} question={q} options={deskOptions({ id: it.deskId, q, options: Object.keys(known) })} />
        {it.cta.href && <Go href={it.cta.href} className="hnw-sub">책상에서 자세히</Go>}
      </span>
    );
  }
  if (it.cta.kind === 'live') {
    const L = home.look?.live;
    if (!L?.next) return null;
    return (
      <CardButtons
        card={{ key: `nexus:live-ready:${L.next.text.slice(0, 60)}`, mode: 'nexus', who: 'NEXUS 라이브 준비', text: L.next.text, why: `${L.next.note ?? ''} — 체크리스트 ${L.file} 의 다음 항목. 끝나면 그 줄을 [x] 로 바꾸고 근거를 적는다. 실거래·키·입금·무장은 하지 않는다.` }}
        main={['repair']} more={[]} labels={{ repair: it.cta.label }} solid={!!big}
      />
    );
  }
  return it.cta.href ? <Go href={it.cta.href} className={big ? 'nxo-cta' : 'nx-ext hnw-ghost'}>{it.cta.label}</Go> : null;
}

function Why({ ev, children }: { ev: NowItem['ev']; children: ReactNode }) {
  return <p className="hnw-why"><Ev e={ev} /> <span>{children}</span></p>;
}

function Triggers({ list, title }: { list: NowTrigger[]; title: string }) {
  if (list.length === 0) return null;
  return (
    <div className="hnw-trig" data-testid="nx-triggers">
      <span className="hnw-k">{title}</span>
      <ul>
        {list.map((t) => (
          <li key={t.id}>
            <span className="hnw-when">{t.when}</span>
            <span className="hnw-tt">{t.href ? <Go href={t.href} className="hnw-tlink">{t.text}</Go> : t.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 맨 위 — 지금 할 일(또는 대기와 다음 트리거) · 다음 행동 · 기다리는 것. `raw` = 서버 헤드라인 원문(접힘). */
export function HomeNow({ home, now, raw }: { home: NexusHome; now: number; raw?: ReactNode }) {
  const approvals = useNowApprovals(now);
  const plan = nowPlan(home, approvals, now);
  const p = plan.primary;
  const total = plan.items.length;
  return (
    <section className="hnw" data-testid="nx-ov-lead" aria-label="지금 할 일">
      <div className={`hnw-main t-${p ? p.tone : 'wait'}`} data-testid="nx-now">
        <p className="hnw-eye">
          <i className="hnw-dot" aria-hidden="true" />
          {p ? <>지금 할 일 <span className="hnw-of" data-testid="nx-now-count">{total > 1 ? `1 / ${total}` : '1'}</span></> : '지금 할 일 없음'}
          {raw}
        </p>
        {p ? (
          <>
            <h2 className="hnw-title" data-testid="nx-verdict">{p.title}</h2>
            <Why ev={p.ev}>{p.why}</Why>
            <div className="hnw-ctas"><Cta it={p} home={home} big /></div>
          </>
        ) : (
          <>
            <h2 className="hnw-title" data-testid="nx-verdict">{waitHeadline(plan.triggers[0])}</h2>
            {plan.triggers[0] ? <Why ev={plan.triggers[0].ev}>{plan.triggers[0].text}</Why> : <p className="hnw-why"><span>상장 · 갭 관찰 · 채점 대기 자료가 비어 있어 언제 움직일지 모름</span></p>}
          </>
        )}
      </div>
      {plan.next.length > 0 && (
        <ol className="hnw-next" data-testid="nx-next" aria-label="다음 할 일">
          {plan.next.map((it, i) => (
            <li key={it.id} className={`t-${it.tone}`} data-now={it.id}>
              <span className="hnw-rank" aria-hidden="true">{i + 2}</span>
              <span className="hnw-body">
                <b className="hnw-nt">{it.title}</b>
                <Why ev={it.ev}>{it.why}</Why>
              </span>
              <span className="hnw-act"><Cta it={it} home={home} /></span>
            </li>
          ))}
        </ol>
      )}
      {plan.rest > 0 && <p className="hnw-rest"><Go href="/notify">나머지 할 일 {plan.rest}건</Go></p>}
      <Triggers list={p ? plan.triggers : plan.triggers.slice(1)} title={p ? '그다음 기다리는 것' : '이것도 기다리는 중'} />
    </section>
  );
}

/** 셋 중 핵심 숫자 하나(검증된 신호 7일)만 강조색 — 나머지는 같은 크기 본문색(디자이너 ALL-TABS NEXUS P0-1). */
export const CORE = 'sig';

/** 숫자 세 개 — 값 옆에 원인 한 줄과 고칠 것 한 줄. 차트·원숫자는 아래 접힌 칸. */
export function HomeNumbers({ home, now }: { home: NexusHome; now: number }) {
  const rows = soWhats(home, now);
  const tid: Record<string, string> = { ddari: 'nx-hero-ddari', sig: 'nx-hero-sig', opp: 'nx-look-opp' };
  return (
    <section className="hnw-nums" data-testid="nx-sowhat" aria-label="숫자가 말하는 것">
      {rows.map((r) => (
        <div key={r.id} className="hnw-num" data-testid={tid[r.id]}>
          <span className="hnw-k">{r.label}</span>
          <span className="hnw-vl"><b className={`hnw-v ${r.tone}${r.id === CORE ? ' core' : ''}`}>{r.value}</b> <Ev e={r.ev} /></span>
          <span className="hnw-cause">{r.cause}</span>
          <span className="hnw-fix"><span className="hnw-so">그래서</span> {r.fix}</span>
          <Go href={r.href} className="hnw-sub">자세히</Go>
        </div>
      ))}
    </section>
  );
}
