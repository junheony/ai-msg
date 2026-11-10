import { useEffect, useRef, useState, type ReactNode } from 'react';
import { takeSse } from '../authSse';
import { Sheet, SheetHead } from './Dialogs';

type Phase = 'starting' | 'open' | 'done' | 'error';

/** A stream that ends without `exit` (proxy, sleep, network) is opened again; the server replays the screen. */
const STREAM_RETRIES = 5;

/** URLs in the login output become links so a phone can open them. Trailing punctuation stays outside the link. */
export function linkify(text: string): ReactNode[] {
  const re = /https?:\/\/[^\s<>"']+/g;
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    if (i > last) nodes.push(text.slice(last, i));
    let url = m[0];
    let trail = '';
    while (url.length > 0 && /[),.;:]$/.test(url)) { trail = url.slice(-1) + trail; url = url.slice(0, -1); }
    nodes.push(<a key={i} href={url} target="_blank" rel="noreferrer">{url}</a>);
    if (trail) nodes.push(trail);
    last = i + m[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/**
 * A small window that runs one allowlisted login (`claude auth login`, `codex login`, `grok login --device-auth`,
 * or `agy` for one Gemini seat). The only things that can be sent are a pasted code, Enter, and ↑/↓. There is no shell.
 * The server picks agy's "Google OAuth" menu item itself and sends the sign-in address as its own `link` event.
 */
export function AuthTerminal({ seat, title, onClose, onLoggedIn, fetchFn = fetch }: {
  seat: string;
  title: string;
  onClose: () => void;
  /** The login command exited 0. The caller refreshes the login probe. */
  onLoggedIn?: () => void;
  fetchFn?: typeof fetch;
}) {
  const [phase, setPhase] = useState<Phase>('starting');
  const [label, setLabel] = useState('');
  const [out, setOut] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  /** The server's one-line state while there is no screen or address yet (starting, menu picked, why it ended). */
  const [status, setStatus] = useState('');
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const idRef = useRef<string | null>(null);
  const outRef = useRef<HTMLPreElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onLoggedInRef = useRef(onLoggedIn);
  onLoggedInRef.current = onLoggedIn;

  useEffect(() => {
    const ac = new AbortController();
    let cancelled = false;
    // Cancel must not use the stream's abort signal: cleanup aborts that signal first, and a cancelled fetch never reaches the server.
    const stop = (id: string | null) => { if (id) void fetchFn(`/api/auth-login/${id}/cancel`, { method: 'POST' }).catch(() => {}); };
    void (async () => {
      let id: string | null = null;
      try {
        const started = await fetchFn('/api/auth-login', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ seat }), signal: ac.signal,
        });
        const body = await started.json() as { id?: string; label?: string; error?: string };
        if (!started.ok || !body.id) { if (!cancelled) { setError(body.error ?? '로그인 창을 열지 못했습니다'); setPhase('error'); } return; }
        id = body.id;
        idRef.current = id;
        if (cancelled) { stop(id); return; }
        setLabel(body.label ?? '');
        setStartedAt(Date.now());
        setPhase('open');
        let ended = false;
        for (let attempt = 0; !ended && !cancelled; attempt++) {
          if (attempt > 0) {
            if (attempt > STREAM_RETRIES) { setError('서버와 연결이 계속 끊깁니다 — 창을 닫고 다시 열어 주세요'); setPhase('error'); return; }
            setStatus('연결이 끊겨 다시 잇는 중…');
            await new Promise((r) => setTimeout(r, 1000));
            if (cancelled) return;
          }
          let stream: Response;
          try { stream = await fetchFn(`/api/auth-login/${id}/stream`, { signal: ac.signal }); } catch { continue; }
          if (stream.status === 404) { if (!cancelled) { setError('서버에서 이 로그인 창이 이미 닫혔습니다 — 다시 열어 주세요'); setPhase((p) => (p === 'done' ? p : 'error')); } return; }
          if (!stream.ok || !stream.body) continue;
          // The server replays the whole screen to each new stream.
          setOut('');
          setStatus('');
          const reader = stream.body.getReader();
          const dec = new TextDecoder();
          let buf = '';
          for (;;) {
            let step: ReadableStreamReadResult<Uint8Array>;
            try { step = await reader.read(); } catch { break; }
            if (step.done || cancelled) break;
            buf += dec.decode(step.value, { stream: true });
            const parsed = takeSse(buf);
            buf = parsed.rest;
            for (const ev of parsed.events) {
              if (ev.event === 'status') {
                setStatus((JSON.parse(ev.data) as { text?: string }).text ?? '');
              } else if (ev.event === 'out') {
                const text = (JSON.parse(ev.data) as { text?: string }).text ?? '';
                setOut((prev) => (prev + text).slice(-16_000));
              } else if (ev.event === 'link') {
                const url = (JSON.parse(ev.data) as { url?: string }).url ?? '';
                if (/^https:\/\//.test(url)) setLink(url);
              } else if (ev.event === 'error') {
                setError((JSON.parse(ev.data) as { message?: string }).message ?? '로그인 창이 닫혔습니다');
              } else if (ev.event === 'exit') {
                ended = true;
                const exitCode = (JSON.parse(ev.data) as { code?: number | null }).code;
                if (exitCode === 0) { setPhase('done'); onLoggedInRef.current?.(); }
                else if (!cancelled) setPhase((p) => (p === 'done' ? p : 'error'));
              }
            }
          }
        }
      } catch {
        if (!cancelled) setPhase((p) => (p === 'done' ? p : 'error'));
      }
    })();
    return () => { cancelled = true; ac.abort(); stop(idRef.current); };
  }, [seat, fetchFn]);

  useEffect(() => { if (outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight; }, [out]);
  // The seconds next to the status line: a slow start reads as "still working", not as a dead box.
  useEffect(() => {
    if (phase !== 'open' || link) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [phase, link]);

  const agy = seat === 'g1' || seat === 'g2';
  const note = agy
    ? '이 창은 그 자리의 agy 만 실행합니다. Google 로그인은 자동으로 골라집니다. 아래 버튼으로 로그인한 뒤 브라우저가 준 코드를 붙여 넣으세요.'
    : seat === 'x1' || seat === 'x2'
      ? '이 창은 grok login --device-auth 만 실행합니다. 나온 주소와 코드를 다른 기기에서 입력하고, 이 창은 로그인이 끝날 때까지 열어 두세요.'
      : '이 창은 로그인 명령만 실행합니다. 다른 명령은 입력할 수 없습니다. 주소가 나오면 눌러 로그인하고, 받은 코드를 아래에 붙여 넣으세요.';

  const copy = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setError('복사하지 못했습니다 — 버튼을 길게 눌러 주소를 복사하세요'); }
  };

  const send = async (body: { text?: string; enter?: boolean; key?: 'up' | 'down' }) => {
    const id = idRef.current;
    if (!id || sending || phase !== 'open') return;
    setSending(true);
    try {
      const r = await fetchFn(`/api/auth-login/${id}/input`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) {
        const j = await r.json().catch(() => ({})) as { error?: string };
        setError(j.error ?? '보내지 못했습니다');
      } else if (body.text) { setCode(''); setCodeSent(true); setError(null); }
    } catch { setError('보내지 못했습니다'); }
    finally { setSending(false); }
  };

  return (
    <Sheet className="auth-term-sheet" label={`${title} 다시 로그인`} onClose={onClose}>
      <div className="auth-term">
        <SheetHead title={`${title} 다시 로그인`} onClose={onClose} autoFocus={false} />
        <p className="auth-note">{note}</p>
        {label && <p className="auth-note"><code>{label}</code></p>}
        {link && phase !== 'done' && (
          <div className="auth-link" data-testid="auth-link">
            <a className="btn primary" href={link} target="_blank" rel="noreferrer">Google 로그인 열기</a>
            <button type="button" className="btn" onClick={() => void copy()}>{copied ? '복사됨' : '주소 복사'}</button>
          </div>
        )}
        {link && phase === 'open' && <p className="auth-note">{codeSent ? '확인 중… 로그인이 확인되면 이 창이 저절로 끝납니다. 오류가 보이면 Enter 를 누르고 다시 시도하세요.' : '로그인을 마치면 브라우저에 코드가 나옵니다. 복사해서 아래에 붙여 넣으세요.'}</p>}
        {link ? (
          <details className="auth-term-more">
            <summary>agy 화면 보기</summary>
            <pre ref={outRef} className="auth-term-out" role="log" data-testid="auth-out">{linkify(out)}</pre>
          </details>
        ) : out ? (
          <pre ref={outRef} className="auth-term-out" role="log" aria-live="polite" data-testid="auth-out">{linkify(out)}</pre>
        ) : null}
        {!link && (phase === 'starting' || phase === 'open') && (
          <p className="auth-note auth-status" role="status" data-testid="auth-status">
            {phase === 'starting' ? '로그인 창을 여는 중…' : (status || (out ? '화면을 받는 중…' : '서버의 첫 화면을 기다리는 중…'))}
            {phase === 'open' && <span className="auth-status-time"> · {Math.max(0, Math.round((now - startedAt) / 1000))}초</span>}
          </p>
        )}
        {error && <p className="auth-note update-error" role="alert">{error}</p>}
        {phase === 'done' && <p className="auth-note" role="status">로그인됐습니다.</p>}
        {phase === 'open' && (
          <form className="auth-term-row" onSubmit={(e) => { e.preventDefault(); void send({ text: code }); }}>
            <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="코드 붙여넣기" aria-label="로그인 코드" data-testid="auth-code" />
            <button type="submit" className="btn primary" disabled={sending || !code.trim()}>보내기</button>
            <button type="button" className="btn ghost" disabled={sending} onClick={() => void send({ enter: true })}>Enter</button>
            {agy && <>
              <button type="button" className="btn ghost" disabled={sending} aria-label="위" onClick={() => void send({ key: 'up' })}>↑</button>
              <button type="button" className="btn ghost" disabled={sending} aria-label="아래" onClick={() => void send({ key: 'down' })}>↓</button>
            </>}
          </form>
        )}
        {phase !== 'open' && phase !== 'starting' && <button type="button" className="btn" onClick={onClose}>닫기</button>}
      </div>
    </Sheet>
  );
}
