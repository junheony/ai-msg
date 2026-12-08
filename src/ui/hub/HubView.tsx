import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { HubOverview } from './HubOverview';
import { lazyNamed, whenIdle } from '../lazyNamed';
import type { HubModeId } from '../../shared/hub-types';
import { serverModeId, type HubModeKey } from './modes';
import type { HubFeed } from './useHubStatus';
import { liveCtlApi, type CtlApi } from './controls/api';
import { Composer } from './controls/Composer';
import { CtlProvider, type CtlContext } from './controls/context';
import { RunsDrawer } from './controls/Runs';
import { TabTopProvider } from './controls/TabNext';
import { useControls, type ControlsFeed } from './controls/useControls';
import './controls/controls.css';
import { useTableLabels } from './tableCards';
import { attentionOf, type Attention, type TerminalWait } from './attention';
import { publishAttention } from './attnBadge';
import { readDecideHeld } from './briefing';
import { attentionOn } from '../features';

// BRIEF21: a mode page (every mode's homes, charts and tables) and 리서치 load when first opened, so the 개요 — the
// first screen — waits only on its own code.
const HubPage = lazyNamed(() => import('./HubPage').then((m) => m.HubPage));
const BlogPage = lazyNamed(() => import('./BlogPanel').then((m) => m.BlogPage));
const ArtistPage = lazyNamed(() => import('./ArtistPanel').then((m) => m.ArtistPage));
const StablePage = lazyNamed(() => import('./StablePanel').then((m) => m.StablePage));
const ProductsPage = lazyNamed(() => import('./ProductsPanel').then((m) => m.ProductsPage));
const PaybackPage = lazyNamed(() => import('./products/ProductPanel').then((m) => m.PaybackPage));
const StockPage = lazyNamed(() => import('./products/ProductPanel').then((m) => m.StockPage));
const DesignPage = lazyNamed(() => import('./design/DesignGallery').then((m) => m.DesignPage));
const WikiPage = lazyNamed(() => import('./wiki/WikiPage').then((m) => m.WikiPage));
const ResearchPage = lazyNamed(() => import('./research/ResearchPanel').then((m) => m.ResearchPage));
const AttentionPage = lazyNamed(() => import('./AttentionPanel').then((m) => m.AttentionPage));

const NO_WAITS: readonly TerminalWait[] = [];
const NO_MODES: NonNullable<HubFeed['status']>['modes'] = [];

/**
 * The hub's main area (the rail lives in the shell): the 개요 or one mode's page on the common template. Memoized: App
 * re-renders on every chat delta, and the hub only needs to when its feed (a stable object between changes) or mode does.
 * The controls (추천 다음 작업, 승인함, 직접 입력, 터미널 바로가기) ride along in a context; `controls={null}` turns them
 * off. 실행 관리 is on no page: it opens as a sheet from a card's "진행 상황 보기" or 직접 입력's "실행 관리 보기".
 */
/** 확인 필요: the one list behind the page, its headline and the rail badge (published while `on`). */
function useAttentionList(on: boolean, ctlFeed: ControlsFeed, feed: HubFeed, waits: readonly TerminalWait[], now: number): Attention | null {
  const modes = feed.status?.modes ?? NO_MODES, game = feed.status?.game ?? null;
  const attn = useMemo(() => (on ? attentionOf({ ctl: ctlFeed.state, runs: ctlFeed.runs, modes, game, waits, held: readDecideHeld(), now }) : null), [on, ctlFeed.state, ctlFeed.runs, modes, game, waits, now]);
  useEffect(() => { if (on) publishAttention(attn ? attn.rows.length : null); }, [on, attn]);
  useEffect(() => () => publishAttention(null), []);
  return attn;
}

/** 확인 필요 while the terminal is on screen (the hub is not mounted): keeps the rail badge the same list as the page. Renders nothing. */
export function AttentionWatch({ feed, waits = NO_WAITS, controls = liveCtlApi }: { feed: HubFeed; waits?: readonly TerminalWait[]; controls?: CtlApi }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => { setNow(Date.now()); }, [feed.fetchedAt]);
  useAttentionList(true, useControls(controls), feed, waits, now);
  return null;
}

