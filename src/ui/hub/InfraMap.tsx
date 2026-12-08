import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { InfraView } from '../../shared/infra-health';
import { MOTION_SAY, MOVING_SAY, buildInfraMap, runWord, specShort, stamp, type FlowLive, type FlowMotion, type InfraMapModel, type Lamp, type LoadBar, type Meter, type NodeLive, type NodeShape, type VercelDef } from './infra-map-model';
import { relTime } from './time';
import './infra-map.css';

/*
 * 개요 맨 위 「인프라 구조도」 — a system diagram where the lines lead: thick buses between three columns (the home's edge ·
 * the home's equipment · Seoul AWS), each line labelled with what it carries, packets moving only on lines that carry data
 * now. The machines are small and drawn by kind (a server, a laptop, a NAS, a drive shelf, a bucket); the Linux server is
 * the one big face. Healthy stays plain ink; only trouble gets colour. A click opens what the machine runs and where its
 * numbers come from, with a way down to the detail cards (InfraStrip, folded at the bottom as 인프라 자세히).
 */

const KIND_SAY: Record<FlowLive['def']['kind'], string> = { feed: '데이터', backup: '백업', depends: '기대는 곳', move: '옮기는 중', plan: '계획' };

const HM = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });

export function InfraMap({ view, now, onOpenCards, onRetry, attemptAt }: { view: InfraView | null | undefined; now: number; onOpenCards: (target: string | null) => void; onRetry?: () => void; attemptAt?: number | null }) {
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
  const compact = !phone;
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
    if (id.startsWith('vercel:') || id.startsWith('flow:')) return;
    const n = model.nodes.find((x) => x.def.id === id);
    onOpenCards(n ? cardTargetOf(n) : null);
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
                height={p.label.sub ? 48 : 24}
                overflow="visible"
              >
                <div className="im-wl-box" data-anchor={p.label.anchor}>
                  <span className="im-wl-pill">{p.label.text}</span>
                  {p.label.sub && <span className="im-wl-pill sub">{p.label.sub}</span>}
                </div>
              </foreignObject>
            </g>
          ))}
        </svg>
  );

  const fullCols = (
    <>
        <h3 className="im-zh im-zh-home">집<span>리눅스와 맥이 집의 계산을 나눠요</span></h3>
        <h3 className="im-zh im-zh-aws">서울 AWS<span>수집·감시, 옮겨 가는 서버</span></h3>
        <div className="im-col im-col-l">
          <div className="im-web" aria-label="Vercel">
            <h4 className="im-sh">Vercel<span>웹 7개 · 배포 상태 측정 안 함</span></h4>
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
      <Head model={model} now={now} onRetry={onRetry} attemptAt={attemptAt ?? null} onPick={(id) => openFromMap(id.startsWith('flow:') ? 'hdd' : id)} />
      {board}
    </div>
  );

  const extras = (
    <>
      <FlowList model={model} />
      <div ref={detail} className="im-dwrap">
        {selNode && <Detail n={selNode} model={model} now={now} onClose={() => setSel(null)} onOpenCards={onOpenCards} />}
        {selVercel && <VercelDetail v={selVercel} onClose={() => setSel(null)} />}
      </div>
      <Ledger flows={model.flows} model={model} sel={sel} onPick={(id) => setSel(id)} />
    </>
  );

  const [extrasHost, setExtrasHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setExtrasHost(sheet ? null : document.getElementById('ov-infra-extras'));
  }, [sheet]);
  const extrasView = extrasHost ? createPortal(extras, extrasHost) : (phone && !sheet ? null : extras);

  if (phone && !sheet) {
    return (
      <section className="im im-sum" ref={root} data-testid="infra-map" data-read={model.read} data-motion={motion ? 'on' : 'off'} data-compact="1" aria-label="인프라 구조도">
        <h2 className="im-h">인프라 구조도</h2>
        <p className="im-lead">{model.head.lead}</p>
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
        {n.def.spec && <span className="sr-only"><SpecLine n={n} /></span>}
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
              const lost = r.lamp === 'none' || r.lamp === 'bad';
              return (
                <span key={r.id} data-lamp={r.lamp} data-testid={`im-slot-${r.id}`} title={lost ? `${name} · 연결 안 됨` : r.name}>
                  {lost ? <span className={`im-slot-chip ${r.lamp === 'bad' ? 'loss' : 'warn'}`}>연결 안 됨</span> : <Lampd lamp={r.lamp} />}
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
  const big = (id: string) => id === 'linux' || isTrouble(node(id).lamp) || named.has(id);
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
      <h3 className="im-zh im-zh-home">집<span>맥북·맥미니·Vercel</span></h3>
      <h3 className="im-zh im-zh-linux">리눅스<span>리눅스와 맥이 집의 계산을 나눠요</span></h3>
      <h3 className="im-zh im-zh-aws">서울 AWS<span>수집·감시, 옮겨 가는 서버</span></h3>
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

function Head({ model, now, onPick, onRetry, attemptAt }: { model: InfraMapModel; now: number; onPick: (id: string) => void; onRetry: (() => void) | undefined; attemptAt: number | null }) {
  const { head } = model;
  const top = head.tone === 'bad' || head.tone === 'warn';
  const fresh = model.read === 'ok' && !!model.liveAt && !model.stale;
  const count = (m: FlowMotion[]) => model.flows.filter((f) => m.includes(f.motion)).length;
  const keys: { m: FlowMotion; say: string; n: number }[] = [
    { m: 'live', say: '흐르는 중', n: count(['live', 'run']) },
    { m: 'warn', say: '확인', n: count(['warn', 'bad']) },
    { m: 'idle', say: '조용', n: count(['idle']) },
    { m: 'off', say: '계획·기록 없음', n: count(['off']) },
  ];
  return (
    <header className="im-head">
      <div className="im-say" data-tone={head.tone} role="status">
        <h2 className="im-h">인프라 구조도</h2>
        <p className="im-lead">
          {top ? <button type="button" className="im-lead-b" onClick={() => onPick(head.leadId ?? 'linux')}>{head.lead}</button> : head.lead}
        </p>
        {head.rest.length > 0 && (
          <p className="im-rest">그리고 {head.rest.map((r, i) => (
            <span key={r.id}>{i ? ', ' : ''}<button type="button" data-tone={r.tone} onClick={() => onPick(r.id)}>{r.name}</button></span>
          ))}</p>
        )}
        {/* r8 P1-2: the 업적 toast owns the top-right (top 72 / right 24) — the 실측 chip sits on the second line, left of it */}
        {model.stale && <p className="im-chipline" data-tone="warn" role="status"><span>마지막 실측이 {relTime(model.liveAt, now)} 값이에요 · 수집기가 멈췄을 수 있어요</span></p>}
        {model.read === 'error' ? (
          <p className="im-chipline" data-tone="warn" data-testid="im-unread" role="status">
            <span>실측 못 읽음 · <time className="num" dateTime={new Date(attemptAt ?? now).toISOString()}>{HM.format(attemptAt ?? now)}</time> 시도</span>
            {onRetry && <button type="button" className="im-retry" onClick={onRetry}>다시 읽기</button>}
          </p>
        ) : (
        <p className="im-when" data-testid="im-when" data-fresh={fresh ? '1' : '0'}>
          <i className="im-beat" aria-hidden="true" />
          <span>
            {model.read === 'loading' && '실측 읽는 중'}
                      {model.read === 'ok' && (model.liveAt ? <>실측 <time className="num" dateTime={model.liveAt}>{stamp(model.liveAt)}</time> · {relTime(model.liveAt, now)} · 3분마다</> : '수집기 기록 없음')}
          </span>
        </p>
        )}
      </div>
      <div className="im-keys">
        <ul className="im-fkeys" aria-label="선 읽는 법" data-testid="im-fkeys">
          {keys.map((k) => <li key={k.m} data-motion={k.m}><svg viewBox="0 0 28 8" aria-hidden="true" data-motion={k.m}><path className="im-wt" d="M2 4H26" />{k.m === 'live' && <path className="im-wf" d="M2 4H26" />}</svg>{k.say}<b className="num">{k.n}</b></li>)}
        </ul>
        <ul className="im-tkeys" aria-label="값의 종류">
          <li><i data-t="live" aria-hidden="true" />실측</li>
          <li><i data-t="spec" aria-hidden="true" />사양 (문서)</li>
          <li><i data-t="none" aria-hidden="true" />측정 안 됨</li>
        </ul>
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

/** 사양 on the map: the model and a part or two, muted, behind a 「사양」 key — the full plate is in the opened panel. */
function SpecLine({ n, keys = ['메모리'] }: { n: NodeLive; keys?: string[] }) {
  const s = n.def.spec;
  if (!s) return null;
  const { known, pending } = specShort(s);
  const picked = [s.model, ...keys.map((k) => s.parts.find((p) => p.k === k)?.v)].filter((v): v is string => !!v);
  const shown = picked.length ? picked : known.slice(0, 2);
  return (
    <span className="im-spec" data-testid={`im-spec-${n.def.id}`}>
      <span className="im-sk">사양</span>
      <span className="im-sv">{shown.join(' · ')}</span>
      {pending && <span className="im-sv" data-pending="1">{pending}</span>}
    </span>
  );
}

/** No figures: why (측정 안 됨) — or the plain reading line while loading. */
function Why({ n }: { n: NodeLive }) {
  return !n.at && n.why ? <span className="im-why">{n.why}</span> : null;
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
        <Why n={n} />
        {n.issues[0] && !n.meters.some((m) => m.hot) && <span className="im-iss" data-tone={n.issues[0].tone}>{n.issues[0].say}</span>}
        {!quiet && <SpecLine n={n} />}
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
        <span className="im-ll num">코어 {l.cores}개에 일 {fmt(l.load)}개{over ? ', 감당할 수 있는 양을 넘었어요' : ', 여유 있어요'}</span>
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
        <Why n={n} />
        <span className="im-runs">
          {bots.map((r) => <span key={r.bot}>{r.bot}{r.paper && <em className="im-paper">PAPER</em>}</span>)}
        </span>
        <SpecLine n={n} />
      </Face>
    </button>
  );
}

/** The backup HDDs as a row of drive sleds, filled to how full each one is; the lamp on top is the disk, the word under it its backup. */

/** One status line per drive: the same word is not repeated, and two different jobs share the line with a middle dot. */
function tubeStatus(jobs: FlowLive[]) {
  const seen = new Set<string>();
  const words: { text: string; lamp: Lamp; motion: FlowMotion }[] = [];
  for (const j of jobs) {
    if (!j.run) continue;
    const text = runWord(j.run);
    if (seen.has(text)) continue;
    seen.add(text);
    words.push({ text, lamp: j.lamp, motion: j.motion });
  }
  if (!words.length) return null;
  const lamp = words.some((w) => w.lamp === 'bad') ? 'bad' : words.some((w) => w.lamp === 'warn') ? 'warn' : words[0]!.lamp;
  const motion = words.find((w) => w.motion === 'live' || w.motion === 'run')?.motion ?? words[0]!.motion;
  return <span className="im-tj" data-lamp={lamp} data-motion={motion}>{words.map((w) => w.text).join(' · ')}</span>;
}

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
        {shelf.some((k) => k.jobs.some((j) => j.run)) && (
          <span className="im-tstat">
            {shelf.map((k) => {
              const st = tubeStatus(k.jobs);
              return st ? <span key={k.mount} className="im-tstat-row"><span className="im-tstat-k">{k.label}</span>{st}</span> : null;
            })}
          </span>
        )}
        <Why n={n} />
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
        ) : <Why n={{ ...n, at: null }} />}
        {n.issues[0] && n.lamp === 'bad' && <span className="im-iss" data-tone="bad">{n.issues[0].say}</span>}
        <SpecLine n={n} keys={['RAID', '풀']} />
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
            const lost = r.lamp === 'none' || r.lamp === 'bad';
            return (
              <span key={r.id} data-lamp={r.lamp} data-testid={`im-slot-${r.id}`} title={lost ? `${name} · 연결 안 됨` : r.name}>
                {lost
                  ? <span className={`im-slot-chip ${r.lamp === 'bad' ? 'loss' : 'warn'}`}>연결 안 됨</span>
                  : <Lampd lamp={r.lamp} />}
                {name}
              </span>
            );
          })}
        </span>
        {n.why && <span className="im-why">{n.why}</span>}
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
function FlowList({ model }: { model: InfraMapModel }) {
  const order: FlowMotion[] = ['bad', 'warn', 'run', 'live'];
  const now = model.flows.filter((f) => order.includes(f.motion)).sort((a, b) => order.indexOf(a.motion) - order.indexOf(b.motion));
  // then what is changing: the line moving away, and the plans
  const plans = model.flows.filter((f) => !now.includes(f) && (f.def.movingTo || f.def.kind === 'plan'));
  const fs = [...now, ...plans];
  if (!fs.length) return null;
  return (
    <ul className="im-flist" data-testid="im-flist" aria-label="지금 흐르는 선과 계획">
      {fs.map((f) => (
        <li key={f.def.id} data-motion={f.motion} data-kind={f.def.kind} data-moving={f.def.movingTo ? '1' : '0'}>
          <svg className="im-fs-line" viewBox="0 0 40 8" aria-hidden="true" data-motion={f.motion} data-kind={f.def.kind} data-moving={f.def.movingTo ? '1' : '0'}><path className="im-wt" d="M2 4H38" />{(f.motion === 'live' || f.motion === 'run') && <path className="im-wf" d="M2 4H38" />}</svg>
          <span className="im-fr"><b>{f.def.short}</b> {nameOf(model, f.def.from)} → {nameOf(model, f.def.to)}{f.def.movingTo && <small> · {MOVING_SAY}</small>}</span>
          <span className="im-fm">{f.def.kind === 'plan' ? '계획' : f.run ? runWord(f.run) : MOTION_SAY[f.motion]}</span>
        </li>
      ))}
    </ul>
  );
}

