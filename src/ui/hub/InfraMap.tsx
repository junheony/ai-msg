import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { InfraView } from '../../shared/infra-health';
import { buildInfraMap, runWord, stamp, type FlowLive, type InfraMapModel, type Lamp, type LoadBar, type NodeLive, type VercelDef } from './infraMap';
import { relTime } from './time';
import './infra-map.css';

/*
 * 개요 맨 위 「인프라 구조도」 — a control-room mimic panel: three places (집 · 서울 AWS · Vercel), the machines drawn by
 * weight (the Linux server is the big plate), the HDD shelf under it, and the lines between them that carry data and
 * backups. Healthy stays plain ink; only trouble gets colour. A click opens what the machine runs and where its numbers
 * come from, with a way down to the detail cards (InfraStrip, folded under the map).
 */

const KIND_SAY: Record<FlowLive['def']['kind'], string> = { feed: '데이터', backup: '백업', depends: '기대는 곳', move: '옮기는 중', plan: '계획' };

export function InfraMap({ view, now, onOpenCards }: { view: InfraView | null | undefined; now: number; onOpenCards: (target: string | null) => void }) {
  const model = useMemo(() => buildInfraMap(view, now), [view, now]);
  const [sel, setSel] = useState<string | null>(null);
  const pick = (id: string) => setSel((s) => (s === id ? null : id));
  const node = (id: string) => model.nodes.find((n) => n.def.id === id)!;
  const box = useRef<HTMLDivElement>(null);
  const lines = useWires(box, model, sel);
  // the opened machine sits under the map: bring it into view when one is picked
  const detail = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (sel) detail.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); }, [sel]);

  const selNode = sel && !sel.startsWith('vercel:') ? node(sel) : null;
  const selVercel = sel?.startsWith('vercel:') ? model.vercel.find((v) => `vercel:${v.id}` === sel) ?? null : null;

  return (
    <section className="im" data-testid="infra-map" data-read={model.read} aria-label="인프라 구조도">
      <Head model={model} now={now} onPick={(id) => setSel(id.startsWith('flow:') ? 'hdd' : id)} />
      <div className="im-board" ref={box} data-sel={sel ?? ''}>
        <svg className="im-wires" aria-hidden="true" width={lines.w} height={lines.h}>
          <defs>
            <marker id="im-tip" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 6 3 0 6z" /></marker>
          </defs>
          {lines.paths.map((p) => <path key={p.id} d={p.d} data-kind={p.kind} data-lamp={p.lamp} data-on={p.on ? '1' : '0'} markerEnd="url(#im-tip)" />)}
        </svg>
        <div className="im-zone im-home" aria-label="집">
          <h3 className="im-zh">집<span>리눅스 서버에 거의 모든 일이 몰려 있어요</span></h3>
          <div className="im-pair">
            <Plate n={node('macbook')} sel={sel} onPick={pick} now={now} />
            <Plate n={node('macmini')} sel={sel} onPick={pick} now={now} />
          </div>
          <Linux n={node('linux')} sel={sel} onPick={pick} now={now} />
          <Shelf n={node('hdd')} sel={sel} onPick={pick} now={now} />
          <div className="im-pair">
            <NasPlate n={node('nas')} sel={sel} onPick={pick} now={now} />
            <LlmPlate n={node('evo')} sel={sel} onPick={pick} now={now} />
          </div>
        </div>
        <div className="im-lane" aria-hidden="true" />
        <div className="im-right">
          <div className="im-zone im-aws" aria-label="서울 AWS">
            <h3 className="im-zh">서울 AWS<span>수집·감시, 그리고 새로 옮겨 가는 서버</span></h3>
            <div className="im-aws-grid">
              <Plate n={node('obcollector')} sel={sel} onPick={pick} now={now} />
              <Plate n={node('obxcollector')} sel={sel} onPick={pick} now={now} />
              <Plate n={node('s3')} sel={sel} onPick={pick} now={now} />
              <Rack n={node('watch')} sel={sel} onPick={pick} now={now} />
              <Plate n={node('quanthub')} sel={sel} onPick={pick} now={now} fresh />
              <Plate n={node('han')} sel={sel} onPick={pick} now={now} />
              <Plate n={node('ttari')} sel={sel} onPick={pick} now={now} fresh />
              <Plate n={node('bswife')} sel={sel} onPick={pick} now={now} />
            </div>
          </div>
          <div className="im-zone im-vercel" aria-label="Vercel">
            <h3 className="im-zh">Vercel<span>웹 7개 · 배포 상태는 측정 안 함</span></h3>
            <ul className="im-vl">
              {model.vercel.map((v) => <VercelRow key={v.id} v={v} sel={sel} onPick={pick} />)}
            </ul>
          </div>
        </div>
      </div>
      <div ref={detail} className="im-dwrap">
      {selNode && <Detail n={selNode} model={model} now={now} onClose={() => setSel(null)} onOpenCards={onOpenCards} />}
      {selVercel && <VercelDetail v={selVercel} onClose={() => setSel(null)} />}
      </div>
      <Ledger flows={model.flows} model={model} sel={sel} onPick={(id) => setSel(id)} />
      <p className="im-key">
        <span><i data-k="feed" />데이터</span><span><i data-k="backup" />백업</span><span><i data-k="depends" />기대는 곳</span><span><i data-k="move" />옮기는 중·병행</span><span><i data-k="plan" />계획</span>
        <span className="im-key-note">숫자는 수집기가 잰 값이고 옆에 잰 시각이 있어요. 누가 무엇을 돌리는지·흐름은 12/7 인프라 조사 문서 기준이에요.</span>
      </p>
    </section>
  );
}

