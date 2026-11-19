import { useLayoutEffect, useRef, useState } from 'react';
import type { TabTimelineItem } from '../../../server/hub/controls/tabnext.types';
import { useCtl } from './context';
import { RunViewer } from './Runs';
import { KIND_WORD, signed } from './TabNext';
import type { RunItem } from './types';
import './looplog.css';

/**
 * 영상 탭 루프 기록 (디자이너 검수 2026-11-20, 3.5/10 → 기준표): 목록 위 요약 한 줄 (결론 20px · 현재 점수 28px · 지난번 대비 ·
 * 최근 7번 점수 선 · 마지막 실행) → 날짜별 묶음 (머리 13/600 sticky, 줄에는 시각만) → 줄은 grid 112 | 80 | 1fr | 112.
 * 본문은 서버가 줄의 숫자 필드로 만든 쉬운 요약(summary), 원문 로그는 줄마다 「자세히」 안 (기본 접힘). 같은 날 같은 요약이
 * 이어지면 한 줄로 묶어 「3번」. 머리 건수 = 줄들이 묶은 기록 수의 합 (loopRows 가 같은 집합에서 셈).
 */

export const PASS = 70;
const DOW = '일월화수목금토';
const kstParts = (iso: string) => {
  const d = new Date(Date.parse(iso) + 9 * 3600_000);
  return { day: `${d.getUTCMonth() + 1}/${d.getUTCDate()}`, dow: DOW[d.getUTCDay()]!, time: `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}` };
};

export interface LoopRow { item: TabTimelineItem; n: number; first: string; text: string }
export interface LoopDay { day: string; dow: string; rows: LoopRow[] }

const plain = (t: TabTimelineItem): string => t.summary ?? t.text;
const kindWord = (t: TabTimelineItem): string =>
  t.kind === 'graded' && t.regrade ? '재채점' : t.kind === 'repair' && t.text.startsWith('자동 처리') ? '자동 처리' : KIND_WORD[t.kind];

/** Newest first → day groups; within a day, back-to-back rows with the same kind and summary fold into one (n). */
export function loopDays(items: TabTimelineItem[]): LoopDay[] {
  const days: LoopDay[] = [];
  for (const t of items) {
    const p = kstParts(t.at);
    let d = days[days.length - 1];
    if (!d || d.day !== p.day) { d = { day: p.day, dow: p.dow, rows: [] }; days.push(d); }
    const last = d.rows[d.rows.length - 1];
    if (last && last.item.kind === t.kind && last.text === plain(t) && typeof t.score !== 'number') { last.n++; last.first = t.at; continue; }
    d.rows.push({ item: t, n: 1, first: t.at, text: plain(t) });
  }
  return days;
}

/** 머리 요약: 마지막 채점 점수 · 지난번 대비 · 최근 7번 · 마지막 실행 · 결론 한 문장. 채점이 없으면 점수 없이. */
export function loopHero(items: TabTimelineItem[]) {
  const graded = items.filter((t) => t.kind === 'graded' && typeof t.score === 'number');
  const last = graded[0] ?? null;
  const recent = graded.slice(0, 7).reverse().map((t) => t.score as number);
  const passed = recent.filter((s) => s >= PASS).length;
  const latest = items[0] ?? null;
  const say = !last ? '아직 채점된 일이 없어요.'
    : `${(last.score as number) >= PASS ? '최근 채점을 통과했어요' : `최근 채점이 기준 ${PASS}점에 못 미쳤어요`} · 최근 ${recent.length}번 중 ${passed}번 통과`;
  return { last, recent, passed, latest, say };
}

function Spark({ scores }: { scores: number[] }) {
  if (scores.length < 2) return null;
  const W = 120, H = 32, pad = 3;
  const x = (i: number) => pad + (i * (W - pad * 2)) / (scores.length - 1);
  const y = (s: number) => pad + ((100 - Math.max(0, Math.min(100, s))) * (H - pad * 2)) / 100;
  const pts = scores.map((s, i) => `${x(i).toFixed(1)},${y(s).toFixed(1)}`).join(' ');
  const end = scores[scores.length - 1]!;
  return (
    <svg className="ll-spark" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`최근 ${scores.length}번 점수 ${scores.join(', ')}`} data-testid="ll-spark">
      <line className="ll-spark-pass" x1={0} x2={W} y1={y(PASS)} y2={y(PASS)} />
      <polyline className="ll-spark-line" points={pts} />
      <circle className={`ll-spark-end ${end >= PASS ? 'ok' : 'bad'}`} cx={x(scores.length - 1)} cy={y(end)} r={3} />
    </svg>
  );
}

const statusWord = (t: TabTimelineItem): { word: string; tone: 'ok' | 'bad' | 'warn' | 'idle' } =>
  t.kind === 'graded' ? (t.pass ? { word: '통과', tone: 'ok' } : { word: '미달', tone: 'bad' })
  : t.kind === 'sent-back' ? { word: '돌려보냄', tone: 'warn' }
  : t.kind === 'launched' ? { word: '시작함', tone: 'idle' }
  : { word: kindWord(t), tone: 'idle' };

export const LOOP_FIRST = 12;