/* ───────── the opened machine ───────── */

const CARD_OF: Record<string, string | null> = { hdd: 'ib-backup', nas: 'ib-tailnet', s3: null, watch: 'ib-sec-aws' };

function cardTargetOf(n: NodeLive): string | null {
  return n.def.id in CARD_OF ? CARD_OF[n.def.id]! : n.def.live.kind === 'device' ? `ib-card-${n.def.live.slot}` : null;
}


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

function DHead({ n, onClose, sub }: { n: NodeLive; onClose: () => void; sub?: string }) {
  return (
    <div className="im-dh">
      <h3><Lampd lamp={n.lamp} />{n.def.name}</h3>
      <p>{sub ?? n.def.role}</p>
      <button type="button" className="im-x" onClick={onClose} aria-label="닫기">닫기</button>
    </div>
  );
}

function Detail(p: { n: NodeLive; model: InfraMapModel; now: number; onClose: () => void; onOpenCards: (target: string | null) => void }) {
  const { n, onOpenCards } = p;
  const card = cardTargetOf(n);
  const body = n.def.id === 'hdd' ? <HddBody {...p} /> : n.def.live.kind === 'llm' ? <LlmBody {...p} /> : n.def.live.kind === 'nas' ? <NasBody {...p} /> : <DeviceBody {...p} />;
  return (
    <div className="im-detail" data-testid="im-detail" data-lamp={n.lamp} role="region" aria-label={`${n.def.name} 자세히`}>
      <DHead n={n} onClose={p.onClose} />
      {body}
      <SpecBlock n={n} />
      {card !== null && <button type="button" className="im-cards" data-testid="im-open-cards" onClick={() => onOpenCards(card)}>상세 카드에서 보기</button>}
    </div>
  );
}