/* ───────── the one sentence ───────── */

function Head({ model, now, onPick }: { model: InfraMapModel; now: number; onPick: (id: string) => void }) {
  const { head } = model;
  const top = head.tone === 'bad' || head.tone === 'warn';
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
      </div>
      <p className="im-when" data-testid="im-when">
        {model.read === 'loading' && '실측 읽는 중'}
        {model.read === 'error' && '실측 못 읽음'}
        {model.read === 'ok' && (model.liveAt ? <>실측 <time className="num" dateTime={model.liveAt}>{stamp(model.liveAt)}</time> · {relTime(model.liveAt, now)} · 3분마다</> : '수집기 기록 없음')}
      </p>
      {model.read === 'error' && <p className="im-banner" data-tone="bad" role="alert">실측을 읽지 못했어요 (허브가 수집기 파일을 못 읽음). 아래 장비와 흐름은 문서 기준 구성만이에요.</p>}
      {model.stale && <p className="im-banner" data-tone="warn" role="alert">마지막 실측이 {relTime(model.liveAt, now)} 값이에요 — 수집기가 멈췄을 수 있어요. 숫자를 지금 상태로 믿지 마세요.</p>}
    </header>
  );
}

/* ───────── plates ───────── */

function Lampd({ lamp }: { lamp: Lamp }) { return <i className="im-dot" data-lamp={lamp} aria-hidden="true" />; }

function plateProps(n: NodeLive, sel: string | null, onPick: (id: string) => void) {
  return {
    type: 'button' as const, 'data-node': n.def.id, 'data-lamp': n.lamp, 'aria-pressed': sel === n.def.id,
    'data-testid': `im-node-${n.def.id}`, onClick: () => onPick(n.def.id), title: n.def.role,
  };
}

/** The faceplate's first line: lamp, name, and on the right the state word (only when it is not plain 정상) and the age. */
function Top({ n, now, fresh, spec }: { n: NodeLive; now: number; fresh?: boolean; spec?: boolean }) {
  return (
    <span className="im-top">
      <Lampd lamp={n.lamp} />
      <span className="im-pn">{n.def.name}</span>
      {spec && n.def.spec && <span className="im-spec">{n.def.spec}</span>}
      {fresh && <em className="im-new">병행</em>}
      <span className="im-age">
        {n.lamp !== 'ok' && <span className="im-w" data-lamp={n.lamp}>{n.word}</span>}
        {n.at && <time className="num" dateTime={n.at}>{relTime(n.at, now)}</time>}
      </span>
    </span>
  );
}

