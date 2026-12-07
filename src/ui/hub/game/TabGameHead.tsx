import type { ReactNode } from 'react';
import type { HubMode } from '../../../shared/hub-types';
import { DayStrip } from './DayStrip';
import { Gauge } from './Gauge';
import { Ring } from './Ring';
import { StageCells } from './StageCells';
import { TripleRing } from './TripleRing';
import { closestYpp, fractionPct, kpiByLabel, nexusHit, parseFraction, tgNum } from './tabHead';

/** One header chip when a tab-head metric could not be read. Never a dashed empty ring. */
export function UnreadChip({ testId = 'gm-unread' }: { testId?: string }) {
  return <span className="gm-unread" data-testid={testId} role="status">못 읽음</span>;
}

/**
 * Tab-head rings and gauges, fed only from real HubMode fields. Rendered under the page header.
 * A missing or unreadable metric is a single 못 읽음 chip (no ring). A real 0 is a dashed ring labelled 0건.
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
  if (!f) return <UnreadChip testId="gm-ops-printers" />;
  return (
    <Ring
      value={fractionPct(f)}
      goal={100}
      label="가동 프린터"
      sub={`${f.n} / ${f.d}대`}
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
  return <Gauge pct={null} label="최악 낙폭 (mid)" valueText={k.value} emptyText="한도 정보 없음 → 숫자만" testId="gm-quant-dd" />;
}

function nexusHead(mode: HubMode) {
  const rows = mode.nexus?.score?.rows ?? [];
  const hit = nexusHit(rows);
  const days = mode.nexus?.week?.days ?? [];
  if (hit.pct === null && !hit.thin) {
    return (
      <>
        <UnreadChip testId="gm-nexus-unread" />
        {days.length > 0 && <DayStrip days={days} label="최근 7일" testId="gm-nexus-week" />}
      </>
    );
  }
  if (hit.thin) {
    return (
      <>
        <span className="gm-unread" data-testid="gm-nexus-hit" role="status">표본 부족</span>
        {days.length > 0 && <DayStrip days={days} label="최근 7일" testId="gm-nexus-week" />}
      </>
    );
  }
  return (
    <>
      <Ring
        value={hit.pct}
        goal={50}
        label="적중률"
        sub={`${hit.hit} / ${hit.scored}건`}
        emptyText="적중 기록을 아직 못 읽었어요"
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
    if (attempts === null || success === null) return <UnreadChip testId="gm-tg-success" />;
    const f = attempts > 0 ? { n: success, d: attempts } : { n: 0, d: 1 };
    return (
      <Ring
        value={attempts === 0 ? 0 : fractionPct(f)}
        goal={95}
        label="오늘 전송 성공"
        sub={attempts === 0 ? '0건' : `${success} / ${attempts}건`}
        emptyText="오늘 전송 기록을 아직 못 읽었어요"
        size={56}
        pulseKey="tg.success"
        testId="gm-tg-success"
      />
    );
  }
  const replies = mode.summary?.replies.ok ? mode.summary.replies.data : null;
  const done = replies?.doneToday ?? null;
  const cap = replies?.dailySoftCap ?? replies?.dailyCap ?? null;
  const rf = done !== null && cap !== null && cap > 0 ? { n: done, d: cap } : done === 0 && cap === 0 ? { n: 0, d: 0 } : null;
  const posted = tgNum(mode.xOwn?.today.posted);
  const xCap = tgNum(mode.xOwn?.today.cap);
  const xf = posted !== null && xCap !== null && xCap > 0 ? { n: posted, d: xCap } : posted === 0 && xCap === 0 ? { n: 0, d: 0 } : null;
  const failed = tgNum(mode.xOwn?.today.failed);
  const repliesUnread = done === null || cap === null;
  const postsUnread = posted === null || xCap === null;
  if (repliesUnread && postsUnread) return <UnreadChip testId="gm-x-unread" />;
  return (
    <>
      {repliesUnread ? <UnreadChip testId="gm-x-replies" /> : (
        <Ring
          value={cap === 0 ? 0 : fractionPct(rf)}
          goal={100}
          label="오늘 답글"
          sub={rf && rf.d > 0 ? `${rf.n} / ${rf.d}건` : '0건'}
          emptyText="오늘 답글 한도를 아직 못 읽었어요"
          size={56}
          pulseKey="x.replies"
          testId="gm-x-replies"
        />
      )}
      {postsUnread ? (repliesUnread ? null : <UnreadChip testId="gm-x-posts" />) : (
        <Ring
          value={xCap === 0 ? 0 : fractionPct(xf)}
          goal={100}
          label="오늘 게시"
          sub={xf && xf.d > 0 ? `${xf.n} / ${xf.d}건${failed ? ` · 실패 ${failed}` : ''}` : '0건'}
          emptyText="오늘 게시 한도를 아직 못 읽었어요"
          size={56}
          pulseKey="x.posts"
          testId="gm-x-posts"
        />
      )}
    </>
  );
}

function videoHead(mode: HubMode) {
  const y = closestYpp(mode.shorts?.ypp ?? null);
  if (!y) return <UnreadChip testId="gm-video-ypp" />;
  const layer = (m: { pct: number | null; value: number | null; target: number }, label: string, unit: string): { label: string; pct: number | null; sub?: string } => ({
    label,
    pct: m.pct,
    sub: m.value === null ? undefined : `${m.value.toLocaleString('ko-KR')} / ${m.target.toLocaleString('ko-KR')}${unit}`,
  });
  return (
    <TripleRing
      size={56}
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
  if (!g) return null;
  return (
    <div className="gm-tabhead-stages">
      <p className="gm-days-l">{g.titleKo ?? g.title}</p>
      <StageCells stages={g.stages} testId="gm-game-stages" />
    </div>
  );
}
