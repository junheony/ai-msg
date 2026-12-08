/**
 * QUANT 탭 「오더북 수집」 묶음 (오너 12/06 19:19 "MSG 퀀트탭에 붙이라니까"): 수집 품질(열린 문제 맨 위 · 기존/새 서버별 거래소) ·
 * 수집 서버 2대 CPU/메모리/디스크 · 디스크 정리 진행 · 디떱 IOC 실시간 채점. 모두 읽기 전용, 접지 않고 펼쳐 둔다.
 * 서버 숫자는 인프라 상태판 자료(useInfra)에서, 없으면 수집 품질 점검이 같이 적은 값에서. 둘 다 없으면 「아직 자료 없음」.
 */
import type { InfraDevice, InfraView } from '../../shared/infra-health';
import { useInfra } from './infraApi';
import './quant-collect.css';
import type { QcHost, QcMarket, QcOffload, QcIoc, QcQuality, QcServerKey, QcTone, QuantCollectView } from '../../shared/quant-collect';
import { diskName } from '../../shared/quant-names';
import { quantText } from './quantText';

const KST = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
export function kst(iso: string | null): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '—';
  const p = Object.fromEntries(KST.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.month}/${p.day} ${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
}
export function ago(iso: string | null, now: number): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '';
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 48 * 60 ? `${Math.floor(m / 60)}시간 전` : `${Math.floor(m / 1440)}일 전`;
}
const int = (n: number | null): string => (n === null ? '—' : Math.round(n).toLocaleString('en-US'));
const gb = (n: number | null): string => (n === null ? '—' : n >= 1000 ? `${(n / 1000).toFixed(1)}TB` : n < 0.05 ? '0GB' : n < 10 ? `${n.toFixed(1)}GB` : `${Math.round(n)}GB`);
const pctText = (n: number | null): string => (n === null ? '—' : `${Math.round(n)}%`);

function Pill({ tone, children }: { tone: QcTone; children: string }) {
  return <span className={`qc-pill ${tone}`}><i aria-hidden="true" />{children}</span>;
}

/** 받는 종목 / 상장: 비율 막대는 100%에서 멈추고 숫자는 그대로. */
function Coverage({ m }: { m: QcMarket }) {
  const w = m.pct === null ? 0 : Math.min(100, Math.max(0, m.pct));
  const low = m.tone !== 'ok' && m.pct !== null && m.pct < 97;
  const picked = m.tone === 'ok' && m.target !== null && m.listed !== null && m.target < m.listed * 0.97;
  return (
    <span className="qc-cov">
      <span className="qc-cov-n num"><b>{int(m.now)}</b> / {int(m.listed)}</span>
      <span className={`qc-cov-bar${low ? ' low' : ''}`} aria-hidden="true"><i style={{ width: `${w}%` }} /></span>
      {picked && <span className="qc-cov-note">고른 {int(m.target)}개만 받는 시장 · 기준대로 받는 중</span>}
    </span>
  );
}

function MarketRow({ m }: { m: QcMarket }) {
  return (
    <li className={`qc-mkt ${m.tone}`}>
      <span className="qc-mkt-name">{m.name}</span>
      <Pill tone={m.tone}>{m.word}</Pill>
      <Coverage m={m} />
      {m.issues.length > 0 && <ul className="qc-mkt-why">{m.issues.map((t) => <li key={t}>{t}</li>)}</ul>}
    </li>
  );
}

