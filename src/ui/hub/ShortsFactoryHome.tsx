/**
 * 영상 › Shorts 공장: the second project tab of the 영상 mode (src/server/hub/shorts.ts ships `mode.shorts`).
 * Read-only except 공장 막힌 작업 (FactoryBlockers.tsx) and 크로스포스팅 할 일 (CrosspostTodo.tsx), whose buttons go through the hub controls' confirm step. Every unknown is a word (미공개 · 미수집 · 측정 불가), never a 0 or a bar.
 */
import { useState } from 'react';
import type { HubState, SfBlocker, SfLongform, SfLongformItem, SfRoutineRow, SfAccountState, SfCalendar, SfCalendarDay, SfChannel, SfDistribution, SfFile, SfUploadState, SfLedger, SfLedgerItem, SfLedgerStatus, SfLedgerType, SfPlatformId, ShortsFactoryView } from '../../shared/hub-types';
import { SF_LEDGER_STATUSES, SF_PLATFORMS } from '../../shared/hub-types';
import { Kpi, Lead } from './HubPage';
import { useCtl } from './controls/context';
import { CrosspostTodo, VideoText, videoTime, type CrosspostApi } from './CrosspostTodo';
import { FactoryBlockers, TrendRefs, type FactoryApi } from './FactoryBlockers';
import { Spark } from './HubSections';
import { relTime } from './time';
import './shorts.css';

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
const KST_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
/** `11-01 19:54` in Seoul time; '—' when unknown. */
export const kst = (iso: string | null | undefined): string => {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '—';
  const p: Record<string, string> = {};
  for (const x of KST_FMT.formatToParts(new Date(iso))) p[x.type] = x.value;
  return `${p.month}-${p.day} ${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
};
const PLATFORM_KO: Record<SfPlatformId, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', x: 'X', other: '기타' };
/** The three files by what they hold; the file name itself is for 자세히. */
export const FILE_NAME_KO: Record<string, string> = { 'status.json': '제작 상태', 'channels.json': '채널 데이터', 'history.jsonl': '조회 이력' };
const fileKo = (name: string) => FILE_NAME_KO[name] ?? '추가 자료';
const fileWords = (text: string) => text.replace(/\b(?:status|channels)\.json\b|\bhistory\.jsonl\b/g, (m) => FILE_NAME_KO[m] ?? m);
const FILE_KO: Record<SfFile['state'], string> = { fresh: '최신', stale: '오래됨', placeholder: '자리표시자', missing: '없음', malformed: '형식 오류' };
const ROUTINE_KO: Record<ShortsFactoryView['pipeline']['routine']['status'], string> = { ok: '정상', failed: '실패', running: '실행 중', unknown: '미보고', invalid: '형식 오류' };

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

function Channels({ sf, now }: { sf: ShortsFactoryView; now: number }) {
  const rows = [...sf.channels].sort((a, b) => (b.latestViews ?? -1) - (a.latestViews ?? -1) || a.name.localeCompare(b.name));
  const max = Math.max(0, ...rows.map((c) => c.latestViews ?? 0));
  const collected = (c: SfChannel): { text: string; cls: string } => {
    if (c.collection.error) return { text: `실패 · 이전 값 유지 ${videoTime(c.collection.lastSuccessAt, now)}`, cls: 'warn' };
    if (!c.collection.lastSuccessAt) return { text: '미수집', cls: 'warn' };
    return { text: `${c.collection.stale ? '오래됨 ' : ''}${videoTime(c.collection.lastSuccessAt, now)}`, cls: c.collection.stale ? 'warn' : 'ok' };
  };
  return (
    <Sec title="채널 비교" note={sf.channels.length ? `최신 영상 조회 내림차순 · 개설 ${sf.liveCount}/${sf.plannedTotal}` : undefined} testid="sf-channels">
      {!rows.length ? <div className="sec-empty">채널 데이터 없음 · 채널 수집을 한 번 돌리면 채워진다.</div> : (
        <div className="twrap" tabIndex={0} aria-label="표, 옆으로 스크롤해 전체 열 보기">
          <p className="sf-scroll-hint">옆으로 밀어 전체 항목 보기</p><table className="t sf-t">
            <thead><tr><th>채널</th><th>업로드 KST</th><th className="n">구독자</th><th className="n">총 조회</th><th className="n">최신 영상 조회</th><th className="w">추이</th><th>수집</th></tr></thead>
            <tbody>
              {rows.map((c, i) => {
                const col = collected(c);
                return (
                  <tr key={c.id} className={i === 0 && c.latestViews !== null ? 'sf-top' : ''} data-testid={`sf-ch-${c.id}`}>
                    <td className="sf-name"><b>{c.name}</b>{c.videos[0]?.title && <span className="sf-dim">{c.videos[0].title}</span>}</td>
                    <td>{c.publishKst ?? <NA text="미정" />}</td>
                    <td className="n">{c.subscribers === null ? <NA /> : int(c.subscribers)}</td>
                    <td className="n">{c.totalViews === null ? <NA /> : int(c.totalViews)}</td>
                    <td className="n sf-latest">{c.latestViews === null ? <NA text="미수집" /> : <><span>{int(c.latestViews)}</span><i className="sf-bar" style={{ width: `${max ? Math.max(2, Math.round((c.latestViews / max) * 100)) : 0}%` }} /></>}</td>
                    <td className="w sf-spark">{c.spark ? <Spark values={c.spark.values} label={c.spark.label} /> : <NA text="이력 없음" />}</td>
                    <td className={`sf-col ${col.cls}`} title={c.collection.error ?? undefined}>{col.text}{c.collection.error && <div className="sf-dim"><VideoText text={c.collection.error} fallback="수집을 마치지 못했어요. 이전 값과 기준시각을 확인해 주세요." /></div>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {sf.channels.length > 0 && <p className="sf-rule">구독자·총 조회는 공개된 값이 있을 때만 숫자로 보이고, 없으면 미공개다. 공개 조회수는 반올림되어 조금 줄어 보일 수 있다. 추이는 최신 영상 조회가 두 번 이상 쌓였을 때 그린다.</p>}
    </Sec>
  );
}

function Calendar({ cal, channels: known }: { cal: SfCalendar; channels: SfChannel[] }) {
  const [expanded, setExpanded] = useState(false);
  const channels = known.length; const ids = new Set(known.map((c) => c.id));
  // Coverage counts distinct known channels with a booking, so two videos on one channel never hide a channel with none.
  const booked = (d: SfCalendarDay | undefined) => (d ? new Set(d.items.filter((i) => i.kind === 'scheduled' && ids.has(i.channelId)).map((i) => i.channelId)).size : 0);
  const scheduledTomorrow = booked(cal.days.find((d) => d.tomorrow));
  const note = cal.unavailable ? `${fileWords(cal.unavailable)} · 예정·게시를 그릴 수 없다` : `${cal.days[0]?.date.slice(5)} – ${cal.days.at(-1)?.date.slice(5)} · 내일 예정 ${scheduledTomorrow}/${channels}`;
  return (
    <Sec title="캘린더 KST" note={note} testid="sf-calendar" className={cal.unavailable ? 'sf-cal-off' : ''}>
      <button type="button" className="sf-chip" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? '오늘·내일만 보기' : '2주 보기'}</button>
      {expanded && <div className="sf-cal-head" aria-hidden="true">{['월', '화', '수', '목', '금', '토', '일'].map((d) => <span key={d}>{d}</span>)}</div>}
      <ol className={`sf-cal${expanded ? '' : ' sf-cal-near'}`} aria-label={expanded ? '2주 캘린더' : '오늘과 내일 캘린더'}>
        {cal.days.filter((d) => expanded || d.today || d.tomorrow).map((d) => {
          const sched = booked(d);
          const gap = d.tomorrow && !cal.unavailable && channels > 0 && sched < channels;
          return (
            <li key={d.date} className={`sf-day${d.today ? ' today' : ''}${d.tomorrow ? ' tomorrow' : ''}${gap ? ' gap' : ''}`} data-testid={`sf-day-${d.date}`}>
              <span className="sf-dn"><b>{d.date.slice(5)}</b> <span className="sf-dow">{d.dow}</span>{d.today && <em>오늘</em>}{d.tomorrow && <em>내일</em>}</span>
              {d.items.length ? (
                <ul>{d.items.map((it, k) => <li key={k} className={`sf-it ${it.kind}`} title={it.title ?? undefined}><i className={`hub-dot ${it.kind === 'published' ? 'ok' : 'info'}`} /><span className="sf-tm">{it.time}</span><span className="sf-ch">{it.channelName}</span>{it.title && <details className="sf-cal-title"><summary>영상 제목 보기</summary>{it.title}</details>}</li>)}</ul>
              ) : <span className="sf-none">{cal.unavailable ? '' : '—'}</span>}
              {gap && <span className="sf-gap">예정 {sched}/{channels}</span>}
            </li>
          );
        })}
      </ol>
      <p className="sf-rule"><i className="hub-dot info" /> 예정 · <i className="hub-dot ok" /> 게시 · 채널의 계획 시각은 예정으로 치지 않는다.</p>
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

function DistMatrix({ d }: { d: SfDistribution }) {
  const [focus, setFocus] = useState<string>('all');
  const nameOf = new Map(d.channels.map((c) => [c.id, c.name]));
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
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td>합계</td>{d.platforms.map((p) => { const t = d.totals[p.id]; return <td key={p.id} className="sf-cnts">{t && COUNT_ORDER.some((k) => t[k]) ? COUNT_ORDER.filter((k) => t[k]).map((k) => <span key={k} className={`sf-cnt ${UPLOAD_KO[k].cls}`}>{UPLOAD_KO[k].text} {t[k]}</span>) : <NA text="—" />}</td>; })}</tr></tfoot>
        </table>
      </div>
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
      <p className="sf-rule">계정: 준비됨 · 이름 대기 · 개설됨 · 계정 없음. 업로드: 대기 · 예약 · 게시 · 실패 (* = 예약 시각이 지나 게시로 간주). 채널명을 누르면 아래 목록이 그 채널만 보인다.</p>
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

function OwnerQueue({ items, unavailable }: { unavailable: boolean; items: { id: string; source: string; title: string; why: string | null; href: string }[] }) {
  const [showAll, setShowAll] = useState(false);
  return <Sec title="오너 확인 대기" note={unavailable ? '일부 자료 확인 불가' : `${items.length}건`} testid="sf-owner-queue">
    {unavailable && <p>오너 작업 자료를 모두 확인하지 못했어요. 아래 수집 상태를 확인해 주세요.</p>}
    {!items.length ? <p>{unavailable ? '확인 가능한 오너 대기 항목이 없어요.' : '현재 보고된 오너 확인 대기가 없어요.'}</p> : (showAll ? items : items.slice(0, 3)).map((it, index) => <details key={it.id} className="sf-owner-item" open={index === 0}>
      <summary><span className="sf-badge">{it.source}</span> {it.title}</summary>
      <div><VideoText text={it.why} /><a href={it.href}>작업과 기록 버튼 보기</a></div>
    </details>)}
    {items.length > 3 && <button type="button" className="sf-chip" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? '우선 3건만 보기' : `오너 확인 ${items.length}건 전체 보기`}</button>}
  </Sec>;
}

/** What the page header shows while this project is selected: its own state, the newest file time, the three files as sources. */
export function sfHeader(sf: ShortsFactoryView): { state: HubState; lastActivity: string | null; sources: { name: string; ok: boolean; label: string }[] } {
  const files = [sf.files.status, sf.files.channels, sf.files.history];
  const at = files.map((f) => f.at).filter((a): a is string => a !== null).sort().at(-1) ?? null;
  const word: Record<SfFile['state'], string> = { fresh: '최신', stale: '오래됨', placeholder: '자리표시자', missing: '없음', malformed: '형식 오류' };
  return { state: sf.state, lastActivity: at, sources: files.map((f) => ({ name: fileKo(f.name), ok: f.state === 'fresh', label: word[f.state] })) };
}

export function ShortsFactoryHome({ sf, now, crosspostApi, factoryApi, onRefresh }: { sf: ShortsFactoryView; now: number; /** Overrides the hub controls' api (previews, tests); undefined = the controls context's. */ crosspostApi?: CrosspostApi | null; /** Same, for 공장 막힌 작업. */ factoryApi?: FactoryApi | null; /** Refetches hub status after a crosspost / factory action (the scripts rebuild status.json). */ onRefresh?: () => void }) {
  const warn = sf.alerts.filter((a) => a.level !== 'info').length;
  const ctl = useCtl();
  const xpApi = crosspostApi !== undefined ? crosspostApi : ctl?.feed.api ?? null;
  const fbApi = factoryApi !== undefined ? factoryApi : ctl?.feed.api ?? null;
  const todo = sf.crosspostTodo ?? null;
  const fb = sf.factoryBlockers;
  const rest = otherBlockers(sf.blockers ?? [], todo, fb);
  const ownerItems = [
    ...(fb?.error ? [] : (fb?.items ?? []).filter((it) => it.group === 'owner' || (it.group === 'decision' && (!it.choice || it.deferred))).map((it) => ({ id: `factory-${it.id}`, source: '공장', title: it.title, why: it.why, href: `#sf-fb-${it.group}` }))),
    ...(todo?.error ? [] : (todo?.items ?? []).filter((it) => it.group === 'owner' || (it.group === 'decision' && (!it.choice || it.deferred))).map((it) => ({ id: `crosspost-${it.id}`, source: '교차 게시', title: `${it.channel ? `${it.channel} · ` : ''}${it.title}`, why: it.how, href: `#sf-xp-${it.group}` }))),
  ];
  return (
    <div className="sf" data-testid="sf-root">
      <Lead state={sf.state} headline={ownerItems.length ? `직접 확인할 일이 ${ownerItems.length}건 있어요` : sf.files.status.state === 'fresh' ? '영상 제작 현황을 확인해 주세요' : '제작 자료를 확인할 필요가 있어요'} decision={ownerItems.length ? '오너 확인 대기에서 먼저 볼 일을 선택해 주세요' : '수집 상태와 마지막 실행 기록을 확인해 주세요'} />
      <OwnerQueue items={ownerItems} unavailable={fb === null || !!fb?.error || !!todo?.error || (!fb && !todo)} />
      <div className="sf-run-state" data-testid="sf-run-state"><b>Shorts 제작 마지막 실행 {ROUTINE_KO[sf.pipeline.routine.status]}</b><span>{videoTime(sf.pipeline.routine.lastRunAt, now)}</span>{sf.routines?.filter((r) => r.status === 'failed' || r.status === 'invalid' || r.status === 'unknown').map((r) => <span key={r.id}>{r.name} {r.status === 'unknown' ? '미보고' : '확인 필요'}</span>)}</div>
      <FileBands files={sf.files} now={now} />
      <div className="kpis" data-testid="sf-kpis">{sf.kpis.filter((k) => ['개설 채널', '총 조회 합', '최신 영상 조회 합'].includes(k.label)).map((k, i) => <Kpi key={i} k={{ ...k, hint: k.hint ? fileWords(k.hint) : k.hint }} />)}</div>
      <section className="sec open-static" aria-label="Shorts 공장 주의" data-testid="sf-alerts">
        <div className="sh"><span className="sec-title">주의</span>{warn < sf.alerts.length && <span className="n">참고 {sf.alerts.length - warn}</span>}<span className="cnt">{sf.alerts.length}</span></div>
        <ul className="sf-list">{sf.alerts.filter((a) => !a.text.includes('예약 없음')).map((a, index) => <li key={index}><VideoText text={a.text} fallback="운영 상태 확인이 필요해요" />{a.hint && <VideoText text={a.hint} fallback="상세 내용을 확인한 뒤 조치해 주세요." />}</li>)}</ul>
        {sf.alerts.some((a) => a.text.includes('예약 없음')) && <details className="sf-reservation"><summary>내일 예약 없는 채널 {sf.alerts.filter((a) => a.text.includes('예약 없음')).length}개</summary><ul className="sf-list">{sf.alerts.filter((a) => a.text.includes('예약 없음')).map((a, index) => <li key={index}><VideoText text={a.text} /><VideoText text={a.hint} /></li>)}</ul></details>}
      </section>
      {fb !== undefined && (fb ? <FactoryBlockers fb={fb} now={now} api={fbApi} onChanged={onRefresh} />
        : <section className="sec open-static sf-sec" data-testid="sf-factory" aria-label="공장 막힌 작업"><div className="sh"><span className="sec-title">공장 막힌 작업</span></div><div className="b"><div className="sec-empty" data-testid="sf-fb-error">막힌 작업을 불러오지 못했어요</div></div></section>)}
      {todo ? <CrosspostTodo todo={todo} now={now} api={xpApi} onChanged={onRefresh} /> : null}
      {todo || fb ? (rest.length > 0 && <OtherBlockers items={rest} />) : rest.length > 0 && <Blockers items={rest} />}
      {sf.routines && sf.routines.length > 0 && <Routines rows={sf.routines} now={now} />}
      <Channels sf={sf} now={now} />
      {sf.longform ? <Longform lf={sf.longform} now={now} /> : null}
      <Calendar cal={sf.calendar} channels={sf.channels} />
      {sf.distribution ? <DistMatrix d={sf.distribution} /> : null}
      <details className="sf-operations"><summary>운영 상세</summary><div className="sf-grid">
        {!sf.distribution && <Platforms channels={sf.channels} />}
        <Pipeline sf={sf} now={now} />
      </div></details>
      {sf.trendRefs ? <details><summary>참고 트렌드 보기</summary><TrendRefs tr={sf.trendRefs} now={now} /></details> : null}
      <Ledger ledger={sf.ledger} now={now} />
      <Sec title="최근 실행 기록" testid="sf-log">
        {/* The raw log lines are for whoever debugs the routine: folded, with when it last ran up front. */}
        <div className="sf-log-line">마지막 실행 {videoTime(sf.pipeline.routine.lastRunAt, now)}
          {sf.pipeline.routine.logTail.length ? <details className="hub-raw"><summary>원문 보기</summary><pre className="sf-log">{sf.pipeline.routine.logTail.join('\n')}</pre></details> : <p className="sec-empty">{sf.pipeline.routine.lastRunAt ? '실행은 기록됐지만 상세 로그는 제공되지 않았어요' : '실행 시각과 상세 로그가 미보고 상태예요. 실행 여부를 확인할 수 없어요.'}</p>}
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
  );
}
