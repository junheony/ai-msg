/**
 * NEXUS 홈 = 다섯 장만 (NEXUS 봇 명세 2026-12-08, 오너 「너무 난잡해」): OTC 매도 감시가 맨 위, 그 아래 따리 · 놓친 기회 · 감시기, 맨 아래 빗썸 입출금 막힌 코인 현선갭.
 * 읽기 전용(GET), PAPER ONLY(화면 글자는 허브 규칙대로 「모의 거래만」). 게이미피케이션은 감시기 고리 하나(가동 비율, 목표 100%).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { nexusApiUrl } from './shims/fetch';
import Link from './shims/link';
import { relTime } from '../hub/time';
import { Ring } from '../hub/game/Ring';
import { ddariCard, hyunsunCard, missedCard, otcCard, usdShort, watchCard, watchRows, type Tone } from './nx4Model';
import './nexus-four.css';

export const NX4_APIS = { otc: '/api/obs/otc', ddari: '/api/obs/ddari', missed: '/api/obs/edge-missed', watchers: '/api/watchers', hyunsun: '/api/hyunsun' } as const;
export type Nx4Raw = Partial<Record<keyof typeof NX4_APIS, unknown>>;

async function getJson(path: string): Promise<unknown> {
  try { const r = await fetch(nexusApiUrl(path), { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch { return null; }
}

/** The four reads, again every 30 s. A failed read is `null` (the card turns into an alert), never a made-up 0. */
export function useNx4(ms = 30_000): { raw: Nx4Raw; loaded: boolean; reload: () => void } {
  const [raw, setRaw] = useState<Nx4Raw>({});
  const [loaded, setLoaded] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    const read = async () => {
      const ks = Object.keys(NX4_APIS) as (keyof typeof NX4_APIS)[];
      const vs = await Promise.all(ks.map((k) => getJson(NX4_APIS[k])));
      if (live) { setRaw(Object.fromEntries(ks.map((k, i) => [k, vs[i]]))); setLoaded(true); }
    };
    void read();
    const id = setInterval(read, ms);
    return () => { live = false; clearInterval(id); };
  }, [ms, tick]);
  return { raw, loaded, reload: () => setTick((n) => n + 1) };
}

const n0 = (n: number | null) => (n === null ? '—' : n.toLocaleString('ko-KR'));
const pct = (n: number | null, d = 1) => (n === null ? '' : `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(d)}%`);
const ago = (ms: number | null, now: number) => (ms === null ? '기록 없음' : relTime(new Date(ms).toISOString(), now));

/** 새 규칙(12/08): 경보는 「무엇이 · 왜 · 왜 자동이 아닌지」 문장 + 라벨 달린 행동 하나. 낱말 하나(「주의」「못 읽음」)만 두지 않는다. */
export interface Nx4Alert { text: string; why: string; action: { label: string; to?: string; onClick?: () => void } }
function AlertBox({ a }: { a: Nx4Alert }) {
  return (
    <div className="nx4-alert" role="alert" data-testid="nx4-alert">
      <p className="nx4-alert-t">{a.text}</p>
      <p className="nx4-alert-w">{a.why}</p>
      {a.action.to ? <Link className="nx4-act" href={a.action.to}>{a.action.label}</Link> : <button type="button" className="nx4-act" onClick={a.action.onClick}>{a.action.label}</button>}
    </div>
  );
}
const NOT_AUTO = '허브는 읽기 전용이라 감시기를 직접 다시 켜지 못하고, 재시작은 오너 OK가 있어야 해요.';
const mins = (m: number) => (m >= 2880 ? `${Math.round(m / 1440)}일` : m >= 120 ? `${Math.round(m / 60)}시간` : `${m}분`);

function Card({ tone, title, alert, children, wide, testId }: { tone: Tone; title: string; alert?: Nx4Alert | null; children: ReactNode; wide?: boolean; testId: string }) {
  return (
    <section className={`nx4-card ${tone}${wide ? ' wide' : ''}`} data-testid={testId} data-tone={tone}>
      <h3 className="nx4-t">{title}</h3>
      {alert && <AlertBox a={alert} />}
      {children}
    </section>
  );
}

