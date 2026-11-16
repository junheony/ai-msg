import { useState } from 'react';
import type { HubFriendCards } from '../../shared/hub-types';

/**
 * QUANT 친구 봇 카드 (디자이너 목업 2026-11-16): 봇마다 아바타 · 7일 날짜별 순익 그래프 · 7일 순익.
 * 제목 합계는 카드 값과 같은 기간(7일)·같은 행에서 나온다 — 예전엔 제목이 「어제」, 카드가 「7일」이라 숫자가 어긋났다 (P1-Q1).
 * 서버 검사(check)가 어긋남을 알리면 합계 옆에 그 사실을 적는다(조용히 숨기지 않는다).
 */
const BOT_COLORS = ['--hud-bot-quant', '--hud-bot-nexus', '--hud-bot-game', '--hud-bot-ops', '--hud-bot-yapping'].map((t) => `var(${t})`);

/** 원 끝자리까지, 참 마이너스(U+2212): +2,696,729원 · −366,744원 · 0원. 표의 합계 줄과 같은 꼴. */
export const wonExact = (n: number): string => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('ko-KR')}원`;

/** 제목: 「친구 봇 5개 · 7일」 + 합계. 합계는 카드에 보이는 7일 값을 더한 것과 같다. */
export function friendsHead(b: HubFriendCards): { title: string; total: string | null } {
  return { title: `친구 봇 ${b.rows.length}개 · ${b.period}`, total: b.total === null ? null : wonExact(b.total) };
}

/** 7일 순익이 큰 봇부터 (값 없는 봇은 맨 뒤). 390 은 위 2개만 보이고 나머지는 「전체 n개 보기」로 펼친다. */
export function byWeek(rows: HubFriendCards['rows']): HubFriendCards['rows'] {
  return [...rows].sort((a, b) => (b.n7 ?? -Infinity) - (a.n7 ?? -Infinity));
}
const SHOW_390 = 2;

function Spark({ days, color }: { days: (number | null)[]; color: string }) {
  const pts = days.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  if (pts.length < 2) return null;
  const vals = pts.map((p) => p[1]);
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const y = (v: number) => 36 - ((v - lo) / (hi - lo || 1)) * 32;
  const x = (i: number) => 4 + i * (152 / Math.max(1, days.length - 1));
  const line = pts.map(([i, v]) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const [li, lv] = pts[pts.length - 1]!;
  return (
    <svg className="fb-spark" viewBox="0 0 160 40" preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" x2="160" y1={y(0).toFixed(1)} y2={y(0).toFixed(1)} className="zero" />
      <polyline points={line} fill="none" style={{ stroke: color }} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <circle cx={x(li).toFixed(1)} cy={y(lv).toFixed(1)} r="3" style={{ fill: color }} />
    </svg>
  );
}

export function FriendCards({ b, note }: { b: HubFriendCards; note?: string }) {
  const head = friendsHead(b);
  const [all, setAll] = useState(false);
  const rows = byWeek(b.rows);
  return (
    <section className={`sec open-static qf${all ? ' all' : ''}`} aria-labelledby="qf-h" data-testid="quant-friends">
      <h2 className="qf-h" id="qf-h">
        {head.title}
        {head.total && <b className={`num ${b.total! > 0 ? 'up' : b.total! < 0 ? 'down' : ''}`} data-testid="qf-total">{head.total}</b>}
        {b.range && <span className="qf-range num">{b.range}</span>}
      </h2>
      {!b.check.ok && <p className="qf-bad" role="alert" data-testid="qf-check">합계가 카드 값의 합과 {b.check.diff ? `${wonExact(b.check.diff)} 달라요` : '맞지 않아요'}. 자료를 다시 읽는 중이에요.</p>}
      <ul className="qf-list">
        {rows.map((r) => {
          const c = BOT_COLORS[b.rows.indexOf(r) % BOT_COLORS.length]!;
          const tone = r.n7 === null ? '' : r.n7 > 0 ? 'up' : r.n7 < 0 ? 'down' : '';
          const extra = [r.y === null ? null : `어제 ${wonExact(r.y)}`, r.syms && r.syms !== '—' ? `상위 ${r.syms}` : null, r.seen && r.seen !== '—' ? `관측 ${r.seen}` : null].filter(Boolean).join(' · ');
          return (
            <li key={r.label} className="qf-bot" data-testid="qf-bot" title={extra || undefined}>
              <div className="who">
                <span className="av" style={{ color: c, borderColor: c, background: `color-mix(in srgb, ${c} 14%, transparent)` }} aria-hidden="true">{[...r.label][0]}</span>
                <div className="nm"><span className="name" title={r.label}>{r.label}</span><span className="ex">{r.exchange}</span></div>
              </div>
              <Spark days={r.days} color={c} />
              <p className="n"><span className="k">{b.period}</span><b className={`num ${tone}`} data-testid="qf-n7">{r.n7 === null ? '—' : wonExact(r.n7)}</b></p>
            </li>
          );
        })}
      </ul>
      {rows.length > SHOW_390 && (
        <button type="button" className="qf-all" aria-expanded={all} onClick={() => setAll((v) => !v)} data-testid="qf-all">
          {all ? `위 ${SHOW_390}개만 보기` : `전체 ${rows.length}개 보기`}
        </button>
      )}
      {/* 기간은 제목 옆에 이미 있다 — 기준 줄에서 「7일 = 11-09~11-15」를 다시 쓰지 않는다 */}
      {note && <p className="qf-note">{note.replace(/\s*·\s*\d+일 = [\d~-]+/, '')}</p>}
    </section>
  );
}