export const HubView = memo(function HubView({ mode, onChangeMode, feed, pushOn, controls = liveCtlApi, onOpenTerminal, onOpenSession, waits = NO_WAITS }: { mode: HubModeKey; onChangeMode: (m: HubModeKey) => void; feed: HubFeed; pushOn: boolean; controls?: CtlApi | null; onOpenTerminal?: (cwd: string) => void; onOpenSession?: (sessionId: string) => void; /** 확인 필요: the terminal's open permission cards and questions (App state). */ waits?: readonly TerminalWait[] }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => { setNow(Date.now()); }, [feed.fetchedAt]);
  const ctlFeed = useControls(controls ?? liveCtlApi, !!controls && mode !== 'msg');
  const [composeFor, setComposeFor] = useState<string | null>(null);
  const [runsOpen, setRunsOpen] = useState(false);
  const compose = useCallback((m: string) => setComposeFor(m), []);
  const openRuns = useCallback(() => setRunsOpen(true), []);
  const ctl = useMemo<CtlContext | null>(() => (controls ? { feed: ctlFeed, compose, openRuns, ...(onOpenTerminal ? { openTerminal: onOpenTerminal } : {}), ...(onOpenSession ? { openSession: onOpenSession } : {}) } : null), [controls, ctlFeed, compose, openRuns, onOpenTerminal, onOpenSession]);
  // 확인 필요 (behind its flag): one list for the page, its headline and the rail badge. 보류 is read again with every
  // feed change, so a card held or decided on the 개요 or 승인함 leaves this list (and the badge) on the next read too.
  const attn = useAttentionList(attentionOn() && mode !== 'msg', ctlFeed, feed, waits, now);
  // BRIEF13: every hub table carries its column names on its cells, for the one-card-per-row layout on a narrow page
  const tables = useTableLabels();
  // BRIEF25: once the first screen is up, fetch the mode page so the first switch to a tab renders at once
  useEffect(() => whenIdle(() => { void HubPage.preload(); }), []);
  if (mode === 'msg') return null;
  // 「X」 and 「Telegram」 are two views of the bot's one `yapping` record set.
  const dataMode = serverModeId(mode) as HubModeId;
  // 탭마다 머리줄 바로 아래 지금 상태 · 다음 할 일 · 루프가 최근 한 일 (each page renders <TabTop/>); 개요·리서치·트레이딩 제외.
  // NEXUS 도 제외(2026-11-11 오너 "홈 맨 위가 수리 목록·점수 표") — 같은 TabNext 가 시스템 탭의 접힌 '자기수리 · 루프' 안에 있다.
  const top = ctl && mode !== 'home' && mode !== 'attn' && mode !== 'research' && mode !== 'design' && mode !== 'wiki' && mode !== 'trading' && mode !== 'nexus' && mode !== 'updown' ? { mode: dataMode, now } : null;
  const page = mode === 'blog' ? <BlogPage />
    : mode === 'artist' ? <ArtistPage />
      : mode === 'stable' ? <StablePage />
      : mode === 'products' ? <ProductsPage />
        : mode === 'payback' ? <PaybackPage />
          : mode === 'stock' ? <StockPage />
        : mode === 'research' ? <ResearchPage />
          : mode === 'design' ? <DesignPage />
          : mode === 'wiki' ? <WikiPage />
          : mode === 'attn' && attn ? <AttentionPage a={attn} now={now} onOpenMode={onChangeMode} resolvedToday={feed.status?.game?.resolvedToday} />
          : mode === 'home' || mode === 'attn'
            ? <HubOverview status={feed.status} error={feed.error} loading={feed.loading} fetchedAt={feed.fetchedAt} now={now} pushOn={pushOn} onOpenMode={onChangeMode} onRefresh={feed.refresh} />
            : <HubPage key={mode} modeKey={dataMode} view={mode === 'x' || mode === 'telegram' ? mode : undefined} mode={feed.status?.modes.find((m) => m.id === dataMode)} now={now} error={feed.error} loading={feed.loading} onRefresh={feed.refresh} generatedAt={feed.status?.generated_at ?? null} nexusPanel={feed.status?.modes.find((m) => m.id === 'nexus')?.nexus?.panel ?? null} readOnlyGuest={!controls} />;
  return (
    <CtlProvider value={ctl}>
      <TabTopProvider value={top}>
      <div className="hub-main" data-mode={mode} ref={tables}>
        {page}
        {ctl && composeFor && <Composer feed={ctlFeed} mode={composeFor} onClose={() => setComposeFor(null)} onShowRuns={() => setRunsOpen(true)} />}
        {ctl && runsOpen && <RunsDrawer now={now} onClose={() => setRunsOpen(false)} />}
      </div>
      </TabTopProvider>
    </CtlProvider>
  );
});