function Figs({ figs }: { figs: NodeLive['figures'] }) {
  return figs.length > 0 ? <span className="im-figs">{figs.map((f) => <span key={f.k} data-hot={f.hot ? '1' : '0'}>{f.k} <b className="num">{f.v}</b></span>)}</span> : null;
}

function Plate({ n, sel, onPick, now, fresh }: { n: NodeLive; sel: string | null; onPick: (id: string) => void; now: number; fresh?: boolean }) {
  return (
    <button className="im-plate" {...plateProps(n, sel, onPick)}>
      <Top n={n} now={now} fresh={fresh} />
      {n.load && <Load l={n.load} small lamp={n.lamp} />}
      <Figs figs={n.figures.slice(0, 3)} />
      {!n.at && n.why && <span className="im-why">{n.why}</span>}
      {n.issues[0] && <span className="im-iss" data-tone={n.issues[0].tone}>{n.issues[0].say}</span>}
    </button>
  );
}

/** The load bar, scaled to the machine's cores: the frame is the cores, the bar the work queued. It runs out of its frame
 * when the machine is asked for more than it has — the Linux server's is many frames long. */
function Load({ l, small, lamp }: { l: LoadBar; small?: boolean; lamp: Lamp }) {
  const x = l.load / l.cores;
  const span = Math.min(8, Math.max(2, Math.ceil(x)));
  const frame = 100 / span;
  const bar = Math.min(100, (x / span) * 100);
  const over = x > 1;
  return (
    <span className="im-load" data-small={small ? '1' : '0'} data-over={over ? (lamp === 'bad' ? '2' : '1') : '0'}>
      <span className="im-lt" aria-hidden="true">
        <i className="im-lb" style={{ width: `${bar}%` }} />
        <i className="im-lf" style={{ width: `${frame}%` }} />
        {Array.from({ length: span - 1 }, (_, i) => <i key={i} className="im-lk" style={{ left: `${frame * (i + 1)}%` }} />)}
      </span>
      <span className="im-ll num">{small ? `일 ${fmt(l.load)} / 코어 ${l.cores}` : <>코어 <b>{l.cores}</b>개에 일 <b>{fmt(l.load)}</b>개 {over ? <>— 감당할 수 있는 양의 <b>{x.toFixed(1)}배</b></> : '— 여유 있어요'}</>}</span>
    </span>
  );
}
const fmt = (n: number) => (n >= 10 ? String(Math.round(n)) : n.toFixed(1));

function Linux({ n, sel, onPick, now }: { n: NodeLive; sel: string | null; onPick: (id: string) => void; now: number }) {
  const bots = [...new Map(n.def.runs.map((r) => [r.bot, r])).values()];
  return (
    <button className="im-plate im-linux" {...plateProps(n, sel, onPick)}>
      <Top n={n} now={now} spec />
      {n.load ? <Load l={n.load} lamp={n.lamp} /> : null}
      <Figs figs={n.figures} />
      {!n.at && n.why && <span className="im-why">{n.why}</span>}
      {n.issues.length > 0 && <span className="im-isl">{n.issues.map((i) => <span key={i.say} className="im-iss" data-tone={i.tone}>{i.say}</span>)}</span>}
      <span className="im-runs">
        {bots.map((r) => <span key={r.bot}>{r.bot}{r.paper && <em className="im-paper">PAPER ONLY</em>}</span>)}
      </span>
    </button>
  );
}

