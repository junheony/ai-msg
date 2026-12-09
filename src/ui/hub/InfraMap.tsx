import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { InfraView } from '../../shared/infra-health';
import { MOVING_SAY, buildInfraMap, runWord, stamp, type FlowLive, type FlowMotion, type InfraMapModel, type Lamp, type LoadBar, type Meter, type NodeLive, type NodeShape, type VercelDef } from './infra-map-model';
import { relTime } from './time';
import './infra-map.css';

/*
 * 개요 맨 위 「인프라 구조도」 — a system diagram where the lines lead: thick buses between three columns (the home's edge ·
 * the home's equipment · Seoul AWS), each line labelled with what it carries, packets moving only on lines that carry data
 * now. The machines are small and drawn by kind (a server, a laptop, a NAS, a drive shelf, a bucket); the Linux server is
 * the one big face. Healthy stays plain ink; only trouble gets colour. A click opens what the machine runs and where its
 * numbers come from, with a way down to the detail cards (InfraStrip, folded at the bottom as 인프라 자세히).
 */

const HM = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });

export function InfraMap({ view, now, onRetry, attemptAt, problem, readFailed = false }: { view: InfraView | null | undefined; now: number; onOpenCards?: (target: string | null) => void; problem?: string | null; onRetry?: () => void; attemptAt?: number | null; readFailed?: boolean }) {
  const model = useMemo(() => buildInfraMap(view, now), [view, now]);
  const [sel, setSel] = useState<string | null>(null);
  const pick = (id: string) => setSel((s) => (s === id ? null : id));
  const node = (id: string) => model.nodes.find((n) => n.def.id === id)!;
  const root = useRef<HTMLElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const motion = useMotion(root);
  const box = useRef<HTMLDivElement>(null);
  const lines = useWires(box, model, sel);
  const phone = usePhoneMap();
  const [sheet, setSheet] = useState(false);
  // 5th review P0-1: no transform scaling. Desktop (≥761) draws a real 3-column reduced map; the phone sheet keeps the full board.
  const compact = false; // owner 2026-12-08: the v5c three-card map, not the reduced chips
  const detail = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (sel && (phone || sheet)) detail.current?.scrollIntoView?.({ block: 'nearest', behavior: motion ? 'smooth' : 'auto' }); }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSheet(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheet]);

  const selNode = sel && !sel.startsWith('vercel:') ? node(sel) : null;
  const selVercel = sel?.startsWith('vercel:') ? model.vercel.find((v) => `vercel:${v.id}` === sel) ?? null : null;
  const linked = new Set(model.flows.flatMap((f) => [f.def.from, f.def.to]));
  const chips = warnChips(model);

  const openFromMap = (id: string) => {
    pick(id);
  };
  const P = { sel, onPick: openFromMap, now };

  const wires = (
        <svg className="im-wires" aria-hidden="true" width={lines.w} height={lines.h}>
          {lines.paths.map((p) => (
            <g key={p.id} data-flow={p.id} data-kind={p.kind} data-motion={p.motion} data-on={p.on ? '1' : '0'} data-moving={p.moving ? '1' : '0'}>
              <path className="im-wh" d={p.d} />
              <path className="im-wt" d={p.d} />
              {(p.motion === 'live' || p.motion === 'run') && <path className="im-wf" d={p.d} />}
              {!p.nodots && <circle className="im-ws" cx={p.start[0]} cy={p.start[1]} r={3.5} />}
              {!p.nodots && <circle className="im-wp" cx={p.end[0]} cy={p.end[1]} r={3} />}
              {p.title && <title>{p.title}</title>}
            </g>
          ))}
          {lines.paths.map((p) => p.label && (
            <g key={`${p.id}-l`} className="im-wl" data-flow={p.id} data-motion={p.motion} data-kind={p.kind} data-on={p.on ? '1' : '0'} data-moving={p.moving ? '1' : '0'}>
              <foreignObject
                x={p.label.anchor === 'end' ? p.label.x - 220 : p.label.anchor === 'middle' ? p.label.x - 110 : p.label.x}
                y={p.label.y - 12}
                width={220}
                height={24}
                overflow="visible"
              >
                <div className="im-wl-box" data-anchor={p.label.anchor}>
                  <span className="im-wl-pill">{p.label.text}</span>
                </div>
              </foreignObject>
            </g>
          ))}
        </svg>
  );

  const fullCols = (
    <>
        <h3 className="im-zh im-zh-home">집</h3>
        <h3 className="im-zh im-zh-aws">서울 AWS</h3>
        <div className="im-col im-col-l">
          <div className="im-web" aria-label="Vercel">
            <h4 className="im-sh">Vercel</h4>
            <ul className="im-vl">
              {model.vercel.map((v) => <VercelRow key={v.id} v={v} sel={sel} onPick={pick} />)}
            </ul>
          </div>
        </div>
        <div className="im-lane im-lane-l" aria-hidden="true" />
        <div className="im-col im-col-c">
          <div className="im-compute-row" aria-label="집 계산 장비">
            <Compute n={node('macbook')} {...P} />
            <Compute n={node('linux')} {...P} />
            <Compute n={node('macmini')} {...P} />
          </div>
          <div className="im-storage-row">
            <NasPlate n={node('nas')} {...P} />
            <Shelf n={node('hdd')} {...P} />
          </div>
        </div>
        <div className="im-lane im-lane-r" aria-hidden="true" />
        <div className="im-col im-col-r">
          <Node n={node('quanthub')} {...P} tag="병행" />
          <Node n={node('ttari')} {...P} tag="병행" />
          <Node n={node('obcollector')} {...P} />
          <Node n={node('s3')} {...P} />
          <div className="im-quiet-set" aria-label="흐름 없는 서버">
            {['obxcollector', 'han', 'bswife'].map((id) => <Node key={id} n={node(id)} {...P} quiet={!linked.has(id)} />)}
            <Rack n={node('watch')} {...P} />
          </div>
        </div>
          </>
  );

  const board = (
    <div className={`im-board${compact ? ' im-board-c' : ''}`} ref={box} data-sel={sel ?? ''} data-compact={compact ? '1' : '0'}>
      {wires}
      {compact ? <CompactCols model={model} node={node} linked={linked} P={P} sel={sel} onPickVercel={pick} /> : fullCols}
    </div>
  );

  const diagram = (
    <div className="im-stage" ref={top} data-testid="im-top">
      <Head model={model} now={now} problem={problem ?? null} onRetry={onRetry} attemptAt={attemptAt ?? null} readFailed={readFailed} onPick={(id) => openFromMap(id.startsWith('flow:') ? 'hdd' : id)} />
      {board}
    </div>
  );

  const extras = (
    <>
      <div ref={detail} className="im-dwrap">
        {selNode && <Detail n={selNode} model={model} now={now} onClose={() => setSel(null)} />}
        {selVercel && <VercelDetail v={selVercel} onClose={() => setSel(null)} />}
      </div>
    </>
  );

  const extrasView = phone && !sheet ? null : extras;

  if (phone && !sheet) {
    return (
      <section className="im im-sum" ref={root} data-testid="infra-map" data-read={model.read} data-motion={motion ? 'on' : 'off'} data-compact="1" aria-label="인프라 구조도">
        <h2 className="im-h">인프라 구조도</h2>
        {chips.length > 0 && (
          <ul className="im-sum-chips" aria-label="주의 장비">
            {chips.map((c) => (
              <li key={c.id}><button type="button" className="im-sum-chip" data-tone={c.tone} onClick={() => { setSheet(true); openFromMap(c.id.startsWith('flow:') ? 'hdd' : c.id); }}>{c.name}</button></li>
            ))}
          </ul>
        )}
        <button type="button" className="im-open-map" data-testid="im-open-map" onClick={() => setSheet(true)}>지도 열기</button>
        {extrasView}
      </section>
    );
  }

  return (
    <section className={`im${sheet ? ' im-in-sheet' : ''}`} ref={root} data-testid="infra-map" data-read={model.read} data-motion={motion ? 'on' : 'off'} aria-label="인프라 구조도">
      {sheet && createPortal(
        <div className="im-sheet" role="dialog" aria-modal="true" aria-label="인프라 구조도" data-testid="im-sheet">
          <button type="button" className="im-sheet-back" aria-label="지도 닫기" onClick={() => setSheet(false)} />
          <div className="im-sheet-panel">
            <div className="im-sheet-bar"><h2 className="im-h">인프라 구조도</h2><button type="button" className="im-sheet-x" onClick={() => setSheet(false)}>닫기</button></div>
            <div className="im-sheet-body">
              {diagram}
              {extras}
            </div>
          </div>
        </div>,
        document.body,
      )}
      {!sheet && diagram}
      {!sheet && extrasView}
    </section>
  );
}

