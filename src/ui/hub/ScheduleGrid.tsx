/**
 * 영상 › Shorts 공장 › 예약표: channel × day grid (rows = channels, columns = KST days). Each slot is a small thumbnail (or a
 * placeholder), the time, the title on one clipped line and one status chip — 예약됨 · 게시됨 · 실패, plus 시각 지남 for a
 * booking whose time passed without the newer data showing it public. Replaces the old per-day list with its repeated
 * "영상 제목 보기" toggles (owner, 2026-11-10). Under 640 px the rows fold into one block per channel (shorts.css).
 */
import { useState } from 'react';
import type { SfCalendar, SfCalendarDay, SfCalendarItem, SfChannel, SfUploadFlow } from '../../shared/hub-types';
import { TabRunButton } from './controls/TabButtons';

export type SlotState = 'scheduled' | 'published' | 'failed' | 'late';
export const SLOT_KO: Record<SlotState, { text: string; cls: string; hint: string }> = {
  scheduled: { text: '예약됨', cls: 'info', hint: '유튜브에 예약돼 있어요' },
  published: { text: '게시됨', cls: 'ok', hint: '공개됐어요' },
  failed: { text: '실패', cls: 'bad', hint: '올리기에 실패했어요' },
  late: { text: '시각 지남', cls: 'warn', hint: '예약 시각이 지났는데 아직 공개 확인 전이에요 (다음 수집 때 확인)' },
};

/** KST `YYYY-MM-DD` + `HH:MM` → epoch ms. */
const kstMs = (date: string, time: string): number => Date.parse(`${date}T${time}:00+09:00`);
export function slotState(it: SfCalendarItem, date: string, now: number): SlotState {
  if (it.kind !== 'scheduled') return it.kind;
  return kstMs(date, it.time) < now ? 'late' : 'scheduled';
}

interface Row { id: string; name: string; known: boolean }
/** Known channels in the collector's order, then any channel id seen only in the bookings. */
export function gridRows(days: SfCalendarDay[], channels: SfChannel[]): Row[] {
  const rows: Row[] = channels.map((c) => ({ id: c.id, name: c.name, known: true }));
  const seen = new Set(rows.map((r) => r.id));
  for (const d of days) for (const it of d.items) if (!seen.has(it.channelId)) { seen.add(it.channelId); rows.push({ id: it.channelId, name: it.channelName, known: false }); }
  return rows;
}

const NEAR_DAYS = 4;

function Slot({ it, date, now }: { it: SfCalendarItem; date: string; now: number }) {
  const st = slotState(it, date, now);
  const k = SLOT_KO[st];
  const title = it.title ?? '제목 미보고';
  const hint = it.confirmed === 'channel' ? '예약 시각이 지나 채널에 공개된 것을 확인했어요' : k.hint;
  return (
    <li className={`sf-slot ${st}`} data-testid="sf-slot" data-state={st}>
      {it.thumb ? <img className="sf-thumb" src={it.thumb} alt="" loading="lazy" /> : <span className="sf-thumb sf-thumb-ph" aria-hidden="true">▶</span>}
      <span className="sf-slot-tm">{it.time}</span>
      <span className="sf-slot-title" title={title}>{title}</span>
      <span className={`sf-badge ${k.cls} sf-slot-chip`} title={hint}>{k.text}</span>
    </li>
  );
}

const dayLabel = (d: SfCalendarDay) => `${d.date.slice(5)} ${d.dow}${d.today ? ' · 오늘' : d.tomorrow ? ' · 내일' : ''}`;