interface HostRead { cpu: string; mem: string; disk: string; at: string | null; from: 'infra' | 'quality' | null; tone: QcTone }
export function hostRead(dev: InfraDevice | undefined, q: QcHost | null): HostRead {
  const measured = dev && (dev.cpuPct !== null || dev.load1 !== null || dev.memAvailGb !== null || dev.disks.some((d) => d.usedPct !== null));
  if (dev && measured) {
    const data = dev.disks.filter((d) => d.usedPct !== null).sort((a, b) => (b.usedPct ?? 0) - (a.usedPct ?? 0));
    const top = data.find((d) => /data/.test(d.mount)) ?? data[0];
    const worst = data[0]?.usedPct ?? null;
    return {
      cpu: dev.cpuPct !== null ? `${Math.round(dev.cpuPct)}%${dev.cores ? ` · 코어 ${dev.cores}` : ''}` : dev.load1 !== null ? `부하 ${dev.load1.toFixed(1)}` : '—',
      mem: dev.memAvailGb === null ? '—' : `${gb(dev.memAvailGb)} 남음${dev.memTotalGb ? ` / ${gb(dev.memTotalGb)}` : ''}`,
      disk: top ? `${diskName(top.mount)} ${pctText(top.usedPct)}${top.availGb !== null ? ` · 남은 ${gb(top.availGb)}` : ''}` : '—',
      at: dev.measuredAt, from: 'infra',
      tone: dev.online === false ? 'bad' : worst !== null && worst > 85 ? 'warn' : dev.warnings.some((w) => w.kind === 'stale') ? 'warn' : 'ok',
    };
  }
  if (q) return {
    cpu: q.cpuPct !== null ? `${Math.round(q.cpuPct)}%` : q.load1 !== null ? `부하 ${q.load1.toFixed(1)}` : '—',
    mem: q.memAvailGb === null ? '—' : `${gb(q.memAvailGb)} 남음`,
    disk: q.diskPct === null ? '—' : `${pctText(q.diskPct)}${q.diskFreeGb !== null ? ` · 남은 ${gb(q.diskFreeGb)}` : ''}`,
    at: null, from: 'quality', tone: q.diskPct !== null && q.diskPct > 85 ? 'warn' : 'ok',
  };
  return { cpu: '—', mem: '—', disk: '—', at: null, from: null, tone: 'none' };
}

const SLOT: Record<QcServerKey, string | null> = { old: 'obcollector', new: 'obxcollector', other: null };
const SERVER_SUB: Record<QcServerKey, string> = { old: '오더북 수집 AWS', new: '두 번째 오더북 수집 AWS', other: '' };

function ServerCol({ g, q, infra, now }: { g: QcQuality['groups'][number]; q: QcQuality; infra: InfraView | null | undefined; now: number }) {
  const slot = SLOT[g.server];
  const dev = slot ? infra?.devices.find((d) => d.id === slot) : undefined;
  const h = g.server === 'other' ? null : hostRead(dev, g.server === 'old' ? q.hosts.old : q.hosts.new);
  const ok = g.markets.filter((m) => m.tone === 'ok').length;
  const sorted = [...g.markets].sort((a, b) => (a.tone === 'ok' ? 1 : 0) - (b.tone === 'ok' ? 1 : 0));
  return (
    <section className="qc-server" aria-label={g.title} data-testid={`qc-server-${g.server}`}>
      <div className="qc-server-head">
        <h3>{g.title}</h3>
        <span className="qc-server-count">{g.markets.length}곳 중 {ok}곳 정상</span>
      </div>
      {SERVER_SUB[g.server] && <p className="qc-sub">{SERVER_SUB[g.server]}</p>}
      {h && (h.from === null
        ? <p className="qc-host-empty">서버 CPU · 메모리 · 디스크: 아직 자료 없음</p>
        : <dl className={`qc-host ${h.tone}`}>
            <div><dt>CPU</dt><dd className="num">{h.cpu}</dd></div>
            <div><dt>메모리</dt><dd className="num">{h.mem}</dd></div>
            <div><dt>디스크</dt><dd className="num">{h.disk}</dd></div>
            {h.at && <div className="qc-host-at"><dt>측정</dt><dd>{kst(h.at)} · {ago(h.at, now)}</dd></div>}
          </dl>)}
      <ul className="qc-mkts">{sorted.map((m) => <MarketRow key={m.name} m={m} />)}</ul>
    </section>
  );
}

