import { useState } from 'react';
import type { SfBreakout, SfChannel, SfWallVideo, ShortsFactoryView } from '../../shared/hub-types';
import { relTime, untilTime } from './time';
import './videowall.css';

/**
 * 영상 첫 화면 (2026-11-17, 오너: "영상 스튜디오 맞아? 아무것도 안 보이잖아"): the factory's own videos as a 9:16 wall —
 * 최근 게시 · 예약 · 돌파 (ours) · 경쟁 돌파 (the loop's finds, never mixed with ours) — then the channels as one strip
 * of small cards. Every picture is the video's own YouTube thumbnail; a missing one (no id, private, 404 placeholder)
 * is a gray 썸네일 없음 card, never a stand-in image. Missing numbers read 자료 없음 / —, never 0.
 */

const int = (v: number): string => v.toLocaleString('en-US');
const KST_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const kstShort = (iso: string): string => {
  if (!Number.isFinite(Date.parse(iso))) return '—';
  const p: Record<string, string> = {};
  for (const x of KST_FMT.formatToParts(new Date(iso))) p[x.type] = x.value;
  return `${p.month}-${p.day} ${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
};

/** One card's worth, whichever list it came from. */
export interface WallCard { key: string; title: string; channel: string; channelId: string | null; href: string | null; thumb: string | null; views: number | null; ratio: number | null; when: string | null; scheduled: boolean }

const fromVideo = (v: SfWallVideo, i: number): WallCard => ({ key: v.videoId ?? `${v.channelId}-${v.at}-${i}`, title: v.title ?? '제목 없음', channel: v.channel, channelId: v.channelId, href: v.url, thumb: v.thumbnailUrl, views: v.views, ratio: null, when: v.at, scheduled: v.kind === 'scheduled' });
const fromBreakout = (b: SfBreakout): WallCard => ({ key: b.videoId, title: b.title ?? '제목 없음', channel: b.channel, channelId: b.channelId, href: b.url, thumb: b.thumbnailUrl, views: b.views, ratio: b.ratio, when: null, scheduled: false });

type TabId = 'recent' | 'scheduled' | 'ours' | 'rivals';
export function wallTabs(sf: ShortsFactoryView): { id: TabId; label: string; cards: WallCard[]; empty: string }[] {
  const w = sf.wall;
  const b = sf.breakouts;
  return [
    { id: 'recent' as const, label: '최근 게시', cards: (w?.recent ?? []).map(fromVideo), empty: '게시 기록 자료 없음' },
    { id: 'scheduled' as const, label: '예약', cards: (w?.scheduled ?? []).map(fromVideo), empty: '예약된 영상 없음' },
    { id: 'ours' as const, label: '돌파', cards: (b?.ours ?? []).map(fromBreakout), empty: '돌파 자료 없음' },
    { id: 'rivals' as const, label: '경쟁 돌파', cards: (b?.competitors ?? []).map(fromBreakout), empty: '경쟁 돌파 자료 없음' },
  ].filter((t) => t.id !== 'rivals' || t.cards.length > 0);
}

/** YouTube answers a missing/private video with a 120×90 gray placeholder (HTTP 404, but some caches serve it 200). */
const PLACEHOLDER_W = 120;
/** Our own thumbnail first in its true 9:16 (oar2, 1080×1920, published Shorts only), then the 4:3 hqdefault the server
 *  gave (center-cropped), then 썸네일 없음. Only i.ytimg URLs get the vertical try; nothing is ever swapped for another video. */
export const posterSources = (src: string | null): string[] => {
  if (!src) return [];
  const m = /^(https:\/\/i\.ytimg\.com\/vi\/[\w-]{11})\/hqdefault\.jpg$/.exec(src);
  return m ? [`${m[1]}/oar2.jpg`, src] : [src];
};
function Poster({ src }: { src: string | null }) {
  const list = posterSources(src);
  const [i, setI] = useState(0);
  const cur = list[i] ?? null;
  return (
    <span className={`vw-pic${cur ? '' : ' off'}`}>
      {cur ? (
        <img key={cur} src={cur} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setI(i + 1)} onLoad={(e) => { if (e.currentTarget.naturalWidth <= PLACEHOLDER_W) setI(i + 1); }} />
      ) : <span className="vw-none">썸네일 없음</span>}
    </span>
  );
}

function Card({ c, now }: { c: WallCard; now: number }) {
  const left = c.scheduled && c.when ? untilTime(c.when, now) : null;
  const when = c.when ? (c.scheduled ? `${kstShort(c.when)} 공개${left ? ` · ${left}` : ''}` : relTime(c.when, now)) : null;
  const body = (
    <>
      <Poster src={c.thumb} />
      <span className="vw-badges">
        {c.scheduled ? <span className="vw-b sched">예약</span> : c.views !== null ? <span className="vw-b">{int(c.views)}회</span> : <span className="vw-b dim">조회 미수집</span>}
        {c.ratio !== null && <span className={`vw-b x${c.ratio >= 3 ? ' hot' : ''}`} title="그 채널 조회 중앙값 대비">×{c.ratio}</span>}
      </span>
      <span className="vw-t">{c.title}</span>
      <span className="vw-m"><span className="vw-ch">{c.channel}</span>{when && <span className="vw-when" title={c.when ? `${kstShort(c.when)} KST` : undefined}>{when}</span>}</span>
    </>
  );
  return (
    <li className="vw-card" data-testid="vw-card">
      {c.href ? <a href={c.href} target="_blank" rel="noopener noreferrer" title={c.title}>{body}</a> : <div title={c.title}>{body}</div>}
    </li>
  );
}

const PAGE = 10;
export function VideoWall({ sf, now }: { sf: ShortsFactoryView; now: number }) {
  const tabs = wallTabs(sf);
  const [tab, setTab] = useState<TabId>('recent');
  const [more, setMore] = useState(false);
  const cur = tabs.find((t) => t.id === tab) ?? tabs[0]!;
  const shown = more ? cur.cards : cur.cards.slice(0, PAGE);
  return (
    <div className="vw" data-testid="video-wall">
      <div className="vw-head">
        <div className="vw-tabs" role="tablist" aria-label="영상 목록">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={t.id === cur.id} className="vw-tab" onClick={() => { setTab(t.id); setMore(false); }} data-testid={`vw-tab-${t.id}`}>
              {t.label} <span className="vw-n">{t.cards.length}</span>
            </button>
          ))}
        </div>
        {sf.wall && (cur.id === 'recent' || sf.wall.viewsAt) && (
          <p className="vw-note">{cur.id === 'recent' && sf.wall.publishedTotal > cur.cards.length && `게시 ${int(sf.wall.publishedTotal)}편 중 최근 ${cur.cards.length}`}{cur.id === 'recent' && sf.wall.publishedTotal > cur.cards.length && sf.wall.viewsAt && ' · '}{sf.wall.viewsAt && `조회 수집 ${relTime(sf.wall.viewsAt, now)}`}</p>
        )}
      </div>
      {shown.length > 0
        ? <ol className="vw-grid" data-testid={`vw-list-${cur.id}`}>{shown.map((c) => <Card key={c.key} c={c} now={now} />)}</ol>
        : <p className="vw-empty" data-testid="vw-empty">{cur.empty}</p>}
      {cur.cards.length > PAGE && <button type="button" className="vw-more" onClick={() => setMore(!more)}>{more ? '접기' : `${cur.cards.length - PAGE}개 더 보기`}</button>}
      {(cur.id === 'ours' || cur.id === 'rivals') && <p className="vw-rule">×는 그 채널 영상 조회 중앙값 대비 배수{cur.id === 'rivals' ? ' · 경쟁 채널 영상, 우리 것과 섞지 않아요' : sf.breakouts?.note ? ` · ${sf.breakouts.note}` : ''}</p>}
    </div>
  );
}

/** The headline 7일 조회 and this strip come from the same numbers: each channel's views7d. */
export const views7dTotal = (channels: SfChannel[]): number | null => {
  const v = channels.map((c) => c.views7d).filter((x): x is number => typeof x === 'number');
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
};

export function ChannelStrip({ channels }: { channels: SfChannel[] }) {
  if (!channels.length) return <p className="vw-empty" data-testid="vw-channels-empty">채널 자료 없음</p>;
  return (
    <ul className="vw-chs" data-testid="vw-channels" aria-label="채널 · 최근 7일 조회">
      {channels.map((c) => (
        <li key={c.id} className="vw-chip" data-testid={`vw-ch-${c.id}`} title={c.name}>
          <span className="vw-av" aria-hidden="true">{[...c.name.trim()][0] ?? '?'}</span>
          <span className="vw-cn">{c.name}</span>
          <span className="vw-cv">{typeof c.views7d === 'number' ? <>7일 <b>{int(c.views7d)}</b></> : '7일 자료 없음'}</span>
        </li>
      ))}
    </ul>
  );
}