/** 본문 칸: 요약 (2줄에서 말줄임 — 잘렸을 때만 「더보기」로 전체) + 오른쪽 「자세히」 — 누르면 원문 로그(12px 고정폭)와 결과 보고서 링크. 둘은 따로. */
function LoopBody({ r, onReport }: { r: LoopRow; onReport: (() => void) | null }) {
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const [cut, setCut] = useState(false);
  const sum = useRef<HTMLParagraphElement>(null);
  const fullRef = useRef(full);
  fullRef.current = full;
  // 잘렸는지는 실제 높이로 (폭이 바뀌면 다시) — 펼친 동안은 마지막 값을 둔다
  useLayoutEffect(() => {
    const el = sum.current;
    if (!el) return undefined;
    const check = () => { if (!fullRef.current) setCut(el.scrollHeight > el.clientHeight + 1); };
    check();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [r.text]);
  const t = r.item;
  const more = !!t.detail || !!onReport;
  return (
    <div className="ll-body">
      <div className="ll-main">
        <p ref={sum} className={`ll-sum${full ? ' full' : ''}`}>{r.text}{r.n > 1 && <span className="ll-rep"> · {r.n}번 ({kstParts(r.first).time}부터)</span>}</p>
        {(cut || full) && <button type="button" className="ll-clamp" aria-expanded={full} onClick={() => setFull((f) => !f)} data-testid="ll-clamp">{full ? '줄이기' : '더보기'}</button>}
      </div>
      {more && <button type="button" className="ll-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? '접기' : '자세히'}</button>}
      {open && (
        <div className="ll-raw agent-detail" data-devtext="" data-testid="ll-raw">
          {t.detail && <pre className="ll-rawtext">{t.detail}</pre>}
          {onReport && <button type="button" className="ll-report" onClick={onReport}>결과 보고서 보기</button>}
        </div>
      )}
    </div>
  );
}

export function LoopLog({ items }: { items: TabTimelineItem[] }) {
  const ctl = useCtl();
  const ref = useRef<HTMLElement>(null);
  const [all, setAll] = useState(false);
  const [report, setReport] = useState<RunItem | null>(null);
  // sticky 날짜 머리가 페이지 머리줄(.ph, sticky) 바로 밑에 붙게: 머리줄 높이를 재서 변수로
  useLayoutEffect(() => {
    const el = ref.current;
    const ph = el?.closest('.hub-page')?.querySelector<HTMLElement>(':scope > .ph');
    if (!el || !ph) return undefined;
    const set = () => el.style.setProperty('--ll-top', `${ph.offsetHeight}px`);
    set();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(set);
    ro.observe(ph);
    return () => ro.disconnect();
  }, []);
  if (items.length === 0) return null;
  const hero = loopHero(items);
  const days = loopDays(items);
  const rowsN = days.reduce((n, d) => n + d.rows.length, 0);
  // 처음엔 줄 LOOP_FIRST 개까지 (날짜 묶음은 자르지 않고 그 안에서), 나머지는 버튼 하나
  let left = all ? Infinity : LOOP_FIRST;
  const shown = days.map((d) => { const rows = d.rows.slice(0, Math.max(0, left)); left -= rows.length; return { ...d, rows }; }).filter((d) => d.rows.length > 0);
  const hidden = rowsN - shown.reduce((n, d) => n + d.rows.length, 0);
  const hiddenItems = items.length - shown.reduce((n, d) => n + d.rows.reduce((m, r) => m + r.n, 0), 0);
  const runOf = (id: string | null | undefined) => (id ? ctl?.feed.runs?.find((r) => r.id === id) ?? null : null);
  const st = hero.latest ? statusWord(hero.latest) : null;
  const lastWhen = hero.latest ? kstParts(hero.latest.at) : null;
  return (
    <section ref={ref} className="ll" data-testid="tab-timeline" aria-label="루프 기록">
      <div className="ll-hero" data-testid="ll-hero">
        <p className="ll-title">루프 기록 <span className="ll-cnt" data-testid="ll-count">7일 {items.length}건</span></p>
        <p className="ll-say">{hero.say}</p>
        <div className="ll-stats">
          {hero.last && (
            <p className="ll-score" data-testid="ll-score">
              <b>{hero.last.score}</b><span className="ll-u">점</span>
              {typeof hero.last.delta === 'number' && <span className={`ll-chip ${hero.last.delta >= 0 ? 'up' : 'down'}`} title="지난 채점 대비">지난번보다 {signed(hero.last.delta)}</span>}
            </p>
          )}
          <Spark scores={hero.recent} />
          {st && lastWhen && (
            <p className="ll-last" data-testid="ll-last"><span className={`ll-dot ${st.tone}`} aria-hidden="true" />마지막 실행 {lastWhen.day} {lastWhen.time} · {st.word}</p>
          )}
        </div>
      </div>
      <div className="ll-list">
        {shown.map((d) => (
          <div key={d.day} className="ll-day" role="group" aria-label={`${d.day} 기록`}>
            <p className="ll-dayh">{d.day} <span className="ll-dow">{d.dow}요일</span></p>
            <ol className="ll-rows">
              {d.rows.map((r, i) => {
                const t = r.item;
                const run = runOf(t.runId);
                return (
                  <li key={`${t.at}-${i}`} className={`ll-row k-${t.kind}`} data-testid="ll-row">
                    <span className="ll-time">{kstParts(t.at).time}</span>
                    <span className="ll-kind"><span className={`ll-chip kind${t.kind === 'sent-back' ? ' warn' : ''}`}>{kindWord(t)}</span></span>
                    <LoopBody r={r} onReport={run?.hasReport ? () => setReport(run) : null} />
                    <span className="ll-end">
                      {typeof t.score === 'number' && <><b className="ll-pt">{t.score}<span className="ll-u">점</span></b>{typeof t.delta === 'number' && <span className={`ll-d ${t.delta >= 0 ? 'up' : 'down'}`}>{signed(t.delta)}</span>}</>}
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
      {(hidden > 0 || all) && rowsN > LOOP_FIRST && (
        <button type="button" className="ll-more" onClick={() => setAll((a) => !a)} data-testid="ll-more">{all ? '접기' : `지난 기록 ${hiddenItems}건 더 보기`}</button>
      )}
      {report && <RunViewer run={report} what="report" onClose={() => setReport(null)} />}
    </section>
  );
}