/* ───────── 5th review P0-1: the desktop reduced-column map (no transform) ─────────
   Three columns 집 / 리눅스 / 서울 AWS fill the width with a lane between each pair for the buses. Only the Linux server and
   the devices in trouble are drawn as cards; every other device is a name chip in one row under its column. */

type PlatePP = { sel: string | null; onPick: (id: string) => void; now: number };

const isTrouble = (lamp: Lamp) => lamp === 'warn' || lamp === 'bad';

/** A device that is not expanded: its silhouette, name and lamp, as one chip. Keeps data-node so the buses still find it. */
function NodeChip({ n, sel, onPick }: { n: NodeLive; sel: string | null; onPick: (id: string) => void }) {
  return (
    <li>
      <button className="im-chip" {...plateProps(n, sel, onPick)}>
        <Glyph shape={n.def.shape} lamp={n.lamp} size={22} />
        <span className="im-chip-n">{n.def.name}</span>
        {isTrouble(n.lamp) && n.word && <span className="im-w" data-lamp={n.lamp}>{n.word}</span>}
        {n.lamp === 'none' && !n.rack?.length && <span className="sr-only">측정 안 됨</span>}
        {n.llm && n.llm.length > 0 && (
          <span className="im-mrows sr-only">
            {n.llm.map((r) => (
              <span key={r.name} className="im-mrow" data-lamp={r.lamp} data-busy={r.busy ? '1' : '0'}>
                <span className="im-mn">{r.name}</span>
                {r.up ? (
                  <span className="im-mv num">
                    <span className="im-slot" data-busy={r.busy ? '1' : '0'}>{slotText(r)}{r.busy ? ' 생성 중' : ''}</span>
                    {r.busy && r.nowPerS !== null ? <> · <b>{perS(r.nowPerS)}</b>/초</> : r.avgPerS !== null ? <> · 평균 <b>{perS(r.avgPerS)}</b>/초</> : null}
                  </span>
                ) : <span className="im-mv" data-lamp="bad">응답 없음</span>}
              </span>
            ))}
          </span>
        )}
        {n.rack && n.rack.length > 0 && (
          <span className="im-slots sr-only">
            {n.rack.map((r) => {
              const name = rackSlotName(r);
              return (
                <span key={r.id} data-lamp={r.lamp} data-testid={`im-slot-${r.id}`} title={name}>
                  <Lampd lamp={r.lamp} />
                  {name}
                </span>
              );
            })}
          </span>
        )}
      </button>
    </li>
  );
}

function VercelChip({ v, sel, onPick }: { v: VercelDef; sel: string | null; onPick: (id: string) => void }) {
  const id = `vercel:${v.id}`;
  return (
    <li>
      <button type="button" className="im-chip" data-node={id} data-dep={v.dep} data-broken={v.broken ? '1' : '0'} aria-pressed={sel === id} onClick={() => onPick(id)} data-testid={`im-node-${id}`} title={v.what}>
        <Glyph shape="web" lamp={v.broken ? 'warn' : 'none'} size={22} />
        <span className="im-chip-n">{v.name}</span>
        {v.broken && <span className="im-w" data-lamp="warn">끊김?</span>}
      </button>
    </li>
  );
}

/** Vercel as one chip: the site names inside it each carry data-node, so a bus to one site still ends on that name. */
function VercelGroup({ model, sel, onPick }: { model: InfraMapModel; sel: string | null; onPick: (id: string) => void }) {
  const broken = model.vercel.filter((v) => v.broken).length;
  return (
    <li className="im-vgroup" aria-label="Vercel">
      <h4 className="im-vgroup-h"><Glyph shape="web" lamp={broken ? 'warn' : 'none'} size={22} />Vercel <span className="num">{model.vercel.length}</span>개{broken > 0 && <span className="im-w" data-lamp="warn">끊김? {broken}</span>}</h4>
      <span className="im-vgroup-l">
        {model.vercel.map((v) => {
          const id = `vercel:${v.id}`;
          return (
            <button key={v.id} type="button" className="im-vsite" data-node={id} data-dep={v.dep} data-broken={v.broken ? '1' : '0'} aria-pressed={sel === id} onClick={() => onPick(id)} data-testid={`im-node-${id}`} title={v.what}>
              <span className="im-vn" title={v.name}>{v.name}</span>
              {v.broken && <span className="sr-only"><span className="im-vd">끊김?</span></span>}
            </button>
          );
        })}
      </span>
    </li>
  );
}

function CompactCols({ model, node, linked, P, sel, onPickVercel }: {
  model: InfraMapModel; node: (id: string) => NodeLive; linked: Set<string>; P: PlatePP; sel: string | null; onPickVercel: (id: string) => void;
}) {
  // the conclusion's own devices count as warnings too (a failing backup names 백업 HDD through its flow)
  const named = new Set<string>([model.head.leadId ?? '', ...model.head.rest.map((r) => r.id)].map((id) => (id.startsWith('flow:') ? 'hdd' : id)));
  const big = (id: string) => id === 'linux' || id === 'watch' || isTrouble(node(id).lamp) || named.has(id);
  const home = ['macbook', 'macmini'];
  const mid = ['linux', 'hdd', 'nas'];
  const aws = ['quanthub', 'ttari', 'obcollector', 's3', 'obxcollector', 'han', 'bswife', 'watch'];
  const card = (id: string) => {
    if (id === 'linux' || id === 'macbook' || id === 'macmini') return <Compute key={id} n={node(id)} {...P} />;
    if (id === 'hdd') return <Shelf key={id} n={node(id)} {...P} />;
    if (id === 'nas') return <NasPlate key={id} n={node(id)} {...P} />;
    if (id === 'watch') return <Rack key={id} n={node(id)} {...P} />;
    const tag = id === 'quanthub' || id === 'ttari' ? '병행' : undefined;
    return <Node key={id} n={node(id)} {...P} tag={tag} quiet={!linked.has(id)} />;
  };
  const chips = (ids: string[], vercel = false) => {
    const rest = ids.filter((id) => !big(id));
    if (!rest.length && !vercel) return null;
    return (
      <ul className="im-chips" aria-label="접은 장비">
        {rest.map((id) => <NodeChip key={id} n={node(id)} sel={sel} onPick={P.onPick} />)}
        {vercel && <VercelGroup model={model} sel={sel} onPick={onPickVercel} />}
      </ul>
    );
  };
  return (
    <>
      <h3 className="im-zh im-zh-home">집</h3>
      <h3 className="im-zh im-zh-linux">리눅스</h3>
      <h3 className="im-zh im-zh-aws">서울 AWS</h3>
      <div className="im-col im-col-l">
        {home.filter(big).map(card)}
        {chips(home, true)}
      </div>
      <div className="im-lane im-lane-l" aria-hidden="true" />
      <div className="im-col im-col-c">
        {mid.filter((id) => id !== 'hdd' && big(id)).map(card)}
      </div>
      <div className="im-lane im-lane-r" aria-hidden="true" />
      <div className="im-col im-col-r">
        {aws.filter(big).map(card)}
        {chips(aws)}
      </div>
      {mid.includes('hdd') && big('hdd') && (
        <div className="im-bottom">
          {chips(['nas'])}
          <Shelf n={node('hdd')} {...P} />
        </div>
      )}
    </>
  );
}

