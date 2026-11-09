/**
 * 홈 > 자기개선 루프 — NEXUS 재귀 자기개선 루프(arbitrage-nexus packages/rsi_loop) 스코어보드 한 장.
 *  - 원천: 러너가 매 사이클 허브 정적 폴더에 쓰는 /rsi-loop.json(같은 출처, 읽기만). 없으면 '갱신 대기' 한 줄.
 *  - 축 6개 = 한 줄씩: 헤드라인 숫자 · 추세 선 · 단계 점 7개(탐지→결과→채점→제안→검증→섀도→승인) · 상태.
 *  - 정하실 일(승인함 카드)은 제목 바로 아래 한 줄. 실패는 배너가 아니라 ▸ 접힘.
 */
import { useEffect, useState } from 'react';
import { Sec } from '../hub/nexusParts';
import './rsi-loop.css';

type Stage = [boolean, string];
type Latest = { id: string; title: string; status: string; card_id?: string | null; card_status?: string | null };
export type RsiAxis = {
  axis: string; title: string; ts: number; n?: number | null;
  headline?: { name: string; value: number | null; unit?: string; better?: string } | null;
  trend?: { ts: number; v: number }[]; stages?: Record<string, Stage>;
  proposals?: Record<string, number>; latest?: Latest[]; verdict?: string; errors?: string[];
};
export type RsiBoard = { ts: number; ver: string; stages: string[]; axes: RsiAxis[] };

const STAGE_KO: Record<string, string> = { detect: '탐지', outcome: '결과', score: '채점', propose: '제안', validate: '검증', shadow: '섀도', approve: '승인' };
const STATUS_KO: [string, string][] = [['card', '카드'], ['shadow', '섀도 중'], ['shadow_pass', '섀도 통과'], ['holdout_fail', '검증 실패'], ['shadow_fail', '섀도 실패'], ['approved', '승인'], ['rejected', '거절']];

const fmt = (v: number | null | undefined, unit = '') => (typeof v === 'number' && Number.isFinite(v) ? `${Math.abs(v) < 10 && !Number.isInteger(v) ? Number(v.toFixed(3)) : v}${unit}` : '—');
const ago = (tsS: number, nowMs: number) => { const m = Math.max(0, Math.round((nowMs / 1000 - tsS) / 60)); return m < 60 ? `${m}분 전` : `${Math.round(m / 60)}시간 전`; };

export function Trend({ pts, w = 72, h = 18 }: { pts: { v: number }[]; w?: number; h?: number }) {
  const vals = pts.map((p) => p.v).filter((v) => Number.isFinite(v));
  if (vals.length < 2) return <span className="rsi-tr na" title="추세 점 2개 미만">점 {vals.length}</span>;
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const d = vals.map((v, i) => `${i ? 'L' : 'M'}${((i / (vals.length - 1)) * (w - 2) + 1).toFixed(1)},${(h - 2 - ((v - lo) / span) * (h - 4)).toFixed(1)}`).join('');
  return <svg className="rsi-tr" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-label={`추세 ${vals.length}점`}><path d={d} /></svg>;
}

function Dots({ order, st }: { order: string[]; st: Record<string, Stage> }) {
  return (
    <span className="rsi-dots" aria-label={`루프 ${order.filter((k) => st[k]?.[0]).length}/${order.length} 단계`}>
      {order.map((k) => <i key={k} className={st[k]?.[0] ? 'on' : 'off'} title={`${STAGE_KO[k] ?? k}: ${st[k]?.[1] ?? '—'}`} />)}
    </span>
  );
}

function statusOf(a: RsiAxis): string {
  const pr = a.proposals ?? {};
  const parts = STATUS_KO.filter(([k]) => pr[k] && k !== 'card').map(([k, ko]) => `${ko} ${pr[k]}`);
  return parts.length ? parts.join(' · ') : pr.card ? '' : '제안 없음';
}

export function RsiLoopView({ b, now }: { b: RsiBoard; now: number }) {
  const order = b.stages?.length ? b.stages : Object.keys(STAGE_KO);
  const cards = b.axes.flatMap((a) => (a.latest ?? []).filter((l) => l.card_id && !['approved', 'rejected'].includes(l.status)).map((l) => ({ a, l })));
  const closed = b.axes.filter((a) => order.every((k) => a.stages?.[k]?.[0])).length;
  const errs = b.axes.filter((a) => a.errors?.length);
  const stale = now / 1000 - b.ts > 3 * 3600;
  return (
    <Sec title="자기개선 루프" testid="nx-rsi" note={`${b.axes.length}축 · 닫힌 루프 ${closed} · ${ago(b.ts, now)} 갱신${stale ? ' · 낡음' : ''}`}>
      {cards.length > 0 && (
        <div className="rsi-dec" data-testid="nx-rsi-decide">
          정하실 일 — 승인함 카드 {cards.length}장: {cards.map(({ a, l }) => <span key={l.id} className="rsi-card" title={l.card_id ?? ''}>{a.title} · {l.title.replace(/^초안·섀도 진행 중 — /, '')}{l.status === 'shadow' ? ' (초안·섀도 중)' : ''}</span>)}
        </div>
      )}
      <div className="rsi-rows">
        {b.axes.map((a) => (
          <div key={a.axis} className="rsi-row" data-testid={`nx-rsi-${a.axis}`}>
            <span className="rsi-t">{a.title}</span>
            <span className="rsi-h" title={a.headline?.name}>{a.headline ? <><span className="rsi-hn">{a.headline.name}</span> <b>{fmt(a.headline.value, a.headline.unit ?? '')}</b></> : '점수 없음'}</span>
            <Trend pts={a.trend ?? []} />
            <Dots order={order} st={a.stages ?? {}} />
            <span className="rsi-s">{statusOf(a)}</span>
          </div>
        ))}
      </div>
      {errs.length > 0 && (
        <details className="rsi-err" data-testid="nx-rsi-err">
          <summary>오류 {errs.reduce((s, a) => s + (a.errors?.length ?? 0), 0)}건</summary>
          {errs.map((a) => <div key={a.axis}>{a.title}: {a.errors!.join(' · ')}</div>)}
        </details>
      )}
    </Sec>
  );
}

export function RsiLoopSec({ now }: { now: number }) {
  const [b, setB] = useState<RsiBoard | null | 'none'>(null);
  useEffect(() => {
    let on = true;
    const load = () => fetch('/rsi-loop.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : 'none'))
      .then((j) => { if (on) setB(j === 'none' || !Array.isArray(j?.axes) ? 'none' : j); })
      .catch(() => { if (on) setB('none'); });
    load();
    const t = setInterval(load, 5 * 60_000);
    return () => { on = false; clearInterval(t); };
  }, []);
  if (b === null) return null;
  if (b === 'none') return <Sec title="자기개선 루프" testid="nx-rsi" note="갱신 대기 — 러너 다음 사이클에 다시 씀"><span /></Sec>;
  return <RsiLoopView b={b} now={now} />;
}
export default RsiLoopSec;
