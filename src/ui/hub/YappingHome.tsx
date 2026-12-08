import { useState, type SyntheticEvent } from 'react';
import type { HubAlert, HubKpi, HubMode, HubSection, YappingRising, YappingSummary } from '../../shared/hub-types';
import { YAPPING_TAB_LABEL, risingPostUrl, yappingRisingTopic, yappingSourceError, yappingSourceLabel } from '../../shared/yapping';
import { RawNote, YappingSummaryAreas, yappingTime } from './YappingSummary';
import { YappingTelegram } from './YappingTelegram';
import { YappingXOwn } from './YappingXOwn';
import { SnsActivity, SnsOverview, SnsTrend } from './SnsPerformance';
import { YappingSelfImprove } from './YappingSelfImprove';
import './yapping.css';

const count = (value: number | null | undefined) => value == null ? '미보고' : value.toLocaleString('ko-KR');
const clockText = (value: string) => { const [h, m] = value.split(':').map(Number); return h! >= 24 ? `다음날 ${String(h! - 24).padStart(2, '0')}:${String(m).padStart(2, '0')}` : value; };
function DailyBudget({ summary, kpis }: { summary?: YappingSummary; kpis: HubKpi[] }) {
  const posts = summary?.posts.ok ? summary.posts.data : null;
  const replies = summary?.replies.ok ? summary.replies.data : null;
  const caps = posts?.caps;
  const qt = posts?.qt;
  // A slot's lane is semantic input; an absent lane cannot be inferred from order.
  const reportDone = qt && qt.slots.every(s => s.state !== 'done' || s.lane !== null) ? qt.slots.filter(s => s.state === 'done' && s.lane === 'report').length : null;
  const reserved = (lane: 'report' | 'breaking') => qt && qt.slots.every(s => s.state !== 'pending' || s.lane !== null) ? qt.slots.filter(s => s.state === 'pending' && s.lane === lane).length : null;
  const values = posts || replies ? [
    { label: '전체 게시', done: qt?.postedToday, pending: qt?.pending, cap: caps?.totalPerDay },
    { label: '속보', done: posts?.breaking?.today, pending: reserved('breaking'), cap: caps?.breakingPerDay ?? posts?.breaking?.cap },
    { label: '리포트', done: reportDone, pending: reserved('report'), cap: caps?.reportPerDay },
    { label: '답글', done: replies?.doneToday, pending: undefined, cap: replies?.dailyCap, effectiveCap: replies?.effectiveCap },
  ] : null;
  const legacy = ['전체 게시', '속보', '리포트', '답글'].flatMap(label => { const item = kpis.find(k => k.label === label); const parts = item && /^(\d+) \/ (\d+)$/.exec(item.value); return item && parts ? [{ item, used: parts[1], cap: parts[2] }] : []; });
  return <section className="yp-budget" aria-label="일일 한도"><div className="yp-section-head"><h3>일일 한도</h3><span>게시 03:00 · 답글 00:00 KST 초기화</span></div>
    {values ? <div className="yp-caps">{values.map(v => <div className="yp-cap" key={v.label}><span className="yp-label">{v.label}</span><strong>완료 {count(v.done)}</strong><p>{v.label !== '답글' && <>예약 {count(v.pending)} · </>}한도 {count(v.cap)}{v.label === '답글' && v.effectiveCap != null && v.cap != null && v.effectiveCap !== v.cap && <> (낮 {count(v.effectiveCap)})</>}</p></div>)}</div> : legacy.length ? <div className="yp-caps">{legacy.map(({ item, used, cap }) => <div className={`yp-cap${item.hint?.startsWith('마지막 정상') ? ' yp-stale' : ''}`} key={item.label}><span className="yp-label">{item.label}</span><strong>사용 {used}<span className="yp-limit"> / {cap}</span></strong><p>완료·예약 구분 미보고{item.hint?.startsWith('마지막 정상') ? ' · 마지막 정상 기록' : ''}</p></div>)}</div> : <p className="yp-empty" role="status">한도 기록을 읽지 못했어요. 완료·예약·한도는 미보고 상태예요.</p>}
    {posts && <div className="yp-budget-rules"><span>{caps?.enabled === true ? '한도 적용 중' : caps?.enabled === false ? '한도 꺼짐' : '한도 적용 여부 미확인'}</span><span>최소 간격 {count(caps?.minGapMin)}{caps?.minGapMin != null ? '분' : ''}</span><span>운영 시간 {caps?.window ? `${clockText(caps.window.start)} ~ ${clockText(caps.window.end)} KST` : '미보고'}</span></div>}
  </section>;
}