const PHONE_MAP_Q = '(max-width: 760px)';

function mq(q: string): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(q) : null;
}

function usePhoneMap(): boolean {
  const [on, setOn] = useState(() => !!mq(PHONE_MAP_Q)?.matches);
  useEffect(() => {
    const m = mq(PHONE_MAP_Q);
    if (!m?.addEventListener) return;
    const f = () => setOn(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return on;
}

function warnChips(model: InfraMapModel): { id: string; name: string; tone: string }[] {
  const out: { id: string; name: string; tone: string }[] = [];
  const { head } = model;
  if (head.leadId && (head.tone === 'warn' || head.tone === 'bad')) {
    const n = model.nodes.find((x) => x.def.id === head.leadId);
    out.push({ id: head.leadId, name: n?.def.name ?? head.lead, tone: head.tone });
  }
  for (const r of head.rest) {
    if (out.length >= 3) break;
    if (out.some((c) => c.id === r.id)) continue;
    out.push({ id: r.id, name: r.name, tone: r.tone });
  }
  return out.slice(0, 3);
}


export function useMotion(ref: RefObject<HTMLElement | null>): boolean {
  const query = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null);
  const [reduce, setReduce] = useState(() => query()?.matches ?? false);
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    const q = query();
    if (!q) return;
    const on = () => setReduce(q.matches);
    q.addEventListener?.('change', on);
    return () => q.removeEventListener?.('change', on);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setSeen(!!e?.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return !reduce && seen;
}

/* ───────── the one sentence ───────── */

/** owner 2026-12-08: the head is the title, the troubled machines as name + one word, and the read time. No legend, no sentences. */
function Head({ model, now, problem, onPick, onRetry, attemptAt, readFailed = false }: { model: InfraMapModel; now: number; problem: string | null; onPick: (id: string) => void; onRetry: (() => void) | undefined; attemptAt: number | null; readFailed?: boolean }) {
  const { head } = model;
  const fresh = model.read === 'ok' && !!model.liveAt && !model.stale;
  const named = [...(head.leadId && (head.tone === 'bad' || head.tone === 'warn') ? [{ id: head.leadId, tone: head.tone }] : []), ...head.rest.map((r) => ({ id: r.id, tone: r.tone }))];
  const nameOfId = (id: string) => {
    const nid = id.startsWith('flow:') ? 'hdd' : id;
    const n = model.nodes.find((x) => x.def.id === nid);
    return { name: n?.def.name ?? nid, word: n && n.lamp !== 'ok' ? n.word : null };
  };
  const seen = new Set<string>();
  return (
    <header className="im-head">
      <div className="im-say" data-tone={head.tone} role="status">
        <h2 className="im-h">인프라</h2>
        {(named.length > 0 || problem) && (
          <ul className="im-hot" aria-label="주의">
            {problem && <li><span className="im-prob" data-testid="im-problem"><i className="im-dot" data-lamp="bad" aria-hidden="true" />{problem}</span></li>}
            {named.map((r) => {
              const { name, word } = nameOfId(r.id);
              if (seen.has(name)) return null;
              seen.add(name);
              return <li key={r.id}><button type="button" data-tone={r.tone} onClick={() => onPick(r.id)}><i className="im-dot" data-lamp={r.tone === 'bad' ? 'bad' : 'warn'} aria-hidden="true" />{name}{word && <b>{word}</b>}</button></li>;
            })}
          </ul>
        )}
        {model.read === 'error' ? (
          <p className="im-chipline" data-tone="warn" data-testid="im-unread" role="status">
            <span>실측 못 읽음 · <time className="num" dateTime={new Date(attemptAt ?? now).toISOString()}>{HM.format(attemptAt ?? now)}</time></span>
            {onRetry && <button type="button" className="im-retry" onClick={onRetry}>다시 읽기</button>}
          </p>
        ) : (
          <p className="im-when" data-testid="im-when" data-fresh={fresh ? '1' : '0'} data-stale={model.stale ? '1' : '0'}>
            <i className="im-beat" aria-hidden="true" />
            <span>
              {model.read === 'loading' && '읽는 중'}
              {model.read === 'ok' && (model.liveAt ? <>실측 <time className="num" dateTime={model.liveAt}>{stamp(model.liveAt)}</time>{(model.stale || readFailed) && <> · {readFailed ? '새로 못 읽음 · 지난 값 ' : '멈춤 '}{relTime(model.liveAt, now)}</>}</> : '기록 없음')}
            </span>
          </p>
        )}
      </div>
    </header>
  );
}

/* ───────── the machines: one silhouette per kind ───────── */

function Lampd({ lamp }: { lamp: Lamp }) { return <i className="im-dot" data-lamp={lamp} aria-hidden="true" />; }

/** Line drawings of the boxes themselves (40×28), the LED lit by the machine's lamp. Nothing here is decoration: the
 * shape says what kind of machine it is, the LED how it is. */
const GLYPH: Record<NodeShape, { body: ReactElement; led: [number, number] }> = {
  core: { body: <><rect x="2" y="4" width="36" height="20" rx="2" /><path d="M2 14H38M6 8V11M9 8V11M12 8V11M6 18V21M9 18V21M12 18V21" /></>, led: [33, 9] },
  laptop: { body: <><rect x="8" y="3" width="24" height="16" rx="2" /><path d="M3 23H37L35 26H5Z" /></>, led: [20, 11] },
  mini: { body: <><rect x="6" y="11" width="28" height="12" rx="4" /><path d="M10 26H30" /></>, led: [11, 17] },
  nas: { body: <><rect x="7" y="2" width="26" height="24" rx="2" /><path d="M12 7V21M17 7V21M22 7V21M27 7V21" /></>, led: [30, 5] },
  ai: { body: <><rect x="5" y="5" width="30" height="20" rx="4" /><circle cx="20" cy="15" r="5.5" /><path d="M20 9.5V20.5M14.5 15H25.5" /></>, led: [9, 9] },
  shelf: { body: <><rect x="2" y="6" width="36" height="16" rx="2" /><path d="M8 9V19M14 9V19M20 9V19M26 9V19M32 9V19" /></>, led: [35, 9] },
  vm: { body: <><rect x="2" y="9" width="36" height="11" rx="2" /><path d="M6 12.5V16.5M9 12.5V16.5M12 12.5V16.5M2 25H38" /></>, led: [33, 14.5] },
  bucket: { body: <><ellipse cx="20" cy="6" rx="13" ry="3.5" /><path d="M7 6L9.5 23C9.8 25 14 26.5 20 26.5C26 26.5 30.2 25 30.5 23L33 6" /><path d="M8.4 14C10 15.6 14.5 16.5 20 16.5C25.5 16.5 30 15.6 31.6 14" /></>, led: [20, 21.5] },
  rack: { body: <><rect x="4" y="2" width="32" height="24" rx="2" /><path d="M4 8.5H36M4 13H36M4 17.5H36M4 22H36" /></>, led: [31, 5.2] },
  web: { body: <><rect x="3" y="4" width="34" height="21" rx="2" /><path d="M3 9.5H37" /></>, led: [7, 6.8] },
};
export function Glyph({ shape, lamp, size = 40 }: { shape: NodeShape; lamp: Lamp; size?: number }) {
  const g = GLYPH[shape];
  return (
    <svg className="im-g" data-shape={shape} viewBox="0 0 40 28" width={size} height={(size * 28) / 40} aria-hidden="true">
      <g className="im-gb">{g.body}</g>
      <circle className="im-led" data-lamp={lamp} cx={g.led[0]} cy={g.led[1]} r={2.2} />
    </svg>
  );
}

interface PlateP { n: NodeLive; sel: string | null; onPick: (id: string) => void; now: number }
function plateProps(n: NodeLive, sel: string | null, onPick: (id: string) => void) {
  return {
    type: 'button' as const, 'data-node': n.def.id, 'data-lamp': n.lamp, 'data-shape': n.def.shape, 'aria-pressed': sel === n.def.id,
    'data-testid': `im-node-${n.def.id}`, onClick: () => onPick(n.def.id), title: n.def.role,
  };
}

/** The name line: name, an optional tag, and on the right the state word (only when it is not plain 정상) and the age. */
function Top({ n, now, tag }: { n: NodeLive; now: number; tag?: string }) {
  return (
    <span className="im-top">
      <span className="im-pn">{n.def.name}</span>
      {tag && <em className="im-new">{tag}</em>}
      <span className="im-age">
        {n.lamp !== 'ok' && n.word && <span className="im-w" data-lamp={n.lamp}>{n.word}</span>}
        {n.at && <time className="num" dateTime={n.at}>{relTime(n.at, now)}</time>}
      </span>
    </span>
  );
}

/** A segment meter: twenty cells, lit up to the value. Lit cells are ink; the trouble is amber or red. */
function SegMeter({ m, lamp }: { m: Meter; lamp: Lamp }) {
  const lit = Math.round(m.pct / 5) * 5;
  return (
    <span className="im-meter" data-hot={m.hot ? (lamp === 'bad' ? '2' : '1') : '0'}>
      <span className="im-mk">{m.k}</span>
      <span className="im-seg" aria-hidden="true"><i style={{ width: `${lit}%` }} /></span>
      <b className="num">{m.v}</b>
    </span>
  );
}
function Meters({ ms, lamp }: { ms: Meter[]; lamp: Lamp }) {
  return ms.length ? <span className="im-meters">{ms.map((m) => <SegMeter key={m.k} m={m} lamp={lamp} />)}</span> : null;
}

/** One quiet line of live figures; a figure in trouble becomes a meter instead. */
function Vital({ n }: { n: NodeLive }) {
  const hot = n.meters.filter((m) => m.hot);
  if (hot.length) return <Meters ms={hot} lamp={n.lamp} />;
  const cpu = n.meters.find((m) => m.k === 'CPU');
  const mem = n.meters.find((m) => m.k === '메모리' || m.k === '메모리 남음');
  if (!cpu && !mem) return null;
  return <span className="im-vit num">{cpu && <>CPU <b>{cpu.v}</b></>}{cpu && mem && ' · '}{mem && <>메모리 <b>{mem.v.replace(' 남음', '')}</b> 남음</>}</span>;
}

/** A machine on the edge of the map: its silhouette facing the lines, the name, one line of what matters. */
function Node({ n, sel, onPick, now, tag, quiet }: PlateP & { tag?: string; quiet?: boolean }) {
  return (
    <button className="im-node" {...plateProps(n, sel, onPick)} data-quiet={quiet ? '1' : '0'}>
      <Glyph shape={n.def.shape} lamp={n.lamp} size={quiet ? 32 : 40} />
      <span className="im-nb">
        <Top n={n} now={now} tag={tag} />
        <Vital n={n} />
      </span>
    </button>
  );
}

/** The load gauge, scaled to the machine's cores: each frame is all the cores busy; the bar runs on through as many frames
 * as the queued work fills. The Linux server's runs well past its first frame. */
function Load({ l, lamp }: { l: LoadBar; lamp: Lamp }) {
  const x = l.load / l.cores;
  const span = Math.min(8, Math.max(2, Math.ceil(x)));
  const frame = 100 / span;
  const bar = Math.min(100, (x / span) * 100);
  const over = x > 1;
  return (
    <span className="im-load" data-over={over ? (lamp === 'bad' ? '2' : '1') : '0'}>
      <span className="im-lx">
        <b className="num">{x.toFixed(1)}<small>배</small></b>
        <span className="im-ll num">코어 {l.cores} · 일 {fmt(l.load)}</span>
      </span>
      <span className="im-lt" aria-hidden="true">
        <i className="im-lb" style={{ width: `${bar}%` }} />
        {Array.from({ length: span }, (_, i) => <i key={i} className="im-lk" style={{ left: `${frame * (i + 1)}%` }} data-first={i === 0 ? '1' : '0'} />)}
      </span>
    </span>
  );
}
const fmt = (n: number) => (n >= 10 ? String(Math.round(n)) : n.toFixed(1));

/** The home's equipment (Linux, the HDD shelf, NAS, EVO): a front panel with its silhouette in the corner. */
function Face({ n, now, children, className, tag }: PlateP & { children: ReactNode; className?: string; tag?: string }) {
  return (
    <>
      <span className="im-fh">
        <Glyph shape={n.def.shape} lamp={n.lamp} size={className === 'im-linux' || className === 'im-compute' ? 44 : 36} />
        <Top n={n} now={now} tag={tag} />
      </span>
      {children}
    </>
  );
}

/** A first-class home computer — Linux, the MacBook and the Mac mini share this plate. */
function Compute(p: PlateP) {
  const { n, sel, onPick } = p;
  const bots = [...new Map(n.def.runs.map((r) => [r.bot, r])).values()];
  const home = n.def.id === 'linux' ? 'im-linux' : n.def.id === 'macbook' ? 'im-macbook' : 'im-macmini';
  return (
    <button className={`im-plate im-compute ${home}`} {...plateProps(n, sel, onPick)}>
      <Face {...p} className="im-compute">
        {n.load ? <Load l={n.load} lamp={n.lamp} /> : null}
        <Meters ms={n.meters} lamp={n.lamp} />
        <span className="im-runs">
          {bots.map((r) => <span key={r.bot}>{r.bot}{r.paper && <em className="im-paper">PAPER</em>}</span>)}
        </span>
      </Face>
    </button>
  );
}

/** The backup HDDs as a row of drive sleds, filled to how full each one is; the lamp on top is the disk, the word under it its backup. */

function Shelf(p: PlateP) {
  const { n, sel, onPick } = p;
  const shelf = n.shelf ?? [];
  return (
    <button className="im-plate im-shelf" {...plateProps(n, sel, onPick)}>
      <Face {...p}>
        <span className="im-tubes">
          {shelf.map((k) => (
            <span key={k.mount} className="im-tube" data-node={`disk:${k.mount}`} data-lamp={k.lamp} data-moving={k.jobs.some((j) => j.def.movingTo) ? '1' : '0'}>
              <span className="im-tg" aria-hidden="true"><i style={{ height: `${k.usedPct === null ? 0 : Math.max(2, Math.min(100, k.usedPct))}%` }} /><Lampd lamp={k.lamp} /></span>
              <span className="im-tl">{k.label}</span>
              <b className="num">{k.usedPct === null ? '—' : `${Math.round(k.usedPct)}%`}</b>
            </span>
          ))}
        </span>
      </Face>
    </button>
  );
}

const perS = (n: number) => `${n >= 100 ? Math.round(n) : n.toFixed(1)}`;
/** 「슬롯 1/2」: how many of the model server's request slots are generating right now, in words. */
export const slotText = (r: { busy: number | null; slots: number | null }) => `슬롯 ${r.busy ?? 0}/${r.slots ?? '?'}`;
/** NAS: one line per mounted share with a thin fill bar; nothing mounted = 연결이 아직 없음. */
function NasPlate(p: PlateP) {
  const { n, sel, onPick } = p;
  return (
    <button className="im-plate im-box im-nasp" {...plateProps(n, sel, onPick)}>
      <Face {...p}>
        {n.nas && n.nas.length > 0 ? (
          <span className="im-mrows">
            {n.nas.map((r) => (
              <span key={r.name} className="im-mrow" data-lamp={r.lamp}>
                <span className="im-mn">{r.label}</span>
                {r.usedPct !== null ? <>
                  <span className="im-mbar" aria-hidden="true"><i style={{ width: `${Math.max(1, Math.min(100, r.usedPct))}%` }} /></span>
                  <span className="im-mv num"><b>{Math.round(r.usedPct)}%</b>{r.availGb !== null && ` · 남은 ${gbs(r.availGb)}`}</span>
                </> : <span className="im-mv" data-lamp="warn">{r.say}</span>}
              </span>
            ))}
          </span>
        ) : null}
      </Face>
    </button>
  );
}
const gbs = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}TB` : `${Math.round(n)}GB`);

const RACK_SLOT_KO: Record<string, string> = { upbit: '업비트', bithumb1: '빗썸1', bithumb2: '빗썸2', will: 'WILL', bs3: '범수동생계정3' };
function rackSlotName(r: { id: string; name: string }): string {
  const short = r.name.replace(/^빗썸 감시 /, '').replace(/ 감시$/, '');
  const ko = RACK_SLOT_KO[r.id];
  if (/^[a-z0-9_-]+$/i.test(short) && ko) return ko;
  return short || ko || r.id;
}

/** The five account-watch boxes: one 1U strip, a lamp each. */
function Rack({ n, sel, onPick, now }: PlateP) {
  return (
    <button className="im-node im-rack" {...plateProps(n, sel, onPick)} data-quiet="1">
      <Glyph shape="rack" lamp={n.lamp} size={32} />
      <span className="im-nb">
        <Top n={n} now={now} />
        <span className="im-slots">
          {(n.rack ?? []).map((r) => {
            const name = rackSlotName(r);
            return (
              <span key={r.id} data-lamp={r.lamp} data-testid={`im-slot-${r.id}`} title={name} data-data={r.data ? '1' : undefined}>
                <Lampd lamp={r.lamp} />
                {r.data || r.id === 'upbit' ? <>{name.replace(/ 수신$/, '')} <b className="im-dw" data-lamp={r.lamp}>{r.data ? (r.data.live ? '수신 중' : '끊김') : '—'}</b></> : name}
              </span>
            );
          })}
        </span>
      </span>
    </button>
  );
}

function VercelRow({ v, sel, onPick }: { v: VercelDef; sel: string | null; onPick: (id: string) => void }) {
  const id = `vercel:${v.id}`;
  return (
    <li>
      <button type="button" className="im-vr" data-node={id} data-dep={v.dep} data-broken={v.broken ? '1' : '0'} aria-pressed={sel === id} onClick={() => onPick(id)} data-testid={`im-node-${id}`}>
        <span className="im-vn" title={v.name}>{v.name}</span>
        <span className="im-vd">{v.dep === 'linux' ? (v.broken ? '끊김?' : '리눅스') : v.dep === 'aws' ? 'AWS DB' : v.dep === 'unknown' ? '미확인' : '독립'}</span>
      </button>
    </li>
  );
}

/** On a phone the lines are not drawn: the moving and the troubled ones, then the plans, as a short list with their own
 * line sample and the words the map writes on the line. */
/* ───────── the opened machine ───────── */



/** 「오늘 04:00」 · 「내일 03:23」 · 「12/13 01:00」 — short enough for a table cell (Seoul time). */
const KST_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
const KST_T = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
export function when(iso: string | null, now: number): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  const day = (ms: number) => Date.parse(`${KST_DAY.format(new Date(ms))}T00:00:00Z`);
  const d = Math.round((day(t) - day(now)) / 86_400_000);
  const hm = KST_T.format(new Date(t));
  if (d === 0) return `오늘 ${hm}`;
  if (d === -1) return `어제 ${hm}`;
  if (d === 1) return `내일 ${hm}`;
  const [, m, dd] = KST_DAY.format(new Date(t)).split('-');
  return `${Number(m)}/${Number(dd)} ${hm}`;
}

function DHead({ n, onClose }: { n: NodeLive; onClose: () => void }) {
  return (
    <div className="im-dh">
      <h3><Lampd lamp={n.lamp} />{n.def.name}{n.lamp !== 'ok' && n.word && <span className="im-w" data-lamp={n.lamp}>{n.word}</span>}</h3>
      <button type="button" className="im-x" onClick={onClose} aria-label="닫기">닫기</button>
    </div>
  );
}

/** owner 2026-12-08: the opened machine shows key numbers only — no sentences, no sources, no second copy of the map */
function Detail(p: { n: NodeLive; model: InfraMapModel; now: number; onClose: () => void }) {
  const { n } = p;
  const body = n.def.id === 'hdd' ? <HddBody {...p} /> : n.def.live.kind === 'llm' ? <LlmBody {...p} /> : n.def.live.kind === 'nas' ? <NasBody {...p} /> : <DeviceBody {...p} />;
  return (
    <div className="im-detail" data-testid="im-detail" data-lamp={n.lamp} role="region" aria-label={`${n.def.name} 자세히`}>
      <DHead n={n} onClose={p.onClose} />
      {body}
    </div>
  );
}

const pctCell = (v: number | null) => (v === null ? '—' : <span className="im-use"><span className="im-mbar" aria-hidden="true"><i style={{ width: `${Math.max(1, Math.min(100, v))}%` }} /></span><b className="num">{Math.round(v)}%</b></span>);

function DeviceBody({ n, now }: { n: NodeLive; model: InfraMapModel; now: number }) {
  return (
    <div className="im-dnums">
      {n.load && <Load l={n.load} lamp={n.lamp} />}
      {n.figures.length > 0 && <dl className="im-dl">{n.figures.map((f) => <div key={f.k} data-hot={f.hot ? '1' : '0'}><dt>{f.k}</dt><dd className="num">{f.v}</dd></div>)}</dl>}
      {n.rack && <dl className="im-dl">{n.rack.map((r) => <div key={r.id}><dt><Lampd lamp={r.lamp} />{rackSlotName(r)}</dt><dd className="num">{r.data ? `${r.data.live ? '수신 중' : '끊김'} · ${when(r.data.lastAt, now)}` : r.cpuPct === null ? '—' : `CPU ${Math.round(r.cpuPct)}%`}</dd></div>)}</dl>}
      {!n.load && !n.figures.length && !n.rack && <p className="im-src" data-none="1">—</p>}
    </div>
  );
}

function HddBody({ n, model, now }: { n: NodeLive; model: InfraMapModel; now: number }) {
  const jobs = model.flows.filter((f) => f.def.kind === 'backup' && f.run);
  return (
    <div className="im-hdd">
      <table className="im-t" data-testid="im-disks">
        <thead><tr><th>디스크</th><th>사용</th><th className="r">남음</th></tr></thead>
        <tbody>
          {(n.shelf ?? []).map((k) => (
            <tr key={k.mount} data-lamp={k.lamp}>
              <td className="im-tn"><Lampd lamp={k.lamp} />{k.label}</td>
              <td>{pctCell(k.usedPct)}</td>
              <td className="r num">{k.availGb === null ? '—' : gbs(k.availGb)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(n.shelf ?? []).some((k) => k.jobSay || (k.disk && k.disk !== 'ok' && k.say)) && (
        <ul className="im-hdd-say" data-testid="im-hdd-say">
          {(n.shelf ?? []).filter((k) => k.jobSay || (k.disk && k.disk !== 'ok' && k.say)).map((k) => (
            <li key={k.mount} data-tone={k.jobTone ?? (k.lamp === 'bad' ? 'bad' : 'warn')}>{k.jobSay ?? k.say}</li>
          ))}
        </ul>
      )}
      {jobs.length > 0 && (
        <table className="im-t" data-testid="im-jobs">
          <thead><tr><th>백업</th><th>마지막</th><th>결과</th></tr></thead>
          <tbody>
            {jobs.map((f) => (
              <tr key={f.def.id} data-lamp={f.lamp}>
                <td className="im-tn"><Lampd lamp={f.lamp} />{f.def.name}</td>
                <td className="num">{when(f.run!.last, now)}</td>
                <td className="im-st" data-lamp={f.lamp}>{runWord(f.run!)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function LlmBody({ n }: { n: NodeLive; model: InfraMapModel; now: number }) {
  const rows = n.llm ?? [];
  return rows.length ? (
    <table className="im-t" data-testid="im-llm">
      <thead><tr><th>모델</th><th className="r">슬롯</th><th className="r">토큰/초</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name} data-lamp={r.lamp}>
            <td className="im-tn"><Lampd lamp={r.lamp} />{r.name}</td>
            <td className="r num">{r.up && r.slots !== null ? `${r.busy ?? 0}/${r.slots}` : '—'}</td>
            <td className="r num">{!r.up ? '—' : r.busy && r.nowPerS !== null ? perS(r.nowPerS) : r.avgPerS !== null ? perS(r.avgPerS) : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  ) : <p className="im-src" data-none="1">—</p>;
}

function NasBody({ n }: { n: NodeLive; model: InfraMapModel; now: number }) {
  const rows = n.nas ?? [];
  return rows.length ? (
    <table className="im-t" data-testid="im-nas">
      <thead><tr><th>공유</th><th>사용</th><th className="r">남음</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name} data-lamp={r.lamp}>
            <td className="im-tn"><Lampd lamp={r.lamp} />{r.label}</td>
            <td>{pctCell(r.usedPct)}</td>
            <td className="r num">{r.availGb === null ? '—' : gbs(r.availGb)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  ) : <p className="im-src" data-none="1">—</p>;
}

function VercelDetail({ v, onClose }: { v: VercelDef; onClose: () => void }) {
  return (
    <div className="im-detail" data-testid="im-detail" data-lamp="none" role="region" aria-label={`${v.name} 자세히`}>
      <div className="im-dh">
        <h3><Lampd lamp={v.broken ? 'warn' : 'none'} />{v.name}{v.broken && <span className="im-w" data-lamp="warn">끊김?</span>}</h3>
        <button type="button" className="im-x" onClick={onClose} aria-label="닫기">닫기</button>
      </div>
    </div>
  );
}

function nameOf(model: InfraMapModel, id: string): string {
  if (id.startsWith('vercel:')) return id.slice(7);
  return model.nodes.find((n) => n.def.id === id)?.def.name ?? id;
}

/* ───────── the wires ───────── */

type Pt = [number, number];
interface WireLabel { x: number; y: number; anchor: 'start' | 'middle' | 'end'; text: string; sub: string | null }
interface Wire { id: string; d: string; kind: string; lamp: Lamp; motion: FlowMotion; on: boolean; moving: boolean; start: Pt; end: Pt; label: WireLabel | null }
/** r8 P1-1: a merged line stands for several flows — its tooltip names them */
interface Wire2 extends Wire { title?: string; nodots?: boolean }
interface Box { l: number; r: number; t: number; b: number; cx: number; cy: number }

/** Orthogonal points → a path with rounded corners (radius r, smaller where a leg is short). */
export function roundPath(raw: Pt[], r = 10): string {
  const pts = raw.filter((p, i) => i === 0 || p[0] !== raw[i - 1]![0] || p[1] !== raw[i - 1]![1]);
  const f = (n: number) => Math.round(n * 10) / 10;
  let d = `M${f(pts[0]![0])} ${f(pts[0]![1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i - 1]!, [x, y] = pts[i]!, [x1, y1] = pts[i + 1]!;
    const l0 = Math.hypot(x - x0, y - y0), l1 = Math.hypot(x1 - x, y1 - y);
    const k = Math.min(r, l0 / 2, l1 / 2);
    d += ` L${f(x - ((x - x0) / l0) * k)} ${f(y - ((y - y0) / l0) * k)} Q${f(x)} ${f(y)} ${f(x + ((x1 - x) / l1) * k)} ${f(y + ((y1 - y) / l1) * k)}`;
  }
  const z = pts[pts.length - 1]!;
  return `${d} L${f(z[0])} ${f(z[1])}`;
}
/** Rough width of a label at the map's 13px: Hangul and wide signs a full em, the rest about half. */
const textW = (s: string) => [...s].reduce((w, c) => w + (c.charCodeAt(0) > 0x2000 ? 13 : 7.4), 0);
/** Push a later label down when two captions share the same patch of the map. */
function separateLabels(paths: Wire[]): void {
  const labs = paths.map((p) => p.label).filter((l): l is WireLabel => !!l);
  const box = (l: WireLabel) => {
    const w = Math.max(textW(l.text), l.sub ? textW(l.sub) : 0);
    const x0 = l.anchor === 'start' ? l.x : l.anchor === 'end' ? l.x - w : l.x - w / 2;
    return { x0, x1: x0 + w, y0: l.y - 11, y1: l.y + (l.sub ? 28 : 4) };
  };
  const hit = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  for (let i = 1; i < labs.length; i++) {
    for (let k = 0; k < 6; k++) {
      const bi = box(labs[i]!);
      if (!labs.slice(0, i).some((p) => hit(bi, box(p)))) break;
      labs[i]!.y += 16;
    }
  }
}

/**
 * The lines, measured from the DOM. The map is three columns — the home's edge (Macs, Vercel) | the home's equipment
 * (Linux, HDD shelf, NAS, EVO) | Seoul AWS — with an open lane between each pair; every line crosses a lane, straight when
 * the two ends face each other, else with one bend on its own track. Lines into the shelf land on the drive they write.
 * Each line carries its few words on its longest run in the lane: what it is above the line, a plan or a move under it.
 */
function useWires(box: RefObject<HTMLDivElement | null>, model: InfraMapModel, sel: string | null): { w: number; h: number; paths: Wire2[] } {
  const [out, setOut] = useState<{ w: number; h: number; paths: Wire2[] }>({ w: 0, h: 0, paths: [] });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const draw = () => {
      const b = el.getBoundingClientRect();
      const rel = (r: DOMRect): Box => ({ l: r.left - b.left, r: r.right - b.left, t: r.top - b.top, b: r.bottom - b.top, cx: (r.left + r.right) / 2 - b.left, cy: (r.top + r.bottom) / 2 - b.top });
      const laneEl = (k: string) => el.querySelector(`.im-lane-${k}`)?.getBoundingClientRect();
      const lr = laneEl('l'), rr = laneEl('r');
      if (!lr || !rr || lr.width < 8 || rr.width < 8) { setOut({ w: 0, h: 0, paths: [] }); return; }
      const LL = rel(lr), LR = rel(rr);
      const compactBoard = el.classList.contains('im-board-c');
      const find = (id: string) => {
        const n = el.querySelector(`[data-node="${CSS.escape(id)}"]`);
        // reduced map: the Vercel site names have no chip of their own, so a bus to one site meets the Vercel group
        if (n && compactBoard && n.classList.contains('im-vsite')) return n.closest('.im-vgroup') ?? n;
        return n;
      };
      const rect = (id: string): Box | null => { const n = find(id); return n ? rel(n.getBoundingClientRect()) : null; };
      /** where a line meets a machine on the map's edge: at its silhouette */
      const port = (id: string): Box | null => { const g = find(id)?.querySelector(':scope > .im-g'); return g ? rel(g.getBoundingClientRect()) : null; };
      const on = (f: FlowLive) => sel !== null && (f.def.from === sel || f.def.to === sel || (sel === 'hdd' && !!f.def.disk));
      const clamp = (y: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, y));

      type Plan = { f: FlowLive; pts: Pt[]; lane: Box | null; drop?: boolean; merged?: string };
      const plans: Plan[] = [];
      // lines that need a bend, per lane, placed after the straight ones
      const bends: { f: FlowLive; lane: Box; sx: number; sy: number; tx: number; ty: number; dir: 1 | -1; via?: (x: number) => Pt[] }[] = [];
      const inLane = (lane: Box, a: Box, z: Box) => (a.l >= lane.r - 1 && z.r <= lane.l + 1) || (a.r <= lane.l + 1 && z.l >= lane.r - 1);
      for (const f of model.flows) {
        const s = rect(f.def.from);
        const disk = f.def.disk ? rect(`disk:${f.def.disk}`) : null;
        const t = rect(f.def.to);
        if (!s || !t) continue;
        const sp = port(f.def.from) ?? s;
        const bottomRow = compactBoard ? el.querySelector(':scope > .im-bottom') : null;
        if (disk && f.def.from === 'linux' && bottomRow) {
          // r8 P1-1: reduced map — every Linux→HDD backup is ONE vertical line from the 리눅스 서버 bottom edge to the
          // 백업 HDD top edge, placed on the overlap of the two cards
          const shelf = bottomRow.querySelector('.im-shelf');
          if (shelf) {
            const sh = rel(shelf.getBoundingClientRect());
            const lo = Math.max(s.l, sh.l) + 24, hi = Math.min(s.r, sh.r) - 24;
            const x = hi > lo ? (lo + hi) / 2 : (Math.max(s.l, sh.l) + Math.min(s.r, sh.r)) / 2;
            plans.push({ f, pts: [[x, s.b], [x, sh.t]], lane: null, drop: true, merged: 'linux-hdd' });
            continue;
          }
        }
        if (disk && f.def.from === 'linux') {
          // straight down onto the drive it writes
          const k = model.flows.filter((g) => g.def.disk === f.def.disk && g.def.from === 'linux');
          const x = disk.cx + (k.length > 1 ? (k.indexOf(f) - (k.length - 1) / 2) * 10 : 0);
          plans.push({ f, pts: [[x, s.b], [x, t.t]], lane: null, drop: true });
          continue;
        }
        if (bottomRow && f.def.to === 'nas' && s.l >= LR.r - 1) {
          // r9 P1-a: S3 → NAS (a plan) would have to cross the 리눅스/HDD gap on the reduced map — it is listed in the
          // S3 and NAS details instead, no line
          continue;
        }
        if (disk && s.l >= LR.r - 1 && bottomRow) {
          const shelf = bottomRow.querySelector('.im-shelf');
          if (shelf) {
            const sh = rel(shelf.getBoundingClientRect());
            // r9 P1-a: from the S3 card's left border down the right lane, ending on the 백업 HDD top border
            bends.push({ f, lane: LR, sx: sp.l, sy: sp.cy, tx: sp.l, ty: sh.t, dir: -1, via: (x) => [[sp.l, sp.cy], [x, sp.cy], [x, sh.t]] });
            continue;
          }
        }
        if (disk && s.l >= LR.r - 1) {
          // from AWS to a drive: down the right lane, over the top of the shelf, onto the drive
          const y = t.t - 14;
          bends.push({ f, lane: LR, sx: sp.l - 2, sy: sp.cy, tx: disk.cx, ty: y, dir: -1, via: (x) => [[sp.l - 2, sp.cy], [x, sp.cy], [x, y], [disk.cx, y], [disk.cx, t.t]] });
          continue;
        }
        const lane = inLane(LR, s, t) ? LR : inLane(LL, s, t) ? LL : null;
        if (lane) {
          const left = s.l > t.l;
          const E = compactBoard ? 0 : 2;
          const sx = left ? sp.l - E : sp.r + E;
          const tp = port(f.def.to);
          const T = tp ?? t;
          const tx = left ? T.r + E : T.l - E;
          const lo = T.t + (tp ? 0 : 16), hi = T.b - (tp ? 0 : 16);
          if (sp.cy >= lo && sp.cy <= hi) { plans.push({ f, pts: [[sx, sp.cy], [tx, sp.cy]], lane }); continue; }
          if (tp && s.t <= T.cy && T.cy <= s.b) { plans.push({ f, pts: [[sx, T.cy], [tx, T.cy]], lane }); continue; }
          bends.push({ f, lane, sx, sy: sp.cy, tx, ty: clamp(sp.cy, lo, hi), dir: left ? -1 : 1 });
          continue;
        }
        if (s.l === t.l || Math.abs(s.cx - t.cx) < 4 || (s.l < t.r && t.l < s.r)) {
          if (t.t > s.b && f.def.from !== 'linux') {
            // same column, the next box down (the collector into S3): straight down from silhouette to silhouette
            const tp = port(f.def.to) ?? t;
            const x = Math.round(sp.cx);
            plans.push({ f, pts: [[x, sp.b + 2], [x, tp.t - 2]], lane: null, drop: true });
            continue;
          }
          // the Linux server to the NAS under the shelf: out to the left lane and back in
          const y0 = s.b - 22;
          bends.push({ f, lane: LL, sx: s.l, sy: y0, tx: t.l, ty: t.t + 24, dir: -1, via: (x) => [[s.l, y0], [x, y0], [x, t.t + 24], [t.l, t.t + 24]] });
        }
      }
      // two lines leaving one silhouette side by side: spread them 12px apart, the one ending higher on top
      const bySrc = new Map<string, typeof bends>();
      for (const x of bends) { const k = `${x.f.def.from}:${x.sx}`; bySrc.set(k, [...(bySrc.get(k) ?? []), x]); }
      for (const [, g] of bySrc) if (g.length > 1) { g.sort((a, z) => a.ty - z.ty); g.forEach((x, i) => { const dy = (i - (g.length - 1) / 2) * 12; x.sy += dy; if (x.via) { const v = x.via; x.via = (X) => { const p = v(X); p[0] = [p[0]![0], p[0]![1] + dy]; p[1] = [p[1]![0], p[1]![1] + dy]; return p; }; } }); }
      // tracks: in each lane the line that turns in first takes the track nearest its target, so none cross
      for (const lane of [LL, LR]) {
        const g = bends.filter((x) => x.lane === lane).sort((a, z) => a.ty - z.ty);
        const n = g.length, pad = Math.min(24, lane.r - lane.l > 120 ? 24 : 12);
        g.forEach((x, i) => {
          const k = n > 1 ? i / (n - 1) : 0.5;
          const towardTarget = x.dir === -1 ? lane.l + pad + (lane.r - lane.l - 2 * pad) * k : lane.r - pad - (lane.r - lane.l - 2 * pad) * k;
          const X = n > 1 ? towardTarget : (lane.l + lane.r) / 2;
          plans.push({ f: x.f, lane, pts: x.via ? x.via(X) : [[x.sx, x.sy], [X, x.sy], [X, x.ty], [x.tx, x.ty]] });
        });
      }

      // r8: collapse the merged Linux→HDD drops into one line (worst motion wins), and in the reduced map no endpoint dots
      const mergedTitles = new Map<string, string>();
      {
        const rank: Record<string, number> = { bad: 4, warn: 3, run: 2, live: 1 };
        const seen = new Map<string, Plan>();
        const keep: Plan[] = [];
        for (const p of plans) {
          if (!p.merged) { keep.push(p); continue; }
          const prev = seen.get(p.merged);
          mergedTitles.set(p.merged, [mergedTitles.get(p.merged), p.f.def.short].filter(Boolean).join(' · '));
          if (!prev) { seen.set(p.merged, p); keep.push(p); continue; }
          if ((rank[p.f.motion] ?? 0) > (rank[prev.f.motion] ?? 0)) prev.f = p.f;
        }
        plans.length = 0;
        plans.push(...keep);
      }
      if (compactBoard) {
        const rank: Record<string, number> = { bad: 4, warn: 3, run: 2, live: 1 };
        const byKey = new Map<string, Plan>();
        const keep: Plan[] = [];
        for (const p of plans) {
          const k = p.pts.map((q) => q.map((v) => Math.round(v)).join(',')).join(' ');
          const prev = byKey.get(k);
          if (!prev) { byKey.set(k, p); keep.push(p); continue; }
          if ((rank[p.f.motion] ?? 0) > (rank[prev.f.motion] ?? 0)) prev.f = p.f;
        }
        plans.length = 0;
        plans.push(...keep);
      }
      // labels: on the longest horizontal run inside the lane (else anywhere), the plan or the move under the line
      const paths: Wire2[] = [];
      const drops = plans.filter((p) => p.drop && p.f.def.disk).sort((a, z) => a.pts[0]![0] - z.pts[0]![0]);
      const dropDisk = [...new Set(drops.map((p) => p.f.def.disk!))];
      for (const p of plans) {
        const f = p.f;
        const text = f.def.short;
        const sub = f.def.kind === 'plan' ? '계획' : f.def.movingTo ? MOVING_SAY : null;
        let label: WireLabel | null = null;
        if (p.drop && f.def.disk) {
          // drops onto the shelf: one caption per drive, in the gap above it — outward so neighbouring labels do not meet
          const same = drops.filter((d) => d.f.def.disk === f.def.disk);
          if (same[0] === p) {
            const i = dropDisk.indexOf(f.def.disk);
            const xs = same.map((d) => d.pts[0]![0]);
            const y0 = p.pts[0]![1], y1 = p.pts[1]![1];
            const mid = (y0 + y1) / 2 + 4;
            const words = same.map((d) => d.f.def.short).join(' · ');
            label = i % 2 === 0
              ? { x: Math.min(...xs) - 10, y: mid, anchor: 'end', text: words, sub: null }
              : { x: Math.max(...xs) + 10, y: mid, anchor: 'start', text: words, sub: null };
          }
        } else if (p.drop) {
          const [x, y0] = p.pts[0]!, y1 = p.pts[1]![1];
          // a short drop inside a column: the words go on the lane side, clear of the machine's own lines
          if (y1 - y0 >= 16) label = { x: x - 10, y: (y0 + y1) / 2 + 4, anchor: 'end', text, sub };
        } else {
          let best: [Pt, Pt] | null = null, bestW = 0;
          for (let i = 1; i < p.pts.length; i++) {
            const a = p.pts[i - 1]!, z = p.pts[i]!;
            if (a[1] !== z[1]) continue;
            let x0 = Math.min(a[0], z[0]), x1 = Math.max(a[0], z[0]);
            if (p.lane) { x0 = Math.max(x0, p.lane.l); x1 = Math.min(x1, p.lane.r); }
            if (x1 - x0 > bestW) { bestW = x1 - x0; best = [[x0, a[1]], [x1, a[1]]]; }
          }
          const need = Math.max(textW(text), sub ? textW(sub) : 0) + 8;
          if (best && bestW >= need) label = { x: (best[0][0] + best[1][0]) / 2, y: best[0][1] - 8, anchor: 'middle', text, sub };
          else if (p.lane) {
            // no room along a run: beside the longest climb inside the lane, if the words fit before the lane ends
            let v: [number, number, number] | null = null;
            for (let i = 1; i < p.pts.length; i++) {
              const a = p.pts[i - 1]!, z = p.pts[i]!;
              if (a[0] === z[0] && a[0] > p.lane.l && a[0] < p.lane.r && (!v || Math.abs(z[1] - a[1]) > v[2] - v[1])) v = [a[0], Math.min(a[1], z[1]), Math.max(a[1], z[1])];
            }
            if (v && v[2] - v[1] > 64 && v[0] + 10 + need <= p.lane.r) label = { x: v[0] + 10, y: (v[1] + v[2]) / 2, anchor: 'start', text, sub };
          }
        }
        paths.push({ id: f.def.id, kind: f.def.kind, lamp: f.lamp, motion: f.motion, on: on(f), moving: !!f.def.movingTo, d: roundPath(p.pts), start: p.pts[0]!, end: p.pts[p.pts.length - 1]!, label, title: p.merged ? mergedTitles.get(p.merged) : undefined, nodots: compactBoard && (!!p.drop || !!p.merged) });
      }
      separateLabels(paths);
      setOut({ w: b.width, h: b.height, paths });
    };
    draw();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(draw);
    ro?.observe(el);
    window.addEventListener('resize', draw);
    return () => { ro?.disconnect(); window.removeEventListener('resize', draw); };
  }, [box, model, sel]);
  return out;
}