/** The tab's own next step when tomorrow has empty channels: plan the empty slots from today's finished videos (no upload). */
export const PLAN_BRIEF = (gaps: string[], flow: SfUploadFlow | null | undefined) => [
  '영상 스튜디오 · Shorts 공장: 내일 예약이 빈 채널을 채울 계획을 만든다.',
  `- 빈 채널: ${gaps.join(', ')}`,
  flow ? `- 오늘 만든 영상 ${flow.generatedToday ?? '?'}개, 올리기 대기 ${flow.uploadWaiting ?? '?'}개, 서버 자동 올리기 준비 ${flow.autoReady ?? '?'}/${flow.channels ?? '?'} 채널` : '- 업로드 대기 현황 미보고',
  '- ~/video-factory/queue 의 최근 대기열(manifest)에서 채널별로 품질 게이트를 통과한 영상을 골라, 채널 계획 시각(channels.json 의 KST 시각)에 맞춘 예약안 CSV 를 만든다 (scripts/server/import_browser_uploads.py 의 CSV 형식, status 는 pending).',
  '- 서버 자동 올리기가 꺼진 이유(crontab 의 run_upload 줄, 채널별 로그인 준비 상태)와 켜려면 오너가 해야 할 일을 한 줄씩 정리한다.',
  '- 결과: REPORT.md 첫 줄에 "내일 빈 채널 N개 중 M개 예약안 준비" + CSV 경로.',
  '금지: 실제 업로드·게시·YouTube Studio 조작, 삭제, crontab 변경, 서비스 재시작, 인증 파일 열람.',
].join('\n');