export function QualityBlock({ q, infra, now }: { q: QcQuality; infra: InfraView | null | undefined; now: number }) {
  return (
    <section className="qo-status qc" id="quant-collect" data-testid="quant-collect" aria-label="오더북 수집 품질">
      <div className="qo-heading"><h2>오더북 수집 품질</h2><span>{q.at ? `점검 ${kst(q.at)} · ${ago(q.at, now)} · 5분마다 다시 점검` : '읽기 전용'}</span></div>
      {!q.ok ? <p className="qc-empty">{q.why}</p> : <>
        <div className="qc-verdict">
          <Pill tone={q.tone}>{q.word}</Pill>
          <p>
            <b>{q.totals.markets}곳 중 {q.totals.okMarkets}곳 정상</b>
            {q.summary && ` · ${q.summary}`}
            {` · 받는 종목 ${int(q.totals.symbols)}개 (상장 ${int(q.totals.listed)}개)`}
          </p>
          {q.stale && <p className="qc-stale">점검 자료가 {ago(q.at, now) || '오래'} 것이에요 — 15분 넘게 새 점검이 없어요</p>}
        </div>
        {q.issues.length > 0
          ? <ol className="qc-issues" aria-label="열린 문제">{q.issues.map((i, n) => (
              <li key={`${i.text}#${n}`}><p>{i.text}</p><span>{[i.since ? `${i.since.replace(/^(\d{2})-(\d{2})/, '$1/$2')}부터` : '', i.alerted === true ? '텔레그램 알림 보냄' : i.alerted === false ? '아직 알림 안 보냄' : ''].filter(Boolean).join(' · ')}</span></li>
            ))}</ol>
          : <p className="qc-noissue">열린 문제 없음</p>}
        <div className="qc-servers">{q.groups.map((g) => <ServerCol key={g.server} g={g} q={q} infra={infra} now={now} />)}</div>
        <p className="qc-foot">
          수집 프로그램 {q.procs.total}개 중 {q.procs.running}개 돌아가는 중
          {q.procs.notRunning.length > 0 && ` · 멈춤: ${q.procs.notRunning.join(', ')}`}
          {q.procs.restarted.length > 0 ? ` · 재시작: ${q.procs.restarted.join(', ')}` : ' · 재시작 없음'}
          {' · 받는 종목 / 상장 종목, 막대는 상장 대비 비율'}
        </p>
      </>}
    </section>
  );
}

