import type { ReactNode } from 'react';
import type { HubMode } from '../../../shared/hub-types';
import { DayStrip } from './DayStrip';
import { Gauge } from './Gauge';
import { Ring } from './Ring';
import { StageCells } from './StageCells';
import { TripleRing } from './TripleRing';
import { closestYpp, fractionPct, kpiByLabel, nexusHit, parseFraction, tgNum } from './tabHead';

/**
 * Tab-head rings and gauges, fed only from real HubMode fields. Rendered under TabTop on the
 * pages that go through HubPage. Missing or unreadable values stay empty — never a made-up rate.
 */
export function TabGameHead({ mode, view }: { mode: HubMode; view?: 'x' | 'telegram' }) {
  const body = headOf(mode, view);
  if (!body) return null;
  return <div className="gm-tabhead" data-testid={`gm-tabhead-${view ?? mode.id}`}>{body}</div>;
}

function headOf(mode: HubMode, view?: 'x' | 'telegram'): ReactNode {
  if (mode.id === 'ops') return opsHead(mode);
  if (mode.id === 'quant') return quantHead(mode);
  if (mode.id === 'nexus') return nexusHead(mode);
  if (mode.id === 'yapping') return yappingHead(mode, view);
  if (mode.id === 'video') return videoHead(mode);
  if (mode.id === 'game') return gameHead(mode);
  return null;
}

function opsHead(mode: HubMode) {
  const k = kpiByLabel(mode.page?.kpis, '가동 프린터');
  const f = parseFraction(k?.value);
  return (
    <Ring
      value={fractionPct(f)}
      goal={100}
      label="가동 프린터"
      sub={f ? `${f.n} / ${f.d}대` : undefined}
      emptyText="가동 대수를 아직 못 읽었어요"
      size={56}
      pulseKey="ops.printers"
      testId="gm-ops-printers"
    />
  );
}

function quantHead(mode: HubMode) {
  const k = kpiByLabel(mode.page?.kpis, '최악 낙폭 (mid)');
  if (!k || k.value === '—') {
    return <Gauge pct={null} label="최악 낙폭 (mid)" valueText="—" emptyText="한도 정보 없음 → 숫자만" testId="gm-quant-dd" />;
  }
  // 낙폭 is a won amount, not a share of a limit — show the number alone, no bar.
  return <Gauge pct={null} label="최악 낙폭 (mid)" valueText={k.value} emptyText="한도 정보 없음 → 숫자만" testId="gm-quant-dd" />;
}

function nexusHead(mode: HubMode) {
  const rows = mode.nexus?.score?.rows ?? [];
  const hit = nexusHit(rows);
  const days = mode.nexus?.week?.days ?? [];
  const empty = hit.thin ? '표본 부족' : '적중 기록을 아직 못 읽었어요';
  return (
    <>
      <Ring
        value={hit.thin ? null : hit.pct}
        goal={50}
        label="적중률"
        sub={hit.scored > 0 ? `${hit.hit} / ${hit.scored}건` : undefined}
        emptyText={empty}
        size={56}
        pulseKey="nexus.hit"
        testId="gm-nexus-hit"
      />
      {days.length > 0 && <DayStrip days={days} label="최근 7일" testId="gm-nexus-week" />}
    </>
  );
}

function yappingHead(mode: HubMode, view?: 'x' | 'telegram') {
  if (view === 'telegram') {
    const t = mode.telegram?.today;
    const attempts = t?.attempts ?? null;
    const success = t?.success ?? null;
    const f = attempts !== null && success !== null && attempts > 0 ? { n: success, d: attempts } : null;
    return (
      <Ring
        value={fractionPct(f)}
        goal={95}
        label="오늘 전송 성공"
        sub={f ? `${f.n} / ${f.d}건` : undefined}
        emptyText="오늘 전송 기록을 아직 못 읽었어요"
        size={56}
        pulseKey="tg.success"
        testId="gm-tg-success"
      />
    );
  }
  // X view (and the combined yapping home): 답글 한도 + 자체 게시
  const replies = mode.summary?.replies.ok ? mode.summary.replies.data : null;
  const done = replies?.doneToday ?? null;
  const cap = replies?.dailySoftCap ?? replies?.dailyCap ?? null;
  const rf = done !== null && cap !== null && cap > 0 ? { n: done, d: cap } : null;
  const posted = tgNum(mode.xOwn?.today.posted);
  const xCap = tgNum(mode.xOwn?.today.cap);
  const xf = posted !== null && xCap !== null && xCap > 0 ? { n: posted, d: xCap } : null;
  const failed = tgNum(mode.xOwn?.today.failed);
  if (!rf && !xf && view !== 'x') return null;
  return (
    <>
      <Ring
        value={fractionPct(rf)}
        goal={100}
        label="오늘 답글"
        sub={rf ? `${rf.n} / ${rf.d}건` : undefined}
        emptyText="오늘 답글 한도를 아직 못 읽었어요"
        size={56}
        pulseKey="x.replies"
        testId="gm-x-replies"
      />
      <Ring
        value={fractionPct(xf)}
        goal={100}
        label="오늘 게시"
        sub={xf ? `${xf.n} / ${xf.d}건${failed ? ` · 실패 ${failed}` : ''}` : undefined}
        emptyText="오늘 게시 한도를 아직 못 읽었어요"
        size={56}
        pulseKey="x.posts"
        testId="gm-x-posts"
      />
    </>
  );
}

function videoHead(mode: HubMode) {
  const y = closestYpp(mode.shorts?.ypp ?? null);
  if (!y) return <TripleRing layers={[]} label="수익화 진행" emptyText="채널 수익화 기록이 아직 없어요" testId="gm-video-ypp" />;
  const layer = (m: { pct: number | null; value: number | null; target: number }, label: string, unit: string): { label: string; pct: number | null; sub?: string } => ({
    label,
    pct: m.pct,
    sub: m.value === null ? undefined : `${m.value.toLocaleString('ko-KR')} / ${m.target.toLocaleString('ko-KR')}${unit}`,
  });
  return (
    <TripleRing
      layers={[
        layer(y.subscribers, '구독자', '명'),
        layer(y.shorts, '쇼츠', '회'),
        layer(y.longform, '롱폼', '시간'),
      ]}
      label={`${y.name} 수익화`}
      emptyText="채널 수익화 기록을 아직 못 읽었어요"
      testId="gm-video-ypp"
    />
  );
}

function gameHead(mode: HubMode) {
  const games = mode.studio?.games ?? [];
  const g = games.find((x) => x.stages.some((s) => s.state === 'active' || s.state === 'blocked')) ?? games[0];
  if (!g) return <p className="gm-empty" data-testid="gm-game-stages">진행 중인 게임이 아직 없어요.</p>;
  return (
    <div className="gm-tabhead-stages">
      <p className="gm-days-l">{g.titleKo ?? g.title}</p>
      <StageCells stages={g.stages} testId="gm-game-stages" />
    </div>
  );
}