function Rising({ feed, now }: { feed?: YappingRising; now: number }) {
  const [expanded, setExpanded] = useState(false);
  const all = feed?.items.filter(item => risingPostUrl(item.url)).slice(0, 10) ?? [];
  const items = expanded ? all : all.slice(0, 3);
  const number = (value: number) => value.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
  return <section className="yp-rising" aria-label="빠르게 퍼지는 글">
    <div className="yp-section-head"><h3>빠르게 퍼지는 글</h3><span>{feed?.windowH ? `최근 ${number(feed.windowH)}시간` : '게시물 확산 기록'} · {yappingTime(feed?.generatedAt, now)} 집계</span></div>
    {items.length ? <ol className="yp-rising-list">{items.map(item => <li key={item.url}>
      <span className="yp-rising-rank" aria-label={`${item.rank}위`}>{item.rank}</span>
      <div className="yp-rising-post"><div className="yp-rising-author"><strong>{item.author}</strong><span className="yp-rising-topic">{yappingRisingTopic(item.topic)}</span></div><a href={risingPostUrl(item.url)!} target="_blank" rel="noopener noreferrer">{item.text}</a></div>
      <div className="yp-rising-stats"><strong>{number(item.velocityVph)}<span> 조회/시간</span></strong><span>게시 {number(item.ageH)}시간 경과</span></div>
    </li>)}</ol> : <div className="yp-empty" role="status"><p>{!feed ? '확산 기록을 아직 받지 못했어요.' : feed.reason ? '확산 기록을 읽지 못했어요.' : '아직 수집한 게시물이 없어요.'}</p><RawNote text={feed?.reason} /></div>}
    {all.length > 3 && <button className="yp-more" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? '접기' : `전체 ${all.length}개 보기`}</button>}
  </section>;
}
function Recent({ sections, now, fixed }: { sections: Extract<HubSection, { kind: 'table' }>[]; now: number; /** One channel only: no switch. */ fixed?: 'X' | 'Telegram' }) {
  const [pick, setFilter] = useState('전체');
  const filter = fixed ?? pick;
  const rows = sections.flatMap(s => s.rows.map(row => ({ row, channel: s.title.startsWith('X') ? 'X' : 'Telegram' }))).filter(item => filter === '전체' || item.channel === filter).sort((a, b) => (Date.parse(b.row[0]!) || 0) - (Date.parse(a.row[0]!) || 0));
  const selectedSections = sections.filter(s => filter === '전체' || (s.title.startsWith('X') ? 'X' : 'Telegram') === filter);
  const failed = selectedSections.some(s => /읽을 수 없음|초과|실패|못함|오류|공개 채널/.test(s.note ?? ''));
  return <section className="yp-recent" aria-label="최근 게시">
    <div className="yp-section-head"><h3>최근 게시</h3>{!fixed && <div className="yp-feed-filter" role="group" aria-label="게시 채널">{['전체', 'X', 'Telegram'].map(name => <button type="button" key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}>{name}</button>)}</div>}</div>
    {rows.length ? <ol>{rows.slice(0, 3).map(({ row: [at, title, href], channel }, i) => <li key={href || i}>
      <time dateTime={at}>{yappingTime(at, now)}</time>
      <a href={href} target="_blank" rel="noopener noreferrer"><span className="yp-feed-text">{title || '게시물 보기'}</span><span className="yp-link-hint">{channel}에서 보기</span></a>
    </li>)}</ol> : <p className="yp-empty">{!selectedSections.length ? '게시 기록을 아직 받지 못했어요.' : failed ? '게시 기록을 읽지 못했어요.' : '아직 게시 기록 없음'}</p>}
  </section>;
}

