import { useState } from 'react';
import type { HubFriendCards } from '../../shared/hub-types';

/**
 * QUANT 친구 봇 카드 (오너 2026-11-16 14:02): 봇마다 주인 칩 · 오늘/7일/30일 순익 · 굴리는 돈과 수익률 · 많이 번 종목 · 최근 7일 날짜별 순익.
 * 제목 합계는 카드 값과 같은 기간·같은 행에서 나온다 — 예전엔 제목이 「어제」, 카드가 「7일」이라 숫자가 어긋났다 (P1-Q1).
 * 서버 검사(check)가 어긋남을 알리면 합계 옆에 그 사실을 적는다(조용히 숨기지 않는다). 없는 자료는 「자료 없음」 — 0 으로 보이지 않는다.
 */
const BOT_COLORS = ['--hud-bot-quant', '--hud-bot-nexus', '--hud-bot-game', '--hud-bot-ops', '--hud-bot-yapping'].map((t) => `var(${t})`);
const NONE = '자료 없음';

/** 원 끝자리까지, 참 마이너스(U+2212): +2,696,729원 · −366,744원 · 0원. 표의 합계 줄과 같은 꼴. */
export const wonExact = (n: number): string => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('ko-KR')}원`;
/** 좁은 날짜 칸용: +222만 · −12만 · +9,788원 · +1.25억 (정확한 값은 칸에 마우스를 올리면). */
export const wonShort = (n: number): string => {
  const a = Math.abs(n), s = n > 0 ? '+' : n < 0 ? '−' : '';
  return `${s}${a >= 1e8 ? `${(a / 1e8).toFixed(2)}억` : a >= 1e4 ? `${Math.round(a / 1e4).toLocaleString('ko-KR')}만` : `${a.toLocaleString('ko-KR')}원`}`;
};
/** 굴리는 돈: 18.79억 · 6,197만원 (부호 없음). */
export const krwSize = (n: number): string => (n >= 1e8 ? `${(n / 1e8).toFixed(2)}억` : `${Math.round(n / 1e4).toLocaleString('ko-KR')}만원`);
const tone = (n: number | null | undefined): string => (n == null ? '' : n > 0 ? 'up' : n < 0 ? 'down' : '');
/** 「30일」, 기록이 30일보다 적으면 「30일 (12일치)」. */
export const monthLabel = (days: number | undefined): string => (days !== undefined && days > 0 && days < 30 ? `30일 (${days}일치)` : '30일');

/** 제목: 「친구 봇 5개」 + 7일 합계. 합계는 카드에 보이는 7일 값을 더한 것과 같다. */
export function friendsHead(b: HubFriendCards): { title: string; total: string | null } {
  return { title: `친구 봇 ${b.rows.length}개`, total: b.total === null ? null : wonExact(b.total) };
}

/** 7일 순익이 큰 봇부터 (값 없는 봇은 맨 뒤). 390 은 위 2개만 보이고 나머지는 「전체 n개 보기」로 펼친다. */
export function byWeek(rows: HubFriendCards['rows']): HubFriendCards['rows'] {
  return [...rows].sort((a, b) => (b.n7 ?? -Infinity) - (a.n7 ?? -Infinity));
}
const SHOW_390 = 2;

/** 최근 7일 날짜별 순익: 하루 = 막대 하나(높이 24px). 막대 높이 = 그 봇의 7일 중 가장 큰 날 대비, 초록 = 이익, 빨강 = 손해. 금액·날짜는 칸에 마우스를 올리면. */
function Days({ daily }: { daily: { d: string; net: number | null }[] }) {
  if (!daily.length) return <p className="qf-days-none">날짜별 {NONE}</p>;
  const max = Math.max(1, ...daily.map((x) => Math.abs(x.net ?? 0)));
  return (
    <div className="qf-daysbox">
      <ol className="qf-days" aria-label="최근 7일 날짜별 순익" data-testid="qf-days">
        {daily.map((x) => (
          <li key={x.d} className={tone(x.net)} title={x.net === null ? `${x.d} ${NONE}` : `${x.d} ${wonExact(x.net)}`}>
            <span className="bar" aria-hidden="true">{x.net !== null && <i style={{ height: `${Math.max(3, (Math.abs(x.net) / max) * 24).toFixed(0)}px` }} />}</span>
            <span className="sr">{x.d} {x.net === null ? NONE : wonExact(x.net)}</span>
          </li>
        ))}
      </ol>
      <p className="qf-days-cap num"><span>{daily[0]!.d}</span><span>{daily[daily.length - 1]!.d}</span></p>
    </div>
  );
}

export function FriendCards({ b, note }: { b: HubFriendCards; note?: string }) {
  const head = friendsHead(b);
  const [all, setAll] = useState(false);
  const rows = byWeek(b.rows);
  const t = b.totals ?? { today: null, n7: b.total, n30: null };
  const todayK = b.todayAt ? `오늘 ${b.todayAt}까지` : '오늘';
  const todaySum = b.todayAt ? `오늘 합계 · ${b.todayAt}까지` : '오늘 합계';
  const bad = [!b.check.ok ? b.check : null, b.checks && !b.checks.today.ok ? b.checks.today : null, b.checks && !b.checks.n30.ok ? b.checks.n30 : null].find(Boolean);
  return (
    <section className={`sec open-static qf${all ? ' all' : ''}`} aria-labelledby="qf-h" data-testid="quant-friends">
      <h2 className="qf-h" id="qf-h">{head.title}</h2>
      <dl className="qf-sum" data-testid="qf-sum">
        <div className="main"><dt>{todaySum}</dt><dd className={`num ${tone(t.today)}`} data-testid="qf-total-today">{t.today === null ? NONE : wonExact(t.today)}</dd></div>
        <div><dt>7일{b.range && <span className="num"> {b.range}</span>}</dt><dd className={`num ${tone(t.n7)}`} data-testid="qf-total">{head.total ?? NONE}</dd></div>
        <div><dt>{monthLabel(b.n30Days)}</dt><dd className={`num ${tone(t.n30)}`} data-testid="qf-total-30">{t.n30 === null ? NONE : wonExact(t.n30)}</dd></div>
      </dl>
      {bad && <p className="qf-bad" role="alert" data-testid="qf-check">합계가 카드 값의 합과 {bad.diff ? `${wonExact(bad.diff)} 달라요` : '맞지 않아요'}. 자료를 다시 읽는 중이에요.</p>}
      <ul className="qf-list">
        {rows.map((r) => {
          const c = BOT_COLORS[b.rows.indexOf(r) % BOT_COLORS.length]!;
          const extra = [r.y === null ? null : `어제 ${wonExact(r.y)}`, r.seen && r.seen !== '—' ? `관측 ${r.seen}` : null].filter(Boolean).join(' · ');
          const syms = r.symbols ?? [];
          return (
            <li key={r.label} className="qf-bot" data-testid="qf-bot" title={extra || undefined}>
              <div className="who">
                <span className="av" style={{ color: c, borderColor: c, background: `color-mix(in srgb, ${c} 14%, transparent)` }} aria-hidden="true">{[...r.label][0]}</span>
                <div className="nm">
                  <span className="nm1"><span className="name" title={r.label}>{r.label}</span>{r.tag && <span className="qf-tag" data-testid="qf-tag">{r.tag}</span>}</span>
                  <span className="ex">{r.exchange}</span>
                </div>
              </div>
              <dl className="qf-n">
                <div><dt>{todayK}</dt><dd className={`num ${tone(r.today)}`} data-testid="qf-today">{r.today == null ? NONE : wonExact(r.today)}</dd></div>
                <div className="main"><dt>{b.period}</dt><dd className={`num ${tone(r.n7)}`} data-testid="qf-n7">{r.n7 === null ? NONE : wonExact(r.n7)}</dd></div>
                <div><dt>{monthLabel(r.n30Days)}</dt><dd className={`num ${tone(r.n30)}`} data-testid="qf-n30">{r.n30 == null ? NONE : wonExact(r.n30)}</dd></div>
              </dl>
              <p className="qf-cap" data-testid="qf-cap">
                <span>굴리는 돈 <b className="num">{r.capital == null ? NONE : krwSize(r.capital)}</b></span>
                {r.ret30 != null && <span>30일 수익률 <b className={`num ${tone(r.ret30)}`}>{`${r.ret30 > 0 ? '+' : r.ret30 < 0 ? '−' : ''}${Math.abs(r.ret30).toFixed(2)}%`}</b></span>}
              </p>
              <div className="qf-syms">
                <span className="k">많이 번 종목 7일</span>
                {syms.length ? syms.map((s) => <span key={s} className="qf-sym" data-testid="qf-sym">{s}</span>) : <span className="none">{NONE}</span>}
              </div>
              <Days daily={r.daily ?? []} />
            </li>
          );
        })}
      </ul>
      {rows.length > SHOW_390 && (
        <button type="button" className="qf-all" aria-expanded={all} onClick={() => setAll((v) => !v)} data-testid="qf-all">
          {all ? `위 ${SHOW_390}개만 보기` : `전체 ${rows.length}개 보기`}
        </button>
      )}
      {/* 기간은 제목 아래 요약에 이미 있다 — 기준 줄에서 「7일 = 11-09~11-15」를 다시 쓰지 않는다 */}
      {note && <p className="qf-note">{note.replace(/\s*·\s*\d+일 = [\d~-]+/, '')} · 굴리는 돈 = 원화 + 코인(원가), OTC 보관 코인은 빼고 셈</p>}
    </section>
  );
}
