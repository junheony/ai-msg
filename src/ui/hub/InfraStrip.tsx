import type { InfraDevice, InfraDisk, InfraTailDevice, InfraView } from '../../shared/infra-health';
import { INFRA_DISK_WARN_PCT } from '../../shared/infra-health';
import { relTime } from './time';
import './infra.css';

const KST_STAMP = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const pct = (n: number | null): string => (n === null ? '—' : `${Math.round(n)}%`);
const gb = (n: number | null): string => (n === null ? '—' : n >= 1000 ? `${(n / 1000).toFixed(1)}TB` : n < 10 ? `${n.toFixed(1)}GB` : `${Math.round(n)}GB`);
const diskTone = (n: number | null): 'ok' | 'warn' | 'bad' | 'none' => (n === null ? 'none' : n > 95 ? 'bad' : n > INFRA_DISK_WARN_PCT ? 'warn' : 'ok');

/** The state of one device in a word: the word is always there, colour only marks the square. */
export function deviceState(d: InfraDevice): { lamp: 'bad' | 'warn' | 'ok' | 'none'; word: string } {
  if (d.online === false) return { lamp: 'bad', word: '꺼짐' };
  if (d.warnings.some((w) => w.kind !== 'stale')) return { lamp: 'warn', word: '확인' };
  if (d.measuredAt === null) return { lamp: 'none', word: '확인 불가' };
  if (d.warnings.length) return { lamp: 'warn', word: '오래됨' };
  return { lamp: 'ok', word: '정상' };
}
const worstDisk = (d: InfraDevice): InfraDisk | null => d.disks.reduce<InfraDisk | null>((m, k) => (k.usedPct !== null && (m === null || k.usedPct > (m.usedPct ?? -1)) ? k : m), null);

function Bar({ v }: { v: number | null }) {
  const t = diskTone(v);
  return <span className="ib-bar" data-tone={t} aria-hidden="true"><i style={{ width: `${v === null ? 0 : Math.min(100, Math.max(0, v))}%` }} /></span>;
}

function Disks({ disks }: { disks: InfraDisk[] }) {
  if (disks.length === 0) return <p className="ib-memo">디스크 값을 읽지 못했어요</p>;
  return (
    <ul className="ib-disks">
      {disks.map((k) => (
        <li key={k.mount} data-tone={diskTone(k.usedPct)} data-off={k.usedPct === null ? '1' : '0'}>
          <span className="ib-dm">{k.mount}</span>
          <Bar v={k.usedPct} />
          <b className="ib-dp num">{k.usedPct === null ? (k.note ?? '—') : pct(k.usedPct)}</b>
          <span className="ib-dl num">{k.availGb !== null ? `남은 ${gb(k.availGb)}` : ''}</span>
        </li>
      ))}
    </ul>
  );
}

const memLine = (d: InfraDevice): string => (d.memAvailGb === null ? '—' : `${gb(d.memAvailGb)} 남음${d.memTotalGb !== null ? ` / ${gb(d.memTotalGb)}` : ''}`);
const loadLine = (d: InfraDevice): string => (d.load1 === null ? '—' : `${d.load1.toFixed(1)}${d.cores ? ` / 코어 ${d.cores}` : ''}`);

/** The reasons on a card: one line for all full disks (the bars below show which), every other warning as it is. */
export function whyLines(d: InfraDevice): string[] {
  const full = d.disks.filter((k) => k.usedPct !== null && k.usedPct > INFRA_DISK_WARN_PCT);
  const rest = d.warnings.filter((w) => w.kind !== 'disk').map((w) => w.say);
  return full.length ? [`디스크 ${full.length}곳이 ${INFRA_DISK_WARN_PCT}%를 넘었어요 — ${full.map((k) => `${k.mount} ${Math.round(k.usedPct ?? 0)}%`).join(' · ')}`, ...rest] : rest;
}

function Card({ d, now }: { d: InfraDevice; now: number }) {
  const s = deviceState(d);
  const why = whyLines(d);
  return (
    <li className="ib-card" data-lamp={s.lamp} data-testid={`ib-card-${d.id}`} data-wide={d.disks.length > 3 ? '1' : '0'}>
      <div className="ib-top"><span className="ib-name">{d.name}</span><span className="ib-word"><i className="ib-mark" aria-hidden="true" />{s.word}</span></div>
      {why.length > 0 && <ul className="ib-why">{why.map((t) => <li key={t}>{t}</li>)}</ul>}
      <dl className="ib-nums">
        <div><dt>CPU</dt><dd className="num">{pct(d.cpuPct)}</dd></div>
        <div><dt>메모리</dt><dd className="num">{memLine(d)}</dd></div>
        <div><dt>부하</dt><dd className="num">{loadLine(d)}</dd></div>
      </dl>
      {d.online !== false && <Disks disks={d.disks} />}
      {d.memo && <p className="ib-memo">{d.memo}</p>}
      <p className="ib-at">{d.measuredAt ? `측정 ${relTime(d.measuredAt, now)}` : '측정값 없음'}{d.source === 'quant' ? ' · Quant 점검' : ''}</p>
    </li>
  );
}