/** 다음 게시 시각 · 답글 잔여: X 탭 히어로 옆 상태 칸과 접힌 자동화 블록이 같은 계산을 쓴다. */
function autoFacts(mode: HubMode, now: number) {
  const qt = mode.summary?.posts.ok ? mode.summary.posts.data.qt : null;
  const replies = mode.summary?.replies.ok ? mode.summary.replies.data : null;
  const remainCap = replies && replies.effectiveCap != null && replies.dailyCap != null && replies.effectiveCap < replies.dailyCap ? replies.effectiveCap : replies?.dailyCap;
  const remaining = remainCap != null && replies?.doneToday != null ? Math.max(0, remainCap - replies.doneToday) : null;
  const next = qt?.nextAt ? <>다음 게시 <time dateTime={qt.nextAt}>{yappingTime(qt.nextAt, now)}</time></> : qt?.due === true ? '지금 인용 게시 차례예요' : qt?.due === false ? '다음 예약이 없어요' : '다음 게시 시각 미확인';
  return { qt, remaining, next };
}

/** X 탭 1440 에서 히어로 오른쪽 320px 열 (그 아래 폭에서는 히어로 아래 한 칸): 자동화 상태 줄. 값은 접힌 블록과 같은 계산. */
export function XAutoStatus({ mode, now, detailOpen, onDetail }: { mode: HubMode; now: number; /** r13: 「상세 ›」 — 아래 줄 대신 이 카드 안에서 접힌 자동화 상세를 연다 */ detailOpen?: boolean; onDetail?: () => void }) {
  if (!mode.page) return null;
  const { qt, remaining, next } = autoFacts(mode, now);
  return <aside className="xtg-auto" aria-label="자동화 상태" data-testid="x-auto-status">
    <h3>자동화 상태</h3>
    <p className="xtg-auto-next">{next}</p>
    <p className="xtg-auto-sub">답글 잔여 {remaining === null ? '미보고' : `${count(remaining)}회`}{mode.alerts.length > 0 && ` · 주의 ${mode.alerts.length}건`}</p>
    {(onDetail || (qt && qt.slots.length > 0)) && <p className="xtg-auto-links">
      {qt && qt.slots.length > 0 && <a href="#yapping-schedule">예약 보기</a>}
      {onDetail && <button type="button" className="xtg-auto-more" data-testid="x-auto-more" aria-expanded={!!detailOpen} aria-controls="x-auto-detail" onClick={onDetail}>상세 ›</button>}
    </p>}
  </aside>;
}