/** The backup HDDs as a row of upright tubes, filled to how full each one is; under each, its backup in one word. */
function Shelf({ n, sel, onPick, now }: { n: NodeLive; sel: string | null; onPick: (id: string) => void; now: number }) {
  const shelf = n.shelf ?? [];
  return (
    <button className="im-plate im-shelf" {...plateProps(n, sel, onPick)}>
      <Top n={n} now={now} spec />
      <span className="im-tubes">
        {shelf.map((k) => (
          <span key={k.mount} className="im-tube" data-node={`disk:${k.mount}`} data-lamp={k.lamp}>
            <span className="im-tg" aria-hidden="true"><i style={{ height: `${k.usedPct === null ? 0 : Math.max(2, Math.min(100, k.usedPct))}%` }} /></span>
            <span className="im-tl">{k.label}</span>
            <b className="num">{k.usedPct === null ? '—' : `${Math.round(k.usedPct)}%`}</b>
            {k.jobs.map((j) => j.run && <span key={j.def.id} className="im-tj" data-lamp={j.lamp}>{runWord(j.run)}</span>)}
          </span>
        ))}
      </span>
      {!n.at && n.why && <span className="im-why">{n.why}</span>}
    </button>
  );
}

const perS = (n: number) => `${n >= 100 ? Math.round(n) : n.toFixed(1)}`;
/** EVO: one line per model — up or not, slots in use, and a speed that says which speed it is. */
function LlmPlate({ n, sel, onPick, now }: { n: NodeLive; sel: string | null; onPick: (id: string) => void; now: number }) {
  return (
    <button className="im-plate im-box" {...plateProps(n, sel, onPick)}>
      <Top n={n} now={now} />
      {n.llm && n.llm.length > 0 ? (
        <span className="im-mrows">
          {n.llm.map((r) => (
            <span key={r.name} className="im-mrow" data-lamp={r.lamp}>
              <Lampd lamp={r.lamp} /><span className="im-mn">{r.name}</span>
              {r.up ? (
                <span className="im-mv num">{r.busy ? <b>생성 중 {r.busy}/{r.slots ?? '?'}</b> : `쉼 0/${r.slots ?? '?'}`}{r.busy && r.nowPerS !== null ? <> · <b>{perS(r.nowPerS)}</b>/초</> : r.avgPerS !== null ? <> · 평균 <b>{perS(r.avgPerS)}</b>/초</> : null}</span>
              ) : <span className="im-mv" data-lamp="bad">응답 없음</span>}
            </span>
          ))}
        </span>
      ) : n.why && <span className="im-why">{n.why}</span>}
      {n.issues[0] && n.lamp === 'bad' && !n.llm?.length && <span className="im-iss" data-tone="bad">{n.issues[0].say}</span>}
    </button>
  );
}

