/**
 * AWS 오더북 수집기 · ETH/Base/BSC 노드 · NEXUS 소비 — 시스템 화면(/sys#aws-health) 안 구획.
 * 데이터: 허브 `GET /api/hub/aws-health` 하나(로컬 정화 스냅샷의 재읽기). 새로고침 버튼도 그 캐시를 다시 묻는 것뿐, 원격 수집을 돌리지 않는다.
 * 상태를 지어내지 않는다: 어댑터 미배포(404) · 로그인 필요(401) · 스냅샷 없음/깨짐 · 오래됨 · 셀 없음 · 셀 오류를 전부 다른 글자로 보인다.
 * 그래프 없음(이력 API 없음). 중첩 스크롤은 표 가로 넘침(.nxa-tw)만. 글자 ≥ 14px.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { AwsHealthView } from '../../../shared/aws-health-types';
import { CH_KO, NODE_KO, channelSummary, channelTitle, channelsTone, chNeedsLook, collectorView, envelope, fmtAge, fmtKst, fmtNum, nexusView, nodeRows, unclaimedKeys, type Cell, type Tone } from './awsHealth';
import './aws-health.css';

export const AWS_HEALTH_URL = '/api/hub/aws-health';
export const AWS_HEALTH_POLL_MS = 60_000;

export interface AwsFetchState { view: AwsHealthView | null; http: number | null; err: string | null; at: number | null; loading: boolean; n: number }

/** Polls the hub endpoint (same-origin cookie). `refresh()` re-asks the hub cache only. */
/** 기본 fetch — 모듈 수준 상수여야 한다. 렌더마다 새 함수를 만들면 load/useEffect 가 매 렌더 다시 돌아 요청 폭주(스크래치 검증에서 1초에 수백 GET)가 난다. */
const defaultFetch: typeof fetch = (input, init) => fetch(input, init);
export function useAwsHealth(everyMs = AWS_HEALTH_POLL_MS, fetchFn: typeof fetch = defaultFetch): AwsFetchState & { refresh: () => void } {
  const [st, setSt] = useState<AwsFetchState>({ view: null, http: null, err: null, at: null, loading: true, n: 0 });
  const alive = useRef(true);
  const load = useCallback(async () => {
    setSt((s) => ({ ...s, loading: true }));
    try {
      const r = await fetchFn(AWS_HEALTH_URL, { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } });
      if (!alive.current) return;
      if (r.status === 404) { setSt((s) => ({ ...s, http: 404, err: '허브 서버에 aws-health 어댑터가 아직 없다(서버 재시작 전)', at: Date.now(), loading: false, n: s.n + 1 })); return; }
      if (r.status === 401) { setSt((s) => ({ ...s, http: 401, err: '허브 로그인 필요', at: Date.now(), loading: false, n: s.n + 1 })); return; }
      if (!r.ok) { setSt((s) => ({ ...s, http: r.status, err: `HTTP ${r.status}`, at: Date.now(), loading: false, n: s.n + 1 })); return; }
      const j = (await r.json()) as AwsHealthView;
      if (!j || typeof j !== 'object' || typeof j.ready !== 'boolean') throw new Error('응답 형식 오류');
      setSt((s) => ({ view: j, http: 200, err: null, at: Date.now(), loading: false, n: s.n + 1 }));
    } catch (e) {
      if (!alive.current) return;
      setSt((s) => ({ ...s, http: s.http, err: e instanceof Error ? e.message : '연결 실패', at: Date.now(), loading: false, n: s.n + 1 }));
    }
  }, [fetchFn]);
  useEffect(() => {
    alive.current = true;
    void load();
    const t = everyMs > 0 ? setInterval(() => { void load(); }, everyMs) : null;
    return () => { alive.current = false; if (t) clearInterval(t); };
  }, [load, everyMs]);
  return { ...st, refresh: () => { void load(); } };
}

const Pill = ({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string }) => <span className={`nxa-pill ${tone}`} title={title}>{children}</span>;
const Kst = ({ iso }: { iso: string | null }) => <time dateTime={iso ?? undefined} title={iso ?? '관측 시각 없음'}>{fmtKst(iso)}</time>;

function CellRow({ c }: { c: Cell }) {
  return (
    <div className={`nxa-cell ${c.tone}`} data-key={c.key} title={c.key}>
      <span className="k">{c.label}</span>
      <span className="v">{c.text}{c.error ? <small className="e"> · {c.error}</small> : null}</span>
      <small className="t">{c.present ? <Kst iso={c.asOf} /> : '스냅샷에 없음'}</small>
    </div>
  );
}

