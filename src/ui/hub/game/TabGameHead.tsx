import type { ReactNode } from 'react';
import type { HubMode } from '../../../shared/hub-types';
import { DayStrip } from './DayStrip';
import { Gauge } from './Gauge';
import { Ring } from './Ring';
import { StageCells } from './StageCells';
import { TripleRing } from './TripleRing';
import { closestYpp, fractionPct, kpiByLabel, nexusHit, parseFraction, tgNum } from './tabHead';

/** One header chip when a tab-head metric could not be read. Names what failed. Never a dashed empty ring. */
export function UnreadChip({ label, testId = 'gm-unread', onRetry }: { label: string; testId?: string; onRetry?: () => void }) {
  return (
    <span className="gm-unread-wrap" data-testid={testId} role="status">
      <span className="gm-unread">{label}</span>
      {onRetry && <button type="button" className="gm-reread" data-testid={`${testId}-retry`} onClick={onRetry}>다시 읽기</button>}
    </span>
  );
}

/** The chip in the body, or (collect given) its label handed to the header chip and nothing drawn here. */
function unread(label: string, testId: string, collect?: string[], onRetry?: () => void): ReactNode {
  if (collect) { collect.push(label); return null; }
  return <UnreadChip label={label} testId={testId} onRetry={onRetry} />;
}

/**
 * Tab-head rings and gauges, fed only from real HubMode fields. Rendered under the page header.
 * A missing or unreadable metric is a single named 못 읽음 chip (no ring). A real 0 is a dashed ring labelled 0건.
 */
export function TabGameHead({ mode, view, onRetry, chipInHead }: { mode: HubMode; view?: 'x' | 'telegram'; onRetry?: () => void; /** The 못 읽음 chip + 다시 읽기 live in the header row's one chip (HeadChip), not in this body. */ chipInHead?: boolean }) {
  if (mode.id === 'ops' && chipInHead) return null; // r12: OPS 의 가동 프린터 고리는 결론 줄 오른쪽(OpsPrinterRing) 한 개뿐
  const body = headOf(mode, view, onRetry, chipInHead ? [] : undefined);
  if (!body) return null;
  return <div className="gm-tabhead" data-testid={`gm-tabhead-${view ?? mode.id}`}>{body}</div>;
}

/** What the header chip says for X · Telegram · OPS · NEXUS: one label per metric the tab head could not read. */
export function unreadLabels(mode: HubMode, view?: 'x' | 'telegram'): string[] {
  const out: string[] = [];
  headOf(mode, view, undefined, out);
  return out;
}

function headOf(mode: HubMode, view: 'x' | 'telegram' | undefined, onRetry?: () => void, collect?: string[]): ReactNode {
  if (mode.id === 'ops') return opsHead(mode, collect);
  if (mode.id === 'quant') return quantHead(mode);
  if (mode.id === 'nexus') return nexusHead(mode, onRetry, collect);
  if (mode.id === 'yapping') return yappingHead(mode, view, onRetry, collect);
  if (mode.id === 'video') return videoHead(mode);
  if (mode.id === 'game') return gameHead(mode);
  return null;
}

/** OPS 결론 줄 오른쪽에 붙는 56px 고리 하나: 가동 프린터. 읽지 못했으면 null (못 읽음 이름은 머리 칩이 말한다). */
export function OpsPrinterRing({ mode }: { mode: HubMode }) {
  return <>{opsHead(mode, [])}</>;
}

function opsHead(mode: HubMode, collect?: string[]) {
  const k = kpiByLabel(mode.page?.kpis, '가동 프린터');
  const f = parseFraction(k?.value);
  if (!f) return unread('가동 프린터 못 읽음', 'gm-ops-printers', collect);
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
  const v = k?.value?.trim();
  if (!k || !v || v === '—') return null;
  return <Gauge pct={null} label="최악 낙폭 (mid)" valueText={v} testId="gm-quant-dd" />;
}

function nexusHead(mode: HubMode, onRetry?: () => void, collect?: string[]) {
  const rows = mode.nexus?.score?.rows ?? [];
  const hit = nexusHit(rows);
  const days = mode.nexus?.week?.days ?? [];
  if (hit.pct === null && !hit.thin) {
    return (
      <>
        {unread('적중률 못 읽음', 'gm-nexus-unread', collect, onRetry)}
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

function yappingHead(mode: HubMode, view: 'x' | 'telegram' | undefined, onRetry?: () => void, collect?: string[]) {
  if (view === 'telegram') {
    const t = mode.telegram?.today;
    const attempts = t?.attempts ?? null;
    const success = t?.success ?? null;
    if (attempts === null || success === null) return unread('오늘 전송 성공 못 읽음', 'gm-tg-success', collect, onRetry);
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
  if (repliesUnread && postsUnread) return unread('오늘 답글·게시 못 읽음', 'gm-x-unread', collect, onRetry);
  return (
    <>
      {repliesUnread ? unread('오늘 답글 못 읽음', 'gm-x-replies', collect, onRetry) : (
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
      {postsUnread ? (repliesUnread ? null : unread('오늘 게시 못 읽음', 'gm-x-posts', collect, onRetry)) : (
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
  if (!y) return <UnreadChip label="수익화 기록 못 읽음" testId="gm-video-ypp" />;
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