export function ScheduleGrid({ cal, channels, flow, now }: { cal: SfCalendar; channels: SfChannel[]; flow?: SfUploadFlow | null; now: number }) {
  const [wide, setWide] = useState(false);
  const todayIdx = Math.max(0, cal.days.findIndex((d) => d.today));
  const days = wide ? cal.days : cal.days.slice(todayIdx, todayIdx + NEAR_DAYS);
  const rows = gridRows(cal.days, channels);
  const known = new Set(channels.map((c) => c.id));
  const today = cal.days.find((d) => d.today);
  const tomorrow = cal.days.find((d) => d.tomorrow);
  const bookedTomorrow = new Set((tomorrow?.items ?? []).filter((i) => i.kind !== 'failed' && known.has(i.channelId)).map((i) => i.channelId));
  const gaps = cal.unavailable || !tomorrow ? [] : channels.filter((c) => !bookedTomorrow.has(c.id));
  const todayStates = (today?.items ?? []).map((i) => slotState(i, today!.date, now));
  const n = (s: SlotState) => todayStates.filter((x) => x === s).length;
  const note = cal.unavailable ? `${cal.unavailable.replace(/\bstatus\.json\b/g, '제작 상태')} · 예정·게시를 그릴 수 없다` : `${days[0]?.date.slice(5) ?? ''} – ${days.at(-1)?.date.slice(5) ?? ''} · 내일 예약 ${bookedTomorrow.size}/${channels.length}`;
  return (
    <section className={`sec open-static sf-sec sf-tl-sec${cal.unavailable ? ' sf-cal-off' : ''}`} data-testid="sf-calendar" aria-label="예약표 KST">
      <div className="sh"><span className="sec-title">예약표 KST</span><span className="n">{note}</span></div>
      <div className="b">
        {!cal.unavailable && (
          <div className="sf-tl-sum" data-testid="sf-tl-sum">
            <span>오늘 예약 <b>{todayStates.length}</b></span>
            <span>게시 확인 <b className="ok">{n('published')}</b></span>
            {n('late') > 0 && <span>시각 지남 <b className="warn">{n('late')}</b></span>}
            {n('failed') > 0 && <span>실패 <b className="bad">{n('failed')}</b></span>}
            <span>내일 빈 채널 <b className={gaps.length ? 'warn' : 'ok'}>{gaps.length}</b></span>
            {flow && flow.generatedToday !== null && <span>오늘 만든 영상 <b>{flow.generatedToday}</b></span>}
            {flow && flow.uploadWaiting !== null && <span>올리기 대기 <b className={flow.uploadWaiting > 0 && gaps.length ? 'warn' : ''}>{flow.uploadWaiting}</b></span>}
            {flow && flow.autoReady !== null && <span>자동 올리기 준비 <b className={flow.autoReady === 0 ? 'warn' : ''}>{flow.autoReady}/{flow.channels}</b></span>}
          </div>
        )}
        {gaps.length > 0 && (
          <div className="sf-tl-why" data-testid="sf-tl-why">
            <p>{flow && (flow.uploadWaiting ?? 0) > 0
              ? `영상은 만들어졌는데 유튜브 예약으로 넘어가지 않았어요. 서버 자동 올리기가 ${flow.autoReady === 0 ? '꺼져 있어' : '일부 채널만 준비돼'} 사람이 직접 예약해야 내일 칸이 채워져요.`
              : '내일 예약이 빈 채널이 있어요. 오늘 만든 영상으로 빈 칸을 채울 예약안이 필요해요.'}</p>
            <TabRunButton mode="video" itemKey="video:schedule:fill-tomorrow" solid={false} label="빈 칸 예약안 만들기" title={`내일 빈 채널 ${gaps.length}개 예약안 만들기`} why="영상은 쌓였는데 내일 예약이 비어 있어요. 올리기 직전까지 준비해 두면 예약만 누르면 돼요." what="에이전트가 대기 중인 영상으로 빈 칸 예약안을 만들고, 자동 올리기가 꺼진 이유를 정리해요. 실제 업로드는 하지 않아요." brief={PLAN_BRIEF(gaps.map((c) => c.name), flow)} />
          </div>
        )}
        <div className="sf-tl-bar">
          <button type="button" className="sf-chip" aria-pressed={wide} onClick={() => setWide(!wide)}>{wide ? '가까운 4일만 보기' : '2주 보기'}</button>
          <span className="sf-rule">칸 = 채널 × 날짜 · 제목은 한 줄로 줄이고 마우스를 올리면 전체가 보여요.</span>
        </div>
        <div className="sf-tl-scroll" tabIndex={0} aria-label="예약표, 옆으로 밀어 다른 날짜 보기">
          <div className="sf-tl" role="table" aria-label="채널별 예약표" style={{ ['--sf-tl-days' as string]: String(days.length) }}>
            <div className="sf-tl-row sf-tl-head" role="row">
              <span className="sf-tl-ch" role="columnheader">채널</span>
              {days.map((d) => <span key={d.date} role="columnheader" className={`sf-tl-dh${d.today ? ' today' : ''}${d.tomorrow ? ' tomorrow' : ''}`}><b>{d.date.slice(5)}</b> {d.dow}{d.today && <em>오늘</em>}{d.tomorrow && <em>내일</em>}</span>)}
            </div>
            {rows.map((r) => (
              <div key={r.id} className="sf-tl-row" role="row" data-testid={`sf-tl-${r.id}`}>
                <span className="sf-tl-ch" role="rowheader" title={r.name}><b>{r.name}</b>{!r.known && <span className="sf-dim">채널 목록에 없음</span>}</span>
                {days.map((d) => {
                  const items = d.items.filter((i) => i.channelId === r.id);
                  const gap = d.tomorrow && r.known && !cal.unavailable && !items.some((i) => i.kind !== 'failed');
                  return (
                    <div key={d.date} role="cell" className={`sf-tl-cell${d.today ? ' today' : ''}${gap ? ' gap' : ''}${items.length ? '' : ' empty'}`} data-testid={`sf-tl-${r.id}-${d.date}`}>
                      <span className="sf-tl-cday">{dayLabel(d)}</span>
                      {items.length ? <ul>{items.map((it, k) => <Slot key={`${it.videoId ?? k}-${it.time}`} it={it} date={d.date} now={now} />)}</ul>
                        : <span className="sf-none">{gap ? '예약 없음' : cal.unavailable ? '' : '—'}</span>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <p className="sf-rule">예약됨 · 게시됨 · 실패 · 시각 지남(예약 시각이 지났는데 아직 공개 확인 전). 채널의 계획 시각은 예약으로 치지 않아요.</p>
      </div>
    </section>
  );
}
