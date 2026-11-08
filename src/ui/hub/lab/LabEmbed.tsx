/** 연구소: the lab gateway's own pages in a frame, through the same-origin `/lab` relay; a sentence instead of an empty frame when it is down. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalIcon, HubIcon, ReloadIcon } from '../HubIcons';
import { plainLabWords, skinLab } from './labSkin';
import './lab.css';

export type LabProbe = 'ok' | 'offline' | 'login';
export const LAB_EMBED_HOME = '/lab';
export const LAB_PROBE_OK_MS = 30_000;
export const LAB_PROBE_OFFLINE_MS = 15_000;
/** The gateway restarts in seconds: one missed probe does not throw away the page being read. */
const FAILURES_TO_OFFLINE = 2;
/** Only the relay's own paths are ever given to the frame. */
const isLabPath = (p: string): boolean => p === LAB_EMBED_HOME || p.startsWith(`${LAB_EMBED_HOME}/`);

export async function probeLab(): Promise<LabProbe> {
  try {
    const r = await fetch('/lab/health', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(6_000), headers: { accept: 'application/json' } });
    return r.status === 401 ? 'login' : r.ok ? 'ok' : 'offline';
  } catch { return 'offline'; }
}

export interface LabEmbedProps {
  probe?: () => Promise<LabProbe>;
  /** The page asked for (the Trading room's 연구소 tab): a relay path. The frame follows a change without remounting. */
  path?: string;
  /** Where the frame went on its own (a tab inside the gateway's page), as a relay path. */
  onPath?: (path: string) => void;
  /** `page`: the old stand-alone 연구소 page with its own title band. `inset`: inside the Trading room, which already has the header — a slim tool row only. */
  chrome?: 'page' | 'inset';
}

export function LabEmbed({ probe = probeLab, path: wanted, onPath, chrome = 'page' }: LabEmbedProps) {
  const [state, setState] = useState<LabProbe | 'checking'>('checking');
  const stateRef = useRef(state);
  stateRef.current = state;
  const failures = useRef(0);
  // Where the frame is now: the new-window link follows it, and a reload or coming back from an outage returns to it.
  const [own, setOwn] = useState(wanted ?? LAB_EMBED_HOME);
  const path = own;
  const setPath = useCallback((p: string) => { setOwn(p); onPath?.(p); }, [onPath]);
  const [frameKey, setFrameKey] = useState(0);
  const def = { label: '연구소', icon: 'flask' as const };

  const check = useCallback(async () => {
    const next = await probe();
    failures.current = next === 'offline' ? failures.current + 1 : 0;
    if (next === 'offline' && stateRef.current === 'ok' && failures.current < FAILURES_TO_OFFLINE) return;
    setState(next);
  }, [probe]);

  useEffect(() => {
    let alive = true, timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await check();
      if (alive) timer = setTimeout(() => { void tick(); }, stateRef.current === 'ok' ? LAB_PROBE_OK_MS : LAB_PROBE_OFFLINE_MS);
    };
    void tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [check]);

  const ok = state === 'ok';
  const text = state === 'checking' ? '연구소 서버 연결 확인 중…' : state === 'login' ? '로그인이 필요합니다 — 다시 로그인한 뒤 시도하세요' : '연구소 서버에 연결할 수 없습니다 — 잠시 뒤 다시 시도하세요';
  return (
    <div className="lab-embed" data-testid={ok ? 'lab-embed' : undefined}>
      {chrome === 'inset' ? (
        <div className="lab-embed-tools" data-testid="lab-embed-tools">
          <span className="hub-tag lab-embed-paper" title="실제 주문은 나가지 않습니다. 모의 거래 기록만 다룹니다.">PAPER ONLY</span>
          <span className="meta">연구소 서버의 화면 · 읽기 전용</span>
          <span className="ph-end">
            {ok && <button type="button" className="pill btn" onClick={() => setFrameKey((k) => k + 1)} aria-label="새로고침"><ReloadIcon /> <span className="pill-label">새로고침</span></button>}
            <a className="pill btn" href={path} target="_blank" rel="noopener noreferrer" aria-label="새 창에서 열기"><span className="pill-label">새 창에서 열기</span> <ExternalIcon /></a>
          </span>
        </div>
      ) : (
      <div className="hub-page lab-embed-head" data-mode="lab">
        <header className="ph">
          <span className="mode-ico"><HubIcon name={def.icon} size={18} /></span>
          <h1>{def.label}</h1>
          <span className="hub-tag lab-embed-paper" title="실제 주문은 나가지 않습니다. 모의 거래 기록만 다룹니다.">PAPER ONLY</span>
          <span className="meta">크바연 · 모의 거래 기록 · 검증 · 관측</span>
          <span className="ph-end">
            <span className="pill">읽기 전용</span>
            {ok && <button type="button" className="pill btn" onClick={() => setFrameKey((k) => k + 1)} aria-label="새로고침"><ReloadIcon /> <span className="pill-label">새로고침</span></button>}
            <a className="pill btn" href={path} target="_blank" rel="noopener noreferrer" aria-label="새 창에서 열기"><span className="pill-label">새 창에서 열기</span> <ExternalIcon /></a>
          </span>
        </header>
      </div>
      )}
      {ok
        ? <LabFrame key={frameKey} start={path} want={wanted} onNavigate={setPath} />
        : (
          <div className="lab-embed-off" data-testid="lab-embed-off" role={state === 'checking' ? 'status' : 'alert'}>
            <p>{text}</p>
            {state !== 'checking' && <button type="button" className="pill btn" onClick={() => { setState('checking'); void check(); }}><ReloadIcon /> 다시 시도</button>}
          </div>
        )}
    </div>
  );
}