const LOG_FIRST = 6;
export function OffloadBlock({ o, infra, now }: { o: QcOffload; infra: InfraView | null | undefined; now: number }) {
  const linux = infra?.devices.find((d) => d.id === 'linux');
  const rows = o.before.map((b) => {
    const live = linux?.disks.find((d) => d.mount === b.disk);
    const last = o.after.find((a) => a.disk === b.disk);
    return { disk: b.disk, before: b.pct, last: last ? `${last.pct}%` : '—', live: live && live.usedPct !== null ? `${Math.round(live.usedPct)}%` : '—', liveN: live?.usedPct ?? null, free: live?.availGb ?? null };
  });
  return (
    <section className="qo-status qc-off" data-testid="quant-offload" aria-label="디스크 정리 진행">
      <div className="qo-heading"><h2>디스크 정리 진행</h2><span>{o.at ? `Quant 기록 ${kst(o.at)} · ${ago(o.at, now)}` : '읽기 전용 · Quant 담당'}</span></div>
      {!o.ok ? <p className="qc-empty">{o.why}</p> : <>
        <div className="qc-verdict">
          <Pill tone={o.counts.failed > 0 ? 'warn' : o.done ? 'ok' : 'none'}>{o.done ? '한 바퀴 끝' : '진행 중'}</Pill>
          <p><b>옮기고 원본 지운 것 {o.counts.moved}건</b>{o.counts.failed > 0 && ` · 체크섬이 안 맞아 원본을 그대로 둔 것 ${o.counts.failed}건`}{o.started && ` · 시작 ${o.started}`}</p>
        </div>
        {rows.length > 0 && (
          <table className="qc-disk">
            <thead><tr><th scope="col">디스크</th><th scope="col">시작 전</th><th scope="col">마지막 기록</th><th scope="col">지금</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.disk} className={r.liveN !== null && r.liveN > 95 ? 'bad' : r.liveN !== null && r.liveN > 85 ? 'warn' : ''}>
                <th scope="row">{diskName(r.disk)}</th><td className="num">{r.before || '—'}</td><td className="num">{r.last}</td>
                <td className="num"><b>{r.live}</b>{r.free !== null && <span> · 남은 {gb(r.free)}</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        {o.log.length > 0 && <>
          <h3 className="qc-h3">진행 기록 · 최신순</h3>
          <ol className="qc-log">{o.log.slice(0, LOG_FIRST).map((l, i) => <li key={`${l.at}#${i}`} className={l.tone}><time>{l.at}</time><span>{quantText(l.text)}</span></li>)}</ol>
          {o.log.length > LOG_FIRST && <details className="qc-more"><summary>이전 기록 {o.log.length - LOG_FIRST}줄</summary><ol className="qc-log">{o.log.slice(LOG_FIRST).map((l, i) => <li key={`${l.at}#${i}`} className={l.tone}><time>{l.at}</time><span>{quantText(l.text)}</span></li>)}</ol></details>}
        </>}
        {o.sections.length > 0 && <details className="qc-more"><summary>정리 계획 · 남긴 것 · 이유 전체</summary>{o.sections.map((s) => <div className="qc-doc" key={s.heading}><h4>{quantText(s.heading)}</h4>{s.lines.map((l, i) => <p key={i}>{quantText(l)}</p>)}</div>)}</details>}
      </>}
    </section>
  );
}

export function IocBlock({ i, now }: { i: QcIoc; now: number }) {
  return (
    <section className="qo-status qc-ioc" data-testid="quant-ioc-live" aria-label="IOC 실시간 채점">
      <div className="qo-heading"><h2>디떱 IOC 실시간 채점</h2><span>{i.at ? `피드 ${kst(i.at)} · ${ago(i.at, now)}` : '읽기 전용'}</span></div>
      {!i.ok ? <p className="qc-empty">{i.why}</p> : <>
        {i.oneLine && <p className="qc-one">{quantText(i.oneLine)}</p>}
        {i.stale && <p className="qc-stale">피드가 30분 넘게 갱신되지 않았어요</p>}
        {i.latest.length > 0 && <dl className="qc-tiles">{i.latest.map((t) => <div key={t.label}><dt>{t.label}</dt><dd className="num">{t.value}</dd>{t.note && <dd className="qc-tile-note">{t.note}</dd>}</div>)}
          {i.target && <div><dt>맞힌 비율 50% 목표</dt><dd className="qc-word">{i.target.word}</dd>{i.target.note && <dd className="qc-tile-note">{i.target.note}</dd>}</div>}
        </dl>}
        {i.jobs.length > 0 && <>
          <h3 className="qc-h3">실시간 종이 채점 {i.jobs.length}개 · 주문 없음</h3>
          <ul className="qc-jobs">{i.jobs.map((j) => (
            <li key={j.name}>
              <div className="qc-job-head"><b>{quantText(j.name)}</b><Pill tone={j.graderTone}>{j.grader}</Pill></div>
              <p>{quantText(j.conclusion)}</p>
              <span>{quantText(j.state)} · 갱신 {kst(j.at)}</span>
            </li>
          ))}</ul>
        </>}
        {i.trial.length > 0 && <dl className="qc-trial">{i.trial.map((t) => <div key={t.label}><dt>{t.label} 손익</dt><dd className={`num ${/^−/.test(t.value) ? 'down' : /^\+/.test(t.value) ? 'up' : ''}`}>{t.value}</dd>{t.note && <dd className="qc-tile-note">{t.note}</dd>}</div>)}</dl>}
      </>}
    </section>
  );
}

/** 탭 맨 위 한 줄: 수집 품질 결론 + 첫 열린 문제, 누르면 아래 묶음으로. */
export function QuantCollectStrip({ v }: { v: QuantCollectView }) {
  const q = v.quality;
  const first = q.issues[0]?.text;
  return (
    <a className={`qc-strip ${q.ok ? q.tone : 'none'}`} href="#quant-collect" data-testid="quant-collect-strip">
      <span className="qc-strip-k">오더북 수집</span>
      <b>{q.ok ? q.word : '자료 없음'}</b>
      <span className="qc-strip-t">{q.ok ? (q.issues.length ? `열린 문제 ${q.issues.length}건 — ${first}` : `${q.totals.markets}곳 중 ${q.totals.okMarkets}곳 정상`) : (q.why ?? '')}</span>
      <span className="qc-strip-go" aria-hidden="true">↓</span>
    </a>
  );
}

/** `infra` is for tests/previews; on the live page the board's own poll (GET /api/hub/infra, once a minute) fills it. */
export function QuantCollect({ v, now, infra }: { v: QuantCollectView; now: number; infra?: InfraView | null }) {
  const polled = useInfra();
  return infra !== undefined ? <CollectBody v={v} infra={infra} now={now} /> : <CollectBody v={v} infra={polled} now={now} />;
}

function CollectBody({ v, infra, now }: { v: QuantCollectView; infra: InfraView | null | undefined; now: number }) {
  return (
    <div className="qc-wrap" data-testid="quant-collect-group">
      <QualityBlock q={v.quality} infra={infra} now={now} />
      <OffloadBlock o={v.offload} infra={infra} now={now} />
      <IocBlock i={v.ioc} now={now} />
    </div>
  );
}