export function NexusFourView({ raw, now, onRetry }: { raw: Nx4Raw; now: number; onRetry?: () => void }) {
  const rows = watchRows(raw.watchers);
  const otc = otcCard(raw.otc, rows, now);
  const dd = ddariCard(raw.ddari);
  const ms = missedCard(raw.missed);
  const wc = watchCard(rows);
  const hs = hyunsunCard(raw.hyunsun, now);
  const up = wc.total === null ? null : wc.total - wc.stalled.length;
  const retry = { label: '지금 다시 읽기', onClick: onRetry };
  const otcAlert: Nx4Alert | null = otc.tone !== 'bad' ? null : otc.why === '못 읽음'
    ? { text: 'OTC 매도 자료를 못 받았어요. 최근 매도 건수와 마지막 감지 시각을 알 수 없는 상태예요.', why: '대시보드가 답하지 않았고, 허브는 읽기 전용이라 직접 고치지 못해요.', action: retry }
    : { text: `OTC 매도 감시가 멈췄어요. ${otc.why?.includes('분째') ? `갱신이 ${otc.why.replace(' 멈춤', '')} 없어서` : '대시보드가 멈춤으로 표시해서'} 새 매도를 못 보고 있을 수 있어요.`, why: NOT_AUTO, action: { label: 'OTC 감시 화면 열기', to: '/sys' } };
  const ddAlert: Nx4Alert | null = dd.tone !== 'bad' ? null
    : { text: '따리 자료가 끊겨서 「0건」이라는 숫자를 믿을 수 없어요.', why: '갭 수집기가 2분 넘게 새 값을 주지 않았고, 허브는 읽기 전용이라 수집기를 다시 켜지 못해요.', action: { label: '수집 상태 열기', to: '/sys' } };
  const hsAlert: Nx4Alert | null = hs.tone === 'ok' ? null : hs.why === '응답 없음'
    ? { text: '현선갭 자료를 못 받았어요. 입출금이 막힌 코인의 진입 갭을 알 수 없는 상태예요.', why: '대시보드가 답하지 않았고, 허브는 읽기 전용이라 직접 고치지 못해요.', action: retry }
    : { text: `현선갭 값이 ${hs.why}이라 지금 시세와 다를 수 있어요.`, why: '계산기가 2분 넘게 새로 계산하지 않았고, 허브는 읽기 전용이라 직접 돌리지 못해요.', action: retry };
  const watchAlert: Nx4Alert | null = wc.total === null
    ? { text: '감시기 목록을 못 받아서 몇 개가 멈췄는지 알 수 없어요.', why: '대시보드가 답하지 않았고, 허브는 읽기 전용이라 직접 고치지 못해요.', action: retry }
    : wc.stalled.length === 0 ? null
    : { text: `감시기 ${wc.stalled.length}개가 멈췄어요: ${wc.stalled.map((x) => `${x.label}(${x.ageMin === null ? '기록 없음' : mins(x.ageMin)}째)`).join(', ')}.`, why: NOT_AUTO, action: { label: '멈춘 감시기 보기', to: '/sys' } };
  const alerts = [otc.tone === 'bad' && 'OTC', dd.tone === 'bad' && '따리 자료', wc.stalled.length > 0 && `감시 ${wc.stalled.length}개 멈춤`, wc.total === null && '감시기', hs.tone === 'bad' && '현선갭'].filter((x): x is string => !!x);
  return (
    <div className="nx4" data-testid="nexus-four">
      <p className="nx4-line" data-testid="nx4-line">
        <span className="nx4-paper">모의 거래만</span>
        <span className={alerts.length ? 'bad' : 'ok'}>{alerts.length ? `아래 ${alerts.length}곳에 확인할 문제가 있어요` : '모두 정상'}</span>
      </p>
      <Card tone={otc.tone} title="OTC 매도 감시" alert={otcAlert} wide testId="nx4-otc">
        {otc.n7d !== null && <div className="nx4-figs">
          <p className="nx4-fig"><b className="num">{n0(otc.n7d)}</b><small>건 · 7일</small></p>
          <p className="nx4-fig"><b className="nx4-mid">{ago(otc.lastAt, now)}</b><small>마지막 감지{otc.lastSym ? ` · ${otc.lastSym}${otc.lastUsd !== null ? ` ${usdShort(otc.lastUsd)}` : ''}` : ''}</small></p>
        </div>}
      </Card>
      <div className="nx4-row">
        <Card tone={dd.tone} title="지금 따리" alert={ddAlert} testId="nx4-ddari">
          {dd.n !== null && <p className="nx4-fig"><b className="num">{n0(dd.n)}</b><small>건</small></p>}
          {dd.top && <p className="nx4-one"><b>{dd.top.coin}</b><span className="num">{pct(dd.top.net)}</span></p>}
        </Card>
        <Card tone={ms.tone} title="놓친 기회 · 24시간" alert={ms.tone === 'bad' ? { text: '놓친 기회 기록을 못 받아서 잡음·놓침 숫자를 알 수 없어요.', why: '대시보드가 답하지 않았고, 허브는 읽기 전용이라 직접 고치지 못해요.', action: retry } : null} testId="nx4-missed">
          {ms.caught !== null && <div className="nx4-figs">
            <p className="nx4-fig"><b className="num nx4-ok">{n0(ms.caught)}</b><small>잡음</small></p>
            <p className="nx4-fig"><b className="num nx4-warn">{n0(ms.missed)}</b><small>놓침</small></p>
          </div>}
          {ms.worst && <p className="nx4-one"><span>최대</span><b>{ms.worst.coin}</b><span className="num">{pct(ms.worst.pct)} · {usdShort(ms.worst.usd)}</span></p>}
        </Card>
        <Card tone={wc.tone} title="감시기" alert={watchAlert} testId="nx4-watch">
          <Ring value={up === null || !wc.total ? null : (up / wc.total) * 100} goal={100} label={wc.total === null ? '목록 없음' : `${wc.total}개 중 ${wc.stalled.length}개 멈춤`}
            sub={wc.stalled.length ? wc.stalled.map((r) => r.label).join(' · ') : '전부 가동'} emptyText="감시기 목록을 못 받았어요" size={56} testId="nx4-watch-ring" />
        </Card>
      </div>
      <Card tone={hs.tone} title="빗썸 입출금 막힌 코인 현선갭" alert={hsAlert} wide testId="nx4-hyunsun">
        {hs.rows.length > 0 && (
          <table className="nx4-tbl">
            <thead><tr><th scope="col">코인</th><th scope="col">진입</th><th scope="col">갭 닫히면</th></tr></thead>
            <tbody>{hs.rows.map((r) => (
              <tr key={r.coin}><th scope="row">{r.coin}</th><td className="num">{pct(r.entry, 2)}</td><td className={`num${r.net !== null && r.net < 0 ? ' neg' : ''}`}>{pct(r.net, 2)}</td></tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

export function NexusFour({ now }: { now: number }) {
  const { raw, loaded, reload } = useNx4();
  if (!loaded) return <div className="nx4" data-testid="nexus-four"><p className="nx4-line"><span className="nx4-paper">모의 거래만</span><span>불러오는 중</span></p></div>;
  return <NexusFourView raw={raw} now={now} onRetry={reload} />;
}