/** 사양 in full: what the box is, from a document — set apart from the measured values above it. */
function SpecBlock({ n }: { n: NodeLive }) {
  const s = n.def.spec;
  if (!s) return null;
  return (
    <section className="im-dspec" data-testid="im-dspec">
      <h4>사양 <small>{s.src.doc} {s.src.at} 기준 · 실측 아님</small></h4>
      <dl>
        {s.model && <div><dt>모델</dt><dd>{s.model}</dd></div>}
        {s.parts.map((p) => <div key={p.k} data-pending={p.v ? '0' : '1'}><dt>{p.k}</dt><dd>{p.v ?? '확인 중'}</dd></div>)}
      </dl>
    </section>
  );
}

function Measured({ n, now }: { n: NodeLive; now: number }) {
  return n.at ? <p className="im-src">실측 <time className="num" dateTime={n.at}>{stamp(n.at)}</time> ({relTime(n.at, now)})</p> : <p className="im-src" data-none="1">{n.why ?? '측정 안 됨'}</p>;
}

function DeviceBody({ n, model, now }: { n: NodeLive; model: InfraMapModel; now: number }) {
  const flows = model.flows.filter((f) => f.def.from === n.def.id || f.def.to === n.def.id);
  return (
    <div className="im-dcols">
      <div>
        <h4>지금 재 본 값</h4>
        <Measured n={n} now={now} />
        {n.load && <Load l={n.load} lamp={n.lamp} />}
        {n.figures.length > 0 && <dl className="im-dl">{n.figures.map((f) => <div key={f.k} data-hot={f.hot ? '1' : '0'}><dt>{f.k}</dt><dd className="num">{f.v}</dd></div>)}</dl>}
        {n.rack && <dl className="im-dl">{n.rack.map((r) => <div key={r.id}><dt><Lampd lamp={r.lamp} />{r.name}</dt><dd className="num">{r.cpuPct === null ? '측정 안 됨' : `CPU ${Math.round(r.cpuPct)}%`}</dd></div>)}</dl>}
        {n.issues.length > 0 && <ul className="im-dis">{n.issues.map((i) => <li key={i.say} data-tone={i.tone}>{i.say}</li>)}</ul>}
      </div>
      <div>
        <h4>돌리는 것</h4>
        <Runs n={n} />
      </div>
      <div>
        <h4>오가는 흐름</h4>
        {flows.length ? <ul className="im-dflows">{flows.map((f) => <FlowItem key={f.def.id} f={f} model={model} />)}</ul> : <p className="im-quiet">문서에 적힌 흐름이 없어요</p>}
      </div>
    </div>
  );
}

