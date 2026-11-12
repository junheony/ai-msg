import { useState } from 'react';
import type { SnsChannel, SnsChannelPeriod, SnsKind, SnsPeriod, SnsPerformance, SnsPost, SnsStat, SnsTrendPoint } from '../../shared/hub-types';
import './sns.css';
import { SNS_KIND_LABEL, SNS_PERIODS, snsCompact, snsHeadline, snsSigned } from '../../shared/sns';

const PREV_WORD: Record<SnsPeriod, string> = { today: '어제 같은 시각', '7d': '직전 7일', '30d': '직전 30일' };
const EMPTY_WORD = { pending: '수집 전', none: '게시 없음', error: '확인 필요' } as const;
const KST = { timeZone: 'Asia/Seoul', hour12: false } as const;

/** 오늘 23:14 · 어제 21:13 · 11/10 08:05 (KST). */
export function snsWhen(iso: string, now: number): string {
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return '시각 미확인';
  const day = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  const clock = at.toLocaleTimeString('ko-KR', { ...KST, hour: '2-digit', minute: '2-digit' });
  const today = day(new Date(now)), that = day(at), yesterday = day(new Date(now - 86_400_000));
  if (that === today) return `오늘 ${clock}`;
  if (that === yesterday) return `어제 ${clock}`;
  return `${that.slice(5).replace('-', '/')} ${clock}`;
}

