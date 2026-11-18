import { useEffect, useState } from 'react';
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

/** 막대 툴팁 금액: +₩312,000 · −₩312,000 · ₩0 (참 마이너스, 부호는 항상 같은 자리). */
export const wonTip = (n: number): string => `${n > 0 ? '+' : n < 0 ? '\u2212' : ''}₩${Math.abs(n).toLocaleString('ko-KR')}`;
/** 막대 한 칸의 말풍선: 「11-12 −₩312,000」, 자료가 없으면 「11-12 자료 없음」. */
export const dayTip = (d: string, net: number | null): string => `${d} ${net === null ? NONE : wonTip(net)}`;
/** 아바타 본체 글자: 봇 이름 첫 글자 + 이름 속 첫 숫자(빗썸1 → 빗1, 업비트2 (계정2) → 업2). 같은 거래소 봇끼리 구별된다. */
export const initialOf = (label: string): string => `${[...label][0] ?? ''}${label.match(/\d+/)?.[0] ?? ''}`;
/** 거래소 배지 글자 한 자: 빗썸 → 빗, 업비트 → 업 (레포에 거래소 로고 파일이 없어 글자 배지). */
export const exchangeMark = (ex: string): string => [...ex.trim()][0] ?? '';
/** 각주에서 서버가 알린 「자료 없어 뺀 계정」 이름만 꺼낸다 (조사는 붙이지 않는다 — 이름 뒤 조사를 잘못 붙이던 문제). */
export const leftOut = (note?: string): string | null => note?.match(/자료 없는 (.+?)은 뺌/)?.[1] ?? null;

/** 390 에서 접힌 행을 쓸지 (640px 이하). 지원 안 하는 환경은 넓은 화면으로 본다. */
function useNarrow(): boolean {
  const q = '(max-width: 640px)';
  const [n, setN] = useState(() => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q).matches : false));
  useEffect(() => {
    if (!window.matchMedia) return;
    const m = window.matchMedia(q), on = () => setN(m.matches);
    on(); m.addEventListener?.('change', on);
    return () => m.removeEventListener?.('change', on);
  }, []);
  return n;
}

/** 제목: 「친구 봇 5개」 + 7일 합계. 합계는 카드에 보이는 7일 값을 더한 것과 같다. */
export function friendsHead(b: HubFriendCards): { title: string; total: string | null } {
  return { title: `친구 봇 ${b.rows.length}개`, total: b.total === null ? null : wonExact(b.total) };
}

/** 7일 순익이 큰 봇부터 (값 없는 봇은 맨 뒤). 390 은 위 2개만 보이고 나머지는 「전체 n개 보기」로 펼친다. */
export function byWeek(rows: HubFriendCards['rows']): HubFriendCards['rows'] {
  return [...rows].sort((a, b) => (b.n7 ?? -Infinity) - (a.n7 ?? -Infinity));
}
const SHOW_390 = 2;

/**
 * 최근 7일 날짜별 순익: 하루 = 막대 하나. 가운데 0 기준선(1px) 위로 이익(초록), 아래로 손해(빨강).
 * 높이는 그 봇의 7일 중 가장 큰 이익·손해 기준(카드 안에서만 비교). 칸에 마우스를 올리거나 누르면 「11-12 −₩312,000」, 자료 없는 날은 「자료 없음」.
 * 높이는 퍼센트라 390 접힌 행(16px)과 1440 카드(24px)가 같은 그림이다.
 */
// still: 좁은 화면. 막대(11px)마다 초점을 주지 않고, 차트 전체(위아래 넓힌 칸)를 눌러 가장 가까운 날을 고른다
function Days({ daily, still }: { daily: { d: string; net: number | null }[]; still?: boolean }) {
  const [sel, setSel] = useState<number | null>(null);
  if (!daily.length) return <p className="qf-days-none">날짜별 {NONE}</p>;
  const pos = Math.max(0, ...daily.map((x) => x.net ?? 0)), neg = Math.max(0, ...daily.map((x) => -(x.net ?? 0)));
  const span = pos + neg || 1;
  const last = daily.length - 1;
  return (
    <div className="qf-daysbox">
      {sel !== null && <span className="qf-tip num" role="status" style={{ left: `${(sel / Math.max(1, last)) * 100}%`, transform: `translateX(-${(sel / Math.max(1, last)) * 100}%)` }} data-testid="qf-tip">{dayTip(daily[sel]!.d, daily[sel]!.net)}</span>}
      <ol className="qf-days" onClick={still ? (e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); const i = Math.min(last, Math.max(0, Math.floor(((e.clientX - r.left) / (r.width || 1)) * daily.length))); setSel((v) => (v === i ? null : i)); } : undefined} aria-label="최근 7일 날짜별 순익" data-testid="qf-days" style={{ ['--zero' as string]: `${(neg / span) * 100}%` }}>
        {daily.map((x, i) => (
          <li key={x.d || i} className={tone(x.net)} tabIndex={still ? -1 : 0} onMouseEnter={() => setSel(i)} onMouseLeave={() => setSel(null)} onFocus={() => setSel(i)} onBlur={() => setSel(null)}
            onClick={(e) => { e.stopPropagation(); setSel((v) => (v === i ? null : i)); }}>
            <span className="bar" aria-hidden="true">{x.net !== null && x.net !== 0 && <i style={x.net > 0 ? { height: `${(x.net / span) * 100}%` } : { height: `${(-x.net / span) * 100}%` }} />}</span>
            <span className="sr">{dayTip(x.d, x.net)}</span>
          </li>
        ))}
      </ol>
      <p className="qf-days-cap num"><span>{daily[0]!.d}</span><span>{daily[last]!.d}</span></p>
    </div>
  );
}