function Row({ d }: { d: InfraDevice }) {
  const w = worstDisk(d);
  return (
    <li className="ib-row" data-testid={`ib-row-${d.id}`}>
      <span className="ib-rname"><i className="ib-mark" data-lamp="ok" aria-hidden="true" />{d.name}</span>
      <span className="ib-rv"><em>CPU</em><b className="num">{pct(d.cpuPct)}</b></span>
      <span className="ib-rv"><em>메모리</em><b className="num">{d.memAvailGb === null ? '—' : `${gb(d.memAvailGb)} 남음`}</b></span>
      <span className="ib-rv"><em>디스크</em><b className="num">{w ? `${pct(w.usedPct)} (${w.mount})` : '—'}</b></span>
    </li>
  );
}

function seenText(t: InfraTailDevice, now: number): string {
  if (t.online) return '켜져 있어요';
  if (!t.lastSeen) return '꺼져 있어요';
  return `${relTime(t.lastSeen, now)} 마지막 접속 · ${KST_STAMP.format(new Date(t.lastSeen))}`;
}

function Chip({ t, now }: { t: InfraTailDevice; now: number }) {
  return (
    <li className="ib-chip" data-lamp={t.online ? 'ok' : t.pinned ? 'bad' : 'none'} data-pinned={t.pinned ? '1' : '0'} title={seenText(t, now)}>
      <i className="ib-mark" aria-hidden="true" />
      <span className="ib-cn">{t.name}</span>
      <span className="ib-cs">{t.online ? '켜짐' : '꺼짐'}</span>
      {!t.online && <span className="ib-cl">{t.lastSeen ? relTime(t.lastSeen, now) : ''}</span>}
    </li>
  );
}

/** 개요 맨 위 인프라 상태판: 테일넷 먼저, 그 아래 확인할 기기 카드, 정상 기기는 한 줄씩, 못 읽은 곳은 접어서. */
export function InfraStrip({ view, now }: { view: InfraView | null | undefined; now: number }) {
  if (view === undefined) return null;
  if (view === null) return <section className="ib" data-testid="infra-board" aria-label="인프라 상태"><p className="ib-empty">인프라 상태를 읽지 못했어요 · 허브가 새 버전이 아니거나 수집기 파일이 아직 없어요</p></section>;
  const cards = view.devices.filter((d) => deviceState(d).lamp === 'bad' || deviceState(d).lamp === 'warn');
  const rows = view.devices.filter((d) => deviceState(d).lamp === 'ok');
  const unread = view.devices.filter((d) => deviceState(d).lamp === 'none');
  const t = view.tailnet;
  const pinned = t.devices.filter((x) => x.pinned);
  const rest = t.devices.filter((x) => !x.pinned);
  const n = view.summary.warnings;
  const sayAll = n === 0 ? '모두 정상이에요' : `확인할 곳 ${view.summary.devicesWithWarn}곳 · 경고 ${n}건`;
  const src = view.sources.map((s) => `${s.id === 'msg' ? 'MSG 수집기' : 'Quant 점검'} ${s.asOf ? relTime(s.asOf, now) : (s.note ?? '값 없음')}`).join(' · ');
  return (
    <section className="ib" data-testid="infra-board" data-warn={n > 0 ? '1' : '0'} aria-label="인프라 상태">
      <header className="ib-head">
        <h2 className="ib-h">서버·기기 상태</h2>
        <p className="ib-say" data-warn={n > 0 ? '1' : '0'}><b>{sayAll}</b></p>
      </header>
      <div className="ib-tail" data-testid="ib-tailnet">
        <p className="ib-tl"><b>테일넷</b>{t.ok ? <span className="num"> 켜진 기기 {view.summary.tailOnline} / {view.summary.tailTotal}대</span> : <span> {t.error ?? '읽지 못했어요'}</span>}{view.summary.tailKeyOffline > 0 && <span className="ib-tw"> · 내 기기 {view.summary.tailKeyOffline}대 꺼짐</span>}</p>
        {t.ok && (
          <>
            <ul className="ib-chips">{pinned.map((x) => <Chip key={x.name} t={x} now={now} />)}</ul>
            {rest.length > 0 && (
              <details className="ib-more"><summary>나머지 {rest.length}대 보기 <span className="ib-quiet">(꺼진 기기는 마지막 접속 시각)</span></summary>
                <ul className="ib-chips">{rest.map((x) => <Chip key={x.name} t={x} now={now} />)}</ul>
              </details>
            )}
          </>
        )}
      </div>
      {cards.length > 0 && <ul className="ib-cards">{cards.map((d) => <Card key={d.id} d={d} now={now} />)}</ul>}
      {rows.length > 0 && <ul className="ib-rows" aria-label="정상인 기기">{rows.map((d) => <Row key={d.id} d={d} />)}</ul>}
      {unread.length > 0 && (
        <details className="ib-unread" data-testid="ib-unread"><summary>확인 불가 {unread.length}곳 (값을 못 읽었어요)</summary>
          <ul>{unread.map((d) => <li key={d.id}><b>{d.name}</b> · {d.memo ?? '값 없음'}</li>)}</ul>
        </details>
      )}
      <p className="ib-foot">{src} · 읽기만 해요 (끄거나 바꾸지 않아요) · 기준: 디스크 {INFRA_DISK_WARN_PCT}% 넘음, 리눅스 서버 남은 메모리 30GB 미만, 기기 꺼짐</p>
    </section>
  );
}