/** Change against the span before: gray when flat, never red. Up and down read by arrow and by words. */
function Delta({ stat, period }: { stat: SnsStat; period: SnsPeriod }) {
  if (stat.value === null || stat.prev === null) return null;
  const diff = stat.value - stat.prev;
  const word = diff > 0 ? `${PREV_WORD[period]}보다 ${snsCompact(diff)} 늘었어요` : diff < 0 ? `${PREV_WORD[period]}보다 ${snsCompact(-diff)} 줄었어요` : `${PREV_WORD[period]}과 같아요`;
  return <span className="sns-delta" data-dir={diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat'} title={word} aria-label={word}>{diff > 0 ? '▲' : diff < 0 ? '▼' : '–'}{diff !== 0 && ` ${snsCompact(Math.abs(diff))}`}</span>;
}
function Row({ label, stat, period, signed = false, hold }: { label: string; stat: SnsStat; period: SnsPeriod; signed?: boolean; /** Shown instead of the usual wording when the figure is only waiting (a count is known, its change is not yet). */ hold?: string }) {
  return <div className="sns-row"><dt>{label}</dt><dd>{stat.value === null
    ? <span className="sns-empty" data-empty={stat.empty}>{stat.empty === 'pending' && hold ? hold : EMPTY_WORD[stat.empty ?? 'pending']}</span>
    : <><strong>{signed ? snsSigned(stat.value) : snsCompact(stat.value)}</strong><Delta stat={stat} period={period} />{stat.partial && <small>기록 시작 이후</small>}</>}</dd></div>;
}

function Breakdown({ counts }: { counts: SnsChannelPeriod['counts'] }) {
  const parts = (Object.keys(SNS_KIND_LABEL) as SnsKind[]).flatMap((k) => counts[k] ? [`${SNS_KIND_LABEL[k]} ${counts[k]!.toLocaleString('ko-KR')}`] : []);
  return <p className="sns-break">{parts.length ? parts.join(' · ') : '올린 글 없음'}</p>;
}

function ChannelCard({ channel, period }: { channel: SnsChannel; period: SnsPeriod }) {
  const p = channel.periods[period];
  const isX = channel.id === 'x';
  const reactionsPending = !isX && [p.views, p.likes, p.reposts].every((s) => s.empty === 'pending');
  return <article className="sns-card" data-channel={channel.id} aria-label={`${channel.name} ${channel.handle}`}>
    <header><h3>{channel.name}</h3><a href={channel.href} target="_blank" rel="noopener noreferrer">{channel.handle}</a></header>
    <p className="sns-now"><strong>{channel.audienceNow === null ? '수집 전' : channel.audienceNow.toLocaleString('ko-KR')}</strong><span>{channel.audienceLabel}</span></p>
    <dl>
      <div className="sns-row sns-row-main"><dt>올린 글</dt><dd>{p.total.value === null ? <span className="sns-empty" data-empty="error">{EMPTY_WORD.error}</span> : <><strong>{p.total.value.toLocaleString('ko-KR')}</strong><Delta stat={p.total} period={period} /></>}</dd><Breakdown counts={p.counts} /></div>
      <Row label={`${channel.audienceLabel} 증감`} stat={p.audience} period={period} signed hold={channel.audienceNow !== null ? '집계 중' : undefined} />
      {reactionsPending
        ? <div className="sns-row"><dt>조회·좋아요·리포스트</dt><dd><span className="sns-empty" data-empty="pending">수집 전</span></dd></div>
        : <><Row label="조회" stat={p.views} period={period} /><Row label="좋아요" stat={p.likes} period={period} /><Row label="리포스트" stat={p.reposts} period={period} /></>}
    </dl>
  </article>;
}

export function SnsOverview({ sns, only, titled, label = '활동 요약' }: { sns?: SnsPerformance; /** Show one side of the cards: the X account, or the Telegram channels. */ only?: 'x' | 'tg'; /** Replaces the all-channels line above the cards. */ titled?: boolean; label?: string }) {
  const [period, setPeriod] = useState<SnsPeriod>('7d');
  const channels = sns?.channels.filter((c) => only === undefined || (only === 'x') === (c.id === 'x')) ?? [];
  return <section className="sns-overview" aria-label={label} data-only={only}>
    {!titled && <div className="sns-lead">
      <p className="sns-headline" role="status" data-testid="sns-headline">{snsHeadline(sns, period)}</p>
      <div className="sns-toggle" role="group" aria-label="기간">{SNS_PERIODS.map((o) => <button type="button" key={o.id} aria-pressed={period === o.id} onClick={() => setPeriod(o.id)}>{o.label}</button>)}</div>
    </div>}
    {titled && <div className="sns-lead"><div className="sns-head"><h3>{label}</h3><span>{only === 'x' ? '@cblabx' : '@cblaboratory · @blockschool'}</span></div>
      <div className="sns-toggle" role="group" aria-label="기간">{SNS_PERIODS.map((o) => <button type="button" key={o.id} aria-pressed={period === o.id} onClick={() => setPeriod(o.id)}>{o.label}</button>)}</div></div>}
    {sns ? <div className="sns-cards" data-count={channels.length}>{channels.map((c) => <ChannelCard key={c.id} channel={c} period={period} />)}</div> : <p className="sns-none">활동 기록을 아직 받지 못했어요.</p>}
    {sns && <p className="sns-foot">화살표는 {PREV_WORD[period]}과의 차이예요. {only === 'tg' ? '조회·반응은 텔레그램이 알려 주지 않아 아직 수집 전이에요.' : '조회·반응은 그 기간에 올린 원글 기준이고, 방금 올린 글은 측정이 조금 늦어요. 답글은 개수만 세요.'}</p>}
  </section>;
}

const KIND_CLASS: Record<SnsPost['kind'], string> = { post: '게시', breaking: '속보', report: '리포트' };
function PostLine({ post, now }: { post: SnsPost; now: number }) {
  const ch = post.channel === 'x' ? 'X' : post.channel === 'tg-lab' ? '텔레그램 · cblaboratory' : '텔레그램 · blockschool';
  return <li><time dateTime={post.at}>{snsWhen(post.at, now)}</time>
    <span className="sns-chip" data-channel={post.channel}>{post.channel === 'x' ? 'X' : post.channel === 'tg-lab' ? 'TG 랩' : 'TG 스쿨'}</span>
    <a className="sns-title" href={post.href} target="_blank" rel="noopener noreferrer" aria-label={`${ch} ${KIND_CLASS[post.kind]}: ${post.title}`}>{post.title}</a>
    <span className="sns-react">{post.reactions === null ? <span className="sns-empty" data-empty="pending">수집 전</span> : <>반응 <strong>{post.reactions.toLocaleString('ko-KR')}</strong>{post.views !== null && <small> · 조회 {snsCompact(post.views)}</small>}</>}</span></li>;
}
export function SnsActivity({ sns, now }: { sns?: SnsPerformance; now: number }) {
  if (!sns) return null;
  return <section className="sns-activity" aria-label="한 일">
    <div className="sns-head"><h3>반응 좋은 글</h3><span>최근 30일 · X</span></div>
    {sns.top.length ? <ol className="sns-top">{sns.top.map((p, i) => <li key={p.id}><span className="sns-rank" aria-label={`${i + 1}위`}>{i + 1}</span><a href={p.href} target="_blank" rel="noopener noreferrer">{p.title}</a>
      <p><strong>{(p.reactions ?? 0).toLocaleString('ko-KR')}</strong> 반응{p.views !== null && <> · 조회 {snsCompact(p.views)}</>} · {snsWhen(p.at, now)}</p></li>)}</ol>
      : <p className="sns-none">아직 반응을 받은 글이 없어요.</p>}
    <div className="sns-head"><h3>최근 올린 글</h3><span>{sns.timeline.length ? `${sns.timeline.length}개 · 답글 제외` : ''}</span></div>
    {sns.timeline.length ? <ol className="sns-timeline">{sns.timeline.map((p) => <PostLine key={`${p.channel}-${p.id}`} post={p} now={now} />)}</ol> : <p className="sns-none">{sns.ok ? '최근 30일에 올린 글이 없어요.' : '게시 기록을 읽지 못했어요.'}</p>}
  </section>;
}

const W = 600, H = 120, PAD = 10;
function Line({ title, unit, points, dashedLast = false, note }: { title: string; unit: string; points: { date: string; value: number | null }[]; dashedLast?: boolean; note?: string }) {
  const vals = points.flatMap((p) => p.value === null ? [] : [p.value]);
  if (!vals.length) return <figure className="sns-line"><figcaption><h4>{title}</h4></figcaption><p className="sns-none">기록이 아직 없어요.</p></figure>;
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const x = (i: number) => PAD + (W - PAD * 2) * (i / (points.length - 1));
  const y = (v: number) => H - PAD - (H - PAD * 2) * ((v - lo) / span);
  // A missing day breaks the line instead of being bridged.
  const lastIdx = points.reduce((m, p, i) => p.value === null ? m : i, -1);
  const runs: { i: number; v: number }[][] = [];
  let open: { i: number; v: number }[] | null = null;
  points.forEach((p, i) => {
    if (p.value === null || (dashedLast && i === lastIdx)) { open = null; return; }
    if (!open) { open = []; runs.push(open); }
    open.push({ i, v: p.value });
  });
  const paths = runs.filter((r) => r.length > 1).map((r) => r.map((q, k) => `${k ? 'L' : 'M'}${x(q.i).toFixed(1)} ${y(q.v).toFixed(1)}`).join(' '));
  const last = points[lastIdx]!;
  const first = points.find((p) => p.value !== null)!;
  const change = last.value! - first.value!;
  const ticks = [0, Math.floor((points.length - 1) / 3), Math.floor(((points.length - 1) * 2) / 3), points.length - 1];
  return <figure className="sns-line">
    <figcaption><h4>{title}</h4><p><strong>{last.value!.toLocaleString('ko-KR')}</strong><span>{unit}</span>{points.length > 1 && !dashedLast && <small data-dir={change > 0 ? 'up' : change < 0 ? 'down' : 'flat'}>30일 {change === 0 ? '변동 없음' : snsSigned(change)}</small>}</p></figcaption>
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${title} 최근 30일: ${first.date}부터 ${last.date}까지 ${first.value!.toLocaleString('ko-KR')}에서 ${last.value!.toLocaleString('ko-KR')}`}>
      <line className="sns-grid" x1={0} x2={W} y1={H - PAD} y2={H - PAD} />
      {paths.map((d, i) => <path key={i} d={d} className="sns-path" vectorEffect="non-scaling-stroke" />)}
      {dashedLast && lastIdx > 0 && points[lastIdx - 1]!.value !== null && <path d={`M${x(lastIdx - 1).toFixed(1)} ${y(points[lastIdx - 1]!.value!).toFixed(1)} L${x(lastIdx).toFixed(1)} ${y(last.value!).toFixed(1)}`} className="sns-path sns-partial" vectorEffect="non-scaling-stroke" />}
      {points.map((p, i) => p.value === null ? null : <circle key={p.date} cx={x(i)} cy={y(p.value)} r={i === lastIdx ? 3.5 : 1.6} className={i === lastIdx ? 'sns-dot sns-dot-last' : 'sns-dot'} vectorEffect="non-scaling-stroke"><title>{`${p.date} · ${p.value.toLocaleString('ko-KR')}${unit}`}</title></circle>)}
    </svg>
    <div className="sns-axis">{ticks.map((i) => <span key={i}>{points[i]!.date.slice(5).replace('-', '/')}</span>)}</div>
    {note && <p className="sns-note">{note}</p>}
  </figure>;
}
export function SnsTrend({ trend }: { trend?: SnsTrendPoint[] }) {
  if (!trend) return null;
  return <section className="sns-trend" aria-label="최근 30일 추이">
    <div className="sns-head"><h3>최근 30일 추이</h3><span>KST 기준</span></div>
    <div className="sns-lines">
      <Line title="X 팔로워" unit="명" points={trend.map((p) => ({ date: p.date, value: p.followers }))} />
      <Line title="X 조회수" unit="회" points={trend.map((p) => ({ date: p.date, value: p.views }))} dashedLast note="날짜는 글을 올린 날 기준이고, 오늘은 집계 중이에요 (점선)." />
    </div>
  </section>;
}
