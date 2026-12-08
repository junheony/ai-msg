/**
 * QUANT 게임판 (오너 12/8 00:20 「게이미피케이션·시각 효과」): 로드맵 레벨, 게이지, 손익 카운트업·화살표, 승률 링, 연승,
 * 카운트다운, 미션 체크, 수집 신호등. 숫자는 카드 자료(game)에 적힌 값만 쓰고 화면에서 새로 판단하지 않는다.
 */
import { useEffect, useRef, useState } from 'react';
import type { QrChip, QrGame, QrGauge, QrLamp, QrMission, QrStage, QrTable } from '../../shared/quant-research';
import { kst } from './QuantCollect';
import './quant-game.css';

const fmtWon = (v: number): string => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v)).toLocaleString('ko-KR')}`;
const reduced = (): boolean => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** 숫자가 바뀌면 이전 값에서 새 값까지 0.9초 동안 올라간다(처음 그릴 때는 0에서). */
export function CountUp({ value, unit }: { value: number; unit: string }) {
  const [shown, setShown] = useState(reduced() ? value : 0);
  const from = useRef(reduced() ? value : 0);
  useEffect(() => {
    if (reduced()) { setShown(value); return; }
    const a = from.current; const t0 = performance.now(); let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 900); const e = 1 - Math.pow(1 - k, 3);
      setShown(a + (value - a) * e);
      if (k < 1) raf = requestAnimationFrame(step); else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span className="qg-count num">{fmtWon(shown)}<small>{unit}</small></span>;
}

function useTick(ms: number): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(id); }, [ms]);
  return now;
}

export function countdownParts(at: string, now: number): { d: number; h: number; m: number; s: number; done: boolean } {
  const left = Math.max(0, Math.floor((Date.parse(at) - now) / 1000));
  return { d: Math.floor(left / 86400), h: Math.floor((left % 86400) / 3600), m: Math.floor((left % 3600) / 60), s: left % 60, done: left === 0 };
}

function Countdown({ label, at }: { label: string; at: string }) {
  const now = useTick(1000);
  const p = countdownParts(at, now);
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    <div className="qg-cd" data-testid="qg-countdown">
      <span className="qg-cd-k">⏱ {label}</span>
      {p.done ? <span className="qg-cd-v">지금</span> : (
        <span className="qg-cd-v num">{p.d > 0 && <><b>{p.d}</b>일 </>}<b>{two(p.h)}</b>:<b>{two(p.m)}</b>:<b>{two(p.s)}</b></span>
      )}
      <span className="qg-cd-at num">{kst(at)}</span>
    </div>
  );
}

function Gauge({ g }: { g: QrGauge }) {
  const pct = g.max > 0 ? Math.max(0, Math.min(100, (g.value / g.max) * 100)) : 0;
  const [w, setW] = useState(reduced() ? pct : 0);
  useEffect(() => { const id = requestAnimationFrame(() => setW(pct)); return () => cancelAnimationFrame(id); }, [pct]);
  return (
    <div className="qg-gauge">
      <div className="qg-gauge-top"><span>{g.label}</span><span className="num">{g.text}</span></div>
      <div className="qg-gauge-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={g.label}>
        <i style={{ width: `${w}%` }} className={pct >= 100 ? 'full' : ''} />
      </div>
    </div>
  );
}

function WinRing({ wins, losses }: { wins: number; losses: number }) {
  const n = wins + losses; const pct = n ? (wins / n) * 100 : 0;
  return (
    <div className="qg-win" aria-label={`승률 ${Math.round(pct)}%, ${wins}승 ${losses}패`}>
      <div className="qg-ring" style={{ ['--p' as string]: `${pct}` }}>
        <div className="qg-ring-in"><b className="num">{Math.round(pct)}%</b></div>
      </div>
      <span className="qg-win-t num">{wins}승 {losses}패</span>
    </div>
  );
}

function Streak({ cur, best }: { cur: number; best: number }) {
  const hot = cur >= 3;
  return (
    <div className={`qg-streak${hot ? ' hot' : ''}${cur < 0 ? ' cold' : ''}`}>
      <span className="qg-streak-ic" aria-hidden="true">{cur > 0 ? '🔥' : cur < 0 ? '🧊' : '·'}</span>
      <span className="qg-streak-v num">{cur > 0 ? `${cur}연승` : cur < 0 ? `${-cur}연패` : '—'}</span>
      <span className="qg-streak-b">최고 {best}연승</span>
    </div>
  );
}

function Roadmap({ stages, level }: { stages: QrStage[]; level: number | null }) {
  return (
    <div className="qg-road" data-testid="qg-roadmap">
      {level !== null && <div className="qg-level"><span>LEVEL</span><b className="num">{level}</b></div>}
      <ol>
        {stages.map((s) => (
          <li key={s.n} data-state={s.state} title={`${s.label} · ${s.state === 'now' ? '진행 중' : s.state === 'done' ? '클리어' : '잠김'}`}>
            <span className="qg-node" aria-hidden="true">{s.state === 'done' ? '✓' : s.state === 'next' ? '🔒' : s.n}</span>
            <span className="qg-node-lab">{s.label}</span>
            <span className="qg-node-note">{s.state === 'now' ? '진행 중' : s.state === 'done' ? '클리어' : '잠김'}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Missions({ items, title, fold }: { items: QrMission[]; title: string; fold: boolean }) {
  const done = items.filter((m) => m.done).length;
  const list = (
    <ul>
      {items.map((m) => (
        <li key={m.label} className={m.done ? 'done' : ''}>
          <span className="qg-check" aria-hidden="true">{m.done ? '✓' : ''}</span>
          <span>{m.label}</span>
        </li>
      ))}
    </ul>
  );
  if (!fold) {
    return (
      <div className="qg-missions">
        <div className="qg-gauge-top"><span>{title}</span><span className="num">{done}/{items.length}</span></div>
        {list}
      </div>
    );
  }
  return (
    <details className="qg-missions qg-fold">
      <summary><span>{title}</span><span className="num">{done}/{items.length}</span></summary>
      {list}
    </details>
  );
}

function Lights({ lamps }: { lamps: QrLamp[] }) {
  const main = lamps.filter((l) => l.main); const rest = lamps.filter((l) => !l.main);
  const okRest = rest.filter((l) => l.state === 'green').length;
  const okAll = lamps.filter((l) => l.state === 'green').length;
  const worst = lamps.some((l) => l.state === 'red') ? 'red' : lamps.some((l) => l.state === 'yellow') ? 'yellow' : 'green';
  const problems = lamps.filter((l) => l.state !== 'green' && l.state !== 'off');
  return (
    <details className="qg-lights qg-fold" data-testid="qg-lights" open={worst !== 'green'}>
      <summary>
        <ul className="qg-lamps one"><li data-state={worst}><i aria-hidden="true" /></li></ul>
        <span>{worst === 'green' ? `수집 ${lamps.length}곳 모두 정상` : `수집 ${okAll}/${lamps.length}곳 정상`}</span>
        {problems.length > 0 && <span className="qg-lights-bad">{problems.slice(0, 3).map((l) => l.label).join(', ')}{problems.length > 3 ? ` 외 ${problems.length - 3}` : ''}</span>}
      </summary>
      <ul className="qg-lamps main">
        {main.map((l) => <li key={l.label} data-state={l.state} title={l.note || '정상'}><i aria-hidden="true" /><span>{l.label}</span></li>)}
      </ul>
      {rest.length > 0 && (
        <>
          <p className="qg-lamps-k">그 외 거래소 <b className="num">{okRest}/{rest.length}</b> {okRest === rest.length ? '모두 정상' : '정상'}</p>
          {okRest < rest.length && (
            <ul className="qg-lamps mini">
              {rest.filter((l) => l.state !== 'green').map((l) => <li key={l.label} data-state={l.state} title={l.note || l.label}><i aria-hidden="true" /><span>{l.label}{l.note ? ` · ${l.note}` : ''}</span></li>)}
            </ul>
          )}
        </>
      )}
    </details>
  );
}

const fmtN = (v: number | null): string => (v === null ? '—' : fmtWon(v));
const signCls = (v: number | null): string => (v === null || Math.round(v) === 0 ? '' : v > 0 ? ' up' : ' down');

/** 맨 위 한 줄: 라이브 계정마다 오늘 손익 · 누적 손익 · 상태 뱃지. */
function Strip({ chips }: { chips: QrChip[] }) {
  return (
    <ul className="qg-strip" data-testid="qg-strip">
      {chips.map((c) => (
        <li key={c.label} className="qg-chip" data-tone={c.tone}>
          <span className="qg-chip-top"><b>{c.label}</b><span className="qg-chip-badge">{c.badge}</span></span>
          <span className="qg-chip-nums">
            <span className="qg-chip-n"><small>오늘</small><b className={`num${signCls(c.today)}`}>{fmtN(c.today)}</b></span>
            <span className="qg-chip-n"><small>누적</small><b className={`num${signCls(c.total)}`}>{fmtN(c.total)}</b></span>
            <small className="qg-chip-u">{c.unit}</small>
          </span>
          {c.sub && <span className="qg-chip-sub">{c.sub}</span>}
        </li>
      ))}
    </ul>
  );
}

function Spark({ values }: { values: number[] }) {
  if (!values.length) return <span className="qg-spark" aria-hidden="true" />;
  const mx = Math.max(...values, 1); const w = 100 / values.length;
  return (
    <svg className="qg-spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      {values.map((v, i) => { const h = Math.max(1, (v / mx) * 24); return <rect key={i} x={i * w + w * 0.12} width={w * 0.76} y={24 - h} height={h} rx="1" className={i === values.length - 1 ? 'now' : ''} />; })}
    </svg>
  );
}

/** 디떱 계정별 거래량 표. 값은 모두 자료의 글자 그대로(화면에서 계산하지 않는다). */
function Accounts({ t }: { t: QrTable }) {
  const [, ...cols] = t.head;
  return (
    <div className="qg-acc" role="table" data-testid="qg-accounts">
      <div className="qg-acc-row head" role="row">
        <span role="columnheader">{t.head[0]}</span>
        {cols.map((h) => <span key={h} role="columnheader">{h}</span>)}
        <span role="columnheader">하루별</span>
      </div>
      {t.rows.map((r) => (
        <div key={r.label} className={`qg-acc-row${r.bar === null ? ' sum' : ''}`} role="row" title={r.note}>
          <span className="qg-acc-name" role="cell">{r.label}</span>
          {r.cells.map((c, i) => (
            <span key={i} role="cell" data-k={cols[i] ?? ''} className={`num${i === 0 ? ' main' : ''}`}>
              {c}
              {i === 0 && r.bar !== null && <i className="qg-acc-bar" style={{ width: `${r.bar}%` }} aria-hidden="true" />}
            </span>
          ))}
          <Spark values={r.spark} />
        </div>
      ))}
      {t.foot && <p className="qg-acc-foot">{t.foot}</p>}
    </div>
  );
}

/** 카드 머리 아래 게임판. kind 별로 보이는 칸이 다르다. */
export function GameBoard({ g }: { g: QrGame }) {
  const pnl = g.pnl;
  if (g.kind === 'strip') return g.chips?.length ? <Strip chips={g.chips} /> : null;
  if (g.kind === 'accounts') return g.table ? <Accounts t={g.table} /> : null;
  return (
    <div className={`qg-board k-${g.kind}`} data-testid="qg-board">
      {(pnl || g.winrate || g.streak) && (
        <div className="qg-hero">
          {pnl && (
            <div className={`qg-pnl ${pnl.value > 0 ? 'up' : pnl.value < 0 ? 'down' : ''}`}>
              <span className="qg-pnl-k">손익</span>
              <CountUp value={pnl.value} unit={pnl.unit} />
              {pnl.delta !== null && Math.abs(pnl.delta) >= 1 && (
                <span className={`qg-delta ${pnl.delta > 0 ? 'up' : 'down'}`}>{pnl.delta > 0 ? '▲' : '▼'} {fmtWon(pnl.delta)} <small>1시간</small></span>
              )}
            </div>
          )}
          {g.winrate && <WinRing wins={g.winrate.wins} losses={g.winrate.losses} />}
          {g.streak && <Streak cur={g.streak.cur} best={g.streak.best} />}
        </div>
      )}
      {g.stages.length > 0 && <Roadmap stages={g.stages} level={g.level} />}
      {g.gauges.length > 0 && <div className="qg-gauges">{g.gauges.map((x) => <Gauge key={x.label} g={x} />)}</div>}
      {g.missions.length > 0 && <Missions items={g.missions} title={g.kind === 'missions' ? '결정 대기' : '미션'} fold={g.kind !== 'missions'} />}
      {g.lights.length > 0 && <Lights lamps={g.lights} />}
      {g.countdown?.at && <Countdown label={g.countdown.label} at={g.countdown.at} />}
    </div>
  );
}