function Runs({ n }: { n: NodeLive }) {
  return (
    <>
      {n.def.runs.length ? (
        <ul className="im-druns">{n.def.runs.map((r) => <li key={r.bot + r.what}><b>{r.bot}</b> {r.what}{r.paper && <em className="im-paper">PAPER ONLY</em>}</li>)}</ul>
      ) : <p className="im-quiet">{n.def.id === 'han' || n.def.id === 'bswife' ? '실거래 엔진 — 허브는 상태만 읽고 손대지 않아요' : '이 장비에서 도는 봇 기록은 문서에 없어요'}</p>}
      {n.def.note && <p className="im-quiet">{n.def.note}</p>}
      <p className="im-quiet">담당 {n.def.owner.join(', ')} · 구성: {n.def.src.doc} {n.def.src.at}</p>
    </>
  );
}

/** The backup panel: two tables you can read down — each disk, each backup job — one fact per cell. The why sits folded. */
function HddBody({ n, model, now }: { n: NodeLive; model: InfraMapModel; now: number }) {
  const jobs = model.flows.filter((f) => f.def.kind === 'backup' && f.run);
  const flagged = jobs.filter((f) => f.lamp === 'warn' || f.lamp === 'bad');
  const dest = (f: FlowLive) => (f.def.disk ? f.def.disk.replace('/mnt/', '').replace(/^t7$/, 'T7') : nameOf(model, f.def.to).replace(/ M4 Max$/, ''));
  return (
    <>
      <div className="im-hdd">
        <section>
          <h4>디스크 {n.at && <small>실측 {relTime(n.at, now)}</small>}</h4>
          <table className="im-t" data-testid="im-disks">
            <thead><tr><th>디스크</th><th data-c="opt">맡은 것</th><th>사용</th><th className="r">남음</th><th className="r" data-c="opt">파일 수</th><th>상태</th></tr></thead>
            <tbody>
              {(n.shelf ?? []).map((k) => (
                <tr key={k.mount} data-lamp={k.lamp}>
                  <td className="im-tn"><Lampd lamp={k.lamp} />{k.label}</td>
                  <td data-c="opt" className="m">{k.role}</td>
                  <td>{k.usedPct === null ? '—' : <span className="im-use"><span className="im-mbar" aria-hidden="true"><i style={{ width: `${Math.max(1, Math.min(100, k.usedPct))}%` }} /></span><b className="num">{Math.round(k.usedPct)}%</b></span>}</td>
                  <td className="r num">{k.availGb === null ? '—' : gbs(k.availGb)}</td>
                  <td className="r num" data-c="opt">{k.inodePct === null ? '—' : `${Math.round(k.inodePct)}%`}</td>
                  <td className="im-st" data-lamp={k.lamp}>{k.lamp === 'ok' ? '정상' : k.say ?? (k.lamp === 'none' ? '측정 안 됨' : '확인')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section>
          <h4>백업 작업 <small>시스템 실행 기록</small></h4>
          <table className="im-t" data-testid="im-jobs">
            <thead><tr><th>작업</th><th data-c="opt">어디로</th><th>마지막</th><th>결과</th><th>다음</th></tr></thead>
            <tbody>
              {jobs.map((f) => (
                <tr key={f.def.id} data-lamp={f.lamp}>
                  <td className="im-tn"><Lampd lamp={f.lamp} />{f.def.name}</td>
                  <td data-c="opt" className="m">{dest(f)}</td>
                  <td className="num">{when(f.run!.last, now)}</td>
                  <td className="im-st" data-lamp={f.lamp}>{runWord(f.run!)}</td>
                  <td className="num m">{when(f.run!.next, now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
      {flagged.length > 0 && (
        <details className="im-more" data-testid="im-why-more">
          <summary>확인할 것 {flagged.length}개 이유 보기</summary>
          <ul>{flagged.map((f) => <li key={f.def.id}><b>{f.def.name}</b> {f.say}</li>)}</ul>
          <p className="im-quiet">「코드 N」은 백업 스크립트가 0이 아닌 값으로 끝났다는 뜻이에요. 시스템이 성공으로 기록했어도 일부 파일이 빠졌을 수 있어요.</p>
        </details>
      )}
      <p className="im-quiet">디스크 용량·실행 기록은 실측 · 디스크가 맡은 것은 {n.def.src.doc} {n.def.src.at} · 담당 {n.def.owner.join(', ')}</p>
    </>
  );
}

const ctxText = (n: number | null) => (n === null ? '—' : `${Math.round(n / 1024)}K`);
const countText = (n: number | null) => (n === null ? '—' : n >= 1e8 ? `${(n / 1e8).toFixed(1)}억` : n >= 1e4 ? `${(n / 1e4).toFixed(1)}만` : String(Math.round(n)));

function Blind({ n }: { n: NodeLive }) {
  return n.blind ? <p className="im-src" data-none="1">{n.blind}</p> : null;
}

/** EVO: the two model servers side by side in one table, the honest speed, and what this server cannot see. */
function LlmBody({ n, now }: { n: NodeLive; model: InfraMapModel; now: number }) {
  const rows = n.llm ?? [];
  return (
    <>
      <Measured n={n} now={now} />
      {rows.length > 0 && (
        <table className="im-t" data-testid="im-llm">
          <thead><tr><th>모델</th><th>상태</th><th className="r">슬롯 (생성 중/전체)</th><th className="r" data-c="opt">컨텍스트</th><th className="r">속도 (토큰/초)</th><th className="r" data-c="opt">지금까지 만든 토큰</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} data-lamp={r.lamp}>
                <td className="im-tn"><Lampd lamp={r.lamp} />{r.name}</td>
                <td className="im-st" data-lamp={r.lamp}>{r.up ? '응답' : r.error ?? '응답 없음'}</td>
                <td className="r num">{r.up && r.slots !== null ? slotText(r) : '—'}{r.deferred ? <small> 대기 {r.deferred}</small> : null}</td>
                <td className="r num" data-c="opt">{r.up ? ctxText(r.ctx) : '—'}</td>
                <td className="r num">{!r.up ? '—' : r.busy && r.nowPerS !== null ? <><b>{perS(r.nowPerS)}</b> <small>지금</small></> : r.avgPerS !== null ? <><b>{perS(r.avgPerS)}</b> <small>누적 평균</small></> : '—'}</td>
                <td className="r num" data-c="opt">{r.up ? countText(r.outTotal) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.length > 0 && <p className="im-quiet">누적 평균 = 서버가 켜진 뒤 만든 토큰 ÷ 생성에 쓴 시간. 지금 속도는 생성 중일 때만 보여요. 모델에 일을 시키지 않고 상태만 읽어요.</p>}
      <Blind n={n} />
      <Runs n={n} />
    </>
  );
}

/** NAS: each mounted share as a table row; nothing mounted = the calm 연결 전 state. */
function NasBody({ n, model, now }: { n: NodeLive; model: InfraMapModel; now: number }) {
  const rows = n.nas ?? [];
  const plans = model.flows.filter((f) => f.def.to === n.def.id && f.def.kind === 'plan');
  return (
    <>
      <Measured n={n} now={now} />
      {rows.length > 0 ? (
        <table className="im-t" data-testid="im-nas">
          <thead><tr><th>공유</th><th className="r" data-c="opt">용량</th><th>사용</th><th className="r">남음</th><th className="r" data-c="opt">파일 수</th><th>상태</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} data-lamp={r.lamp}>
                <td className="im-tn"><Lampd lamp={r.lamp} />{r.label}</td>
                <td className="r num" data-c="opt">{r.sizeGb === null ? '—' : gbs(r.sizeGb)}</td>
                <td>{r.usedPct === null ? '—' : <span className="im-use"><span className="im-mbar" aria-hidden="true"><i style={{ width: `${Math.max(1, Math.min(100, r.usedPct))}%` }} /></span><b className="num">{Math.round(r.usedPct)}%</b></span>}</td>
                <td className="r num">{r.availGb === null ? '—' : gbs(r.availGb)}</td>
                <td className="r num" data-c="opt">{r.inodePct === null ? '—' : `${Math.round(r.inodePct)}%`}</td>
                <td className="im-st" data-lamp={r.lamp}>{r.lamp === 'ok' ? '정상' : r.say}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : n.nas ? <p className="im-quiet">리눅스에 NAS 공유를 연결하면 공유마다 용량·사용률·남은 양이 여기에 자동으로 나타나요.</p> : null}
      <Blind n={n} />
      {plans.length > 0 && (
        <section className="im-plans" data-testid="im-nas-plans">
          <h4>이 NAS로 올 것 <small>계획</small></h4>
          <ul>{plans.map((f) => <li key={f.def.id} data-flow={f.def.id}><b>{f.def.short}</b> {f.def.say} <small>{f.def.src.doc} {f.def.src.at}</small></li>)}</ul>
        </section>
      )}
      <Runs n={n} />
    </>
  );
}

function VercelDetail({ v, onClose }: { v: VercelDef; onClose: () => void }) {
  return (
    <div className="im-detail" data-testid="im-detail" data-lamp="none" role="region" aria-label={`${v.name} 자세히`}>
      <div className="im-dh">
        <h3><Lampd lamp="none" />{v.name}</h3>
        <p>{v.what} · 담당 {v.owner}</p>
        <button type="button" className="im-x" onClick={onClose} aria-label="닫기">닫기</button>
      </div>
      <p className="im-src" data-none={v.id === 'trading-research-desk' && !v.broken && v.depSay.includes('정상') ? undefined : '1'}>
        {v.id === 'trading-research-desk' ? v.depSay : '배포 상태는 측정 안 됨 — 허브에 Vercel 연결이 없어요'}
      </p>
      {v.id !== 'trading-research-desk' && <p className="im-quiet">{v.depSay} (구성: 인프라 정리안 12/7 08:45)</p>}
      {v.id === 'trading-research-desk' && <p className="im-quiet">Vercel 배포 상태는 측정 안 함 — 리눅스 프록시만 실측해요 (구성: 인프라 정리안 12/7 08:45)</p>}
    </div>
  );
}

function nameOf(model: InfraMapModel, id: string): string {
  if (id.startsWith('vercel:')) return id.slice(7);
  return model.nodes.find((n) => n.def.id === id)?.def.name ?? id;
}

function FlowItem({ f, model }: { f: FlowLive; model: InfraMapModel }) {
  return (
    <li data-lamp={f.lamp} data-kind={f.def.kind}>
      <span className="im-fk"><i data-k={f.def.kind} aria-hidden="true" />{KIND_SAY[f.def.kind]}</span>
      <span className="im-fr">{nameOf(model, f.def.from)} → {nameOf(model, f.def.to)}</span>
      <span className="im-fs">{f.def.say}{f.def.movingTo && <em className="im-moving"> {MOVING_SAY}</em>}</span>
      <span className="im-fl" data-lamp={f.lamp}>{f.say}<small>{f.basis === 'live' ? ' · 실측' : ` · ${f.def.src.doc} ${f.def.src.at}`}</small></span>
    </li>
  );
}

/** Every line on the map as a sentence — the whole map on a phone, where the lines are not drawn. Folded: the headline and
 * the plates already say what is wrong. */
function Ledger({ flows, model, sel, onPick }: { flows: FlowLive[]; model: InfraMapModel; sel: string | null; onPick: (id: string) => void }) {
  const groups: [string, FlowLive[]][] = [
    ['데이터·의존', flows.filter((f) => f.def.kind === 'feed' || f.def.kind === 'depends' || f.def.kind === 'move')],
    ['백업', flows.filter((f) => f.def.kind === 'backup' || f.def.kind === 'plan')],
  ];
  const hot = flows.filter((f) => f.lamp === 'warn' || f.lamp === 'bad').length;
  return (
    <details className="im-ledger" data-testid="im-ledger">
      <summary>데이터·백업 흐름 {flows.length}개{hot ? <b> · 확인할 것 {hot}개</b> : ''}</summary>
      <div className="im-lg">
        {groups.map(([t, fs]) => (
          <div key={t}>
            <h4>{t}</h4>
            <ul className="im-dflows">{fs.map((f) => <FlowItem key={f.def.id} f={f} model={model} />)}</ul>
          </div>
        ))}
      </div>
      {sel === null && <p className="im-quiet">장비를 누르면 그 장비로 오가는 흐름만 굵게 보여요.</p>}
      {sel !== null && <p className="im-quiet"><button type="button" className="im-link" onClick={() => onPick(sel)}>선택 해제</button></p>}
    </details>
  );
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