/** Every metric a section claims, in one fold: key · value · source · as_of · error. The reader can check a claim without a shell. */
function Evidence({ cells, label }: { cells: Cell[]; label: string }) {
  return (
    <details className="nxa-ev">
      <summary>근거 {cells.length}개 — {label} (키 · 값 · 출처 · 관측 시각 · 오류)</summary>
      <div className="nxa-tw">
        <table className="nxa-t ev">
          <thead><tr><th>키</th><th>값</th><th>출처(source)</th><th>관측 KST</th><th>오류</th></tr></thead>
          <tbody>
            {cells.map((c) => (
              <tr key={c.key} className={c.error ? 'bad' : ''}>
                <td><code>{c.key}</code></td><td>{c.text}{c.unit ? <small> {c.unit}</small> : null}</td><td>{c.source ?? '—'}</td><td><Kst iso={c.asOf} /></td><td>{c.error ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function AwsHealth({ pollMs = AWS_HEALTH_POLL_MS, fetchFn }: { pollMs?: number; fetchFn?: typeof fetch }) {
  const st = useAwsHealth(pollMs, fetchFn);
  const v = st.view;
  return (
    <section className="nxa" id="aws-health" aria-labelledby="aws-health-h" data-testid="aws-health">
      <header className="nxa-h">
        <h2 id="aws-health-h">AWS 수집기 · 노드 상태 <small>오더북 수집기 / ETH · Base · BSC 노드 / NEXUS 소비 — 로컬 스냅샷 재읽기(원격 조회 아님)</small></h2>
        <div className="nxa-ctl">
          <span className="nxa-poll" title="화면이 허브 캐시를 다시 묻는 주기 — 관측 시각(수집 시각)과 다르다">화면 갱신 {Math.round(pollMs / 1000)}초 · {st.at ? `받음 ${fmtKst(new Date(st.at).toISOString())}` : '—'}</span>
          <button type="button" className="nxa-btn" onClick={st.refresh} disabled={st.loading} data-testid="aws-refresh" title="허브의 1분 캐시를 다시 묻는다. SSH·S3·수집은 돌지 않는다.">{st.loading ? '묻는 중…' : '허브 캐시 다시 묻기'}</button>
        </div>
      </header>
      {!v && st.loading ? <p className="nxa-band dim" role="status">불러오는 중…</p> : null}
      {!v && !st.loading && st.err ? (
        <p className={`nxa-band ${st.http === 404 ? 'warn' : 'bad'}`} role="status" data-testid="aws-adapter-missing">
          <b>{st.http === 404 ? '어댑터 미배포' : '불러오기 실패'}</b> · {st.err}{st.http === 404 ? ' — 화면(UI)은 준비됐고 서버 쪽 읽기 어댑터(/api/hub/aws-health)가 재시작으로 실리면 값이 뜬다. 그 전까지는 아무 상태도 표시하지 않는다.' : ''}
        </p>
      ) : null}
      {v ? <Body v={v} netErr={st.err} /> : null}
    </section>
  );
}

function Body({ v, netErr }: { v: AwsHealthView; netErr: string | null }) {
  const env = envelope(v);
  const s = v.snapshot;
  return (
    <>
      <div className={`nxa-band ${env.tone}`} role="status" data-testid="aws-envelope" data-freshness={v.freshness}>
        <b>{env.title}</b> · 관측 {env.generatedKst} KST · {env.producer} · {env.detail}
        <br /><small>{env.cacheText} · 화면은 허브 캐시만 다시 묻는다{env.cacheError ? <> · <span className="bad">{env.cacheError}</span></> : null}{netErr ? <> · <span className="bad">최근 요청 실패: {netErr} (이전 응답 표시)</span></> : null}</small>
      </div>
      {!s ? (
        <p className="nxa-band bad" data-testid="aws-no-snapshot"><b>스냅샷 없음</b> · {v.error} · 파일 {v.file.dir}/{v.file.name} · {v.producer.note}</p>
      ) : (
        <>
          <Collector m={s.metrics} asOf={s.generated_utc} />
          <Nodes m={s.metrics} />
          <Nexus m={s.metrics} />
          <footer className="nxa-foot">
            <span>스키마 {s.schema}</span> · <span>파일 {v.file.dir}/{v.file.name}{v.file.bytes !== null ? ` ${fmtNum(v.file.bytes / 1024, 1)} KiB` : ''}</span> · <span>파일 mtime <Kst iso={v.file.mtime_utc} /></span>
            · <span>metrics {v.counts.metrics}개{v.counts.errored ? ` · 오류 ${v.counts.errored}` : ''}{v.counts.dropped ? ` · 거부 ${v.counts.dropped}` : ''}</span>
            · <span>호스트 라벨: {Object.values(s.hosts).join(' / ') || '—'}</span>
            {unclaimedKeys(s).length ? <> · <span>구획 밖 키 {unclaimedKeys(s).length}개: {unclaimedKeys(s).join(', ')}</span></> : null}
            {s.read_only === false ? <> · <span className="bad">read_only=false(생산자 표시)</span></> : null}
          </footer>
        </>
      )}
    </>
  );
}

function Collector({ m, asOf }: { m: Record<string, import('../../../shared/aws-health-types').AwsMetric>; asOf: string }) {
  const c = collectorView(m);
  const cc = c.channelCounts;
  const chTone: Tone = channelsTone(cc, c.channels.length);
  return (
    <article className="nxa-box" id="aws-collector" data-testid="aws-collector">
      <h3>오더북 수집기 <small>AWS collector · 관측 <Kst iso={asOf} /></small></h3>
      <div className="nxa-cells">{c.tiles.map((x) => <CellRow key={x.key} c={x} />)}</div>
      <h4>저장소 · 업로드 · 보존</h4>
      <div className="nxa-cells">{c.storage.map((x) => <CellRow key={x.key} c={x} />)}</div>
      <h4>거래소 {c.exchanges.length}곳 <small>health 파일(status.json) 기준 · 관측 <Kst iso={c.exAsOf} /></small></h4>
      {c.exchanges.length ? (
        <div className="nxa-tw"><table className="nxa-t"><thead><tr><th>거래소</th><th>서비스</th><th>msg/s</th><th>health 나이</th><th>조용/막힘</th><th>심볼</th><th>판단</th></tr></thead><tbody>
          {c.exchanges.map((e) => <tr key={e.name}><td><b>{e.name}</b></td><td><Pill tone={e.tone}>{e.service}</Pill></td><td>{e.msgsPerS === null ? '—' : fmtNum(e.msgsPerS)}</td><td>{fmtAge(e.healthAgeS)}</td><td>{e.quiet}/{e.stuck}</td><td>{e.symbols}</td><td>{e.why}</td></tr>)}
        </tbody></table></div>
      ) : <p className="nxa-note">coverage 지표 없음/오류 — 거래소 표를 그리지 않는다.</p>}
      {c.gaps.stoppedExchanges.length ? <p className="nxa-note warn">파일 기준 1시간 넘게 멈춘 거래소: {c.gaps.stoppedExchanges.join(', ')}</p> : null}
      <h4 className="nxa-ch-h">수집 채널 {c.channels.length}개 <Pill tone={chTone}>{channelSummary(cc)}</Pill> <small>관측 <Kst iso={c.chAsOf} /></small></h4>
      <p className="nxa-note nxa-ch-rule">시세 채널은 파일이 1분 안에 갱신되면 실시간, 1시간 넘게 멈추면 멈춤이다. 파일은 갱신되는데 일부 심볼만 5분 넘게 조용하면 「일부 심볼 조용」이다. 이벤트 채널(상장·공지)은 일이 있을 때만 파일을 써서 12시간 안이면 대기, 24시간 안이면 주의, 그보다 오래되면 멈춤으로 본다.</p>
      {(() => {
        const attention = c.channels.filter((r) => chNeedsLook(r.status));
        const calm = c.channels.filter((r) => !chNeedsLook(r.status));
        const table = (rows: typeof c.channels, testid: string) => (
          <div className="nxa-tw"><table className="nxa-t nxa-ch" data-testid={testid}><thead><tr><th>채널</th><th>상태</th><th>마지막 파일</th><th>가장 오래 조용한 심볼</th><th>재연결(누적)</th><th>끊긴 구간</th></tr></thead><tbody>
            {rows.map((r) => (
              <tr key={r.name} className={r.tone} data-status={r.status} data-channel={r.name}>
                <td title={r.name}>{r.title}</td>
                <td className="st">
                  <Pill tone={r.tone}>{CH_KO[r.status]}</Pill>{r.error ? <small title={r.error}> 읽기 오류</small> : null}
                  {r.status === 'quiet' ? <small className="nxa-quiet" data-testid="aws-quiet-list">{r.quiet.length ? `조용한 묶음 ${r.quiet.length}개: ${r.quiet.join(', ')}` : '어느 심볼인지는 수집기 기록에 없음'}</small> : null}
                </td>
                <td>{r.fileLagS === null ? '—' : `${fmtAge(Math.max(0, r.fileLagS))} 전`}</td>
                <td>{r.kind === 'events' || r.streamAgeS === null ? '—' : `${fmtAge(r.streamAgeS)} 전`}</td>
                <td>{r.reconnects === null ? '—' : `${fmtNum(r.reconnects)}회`}</td>
                <td>{r.gaps === null ? '—' : `${fmtNum(r.gaps)}개`}</td>
              </tr>
            ))}
          </tbody></table></div>
        );
        const calmLabel = [cc.live ? `실시간 ${cc.live}` : '', cc.idle ? `이벤트 대기 ${cc.idle}` : ''].filter(Boolean).join(' · ');
        return (
          <>
            {attention.length ? table(attention, 'aws-channels-attention') : c.channels.length ? <p className="nxa-note ok">살펴볼 채널 없음 — 모두 실시간이거나 이벤트 대기.</p> : <p className="nxa-note">채널 정보가 스냅샷에 없거나 읽지 못했다 — 채널 표를 그리지 않는다.</p>}
            {calm.length ? (
              <details className="nxa-fold">
                <summary>정상 채널 {calm.length}개 펼치기 ({calmLabel})</summary>
                {table(calm, 'aws-channels-live')}
              </details>
            ) : null}
          </>
        );
      })()}
      {c.gaps.highReconnects.length ? (
        <p className="nxa-note">재연결이 많은 채널 {c.gaps.highReconnects.length}개: {c.gaps.highReconnects.slice(0, 4).map((g) => `${channelTitle(g.name)} ${fmtNum(g.reconnects)}회`).join(', ')}{c.gaps.highReconnects.length > 4 ? ' 외' : ''} — 프로세스 시작 뒤 누적 횟수, 원인은 스냅샷에 없음.</p>
      ) : null}
      <Evidence cells={c.evidence} label="수집기" />
    </article>
  );
}

function Nodes({ m }: { m: Record<string, import('../../../shared/aws-health-types').AwsMetric> }) {
  const rows = nodeRows(m);
  return (
    <article className="nxa-box" id="aws-nodes" data-testid="aws-nodes">
      <h3>노드 <small>ETH · Base · BSC (AWS) · 실시간 = 자기 RPC 응답 ∧ 동기화 아님 ∧ 머리 나이 &lt;60s · 공개 RPC 가 닿는 건 자기 노드 연결이 아니다</small></h3>
      <div className="nxa-tw"><table className="nxa-t nodes"><thead><tr><th>노드</th><th>상태</th><th>자기 RPC</th><th>머리 블록</th><th>머리 나이</th><th>동기화</th><th>피어</th><th>지연</th><th>디스크</th><th>관측 KST</th></tr></thead><tbody>
        {rows.map((r) => {
          const by = Object.fromEntries(r.cells.map((c) => [c.label, c]));
          const disk = r.cells.filter((c) => c.label.includes('디스크') && c.present);
          return (
            <tr key={r.host} className={r.tone} data-testid={`aws-node-${r.host}`} data-status={r.status}>
              <td><b>{r.label}</b><br /><small>{r.host}</small></td>
              <td><Pill tone={r.tone} title={r.why}>{NODE_KO[r.status]}</Pill><br /><small>{r.why}</small></td>
              <td className={by['자기 RPC']?.tone}>{by['자기 RPC']?.text}</td>
              <td>{by['머리 블록']?.text}</td>
              <td className={by['머리 나이']?.tone}>{by['머리 나이']?.text}</td>
              <td className={by['동기화']?.tone}>{by['동기화']?.text}</td>
              <td>{by['피어']?.text}</td>
              <td className={by['RPC 지연']?.tone} title={by['RPC 지연']?.text}>{by['RPC 지연']?.text.replace(/\([^)]*\)/, '').replace(/ · \d+개 메서드$/, '')}</td>
              <td>{disk.length ? disk.map((d) => <span key={d.key} className={`nxa-disk ${d.tone}`}>{d.label.replace(' 디스크', '')} {d.text}</span>) : '없음'}</td>
              <td><Kst iso={r.asOf} /></td>
            </tr>
          );
        })}
      </tbody></table></div>
      {rows.map((r) => (
        <details key={r.host} className="nxa-fold" open={r.status === 'syncing' || r.status === 'stalled' || r.status === 'down'}>
          <summary>{r.label} 상세 — {NODE_KO[r.status]} · {r.why}</summary>
          <div className="nxa-cells">{r.cells.map((c) => <CellRow key={c.key} c={c} />)}</div>
          {r.syncStages ? <p className="nxa-note">동기화 단계(블록): {r.syncStages.map((s) => `${s.stage} ${fmtNum(s.block)}`).join(' · ')}</p> : null}
          {r.gap ? <p className="nxa-note">공개 머리와의 간격(블록): {Object.entries(r.gap).map(([k, n]) => `${k} ${fmtNum(n)}`).join(' · ')}</p> : null}
          <Evidence cells={r.evidence} label={`${r.label} 노드`} />
        </details>
      ))}
    </article>
  );
}

function Nexus({ m }: { m: Record<string, import('../../../shared/aws-health-types').AwsMetric> }) {
  const n = nexusView(m);
  const vcell = (title: string, x: typeof n.verdictNodes) => (
    <div className={`nxa-cell ${x.tone}`}>
      <span className="k">{title}</span>
      <span className="v">{!x.present ? '없음' : x.error ? <>오류 <small className="e">· {x.error}</small></> : <><Pill tone={x.tone}>{x.kind}</Pill> <small>{x.text}</small></>}</span>
      <small className="t">{x.present ? <Kst iso={x.asOf} /> : '스냅샷에 없음'}</small>
    </div>
  );
  return (
    <article className="nxa-box" id="aws-nexus" data-testid="aws-nexus">
      <h3>NEXUS 가 실제로 쓰는가 <small>PROVEN = 소비 스크립트의 own 태그 RPC 호출/수집 데이터 사용이 관측됨 · PATH UP = 길만 열림 · 헬스 프로브는 소비 증거가 아니다</small></h3>
      <div className="nxa-cells two">
        {vcell('자체 노드 RPC 소비', n.verdictNodes)}
        {vcell('수집기 데이터 소비', n.verdictCollector)}
      </div>
      {n.verdictNote ? <p className="nxa-note">{n.verdictNote}</p> : null}
      <h4>NEXUS 게이트(own_node_health) · 체인별 <small>게이트 상태 {n.gateAgeS === null ? '—' : `${fmtAge(n.gateAgeS)} 전`} · 관측 <Kst iso={n.gateAsOf} /></small></h4>
      {n.chains.length ? (
        <div className="nxa-tw"><table className="nxa-t"><thead><tr><th>체인</th><th>own_ok</th><th>이유</th><th>own 머리</th><th>공개 머리</th><th>lag</th><th>ms</th><th>클라이언트</th></tr></thead><tbody>
          {n.chains.map((c) => <tr key={c.chain} className={c.ownOk === true ? 'ok' : c.ownOk === false ? 'warn' : ''}><td><b>{c.chain}</b></td><td><Pill tone={c.ownOk === true ? 'ok' : c.ownOk === false ? 'warn' : 'dim'}>{c.ownOk === null ? '—' : c.ownOk ? '○' : '×'}</Pill></td><td>{c.why}{c.err ? <small> · {c.err}</small> : null}</td><td>{c.head === null ? '—' : fmtNum(c.head)}</td><td>{c.publicHead === null ? '—' : fmtNum(c.publicHead)}</td><td>{c.lag === null ? '—' : fmtNum(c.lag)}</td><td>{c.ms === null ? '—' : fmtNum(c.ms)}</td><td><small>{c.client ?? '—'}</small></td></tr>)}
        </tbody></table></div>
      ) : <p className="nxa-note">게이트 상태(nexus.rpc.own_node_health_state) 없음/오류.</p>}
      <div className="nxa-cells">{n.cells.map((c) => <CellRow key={c.key} c={c} />)}</div>
      <p className="nxa-note">터널·리스너 값은 기록일 뿐이다(이 화면은 터널을 만들지도 바꾸지도 않는다).</p>
      <Evidence cells={n.evidence} label="NEXUS 소비" />
    </article>
  );
}

export default AwsHealth;