/** `src` is fixed for the frame's life: feeding the followed location back into it would load every inner page twice. */
function LabFrame({ start, want, onNavigate }: { start: string; want?: string | undefined; onNavigate: (path: string) => void }) {
  const [src] = useState(start);
  const frame = useRef<HTMLIFrameElement>(null);
  const unplain = useRef<() => void>(() => {});
  useEffect(() => () => unplain.current(), []);
  // A Trading-room tab asks for another lab page: the one frame moves there (same origin, so its location is ours to
  // set); a page the frame reached by itself is already `want`, so nothing reloads twice.
  const at = useRef(start);
  useEffect(() => {
    if (!want || want === at.current || !isLabPath(want)) return;
    try { frame.current?.contentWindow?.location.replace(want); at.current = want; } catch { /* not readable: the frame keeps its page */ }
  }, [want]);
  // the frame's gutter follows the hub page's (32 px, 16 px on a phone), which is set by the window, not the frame
  useEffect(() => {
    const mq = window.matchMedia?.('(max-width: 720px)');
    if (!mq) return;
    const on = () => { try { frame.current?.contentDocument?.documentElement.style.setProperty('--gut', mq.matches ? '16px' : '32px'); } catch { /* not readable */ } };
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  const onLoad = () => {
    unplain.current();
    try {
      const doc = frame.current?.contentDocument;
      skinLab(doc);
      if (doc) unplain.current = plainLabWords(doc);
    } catch { /* not readable: the gateway keeps its own look */ }
    try {
      const loc = frame.current?.contentWindow?.location;
      if (loc && isLabPath(loc.pathname)) { at.current = loc.pathname; onNavigate(loc.pathname + loc.search); }
    } catch { /* not readable: the link keeps the last page */ }
  };
  // allow-forms: the coach's ticket is a <form> its script handles; without it the submit event never fires. The relay's form-action 'none' still stops a real submit.
  return <iframe ref={frame} className="hub-iframe" title="크바연 연구소" src={src} onLoad={onLoad} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" />;
}