/** 「자동화 상태」: the folded block at the bottom of a tab. `scope` keeps each tab to its own channel's records. */
export function YappingAutomation({ mode, now, scope = 'all', open, onOpenChange }: { mode: HubMode; now: number; scope?: 'all' | 'x' | 'telegram'; /** r13 X: 열림을 밖(히어로 옆 「상세 ›」)이 쥔다. 닫혀 있으면 아무 줄도 그리지 않는다. */ open?: boolean; onOpenChange?: (open: boolean) => void }) {
  const page = mode.page;
  if (!page) return null;
  if (open === false) return null;
  const latest = page.sections.filter((s): s is Extract<HubSection, { kind: 'table' }> => s.kind === 'table' && (scope === 'x' ? ['X 최근 게시'] : scope === 'telegram' ? ['Telegram 미러'] : ['X 최근 게시', 'Telegram 미러']).includes(s.title));
  const { qt, remaining, next } = autoFacts(mode, now);
  const failedSources = mode.sources.filter(s => !s.ok).length;
  const tg = scope === 'telegram';
  return <details className="yp-auto" id={open === undefined ? undefined : 'x-auto-detail'} data-testid="yapping-automation" {...(open === undefined ? {} : { open: true, onToggle: (e: SyntheticEvent<HTMLDetailsElement>) => { if (!e.currentTarget.open) onOpenChange?.(false); } })}>
      <summary><span>{scope === 'x' ? '자동화 상세' : '자동화 상태'}</span><span>{tg ? '채널 게시 규칙·검수' : scope === 'x' ? '한도·기록' : next}{mode.alerts.length > 0 && ` · 주의 ${mode.alerts.length}건`}</span></summary>
      <div className="yp-auto-body">
        {!tg && scope !== 'x' && <div className="yp-status"><p>{next}<span>답글 잔여 {remaining === null ? '미보고' : `${count(remaining)}회`}</span></p>{qt && qt.slots.length > 0 && <a href="#yapping-schedule">예약 보기</a>}</div>}
        {mode.alerts.length > 0 && <ul className="att yp-alerts" aria-label="주의">{mode.alerts.map((a, i) => <YappingAlert key={i} level={a.level} text={a.text} />)}</ul>}
        {!tg && <DailyBudget summary={mode.summary} kpis={page.kpis} />}
        {scope !== 'x' && <YappingTelegram telegram={mode.telegram} now={now} />}
        {scope !== 'telegram' && <YappingXOwn xOwn={mode.xOwn} now={now} />}
        {scope !== 'telegram' && <YappingSelfImprove data={mode.selfImprove} now={now} />}
        {scope !== 'telegram' && <YappingSummaryAreas summary={mode.summary} now={now} />}
        <Recent sections={latest} now={now} {...(scope === 'x' ? { fixed: 'X' as const } : tg ? { fixed: 'Telegram' as const } : {})} />
        {scope === 'all' && <Rising feed={mode.rising} now={now} />}
        <details className="yp-sources"><summary><span>기록 연결 상태</span><span>{!mode.sources.length ? '미확인' : failedSources ? `${failedSources}곳의 기록을 읽지 못했어요` : '모두 연결됨'}</span></summary><div className="yp-source-body"><ul>{mode.sources.map((source, i) => <li key={`${source.name}-${i}`}><span>{yappingSourceLabel(source.name)}</span><span>{source.ok ? '연결됨' : yappingSourceError(source.error)}</span><small>기록 {i + 1}</small><RawNote text={[source.name, source.error].filter(Boolean).join('\n')} /></li>)}</ul></div></details>
      </div>
    </details>;
}

export function YappingHome({ mode, now }: { mode: HubMode; now: number }) {
  const page = mode.page;
  if (!page) return null;
  return <div className="yp-home" data-testid="yapping-home">
    <header className="yp-heading"><div><h2>{YAPPING_TAB_LABEL}</h2><p className="yp-channels">X <a href="https://x.com/cblabx" target="_blank" rel="noopener noreferrer">@cblabx</a> · 텔레그램 <a href="https://t.me/cblaboratory" target="_blank" rel="noopener noreferrer">@cblaboratory</a> · <a href="https://t.me/blockschool" target="_blank" rel="noopener noreferrer">@blockschool</a></p></div></header>
    <SnsOverview sns={mode.sns} />
    <SnsActivity sns={mode.sns} now={now} />
    <SnsTrend trend={mode.sns?.trend} />
    <YappingAutomation mode={mode} now={now} />
  </div>;
}

function YappingAlert({ level, text }: { level: HubAlert['level']; text: string }) {
  const failed = /응답 없음|시간 초과|timeout/i.test(text);
  const raw = /\/[\w.-]+|[a-z]+[_=]|[a-z]{3,}\s+[a-z]{3,}|\bAPI\b/i.test(text);
  return <li className={`yp-alert ${level}`}><i className={`hub-dot ${level}`} /><div className="t">{failed ? '일부 기록을 읽지 못했어요. 연결 상태를 확인해 주세요.' : raw ? '운영 기록에 확인이 필요한 내용이 있어요.' : text}{(failed || raw) && <RawNote text={text} />}</div></li>;
}
