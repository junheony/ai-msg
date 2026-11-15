/**
 * 영상 › Shorts 공장: the second project tab of the 영상 mode (src/server/hub/shorts.ts ships `mode.shorts`).
 * Top to bottom: per-channel YPP progress, the channel table grouped by Google login, 돌파 (ours next to the competitors'),
 * the viral loop's last run, then the operational sections folded, and at the very bottom the one line of things only the owner can do.
 * Read-only except 공장 막힌 작업 (FactoryBlockers.tsx) and 크로스포스팅 할 일 (CrosspostTodo.tsx), whose buttons go through the hub controls' confirm step.
 * Every unknown is a word (미공개 · 미수집 · 측정 불가), never a 0 or a bar.
 */
import { useState } from 'react';
import type { HubState, SfBlocker, SfBreakout, SfBreakouts, SfChannelYpp, SfYppMetric, SfLongform, SfLongformItem, SfLoopRule, SfOwnerItem, SfOwnerQueue, SfRoutineRow, SfAccountState, SfChannel, SfDistribution, SfFile, SfUploadState, SfLedger, SfLedgerItem, SfLedgerStatus, SfLedgerType, SfPlatformId, SfViralLoop, ShortsFactoryView } from '../../shared/hub-types';
import { SF_LEDGER_STATUSES, SF_PLATFORMS } from '../../shared/hub-types';
import { useCtl } from './controls/context';
import { CrosspostTodo, VideoText, videoTime, type CrosspostApi } from './CrosspostTodo';
import { FactoryBlockers, TrendRefs, type FactoryApi } from './FactoryBlockers';
import { relTime } from './time';
import { ScheduleGrid } from './ScheduleGrid';
import { CardButtons } from './controls/CardButtons';
import { Fold, type TabFocusFacts } from './controls/TabFocus';
import './shorts.css';
import { ownerText } from '../../shared/devtext';

export type VideoProject = 'studio' | 'factory';
// v2: Shorts 공장 became the default (engineering-shorts is archived), so an older kept choice is not carried over.
export const VIDEO_PROJECT_KEY = 'deck.hubVideoProject.v2';
export const VIDEO_PROJECTS: { id: VideoProject; label: string }[] = [{ id: 'factory', label: 'Shorts 공장' }, { id: 'studio', label: '공학 영상 보관함' }];
export function readVideoProject(): VideoProject {
  try { return localStorage.getItem(VIDEO_PROJECT_KEY) === 'studio' ? 'studio' : 'factory'; } catch { return 'factory'; }
}
export function writeVideoProject(p: VideoProject): void {
  try { localStorage.setItem(VIDEO_PROJECT_KEY, p); } catch { /* storage unavailable: not kept */ }
}