/** NAS: one line per mounted share with a thin fill bar; nothing mounted yet = 연결 전, said calmly. */
function NasPlate({ n, sel, onPick, now }: { n: NodeLive; sel: string | null; onPick: (id: string) => void; now: number }) {
  return (
    <button className="im-plate im-box" {...plateProps(n, sel, onPick)}>
      <Top n={n} now={now} />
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
      ) : n.why && <span className="im-why">{n.why}</span>}
      {n.issues[0] && n.lamp === 'bad' && <span className="im-iss" data-tone="bad">{n.issues[0].say}</span>}
    </button>
  );
}
const gbs = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}TB` : `${Math.round(n)}GB`);

/** The five account-watch boxes: one compact rack, a lamp each. */
function Rack({ n, sel, onPick, now }: { n: NodeLive; sel: string | null; onPick: (id: string) => void; now: number }) {
  return (
    <button className="im-plate im-rack" {...plateProps(n, sel, onPick)}>
      <Top n={n} now={now} />
      <span className="im-slots">
        {(n.rack ?? []).map((r) => <span key={r.id} data-lamp={r.lamp} title={r.name}><Lampd lamp={r.lamp} />{r.name.replace(/^빗썸 감시 /, '').replace(/ 감시$/, '')}</span>)}
      </span>
      {n.why && <span className="im-why">{n.why}</span>}
    </button>
  );
}

function VercelRow({ v, sel, onPick }: { v: VercelDef; sel: string | null; onPick: (id: string) => void }) {
  const id = `vercel:${v.id}`;
  return (
    <li>
      <button type="button" className="im-vr" data-node={id} data-dep={v.dep} data-broken={v.broken ? '1' : '0'} aria-pressed={sel === id} onClick={() => onPick(id)} data-testid={`im-node-${id}`}>
        <span className="im-vn">{v.name}</span>
        <span className="im-vd">{v.dep === 'linux' ? (v.broken ? '리눅스에 기댐 · 끊김?' : '리눅스에 기댐') : v.dep === 'aws' ? 'AWS DB' : v.dep === 'unknown' ? '미확인' : '독립'}</span>
      </button>
    </li>
  );
}

/* ───────── the opened machine ───────── */

const CARD_OF: Record<string, string | null> = { hdd: 'ib-backup', nas: 'ib-tailnet', evo: 'ib-tailnet', s3: null, watch: 'ib-sec-aws' };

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
      <p>{sub ?? `${n.def.role}${n.def.spec ? ` · ${n.def.spec}` : ''}`}</p>
      <button type="button" className="im-x" onClick={onClose} aria-label="닫기">닫기</button>
    </div>
  );
}

function Detail(p: { n: NodeLive; model: InfraMapModel; now: number; onClose: () => void; onOpenCards: (target: string | null) => void }) {
  const { n, onOpenCards } = p;
  const card = n.def.id in CARD_OF ? CARD_OF[n.def.id]! : n.def.live.kind === 'device' ? `ib-card-${n.def.live.slot}` : null;
  const body = n.def.id === 'hdd' ? <HddBody {...p} /> : n.def.live.kind === 'llm' ? <LlmBody {...p} /> : n.def.live.kind === 'nas' ? <NasBody {...p} /> : <DeviceBody {...p} />;
  return (
    <div className="im-detail" data-testid="im-detail" data-lamp={n.lamp} role="region" aria-label={`${n.def.name} 자세히`}>
      <DHead n={n} onClose={p.onClose} />
      {body}
      {card !== null && <button type="button" className="im-cards" data-testid="im-open-cards" onClick={() => onOpenCards(card)}>상세 카드에서 보기</button>}
    </div>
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
          <thead><tr><th>모델</th><th>상태</th><th className="r">처리 중</th><th className="r" data-c="opt">컨텍스트</th><th className="r">속도 (토큰/초)</th><th className="r" data-c="opt">지금까지 만든 토큰</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} data-lamp={r.lamp}>
                <td className="im-tn"><Lampd lamp={r.lamp} />{r.name}</td>
                <td className="im-st" data-lamp={r.lamp}>{r.up ? '응답' : r.error ?? '응답 없음'}</td>
                <td className="r num">{r.up && r.slots !== null ? `${r.busy ?? 0} / ${r.slots}` : '—'}{r.deferred ? <small> 대기 {r.deferred}</small> : null}</td>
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
  const plan = model.flows.find((f) => f.def.to === n.def.id && f.def.kind === 'plan');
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
      {plan && <p className="im-quiet">{plan.def.say}</p>}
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
      <p className="im-src" data-none="1">배포 상태는 측정 안 됨 — 허브에 Vercel 연결이 없어요</p>
      <p className="im-quiet">{v.depSay} (구성: 인프라 정리안 12/7 08:45)</p>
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
      <span className="im-fs">{f.def.say}</span>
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

interface Wire { id: string; d: string; kind: string; lamp: Lamp; on: boolean }

/** Orthogonal lines between `data-node` elements, measured from the DOM. Everything that reaches the Linux server or the
 * HDD shelf from the right runs down the lane between the two columns, each on its own track, sorted so none cross. */
function useWires(box: RefObject<HTMLDivElement | null>, model: InfraMapModel, sel: string | null): { w: number; h: number; paths: Wire[] } {
  const [out, setOut] = useState<{ w: number; h: number; paths: Wire[] }>({ w: 0, h: 0, paths: [] });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const draw = () => {
      const b = el.getBoundingClientRect();
      const lane = el.querySelector('.im-lane')?.getBoundingClientRect();
      if (!lane || lane.width < 8) { setOut({ w: 0, h: 0, paths: [] }); return; }
      const rect = (id: string) => {
        const n = el.querySelector(`[data-node="${CSS.escape(id)}"]`);
        if (!n) return null;
        const r = n.getBoundingClientRect();
        return { l: r.left - b.left, r: r.right - b.left, t: r.top - b.top, b: r.bottom - b.top, cx: (r.left + r.right) / 2 - b.left, cy: (r.top + r.bottom) / 2 - b.top };
      };
      const on = (f: FlowLive) => sel !== null && (f.def.from === sel || f.def.to === sel || (sel === 'hdd' && !!f.def.disk));
      const paths: Wire[] = [];
      const cross: { f: FlowLive; s: NonNullable<ReturnType<typeof rect>>; t: NonNullable<ReturnType<typeof rect>> }[] = [];
      for (const f of model.flows) {
        const toDisk = f.def.disk ? `disk:${f.def.disk}` : null;
        const s = rect(f.def.from);
        const t = rect(toDisk ?? f.def.to);
        if (!s || !t) continue;
        const base = { id: f.def.id, kind: f.def.kind, lamp: f.lamp, on: on(f) };
        if (s.l >= lane.right - b.left - 1 && t.r <= lane.left - b.left + 1) { cross.push({ f, s, t: f.def.to === 'hdd' ? (rect('hdd') ?? t) : t }); continue; }
        if (f.def.from === 'linux' && toDisk) {
          // straight down from the Linux plate onto the tube
          paths.push({ ...base, d: `M${t.cx} ${s.b} V${t.t + 2}` });
        } else if (f.def.from === 'linux' && f.def.to === 'macbook') {
          paths.push({ ...base, d: `M${t.cx} ${s.t} V${t.b + 2}` });
        } else if (f.def.from === 'linux' && f.def.to === 'nas') {
          const x = Math.max(4, s.l - 14);
          paths.push({ ...base, d: `M${s.l} ${s.cy + 24} H${x} V${t.cy} H${t.l - 2}` });
        } else if (f.def.to === 's3' || f.def.from === 'obcollector') {
          paths.push({ ...base, d: `M${s.cx} ${s.b} V${t.t - 2}` });
        }
      }
      // the lane: entries on the left target's right edge spread out in the order of their sources
      const into = cross.sort((a, z) => a.s.cy - z.s.cy);
      const byTarget = new Map<string, typeof into>();
      for (const c of into) { const k = c.f.def.to; byTarget.set(k, [...(byTarget.get(k) ?? []), c]); }
      const ty = new Map<string, number>();
      for (const [, list] of byTarget) {
        const t = list[0]!.t;
        const lo = t.t + 18, hi = Math.max(lo, t.b - 18);
        list.forEach((c, i) => ty.set(c.f.def.id, list.length === 1 ? Math.min(hi, Math.max(lo, c.s.cy)) : lo + ((hi - lo) * i) / (list.length - 1)));
      }
      // tracks: lines going down take tracks left to right from the top, lines going up right to left from the bottom
      const L = lane.left - b.left, W = lane.width;
      const n = into.length;
      into.forEach((c, i) => {
        const y = ty.get(c.f.def.id)!;
        const down = y >= c.s.cy;
        const k = down ? i : n - 1 - i;
        const x = L + 8 + ((W - 16) * (n > 1 ? k / (n - 1) : 0.5));
        paths.push({ id: c.f.def.id, kind: c.f.def.kind, lamp: c.f.lamp, on: on(c.f), d: `M${c.s.l} ${c.s.cy} H${x} V${y} H${c.t.r + 2}` });
      });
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
