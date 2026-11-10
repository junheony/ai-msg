/* 크라임 매트릭스 허브판 — 원본 app/crime/page.tsx 의 "종목 × 라벨" 표(열 13개)를 nexus-native.vite.ts 가
   이 컴포넌트로 바꿔 끼운다(오너 2026-11-11 "화면쪽 가독성이 안좋다"). 보이는 열은 6개: 종목 · 라벨 · 확신 · 행동 · 커버리지 · 24h.
   라벨별 점 6칸 · 미라벨EOA · 라벨 근거 · 랭커 점수는 줄을 눌러 펼치는 상세로 접었다. 정렬·자르기는 원본이 한 그대로 받는다. */
import { Fragment, useState, type ReactNode } from 'react';
import { Ev } from '../HomeHero';
import { chg1, covText, mxEvidence, onsetText, type MxRow } from './crimeMx';
import './crime-mx.css';

type Th = (k: string, label: ReactNode, o?: { className?: string; title?: string; first?: 'asc' | 'desc' }) => ReactNode;

export function HubCrimeMx(p: {
  rows: MxRow[];
  labels: { k: string; s: string }[];
  def: Record<string, string>;
  tierKo: Record<string, string>;
  action: (r: MxRow) => string;
  th: Th;
  now: number;
  detN?: number;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const ix = (k: string) => p.labels.findIndex((l) => l.k === k);
  const short = (k: string) => p.labels.find((l) => l.k === k)?.s ?? k;
  return (
    <div className="nxm-wrap">
      <table className="obs-tb nxm-tb">
        <thead>
          <tr>
            {p.th('sym', '종목', { className: 'l', first: 'asc' })}
            {p.th('n', '라벨', { className: 'l', title: '크라임 보드 규칙 라벨(미검증 관측) — 많은 순' })}
            <th className="l" title="확인=검증됨 · 추정=라벨 2개 이상 + 커버리지 90% 이상 · 미확인=라벨만">확신</th>
            {p.th('on', '행동', { className: 'l', title: '사건 → 행동 한 줄. 둘째 줄은 라벨이 붙기 시작한 시각' })}
            {p.th('cov', '커버리지', { className: 'r', title: '보유 커버리지(선택 체인 totalSupply 대비)' })}
            {p.th('chg', '24h', { className: 'r' })}
          </tr>
        </thead>
        <tbody>
          {p.rows.map((r) => {
            const chg = r.b?.chg24 ?? r.rk?.chg24 ?? null;
            const ev = mxEvidence(r);
            const on = onsetText(r.b?.onsetTs, p.now);
            const isOpen = open === r.sym;
            const labs = [...(r.b?.labels ?? [])].sort((a, b) => ix(a) - ix(b));
            const toggle = () => setOpen(isOpen ? null : r.sym);
            return (
              <Fragment key={r.sym}>
                <tr className={`nxm-row${r.hi ? ' hi' : ''}${isOpen ? ' open' : ''}`} tabIndex={0} aria-expanded={isOpen}
                  onClick={toggle} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } }}>
                  <td className="l">
                    <span className="nxm-sym">{r.sym}</span>
                    <span className="nxm-sub">{r.b?.tier ? `${p.tierKo[r.b.tier] || r.b.tier} 티어` : r.b ? '티어 없음' : '보드 밖'}</span>
                  </td>
                  <td className="l">
                    {labs.length ? (
                      <span className="nxm-labs">
                        {labs.slice(0, 2).map((k) => <span key={k} className={`nxm-lab cr-l${ix(k)}`} title={p.def[k] || k}>{short(k)}</span>)}
                        {labs.length > 2 && <span className="nxm-more" title={labs.slice(2).join(', ')}>+{labs.length - 2}</span>}
                      </span>
                    ) : <span className="nxm-none">{r.b ? '없음' : '—'}</span>}
                  </td>
                  <td className="l">{ev ? <Ev e={ev} /> : <span className="nxm-none">—</span>}</td>
                  <td className="l">
                    <span className="nxm-act" title={p.action(r)}>{p.action(r)}</span>
                    <span className="nxm-sub">{on ? `라벨 시작 ${on}` : r.b?.labels.length ? '라벨 시작 이력 전' : ' '}</span>
                  </td>
                  <td className="r">
                    {r.b?.cov == null ? <span className="nxm-none" title={r.b ? '체인 미지원·미확인' : '보드 밖'}>—</span> : (
                      <span className="nxm-cov" title={r.b.cov > 100 ? `원시값 ${r.b.cov.toFixed(0)}% — 100% 초과(원천 집계 중복·소각 미반영 의심)` : undefined}>
                        <span className={`nxm-trk${r.b.cov >= 90 ? ' ok' : ''}`}><i style={{ width: `${Math.min(100, r.b.cov)}%` }} /></span>
                        <span className="num">{covText(r.b.cov)}</span>
                      </span>
                    )}
                  </td>
                  <td className="r">
                    {chg == null ? <span className="nxm-none">—</span> : (
                      <span className={`num nxm-chg ${chg > 0 ? 'up' : chg < 0 ? 'down' : ''}`} title={r.b?.chg24 == null ? '랭커 기준(최대 18h 전)' : undefined}>
                        {chg1(chg)}{r.b?.chg24 == null && <sup>*</sup>}
                      </span>
                    )}
                  </td>
                </tr>
                {isOpen && (
                  <tr className="nxm-detail">
                    <td colSpan={6}>
                      <dl>
                        <dt>라벨 6종</dt>
                        <dd className="nxm-dots">{p.labels.map((l, i) => (
                          <span key={l.k} className={`nxm-dot cr-l${i}${r.b?.labels.includes(l.k) ? ' on' : ''}`} title={`${l.k} — ${p.def[l.k] || ''}`}>{l.s}</span>
                        ))}</dd>
                        <dt>근거</dt>
                        <dd>{r.b?.reasons.length ? <ul>{r.b.reasons.map((w) => <li key={w}>{w}</li>)}</ul> : <span className="nxm-none">보드 근거 없음</span>}</dd>
                        <dt>미라벨 EOA</dt>
                        <dd>{r.det?.susp == null ? `탐지기 밖(${p.detN ?? '?'}종만 관측)` : `상위 100 홀더 중 라벨 없는 EOA ${r.det.susp.toFixed(1)}%`}</dd>
                        <dt>랭커 점수</dt>
                        <dd>{r.rk?.score == null ? '없음' : r.rk.score.toFixed(1)}{r.b?.chg24 == null && chg != null ? ' · 24h 는 랭커 기준(최대 18h 전)' : ''}</dd>
                        {r.b?.tier && <><dt>티어 원문</dt><dd>{r.b.tier}</dd></>}
                      </dl>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