const int = (v: number | null | undefined): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US'));
/** `+1,234` / `−12` / `0`: a signed delta, never an unsigned gain. */
const signed = (v: number): string => (v > 0 ? `+${int(v)}` : v < 0 ? `−${int(-v)}` : '0');
const KST_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
/** `11-01 19:54` in Seoul time; '—' when unknown. */
export const kst = (iso: string | null | undefined): string => {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '—';
  const p: Record<string, string> = {};
  for (const x of KST_FMT.formatToParts(new Date(iso))) p[x.type] = x.value;
  return `${p.month}-${p.day} ${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
};
/** `11-01` in Seoul time. */
const kstDay = (iso: string | null | undefined): string => kst(iso).slice(0, 5);
const PLATFORM_KO: Record<SfPlatformId, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', x: 'X', other: '기타' };
/** The three files by what they hold; the file name itself is for 자세히. */
export const FILE_NAME_KO: Record<string, string> = { 'status.json': '제작 상태', 'channels.json': '채널 데이터', 'history.jsonl': '조회 이력' };
const fileKo = (name: string) => FILE_NAME_KO[name] ?? '추가 자료';
const FILE_KO: Record<SfFile['state'], string> = { fresh: '최신', stale: '오래됨', placeholder: '자리표시자', missing: '없음', malformed: '형식 오류' };
const ROUTINE_KO: Record<ShortsFactoryView['pipeline']['routine']['status'], string> = { ok: '정상', failed: '실패', running: '실행 중', unknown: '미보고', invalid: '형식 오류' };
const LANG_KO: Record<string, string> = { ko: 'KR', en: 'EN' };

const Sec = ({ title, note, right, children, testid, className }: { title: string; note?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; testid: string; className?: string }) => (
  <section className={`sec open-static sf-sec ${className ?? ''}`} data-testid={testid} aria-label={title}>
    <div className="sh"><span className="sec-title">{title}</span>{note !== undefined && <span className="n">{note}</span>}{right !== undefined && <span className="sf-right">{right}</span>}</div>
    <div className="b">{children}</div>
  </section>
);

/** One line per file that is not fresh: what it is and what to do, in the tone of the data (info for 없음/자리표시자, warn for 오래됨/형식 오류). */
function FileBands({ files, now }: { files: ShortsFactoryView['files']; now: number }) {
  const bands: { file: SfFile; tone: string; what: string }[] = [];
  const say = (f: SfFile, missing: string, placeholder: string) => {
    if (f.state === 'fresh') return;
    const tone = f.state === 'stale' || f.state === 'malformed' ? 'warn' : 'info';
    bands.push({ file: f, tone, what: f.state === 'missing' ? missing : f.state === 'placeholder' ? placeholder : f.note ?? '' });
  };
  say(files.status, '제작 루틴이 아직 상태를 기록하지 않았다.', '제작 루틴이 아직 상태를 기록하지 않았다 · 수집 전.');
  say(files.channels, '채널 데이터 없음 · 채널 수집을 한 번 돌리면 채워진다.', '');
  say(files.history, '이력 없음 · 수집이 쌓이면 추이가 그려진다.', '조회 이력 수집 전이에요.');
  if (!bands.length) {
    return (
      <div className="sf-band ok" data-testid="sf-band">
        <b>자료 수집 최신</b> 자료 기록 {videoTime(files.status.at, now)} · 기록 {files.history.rows}건{files.history.skipped ? ` (읽지 못한 기록 ${files.history.skipped}건)` : ''}
        <span>채널 자료 {videoTime(files.channels.at, now)}</span>
      </div>
    );
  }
  return (
    <div className="sf-bands" data-testid="sf-band">
      {bands.map((b) => <div key={b.file.name} className={`sf-band ${b.tone}`}><b>{fileKo(b.file.name)} {FILE_KO[b.file.state]}</b> <VideoText text={b.what} fallback="자료를 확인하지 못했어요. 다음 수집 결과를 확인해 주세요." /> · {videoTime(b.file.at, now)}</div>)}
    </div>
  );
}

const NA = ({ text = '미공개' }: { text?: string }) => <span className="sf-na">{text}</span>;

/* ───────── 수익화 진행: 채널별 YPP (구독자 1,000 + 쇼츠 90일 1,000만 조회 또는 롱폼 365일 4,000시간) ───────── */

/** The bar always shows a hairline for a tiny non-zero share, so "a little" never looks like "nothing". */
const yppFill = (m: SfYppMetric): number => (m.pct === null ? 0 : m.pct > 0 ? Math.max(0.4, m.pct) : 0);
function YppBar({ m, label, big, none, testId }: { m: SfYppMetric; label: string; big: string; none: string; testId: string }) {
  return (
    <div className={`sf-ypp-m${m.value === null ? ' empty' : ''}`} data-testid={testId}>
      <div className="sf-ypp-ml"><span>{label}</span><b className="sf-ypp-mv">{m.value === null ? <NA text={none} /> : big}</b><span className="sf-ypp-mt">/ {int(m.target)}{m.pct !== null && <> · {m.pct}%</>}</span></div>
      <div className="sf-ypp-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={m.pct ?? 0} data-testid={`${testId}-bar`}>
        <i className="sf-ypp-fill" style={{ width: `${yppFill(m)}%` }} />
      </div>
      {m.note && <p className="sf-ypp-note">{m.note}</p>}
    </div>
  );
}
/** The channel closest to 수익화 조건 (highest score; ties keep the list order). */
export const closestYpp = (list: SfChannelYpp[] | null | undefined): SfChannelYpp | null =>
  list?.length ? list.reduce((a, b) => (b.score > a.score ? b : a)) : null;
function Ypp({ list }: { list: SfChannelYpp[] }) {
  const top = closestYpp(list)?.channelId;
  return (
    <section className="sf-ypp" data-testid="sf-ypp" aria-label="채널별 수익화 진행">
      <p className="sf-goal-when">채널 하나가 구독자 1,000명 + 쇼츠 90일 1,000만 조회 또는 롱폼 365일 4,000시간을 채워야 해요</p>
      {!list.length ? <p className="sf-goal-note" data-testid="sf-ypp-empty">채널 기록이 없어요 · 채널 데이터가 채워지면 보여요</p> : (
        <ol className="sf-ypp-list">
          {list.map((y) => {
            const partial = y.shorts.partial;
            return (
              <li key={y.channelId} className={`sf-ypp-row${y.channelId === top ? ' top' : ''}`} data-testid={`sf-ypp-row-${y.channelId}`}>
                <div className="sf-ypp-name"><b>{y.name}</b></div>
                <div className="sf-ypp-ms">
                  <YppBar m={y.subscribers} label="구독자" big={int(y.subscribers.value)} none="미공개" testId="sf-ypp-sub" />
                  <YppBar m={y.shorts} label={partial ? '수집된 쇼츠 조회' : '쇼츠 90일 조회'} big={int(y.shorts.value)} none="미수집" testId="sf-ypp-shorts" />
                  <YppBar m={y.longform} label="롱폼 365일 시청시간" big={`${int(y.longform.value)}시간`} none="추정치 미수집" testId="sf-ypp-long" />
                </div>
                <p className="sf-ypp-bn" data-testid="sf-ypp-bn">{y.bottleneckText}</p>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/* ───────── 채널 표: Google 계정별 ───────── */

function Thumb({ src, alt, size }: { src: string | null; alt: string; size: 'sm' | 'md' }) {
  const [off, setOff] = useState(src === null);
  return <span className={`sf-th sf-th-${size}${off ? ' off' : ''}`} aria-hidden="true">{!off && src && <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setOff(true)} />}</span>;
}
/** Rows grouped by the Google login they live under, in the order channels.json lists them; unmapped channels close the table. */
export function groupByAccount(channels: SfChannel[]): { email: string | null; rows: SfChannel[] }[] {
  const groups: { email: string | null; rows: SfChannel[] }[] = [];
  for (const c of channels) {
    const email = c.accountEmail ?? null;
    const g = groups.find((x) => x.email === email);
    if (g) g.rows.push(c); else groups.push({ email, rows: [c] });
  }
  return [...groups.filter((g) => g.email !== null), ...groups.filter((g) => g.email === null)];
}
function Channels({ sf, now }: { sf: ShortsFactoryView; now: number }) {
  const groups = groupByAccount(sf.channels);
  const accounts = groups.filter((g) => g.email !== null).length;
  const warn = sf.channels.filter((c) => c.status?.level === 'warn').length;
  const tomorrow = sf.calendar.days.find((d) => d.tomorrow)?.date.slice(5) ?? '내일';
  return (
    <Sec title="채널" note={sf.channels.length ? `${sf.channels.length}개 · 계정 ${accounts}${warn ? ` · 경고 ${warn}` : ''}` : undefined} testid="sf-channels">
      {!sf.channels.length ? <div className="sec-empty">채널 데이터 없음 · 채널 수집을 한 번 돌리면 채워진다.</div> : (
        <div className="twrap" tabIndex={0} aria-label="표, 옆으로 스크롤해 전체 열 보기">
          <p className="sf-scroll-hint">옆으로 밀어 전체 항목 보기</p>
          <table className="t sf-t sf-ct">
            <thead><tr><th>채널</th><th className="n">구독자</th><th className="n">수집 조회</th><th className="n">7일 조회</th><th>베스트 영상</th><th className="n">{tomorrow} 예약</th><th>상태</th></tr></thead>
            {/* 계정은 번호로만 (개인정보: 메일 주소는 화면에 쓰지 않음) */}
            {groups.map((g, gi) => (
              <tbody key={g.email ?? 'none'} data-testid={`sf-acct-${g.email === null ? 'none' : gi + 1}`}>
                <tr className="sf-acct"><th scope="rowgroup" colSpan={7}><span className="sf-acct-mail">{g.email === null ? '계정 미지정' : `계정 ${gi + 1}`}</span><span className="sf-acct-n">채널 {g.rows.length}</span></th></tr>
                {g.rows.map((c) => {
                  const st = c.status ?? { level: 'ok' as const, reason: null };
                  return (
                    <tr key={c.id} data-testid={`sf-ch-${c.id}`} data-status={st.level}>
                      <td className="sf-name"><b>{c.name}</b>{c.lang && LANG_KO[c.lang] && <span className="sf-lang">{LANG_KO[c.lang]}</span>}</td>
                      <td className="n">{c.subscribers === null ? <NA /> : int(c.subscribers)}</td>
                      <td className="n">{c.collectedViews === null || c.collectedViews === undefined ? <NA text="미수집" /> : <span title={`영상 ${c.collectedVideos ?? 0}편의 최신 관측 합`}>{int(c.collectedViews)}</span>}</td>
                      <td className="n">{c.views7d === null || c.views7d === undefined ? <NA text="이력 없음" /> : signed(c.views7d)}</td>
                      <td className="sf-best">{c.bestVideo ? <a href={c.bestVideo.url} target="_blank" rel="noopener noreferrer" className="sf-best-a" title={c.bestVideo.title ?? c.bestVideo.id}><Thumb src={c.bestVideo.thumbnailUrl} alt="" size="sm" /><span className="sf-best-t">{c.bestVideo.title ?? <span className="sf-dim">제목 미수집</span>}</span><span className="sf-best-v">{int(c.bestVideo.views)}</span></a> : <NA text="미수집" />}</td>
                      <td className="n">{c.tomorrowScheduled === null || c.tomorrowScheduled === undefined ? <NA text="확인 불가" /> : c.tomorrowScheduled === 0 ? <span className="sf-zero">0</span> : int(c.tomorrowScheduled)}</td>
                      <td className={`sf-st ${st.level}`}>{st.level === 'ok' ? '정상' : st.reason}{c.collection.error && <span className="sf-dim" title={c.collection.error}>{videoTime(c.collection.lastSuccessAt, now)} 값</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
      )}
      {sf.channels.length > 0 && <p className="sf-rule">계정은 로그인 이메일만 적혀요. 구독자는 공개된 값이 있을 때만 숫자, 없으면 미공개. 수집 조회는 유튜브가 채널 총조회를 숨겨 수집된 영상의 최신 관측을 더한 값이에요. 7일 조회는 7일 전 관측 대비 증가분, 이력이 짧으면 수집 시작부터.</p>}
    </Sec>
  );
}

/* ───────── 돌파: 우리 상위 5 · 경쟁 돌파 5 ───────── */

function BreakoutList({ items, ours, testid, empty }: { items: SfBreakout[]; ours: boolean; testid: string; empty: string }) {
  if (!items.length) return <p className="sec-empty" data-testid={testid}>{empty}</p>;
  return (
    <ol className="sf-bo-list" data-testid={testid}>
      {items.slice(0, 5).map((b) => (
        <li key={b.videoId} data-testid={`sf-bo-${b.videoId}`}>
          <a href={b.url} target="_blank" rel="noopener noreferrer" className="sf-bo-a" title={b.title ?? b.videoId}>
            <Thumb src={b.thumbnailUrl} alt="" size="md" />
            <span className="sf-bo-txt"><span className="sf-bo-t">{b.title ?? b.videoId}</span><span className="sf-bo-ch">{b.channel}</span></span>
            <span className="sf-bo-n"><b>{int(b.views)}</b>{b.ratio !== null && <span className={`sf-bo-x${ours && b.ratio >= 3 ? ' hot' : ''}`} title="채널 중앙값 대비">×{b.ratio}</span>}</span>
          </a>
        </li>
      ))}
    </ol>
  );
}
function Breakouts({ b }: { b: SfBreakouts }) {
  return (
    <Sec title="돌파" note={b.note ?? undefined} testid="sf-breakouts">
      <div className="sf-bo">
        <div className="sf-bo-col">
          <h3>우리 상위 {Math.min(5, b.ours.length) || ''}</h3>
          <BreakoutList items={b.ours} ours testid="sf-bo-ours" empty="아직 수집된 영상이 없어요" />
        </div>
        <div className="sf-bo-col">
          <h3>경쟁 채널 돌파{b.competitors.length ? ` ${Math.min(5, b.competitors.length)}` : ''}</h3>
          <BreakoutList items={b.competitors} ours={false} testid="sf-bo-rivals" empty="바이럴 루프가 경쟁 돌파를 아직 기록하지 않았어요" />
        </div>
      </div>
      <p className="sf-rule">×는 그 채널 영상 조회 중앙값 대비 배수. 경쟁 채널은 루프가 찾은 돌파 영상이고 우리 것과 섞지 않아요.</p>
    </Sec>
  );
}

/* ───────── 바이럴 루프 ───────── */

const RULE_KO: Record<SfLoopRule['action'], { text: string; cls: string }> = { boost: { text: '올림', cls: 'ok' }, demote: { text: '내림', cls: 'warn' }, other: { text: '조정', cls: 'muted' } };
function Loop({ l, now }: { l: SfViralLoop | null | undefined; now: number }) {
  if (l === undefined) return <Sec title="바이럴 루프" note="상태 파일 없음" testid="sf-loop"><p className="sec-empty">루프가 한 번 돌면 마지막 실행과 바뀐 규칙이 여기에 보여요.</p></Sec>;
  if (l === null || l.error) return <Sec title="바이럴 루프" note={l?.updatedAt ? `마지막 실행 ${kst(l.updatedAt)}` : undefined} testid="sf-loop" className="sf-loop-bad"><p className="sec-empty">{l?.error ?? '루프 상태를 읽지 못했어요'}</p>{l && l.errors.length > 0 && <ul className="sf-list warn">{l.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}</Sec>;
  const c = l.counts;
  const counts = [['채점', c.scored], ['성숙', c.mature], ['돌파', c.breakouts], ['폭망', c.flops], ['경쟁 돌파', c.competitorBreakouts], ['규칙', c.rules], ['가설', c.hypotheses]].filter((x): x is [string, number] => x[1] !== null);
  const x = l.experiments;
  return (
    <Sec title="바이럴 루프" note={<>마지막 실행 {kst(l.updatedAt)} KST{l.updatedAt && <> · {relTime(l.updatedAt, now)}</>}</>} testid="sf-loop">
      {l.summary && <p className="sf-loop-sum">{l.summary}</p>}
      <div className="sf-loop">
        <div className="sf-loop-col">
          <h3>이번 실행에서 바뀐 것</h3>
          {l.changes.length ? <ul className="sf-list" data-testid="sf-loop-changes">{l.changes.map((ch, i) => <li key={i}>{ownerText(ch)}</li>)}</ul> : <p className="sec-empty">변경 기록 없음</p>}
          <h3>실험</h3>
          <dl className="sf-loop-x" data-testid="sf-loop-x">
            <div><dt>평가 중</dt><dd>{x.testing === null ? <NA text="미보고" /> : `${x.testing}편`}</dd></div>
            <div><dt>72시간 평가</dt><dd>{x.nextScore72h ? kst(x.nextScore72h) : <NA text="—" />}</dd></div>
            <div><dt>7일 평가</dt><dd>{x.nextScore7d ? kst(x.nextScore7d) : <NA text="—" />}</dd></div>
            {x.winning.length > 0 && <div><dt>이긴 실험</dt><dd>{x.winning.join(', ')}</dd></div>}
            {x.losing.length > 0 && <div><dt>진 실험</dt><dd>{x.losing.join(', ')}</dd></div>}
          </dl>
        </div>
        <div className="sf-loop-col">
          <h3>주요 규칙</h3>
          {l.topRules.length ? (
            <ul className="sf-loop-rules" data-testid="sf-loop-rules">
              {l.topRules.map((r) => { const k = RULE_KO[r.action]; return <li key={r.id}><span className={`sf-badge ${k.cls}`}>{k.text}{r.weightDelta !== null && <> {signed(Math.round(r.weightDelta * 100) / 100)}</>}</span><span className="sf-loop-why">{ownerText(r.rationale ?? r.id)}</span></li>; })}
            </ul>
          ) : <p className="sec-empty">규칙 변경 없음</p>}
        </div>
      </div>
      <p className="sf-rule" data-testid="sf-loop-counts">{counts.map(([k, v]) => `${k} ${int(v)}`).join(' · ')}{l.explorePct !== null && ` · 탐색 ${l.explorePct}%`}</p>
      {l.errors.length > 0 && <ul className="sf-list warn">{l.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
    </Sec>
  );
}

function Platforms({ channels }: { channels: SfChannel[] }) {
  const KO: Record<string, { text: string; cls: string }> = { live: { text: '개설', cls: 'ok' }, none: { text: '미개설', cls: 'na' }, unknown: { text: '미확인', cls: 'warn' } };
  return (
    <Sec title="플랫폼" note="실제 계정이 생기기 전까지 미개설" testid="sf-platforms">
      {!channels.length ? <div className="sec-empty">채널 데이터 없음</div> : (
        <div className="twrap">
          <table className="t sf-t sf-pt">
            <thead><tr><th>채널</th>{SF_PLATFORMS.map((p) => <th key={p}>{PLATFORM_KO[p]}</th>)}</tr></thead>
            <tbody>{channels.map((c) => <tr key={c.id}><td className="sf-name"><b>{c.name}</b></td>{SF_PLATFORMS.map((p) => { const s = KO[c.platforms[p]] ?? KO.unknown!; return <td key={p} className={`sf-pf ${s.cls}`}>{s.text}</td>; })}</tr>)}</tbody>
          </table>
        </div>
      )}
    </Sec>
  );
}

/* ───────── 플랫폼 배포 (status.json distribution) ───────── */

export const ACCOUNT_KO: Record<SfAccountState, { text: string; cls: string }> = {
  ready: { text: '준비됨', cls: 'ok' }, name_pending: { text: '이름 대기', cls: 'warn' }, created: { text: '개설됨', cls: 'info' }, none: { text: '계정 없음', cls: 'na' },
};
export const UPLOAD_KO: Record<SfUploadState, { text: string; cls: string }> = {
  queued: { text: '대기', cls: 'muted' }, scheduled: { text: '예약', cls: 'info' }, posted: { text: '게시', cls: 'ok' }, failed: { text: '실패', cls: 'bad' },
};
const COUNT_ORDER: SfUploadState[] = ['queued', 'scheduled', 'posted', 'failed'];

export const SETUP_KO: Record<string, string> = { avatar: '프로필 사진', name: '이름', username: '아이디', bio: '소개', link: '링크', category: '카테고리', professional: '프로페셔널', contact_off: '연락처 숨김', public: '공개', ai_disclosure: 'AI 표기' };
/** `설정 4/10`: done / tracked fields; the tooltip lists what is still open. */
function SetupChip({ setup, fields, note }: { setup: Record<string, boolean>; fields: string[]; note: string | null }) {
  const keys = fields.length ? fields : Object.keys(setup);
  const done = keys.filter((k) => setup[k]).length;
  const open = keys.filter((k) => !setup[k]).map((k) => SETUP_KO[k] ?? k);
  const title = [note, open.length ? `남음: ${open.join(', ')}` : '프로필 설정 완료'].filter(Boolean).join('\n');
  return <span className={`sf-setup ${done === keys.length ? 'ok' : 'warn'}`} title={title} data-testid="sf-setup">설정 {done}/{keys.length}</span>;
}

/** A 계정 없음 (on a platform that is not just planned) or 막힘 cell: what the 해결 buttons get. null = nothing to fix there. */
export function stuckCell(d: SfDistribution, channelId: string, platformId: string): { channelId: string; platformId: string; channel: string; platform: string; state: string; why: string } | null {
  const c = d.channels.find((x) => x.id === channelId); const p = d.platforms.find((x) => x.id === platformId);
  const cell = c?.cells[platformId];
  if (!c || !p || !cell) return null;
  const none = cell.accountState === 'none' && p.status !== 'planned';
  if (!none && !cell.blockers.length) return null;
  const state = [none ? '계정 없음' : null, cell.blockers.length ? `막힘 ${cell.blockers.length}` : null].filter(Boolean).join(' · ');
  const why = cell.blockers.length ? cell.blockers.join(' / ') : `${p.name} 계정이 아직 없어 이 채널 영상이 ${p.name}에 올라가지 않아요`;
  return { channelId: c.id, platformId: p.id, channel: c.name, platform: p.name, state, why };
}

function DistMatrix({ d }: { d: SfDistribution }) {
  const [focus, setFocus] = useState<string>('all');
  const [pick, setPick] = useState<{ ch: string; pf: string } | null>(null);
  const nameOf = new Map(d.channels.map((c) => [c.id, c.name]));
  const picked = pick ? stuckCell(d, pick.ch, pick.pf) : null;
  const shorts = (focus === 'all' ? d.shorts : d.shorts.filter((s) => s.channel === focus)).slice(0, 40);
  const ready = (pid: string) => d.channels.filter((c) => c.cells[pid]?.accountState === 'ready').length;
  return (
    <Sec title="플랫폼" note={`채널 ${d.channels.length} × 플랫폼 ${d.platforms.length} · 숏츠 ${d.shortsTotal}편${d.updatedAt ? ` · 원장 ${kst(d.updatedAt)}` : ''}`} testid="sf-dist">
      <div className="twrap">
        <table className="t sf-t sf-dm">
          <thead>
            <tr><th>채널</th>{d.platforms.map((p) => <th key={p.id} title={p.note ?? undefined} className={p.status === 'planned' ? 'sf-dim-h' : ''}>{p.name}<span className="sf-dim">{p.status === 'planned' ? '계획' : `준비 ${ready(p.id)}/${d.channels.length}`}</span></th>)}</tr>
          </thead>
          <tbody>
            {d.channels.map((c) => (
              <tr key={c.id} data-testid={`sf-dist-${c.id}`}>
                <td className="sf-name"><button type="button" className={`sf-link${focus === c.id ? ' on' : ''}`} onClick={() => setFocus(focus === c.id ? 'all' : c.id)}><b>{c.name}</b></button><span className="sf-dim">{[c.lang, c.publishKst].filter(Boolean).join(' · ')}</span></td>
                {d.platforms.map((p) => {
                  const cell = c.cells[p.id]; if (!cell) return <td key={p.id}><NA text="—" /></td>;
                  const a = ACCOUNT_KO[cell.accountState];
                  return (
                    <td key={p.id} className={`sf-dc ${a.cls}`} data-testid={`sf-dc-${c.id}-${p.id}`} data-state={cell.accountState}>
                      <span className={`sf-badge ${a.cls}`}>{a.text}</span>
                      {cell.handle && (cell.url ? <a href={cell.url} target="_blank" rel="noopener noreferrer" className="sf-handle">{cell.handle}</a> : <span className="sf-handle">{cell.handle}</span>)}
                      {COUNT_ORDER.some((k) => cell.counts[k]) && <span className="sf-cnts">{COUNT_ORDER.filter((k) => cell.counts[k]).map((k) => <span key={k} className={`sf-cnt ${UPLOAD_KO[k].cls}`} title={UPLOAD_KO[k].text}>{UPLOAD_KO[k].text} {cell.counts[k]}</span>)}</span>}
                      {cell.views !== null && <span className="sf-dim">조회 {int(cell.views)}</span>}
                      {cell.setup && <SetupChip setup={cell.setup} fields={d.setupFields ?? []} note={cell.setupNote ?? null} />}
                      {cell.blockers.length > 0 && <span className="sf-blk" title={cell.blockers.join('\n')}>막힘 {cell.blockers.length}</span>}
                      {stuckCell(d, c.id, p.id) && <button type="button" className={`sf-fix${pick?.ch === c.id && pick.pf === p.id ? ' on' : ''}`} aria-pressed={pick?.ch === c.id && pick.pf === p.id} data-testid={`sf-fix-${c.id}-${p.id}`} onClick={() => setPick(pick?.ch === c.id && pick.pf === p.id ? null : { ch: c.id, pf: p.id })}>해결</button>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td>합계</td>{d.platforms.map((p) => { const t = d.totals[p.id]; return <td key={p.id} className="sf-cnts">{t && COUNT_ORDER.some((k) => t[k]) ? COUNT_ORDER.filter((k) => t[k]).map((k) => <span key={k} className={`sf-cnt ${UPLOAD_KO[k].cls}`}>{UPLOAD_KO[k].text} {t[k]}</span>) : <NA text="—" />}</td>; })}</tr></tfoot>
        </table>
      </div>
      {picked && (
        <div className="sf-fix-panel" data-testid="sf-fix-panel">
          <p><b>{picked.channel} · {picked.platform}</b> · {picked.state}</p>
          <CardButtons main={['investigate', 'repair']} card={{ key: `video:platform:${picked.channelId}:${picked.platformId}`, mode: 'video', who: '영상 스튜디오', text: `${picked.channel} ${picked.platform} ${picked.state}`, why: picked.why }} />
        </div>
      )}
      {d.blockers.length > 0 && (
        <ul className="sf-list warn" data-testid="sf-dist-blockers">
          {d.blockers.filter((b) => !b.text.endsWith('계정 없음')).map((b, i) => <li key={i}><b>{b.channel}</b> · {d.platforms.find((p) => p.id === b.platform)?.name ?? b.platform} · {b.text}</li>)}
        </ul>
      )}
      <details className="sf-dist-shorts" data-testid="sf-dist-shorts">
        <summary>숏츠별 업로드 {focus === 'all' ? '전체' : nameOf.get(focus)} · 최근 {shorts.length}편</summary>
        <div className="twrap">
          <table className="t sf-t sf-ds">
            <thead><tr><th>숏츠</th><th>채널</th>{d.platforms.map((p) => <th key={p.id}>{p.name}</th>)}</tr></thead>
            <tbody>
              {shorts.map((s) => (
                <tr key={`${s.channel}-${s.id}`} data-testid={`sf-ds-${s.id}`}>
                  <td className="sf-name"><b title={s.title ?? s.id}>{s.title ?? s.id}</b>{s.batch && <span className="sf-dim">{s.batch}</span>}</td>
                  <td>{nameOf.get(s.channel) ?? s.channel}</td>
                  {d.platforms.map((p) => {
                    const u = s.platforms[p.id]; if (!u) return <td key={p.id} className="sf-na">—</td>;
                    const k = UPLOAD_KO[u.state];
                    const label = <span className={`sf-badge ${k.cls}`} title={u.error ?? (u.derived ? '예약 시각 경과 · 게시로 간주' : undefined)}>{k.text}{u.derived ? '*' : ''}</span>;
                    return <td key={p.id}>{u.url ? <a href={u.url} target="_blank" rel="noopener noreferrer">{label}</a> : label}{u.at && <span className="sf-dim">{kst(u.at)}</span>}{u.views !== null && <span className="sf-dim">조회 {int(u.views)}</span>}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <p className="sf-rule">계정: 준비됨 · 이름 대기 · 개설됨 · 계정 없음. '해결'을 누르면 아래에 원인 조사·수리 버튼이 나와요. 업로드: 대기 · 예약 · 게시 · 실패 (* = 예약 시각이 지나 게시로 간주). 채널명을 누르면 아래 목록이 그 채널만 보인다.</p>
    </Sec>
  );
}

/* ───────── 루틴 · 롱폼 · 막힘 (status.json routines / longform / blockers) ───────── */

function Routines({ rows, now }: { rows: SfRoutineRow[]; now: number }) {
  return (
    <Sec title="루틴" note={`${rows.length}개 · 실패 ${rows.filter((r) => r.status === 'failed').length} · 형식 오류 ${rows.filter((r) => r.status === 'invalid').length} · 미보고 ${rows.filter((r) => r.status === 'unknown').length}`} testid="sf-routines">
      <div className="twrap">
        <table className="t sf-t">
          <thead><tr><th>루틴</th><th>주기</th><th>상태</th><th>마지막 실행</th><th>메모</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} data-testid={`sf-routine-${r.id}`} data-status={r.status}>
              <td className="sf-name"><b>{r.name}</b></td>
              <td>{r.schedule ?? <NA text="—" />}</td>
              <td><span className={`sf-badge ${r.status === 'ok' ? 'ok' : r.status === 'failed' ? 'bad' : r.status === 'running' ? 'info' : 'warn'}`}>{ROUTINE_KO[r.status]}</span></td>
              <td>{r.lastRunAt ? videoTime(r.lastRunAt, now) : <NA text="실행 기록 없음" />}</td>
              <td className="sf-ld-text"><VideoText text={r.note} fallback="작업 결과의 상세 내용을 확인해 주세요." /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </Sec>
  );
}

const mmss = (s: number | null): string | null => (s === null ? null : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
function LfRow({ it }: { it: SfLongformItem }) {
  return (
    <tr data-testid={`sf-lf-${it.id}`}>
      <td className="sf-name">{it.url ? <a href={it.url} target="_blank" rel="noopener noreferrer" title={it.title ?? '제목 미보고'}>{it.title ?? '제목 미보고'}</a> : <b title={it.title ?? '제목 미보고'}>{it.title ?? '제목 미보고'}</b>}<span className="sf-dim">{[mmss(it.durationS)].filter(Boolean).join(' · ')}</span></td>
      <td>{it.channelName ?? <NA text="—" />}</td>
      <td>{it.state === 'posted' ? <span className="sf-badge ok">게시</span> : it.state === 'scheduled' ? <span className="sf-badge info">예약</span> : <span className="sf-badge muted">{it.state === 'packaged' ? '패키징 완료' : it.state === 'ready' ? '업로드 준비' : '상태 확인 필요'}</span>}{it.plan && <span className="sf-dim">{it.plan}</span>}</td>
      <td>{kst(it.at)}</td>
    </tr>
  );
}
function Longform({ lf, now }: { lf: SfLongform; now: number }) {
  const rows = [...lf.pending, ...lf.published];
  return (
    <Sec title="롱폼" note={`오늘 ${lf.doneToday ?? '—'}/${lf.targetPerDay ?? '—'} · 게시 ${lf.published.length} · 업로드 대기 ${lf.pending.length} · 큐 ${lf.queue.length}`} testid="sf-longform">
      {!rows.length ? <div className="sec-empty">롱폼 없음</div> : (
        <div className="twrap">
          <table className="t sf-t">
            <thead><tr><th>롱폼</th><th>채널</th><th>상태</th><th>시각 KST</th></tr></thead>
            <tbody>{rows.map((it) => <LfRow key={`${it.state}-${it.id}`} it={it} />)}</tbody>
          </table>
        </div>
      )}
      {lf.queue.length > 0 && <ul className="sf-list" data-testid="sf-lf-queue">{lf.queue.map((q, i) => <li key={i} className={q.done ? 'ok' : ''}>{q.done ? '✓ ' : ''}<VideoText text={q.text} fallback="대기 중인 영상 작업" /></li>)}</ul>}
      {lf.progress && lf.progress.lines.length > 0 && (
        <details className="sf-dist-shorts" data-testid="sf-lf-progress">
          <summary>진행 기록 원문 보기 · {videoTime(lf.progress.updatedAt, now)}</summary>
          <ul className="sf-list">{lf.progress.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </details>
      )}
      <p className="sf-rule">게시는 배포 기록 기준 · 업로드 대기는 패키징을 마쳤지만 아직 게시 기록이 없는 영상.</p>
    </Sec>
  );
}

const OWNER_KO: Record<string, string> = { user: '사용자', wait: '기다림', bot: '봇' };
const BlockerList = ({ items }: { items: SfBlocker[] }) => (
  <ul className="sf-list warn">
    {items.map((b) => <li key={b.id} data-testid={`sf-blocker-${b.id}`}><b>{OWNER_KO[b.owner ?? ''] ?? b.owner ?? '—'}</b> · {b.text}{b.scope && <span className="sf-dim"> · {b.scope}</span>}{b.since && <span className="sf-dim"> · {b.since}부터</span>}</li>)}
  </ul>
);
function Blockers({ items }: { items: SfBlocker[] }) {
  return (
    <Sec title="막힘" note={`${items.length}건 · 사용자 ${items.filter((b) => b.owner === 'user').length}`} testid="sf-blockers">
      <BlockerList items={items} />
    </Sec>
  );
}
/** Blockers the crosspost todo (or the factory list) does not already cover (their patterns and merge keys are the curated rows' ids): folded, secondary. */
export function otherBlockers(blockers: SfBlocker[], todo: ShortsFactoryView['crosspostTodo'], factory?: ShortsFactoryView['factoryBlockers']): SfBlocker[] {
  const covered = new Set<string>();
  if (todo && !todo.error) for (const it of todo.items) { covered.add(it.pattern); covered.add(it.mergeKey); covered.add(it.id); }
  if (factory && !factory.error) for (const it of factory.items) { covered.add(it.mergeKey); covered.add(it.id); }
  return blockers.filter((b) => !covered.has(b.id));
}
function OtherBlockers({ items }: { items: SfBlocker[] }) {
  return (
    <details className="sf-xp-other" data-testid="sf-blockers">
      <summary>기타 막힘 <span className="sf-xp-badge">{items.length}</span></summary>
      <BlockerList items={items} />
    </details>
  );
}

function Pipeline({ sf, now }: { sf: ShortsFactoryView; now: number }) {
  const p = sf.pipeline; const r = p.routine;
  const rs = r.status === 'ok' ? 'ok' : r.status === 'failed' ? 'bad' : 'warn';
  const disk = p.disk.usedPct;
  return (
    <Sec title="운영 현황" note={`Shorts 제작 ${ROUTINE_KO[r.status]}`} testid="sf-pipeline">
      <dl className="hs-rows sf-rows">
        <div><dt>루틴 상태</dt><dd className={rs}>{ROUTINE_KO[r.status]}</dd></div>
        <div><dt>루틴 마지막 실행</dt><dd>{r.lastRunAt ? videoTime(r.lastRunAt, now) : <NA text="기록 없음" />}</dd></div>
        <div><dt>마지막 렌더</dt><dd>{p.lastRender.file ? `영상 생성 기록 있음 · ${videoTime(p.lastRender.at, now)}` : <NA text="기록 없음" />}</dd></div>
        <div><dt>게이트 실패</dt><dd className={p.gateFailures === null || p.gateFailures.length ? 'warn' : ''}>{p.gateFailures === null ? '미보고' : p.gateFailures.length ? `${p.gateFailures.length}건` : '없음'}</dd></div>
        <div><dt>대기열</dt><dd className={p.queueDepth === null ? 'warn' : ''}>{p.queueDepth === null ? '미보고' : int(p.queueDepth)}</dd></div>
        <div><dt>디스크 /</dt><dd className={disk === null ? 'warn' : disk > 95 ? 'bad' : disk > 90 ? 'warn' : 'ok'}>{disk === null ? (p.disk.note ?? '측정 불가') : `${disk}%`}</dd></div>
        <div><dt>Claude</dt><dd className={p.claude.state === 'ok' ? 'ok' : 'warn'}>{p.claude.summary}</dd></div>
        <div><dt>Codex</dt><dd className={p.codex.available ? 'ok' : 'warn'}>{p.codex.available ? <span title={p.codex.version ?? undefined}>준비됨</span> : p.codex.available === false ? '실행 불가' : '확인 불가'}{p.codex.note && <span className="sf-dim"> · {p.codex.note}</span>}</dd></div>
      </dl>
      {p.gateFailures !== null && p.gateFailures.length > 0 && <ul className="sf-list warn" data-testid="sf-gates">{p.gateFailures.map((g, i) => <li key={i} title={g}><VideoText text={g} fallback="검증 조건을 통과하지 못한 영상이 있어요" /></li>)}</ul>}
      {p.claude.accounts.length > 0 && (
        <ul className="sf-list" data-testid="sf-claude">
          {p.claude.accounts.map((a) => <li key={a.id} className={a.verdict === 'candidate' ? 'ok' : ''}><b>{a.id}</b> {a.verdict === 'candidate' ? '후보' : '제외'} · {a.detail}</li>)}
        </ul>
      )}
    </Sec>
  );
}

/* ───────── 적용 현황 (reference_ledger.json) ───────── */

export const LEDGER_STATUS_KO: Record<SfLedgerStatus, { text: string; cls: string }> = {
  applied: { text: '적용됨 – 운영 중', cls: 'ok' }, built_off: { text: '구현됨 – 꺼짐', cls: 'warn' }, docs_only: { text: '문서만', cls: 'muted' },
  rejected: { text: '검토 후 제외', cls: 'na' }, todo: { text: '미착수', cls: 'info' }, unknown: { text: '미분류', cls: 'bad' },
};
const LEDGER_TYPE_KO: Record<SfLedgerType, string> = { video: '영상', tool: '도구', post: '게시물', tip: '팁', other: '기타' };
type LedgerFilter = SfLedgerStatus | 'all';

function LedgerRow({ it }: { it: SfLedgerItem }) {
  const st = LEDGER_STATUS_KO[it.status];
  const reason = it.status === 'rejected' || it.status === 'unknown' ? (it.statusReason ?? it.statusText) : null;
  return (
    <tr data-testid={`sf-ledger-${it.id}`} data-status={it.status}>
      <td className="sf-ld-date">{it.addedAt ? <><span>{it.addedAt}</span>{it.updatedAt && it.updatedAt !== it.addedAt && <span className="sf-dim">갱신 {it.updatedAt}</span>}</> : <NA text="—" />}</td>
      <td className="sf-name sf-ld-title">{it.url ? <a href={it.url} target="_blank" rel="noopener noreferrer" title={it.url}>{it.title}</a> : <b title={it.title}>{it.title}</b>}</td>
      <td className="sf-ld-type">{LEDGER_TYPE_KO[it.type]}</td>
      <td className="sf-ld-status" title={it.statusReason ?? it.statusText ?? undefined}><span className={`sf-badge ${st.cls}`}>{st.text}</span>{reason && <span className="sf-dim sf-ld-reason">{reason}</span>}</td>
      <td className="sf-ld-text"><VideoText text={it.whatWeTook} /></td>
      <td className="sf-ld-text">{it.evidence ? <details className="sf-raw"><summary>검증 기록 보기</summary><pre>{it.evidence}</pre></details> : <NA text="근거 미보고" />}</td>
      <td className="sf-ld-text"><VideoText text={it.nextAction} /></td>
    </tr>
  );
}

function Ledger({ ledger, now }: { ledger: SfLedger; now: number }) {
  const [filter, setFilter] = useState<LedgerFilter>('all');
  const f = ledger.file;
  const note = f.state === 'missing' ? '파일 없음' : f.state === 'malformed' ? '형식 오류 · 기록 확인 필요' : `${ledger.total}건 · ${f.at ? `자료 기록 ${videoTime(f.at, now)}` : '갱신 시각 미보고'}`;
  const shown = filter === 'all' ? ledger.items : ledger.items.filter((it) => it.status === filter);
  const chips: { id: LedgerFilter; text: string; n: number; cls: string }[] = [
    { id: 'all', text: '전체', n: ledger.total, cls: '' },
    ...SF_LEDGER_STATUSES.filter((k) => k !== 'unknown' || ledger.counts.unknown > 0).map((k) => ({ id: k as LedgerFilter, text: LEDGER_STATUS_KO[k].text, n: ledger.counts[k], cls: LEDGER_STATUS_KO[k].cls })),
  ];
  return (
    <Sec title="적용 현황" note={note} testid="sf-ledger">
      {f.state === 'missing' ? <div className="sec-empty">적용 기록 없음 · 참고한 영상·도구·글과 적용 결과를 기록하면 여기에 보인다.</div>
        : f.state === 'malformed' ? <div className="sec-empty">적용 기록을 읽지 못했다 · 기록 파일을 고치면 보인다.{f.note && <details className="sf-raw"><summary>원문 보기</summary><pre>{f.note}</pre></details>}</div>
        : !ledger.total ? <div className="sec-empty">항목 없음</div> : (
          <>
            <div className="sf-chips" role="group" aria-label="상태 필터" data-testid="sf-ledger-chips">
              {chips.map((c) => <button key={c.id} type="button" className={`sf-chip ${c.cls}${filter === c.id ? ' on' : ''}`} aria-pressed={filter === c.id} data-testid={`sf-ledger-chip-${c.id}`} onClick={() => setFilter(c.id)}>{c.text}<span className="sf-chip-n">{c.n}</span></button>)}
            </div>
            {!shown.length ? <div className="sec-empty">해당 상태의 항목 없음</div> : (
              <div className="twrap">
                <table className="t sf-t sf-ld">
                  <thead><tr><th>추가일</th><th>제목</th><th>유형</th><th>상태</th><th>가져온 것</th><th>근거</th><th>다음 할 일</th></tr></thead>
                  <tbody>{shown.map((it) => <LedgerRow key={it.id} it={it} />)}</tbody>
                </table>
              </div>
            )}
            <p className="sf-rule">추가일 내림차순 (같으면 갱신일). 상태는 적용됨 – 운영 중 · 구현됨 – 꺼짐 · 문서만 · 검토 후 제외 · 미착수 다섯 가지, 그 밖은 미분류. 근거는 검증 기록 보기에서 확인할 수 있어요.{ledger.truncated ? ` 최근 ${ledger.items.length}건만 표시 (${ledger.truncated}건 생략).` : ''}{ledger.skipped ? ` 필수 정보가 없는 ${ledger.skipped}건 제외.` : ''}</p>
          </>
        )}
    </Sec>
  );
}

/* ───────── 확인할 일: the one bottom line ───────── */

function OwnerRow({ it }: { it: SfOwnerItem }) {
  return (
    <li data-testid={`sf-owner-${it.id}`}>
      <b>{it.title}</b>
      {it.detail && <span className="sf-owner-d"><VideoText text={it.detail} /></span>}
      <span className="sf-owner-m">{it.url && <a href={it.url} target="_blank" rel="noopener noreferrer">유튜브에서 열기</a>}{it.since && <span>{it.since}부터</span>}</span>
    </li>
  );
}
function OwnerLine({ q, unavailable }: { q: SfOwnerQueue | undefined; unavailable: boolean }) {
  const items = q?.items ?? []; const decisions = q?.decisions ?? [];
  const note = q?.note ?? (unavailable ? '일부 자료 확인 불가 · 수가 모자랄 수 있어요' : null);
  return (
    <details className={`sf-owner${items.length ? ' has' : ''}`} data-testid="sf-owner-queue">
      <summary><span className="sf-owner-n">확인할 일 {q ? items.length : '—'}</span><span className="sf-owner-sub">{decisions.length ? `결정 대기 ${decisions.length}` : ''}{note ? ` · ${note}` : ''}</span><span className="sf-owner-chev" aria-hidden="true">›</span></summary>
      <div className="sf-owner-body">
        {!items.length && <p className="sec-empty">{q ? '지금 오너만 할 수 있는 일은 없어요.' : '확인할 일 자료가 아직 없어요.'}</p>}
        {items.length > 0 && <ul className="sf-owner-list" data-testid="sf-owner-items">{items.map((it) => <OwnerRow key={it.id} it={it} />)}</ul>}
        {decisions.length > 0 && (
          <div className="sf-owner-dec" data-testid="sf-owner-decisions">
            <h3>결정 대기 {decisions.length} <span>급하지 않은 제품 아이디어 · 위 숫자에 넣지 않았어요</span></h3>
            <ul className="sf-owner-list">{decisions.map((it) => <OwnerRow key={it.id} it={it} />)}</ul>
          </div>
        )}
        {q && q.excluded > 0 && <p className="sf-rule">제외 {q.excluded}건: 에이전트가 처리하는 일, 일시 중지된 IG·TikTok 작업, 이미 답한 결정.</p>}
      </div>
    </details>
  );
}

/** What the page header shows while this project is selected: its own state, the newest file time, the three files as sources. */
export function sfHeader(sf: ShortsFactoryView): { state: HubState; lastActivity: string | null; sources: { name: string; ok: boolean; label: string }[] } {
  const files = [sf.files.status, sf.files.channels, sf.files.history];
  const at = files.map((f) => f.at).filter((a): a is string => a !== null).sort().at(-1) ?? null;
  const word: Record<SfFile['state'], string> = { fresh: '최신', stale: '오래됨', placeholder: '자리표시자', missing: '없음', malformed: '형식 오류' };
  return { state: sf.state, lastActivity: at, sources: files.map((f) => ({ name: fileKo(f.name), ok: f.state === 'fresh', label: word[f.state] })) };
}

/** 탭 맨 위 (탭 개편 1차): 수익화에 가장 가까운 채널과 그 병목이 결론, 숫자는 채널 · 내일 예약 · 7일 조회 · 확인할 일. */
export function factoryFacts(sf: ShortsFactoryView): TabFocusFacts {
  const top = closestYpp(sf.ypp);
  const tmDay = sf.calendar.days.find((d) => d.tomorrow);
  const booked = tmDay ? new Set(tmDay.items.filter((i) => i.kind !== 'failed').map((i) => i.channelId)).size : null;
  const v7 = sf.channels.map((c) => c.views7d).filter((v): v is number => typeof v === 'number');
  const owner = sf.ownerQueue?.items ?? [];
  const nums = [
    owner.length > 0 && { label: '확인할 일', value: `${owner.length}건`, accent: true },
    sf.channels.length > 0 && { label: '채널', value: `${sf.channels.length}개` },
    booked !== null && sf.channels.length > 0 && { label: '내일 예약', value: `${booked}/${sf.channels.length}` },
    v7.length > 0 && { label: '7일 조회', value: int(v7.reduce((a, b) => a + b, 0)) },
  ].filter((n): n is { label: string; value: string; accent?: boolean } => !!n);
  return {
    say: top ? `수익화 조건에 가장 가까운 채널은 ${top.name} · ${top.bottleneckText}` : sf.channels.length ? '채널 수익화 진행을 아직 계산하지 못했어요' : '채널 기록이 아직 없어요',
    decide: owner[0] ? (owner.length > 1 ? `${owner[0].title} 외 ${owner.length - 1}건 · 맨 아래 확인할 일` : `${owner[0].title} · 맨 아래 확인할 일`) : null,
    nums,
  };
}

export function ShortsFactoryHome({ sf, now, crosspostApi, factoryApi, onRefresh }: { sf: ShortsFactoryView; now: number; /** Overrides the hub controls' api (previews, tests); undefined = the controls context's. */ crosspostApi?: CrosspostApi | null; /** Same, for 공장 막힌 작업. */ factoryApi?: FactoryApi | null; /** Refetches hub status after a crosspost / factory action (the scripts rebuild status.json). */ onRefresh?: () => void }) {
  const ctl = useCtl();
  const xpApi = crosspostApi !== undefined ? crosspostApi : ctl?.feed.api ?? null;
  const fbApi = factoryApi !== undefined ? factoryApi : ctl?.feed.api ?? null;
  const todo = sf.crosspostTodo ?? null;
  const fb = sf.factoryBlockers;
  const rest = otherBlockers(sf.blockers ?? [], todo, fb);
  const warn = sf.alerts.filter((a) => a.level !== 'info').length;
  const routine = sf.pipeline.routine;
  const broken = sf.routines?.filter((r) => r.status === 'failed' || r.status === 'invalid' || r.status === 'unknown') ?? [];
  const tmDay = sf.calendar.days.find((d) => d.tomorrow);
  const booked = tmDay ? new Set(tmDay.items.filter((i) => i.kind !== 'failed').map((i) => i.channelId)).size : null;
  const fbOwner = fb && !fb.error ? fb.items.filter((it) => it.group === 'owner').length : null;
  const xpOwner = todo && !todo.error ? todo.items.filter((it) => it.group === 'owner').length : null;
  return (
    <div className="sf" data-testid="sf-root">
      {sf.ypp && sf.ypp.length > 0 && <Fold title="채널별 수익화 진행" count={`${sf.ypp.length}개 채널`} testid="sf-ypp-fold"><Ypp list={sf.ypp} /></Fold>}
      {sf.channels.length > 0 && <Fold title="채널" count={`${sf.channels.length}개`} testid="sf-channels-fold"><Channels sf={sf} now={now} /></Fold>}
      {sf.breakouts && <Fold title="돌파 영상" testid="sf-breakouts-fold"><Breakouts b={sf.breakouts} /></Fold>}
      {sf.viralLoop !== undefined && <Fold title="바이럴 루프" count={!sf.viralLoop || sf.viralLoop.error ? '읽지 못함' : null} testid="sf-loop-fold"><Loop l={sf.viralLoop} now={now} /></Fold>}

      <details className="sf-fold" data-testid="sf-ops">
        <summary><span>운영 상태</span><span className="sf-fold-sum">제작 루틴 {ROUTINE_KO[routine.status]} {videoTime(routine.lastRunAt, now)}{warn ? ` · 주의 ${warn}` : ''}{broken.length ? ` · 확인할 루틴 ${broken.length}` : ''}</span></summary>
        <div className="sf-fold-body">
          <div className="sf-run-state" data-testid="sf-run-state"><b>Shorts 제작 마지막 실행 {ROUTINE_KO[routine.status]}</b><span>{videoTime(routine.lastRunAt, now)}</span>{broken.map((r) => <span key={r.id}>{r.name} {r.status === 'unknown' ? '미보고' : '확인 필요'}</span>)}</div>
          <FileBands files={sf.files} now={now} />
          <section className="sec open-static" aria-label="Shorts 공장 주의" data-testid="sf-alerts">
            <div className="sh"><span className="sec-title">주의</span>{warn < sf.alerts.length && <span className="n">참고 {sf.alerts.length - warn}</span>}<span className="cnt">{sf.alerts.filter((a) => !a.text.includes('예약 없음')).length}</span></div>
            {/* the channels themselves carry 내일 예약 in the table above: no second list of them here */}
            <ul className="sf-list">{sf.alerts.filter((a) => !a.text.includes('예약 없음')).map((a, index) => <li key={index}><VideoText text={a.text} fallback="운영 상태 확인이 필요해요" />{a.hint && <VideoText text={a.hint} fallback="상세 내용을 확인한 뒤 조치해 주세요." />}</li>)}</ul>
            {sf.alerts.some((a) => a.text.includes('예약 없음')) && <p className="sf-reservation" data-testid="sf-reservation">내일 예약 없는 채널 {sf.alerts.filter((a) => a.text.includes('예약 없음')).length}개 · 위 채널 표의 예약 칸</p>}
          </section>
          {sf.routines && sf.routines.length > 0 && <Routines rows={sf.routines} now={now} />}
        </div>
      </details>

      <details className="sf-fold" data-testid="sf-work">
        <summary><span>막힌 작업과 크로스포스팅</span><span className="sf-fold-sum">{fbOwner !== null ? `공장 오너 항목 ${fbOwner}` : '공장 목록 없음'} · {xpOwner !== null ? `크로스포스팅 ${xpOwner} (일시 중지)` : '크로스포스팅 목록 없음'}{rest.length ? ` · 기타 막힘 ${rest.length}` : ''}</span></summary>
        <div className="sf-fold-body">
          {fb !== undefined && (fb ? <FactoryBlockers fb={fb} now={now} api={fbApi} onChanged={onRefresh} />
            : <section className="sec open-static sf-sec" data-testid="sf-factory" aria-label="공장 막힌 작업"><div className="sh"><span className="sec-title">공장 막힌 작업</span></div><div className="b"><div className="sec-empty" data-testid="sf-fb-error">막힌 작업을 불러오지 못했어요</div></div></section>)}
          {todo ? <CrosspostTodo todo={todo} now={now} api={xpApi} onChanged={onRefresh} /> : null}
          {todo || fb ? (rest.length > 0 && <OtherBlockers items={rest} />) : rest.length > 0 && <Blockers items={rest} />}
        </div>
      </details>

      <details className="sf-fold" data-testid="sf-plan">
        <summary><span>예약표와 롱폼</span><span className="sf-fold-sum">{booked === null ? '예약 확인 불가' : `내일 예약 ${booked}/${sf.channels.length}`}{sf.longform ? ` · 롱폼 오늘 ${sf.longform.doneToday ?? '—'}/${sf.longform.targetPerDay ?? '—'}` : ''}</span></summary>
        <div className="sf-fold-body">
          <ScheduleGrid cal={sf.calendar} channels={sf.channels} flow={sf.uploadFlow} now={now} />
          {sf.longform ? <Longform lf={sf.longform} now={now} /> : null}
        </div>
      </details>

      <details className="sf-fold" data-testid="sf-detail">
        <summary><span>운영 상세</span><span className="sf-fold-sum">플랫폼 · 파이프라인 · 적용 현황 {sf.ledger.total || ''} · 실행 기록</span></summary>
        <div className="sf-fold-body">
          {sf.distribution ? <DistMatrix d={sf.distribution} /> : <Platforms channels={sf.channels} />}
          <Pipeline sf={sf} now={now} />
          {sf.trendRefs ? <details><summary>참고 트렌드 보기</summary><TrendRefs tr={sf.trendRefs} now={now} /></details> : null}
          <Ledger ledger={sf.ledger} now={now} />
          <Sec title="최근 실행 기록" testid="sf-log">
            {/* The raw log lines are for whoever debugs the routine: folded, with when it last ran up front. */}
            <div className="sf-log-line">마지막 실행 {videoTime(routine.lastRunAt, now)}
              {routine.logTail.length ? <details className="hub-raw"><summary>원문 보기</summary><pre className="sf-log">{routine.logTail.join('\n')}</pre></details> : <p className="sec-empty">{routine.lastRunAt ? '실행은 기록됐지만 상세 로그는 제공되지 않았어요' : '실행 시각과 상세 로그가 미보고 상태예요. 실행 여부를 확인할 수 없어요.'}</p>}
            </div>
          </Sec>
          {(sf.notes.length > 0 || sf.unmappedReference.length > 0) && (
            <Sec title="메모" testid="sf-notes">
              {sf.notes.length > 0 && <ul className="sf-list">{sf.notes.map((n, i) => <li key={i}><VideoText text={n} /></li>)}</ul>}
              {sf.unmappedReference.length > 0 && (
                <div className="sf-ref">
                  <p className="sf-rule">참고 관측 · 채널 미지정 (채널이 정해지면 채널 추이에 합쳐진다)</p>
                  <ul className="sf-list">{sf.unmappedReference.map((r) => <li key={`${r.videoId}-${r.at}`}><b>참고 영상</b> {r.views === null ? '조회 미기록' : `${int(r.views)}회`} · {videoTime(r.at, now)}</li>)}</ul>
                </div>
              )}
            </Sec>
          )}
        </div>
      </details>

      <OwnerLine q={sf.ownerQueue} unavailable={fb === null || !!fb?.error || !!todo?.error} />
    </div>
  );
}