export function FriendCards({ b, note }: { b: HubFriendCards; note?: string }) {
  const head = friendsHead(b);
  const [all, setAll] = useState(false);
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
  const [info, setInfo] = useState(false);
  const narrow = useNarrow();
  const rows = byWeek(b.rows);
  const t = b.totals ?? { today: null, n7: b.total, n30: null };
  const todayK = b.todayAt ? `오늘 ${b.todayAt}까지` : '오늘';
  const bad = [!b.check.ok ? b.check : null, b.checks && !b.checks.today.ok ? b.checks.today : null, b.checks && !b.checks.n30.ok ? b.checks.n30 : null].find(Boolean);
  const out = leftOut(note);
  const toggle = (k: string) => setOpenRows((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return (
    <section className={`sec open-static qf${all ? ' all' : ''}`} aria-labelledby="qf-h" data-testid="quant-friends">
      <h2 className="qf-h" id="qf-h">{head.title}</h2>
      {/* 주인공은 7일(카드와 같은 기간). 오늘은 아직 끝나지 않은 부분 합계라 작게 */}
      <dl className="qf-sum" data-testid="qf-sum">
        <div className="main"><dt>7일{b.range && <span className="num"> {b.range}</span>}</dt><dd className={`num ${tone(t.n7)}`} data-testid="qf-total">{head.total ?? NONE}</dd></div>
        <div><dt>{todayK}</dt><dd className={`num ${tone(t.today)}`} data-testid="qf-total-today">{t.today === null ? NONE : wonExact(t.today)}</dd></div>
        <div><dt>{monthLabel(b.n30Days)}</dt><dd className={`num ${tone(t.n30)}`} data-testid="qf-total-30">{t.n30 === null ? NONE : wonExact(t.n30)}</dd></div>
      </dl>
      {bad && <p className="qf-bad" role="alert" data-testid="qf-check">합계가 카드 값의 합과 {bad.diff ? `${wonExact(bad.diff)} 달라요` : '맞지 않아요'}. 자료를 다시 읽는 중이에요.</p>}
      <ul className="qf-list">
        {rows.map((r) => {
          const c = BOT_COLORS[b.rows.indexOf(r) % BOT_COLORS.length]!;
          const extra = [r.y === null ? null : `어제 ${wonExact(r.y)}`, r.seen && r.seen !== '—' ? `관측 ${r.seen}` : null].filter(Boolean).join(' · ');
          const syms = r.symbols ?? [];
          const open = openRows.has(r.label);
          const more = `qf-more-${b.rows.indexOf(r)}`;
          return (
            <li key={r.label} className={`qf-bot${open ? ' open' : ''}`} data-testid="qf-bot" title={extra || undefined}>
              {narrow && <button type="button" className="qf-tap" aria-expanded={open} aria-controls={more} aria-label={`${r.label} ${open ? '접기' : '자세히 보기'}`} onClick={() => toggle(r.label)} data-testid="qf-tap" />}
              <div className="who">
                <span className="avw">
                  <span className="av" style={{ color: c, borderColor: c, background: `color-mix(in srgb, ${c} 14%, transparent)` }} aria-hidden="true">{initialOf(r.label)}</span>
                  {exchangeMark(r.exchange) && <span className="exb" data-testid="qf-exb" title={r.exchange} aria-hidden="true">{exchangeMark(r.exchange)}</span>}
                </span>
                <div className="nm">
                  <span className="nm1"><span className="name" title={r.label}>{r.label}</span>{r.tag && <span className="qf-tag" data-testid="qf-tag">{r.tag}</span>}</span>
                  <span className="ex">{r.exchange}</span>
                </div>
              </div>
              {/* 390 접힌 행의 7일 값 (넓은 화면은 CSS 로 숨김, 아래 표의 7일 칸이 대신 보임) */}
              <span className={`qf-fold num ${tone(r.n7)}`} data-testid="qf-fold"><small>7일</small>{r.n7 === null ? NONE : wonExact(r.n7)}</span>
              <Days daily={r.daily ?? []} still={narrow} />
              <div className="qf-more" id={more}>
                <div className="qf-more-in">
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
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {rows.length > SHOW_390 && (
        <button type="button" className="qf-all" aria-expanded={all} onClick={() => setAll((v) => !v)} data-testid="qf-all">
          {all ? `위 ${SHOW_390}개만 보기 ‹` : `전체 ${rows.length}개 보기 ›`}
        </button>
      )}
      {/* 기간은 제목 아래 요약에 이미 있다. 긴 설명은 ⓘ 안으로 — 본문은 한 줄 */}
      {note && (
        <div className="qf-note-box">
          <p className="qf-note">실계좌 관측 · 모의 거래와 별도 · 굴리는 돈 설명
            <button type="button" className="qf-i" aria-expanded={info} aria-controls="qf-notetip" aria-label="굴리는 돈 설명 보기" onClick={() => setInfo((v) => !v)} data-testid="qf-info">ⓘ</button>
          </p>
          {info && (
            <div className="qf-notetip" id="qf-notetip" role="note" data-testid="qf-notetip">
              <p>굴리는 돈은 원화에 코인(산 값 기준)을 더한 돈이에요. OTC로 맡긴 코인은 빼고 셉니다.</p>
              <p>이 카드의 순익은 실계좌에서 관측한 값이고, 우리 모의 거래 순익과는 더하지 않아요.</p>
              {out && <p>자료가 없어 뺀 계정: {out}</p>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
