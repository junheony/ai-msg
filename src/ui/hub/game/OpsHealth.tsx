import { useState } from 'react';
import { OPS_STAGE_FLOORS, OPS_WEIGHTS } from '../../../shared/hub-game';
import type { HubGame } from '../../../shared/hub-types';

const PART = [
  { key: 'health', label: '건강 점수', note: '7일 하루 최저 점수의 평균', w: OPS_WEIGHTS.health },
  { key: 'done', label: '작업 완료율', note: '7일 끝난 실행 ÷ 끝난 실행 전체', w: OPS_WEIGHTS.done },
  { key: 'decide', label: '12시간 안 결정률', note: '7일 결정 중 12시간 안에 한 것, 자동 결정 제외', w: OPS_WEIGHTS.decide },
] as const;
const pctText = (v: number | null) => (v === null ? '못 읽음' : `${Math.round(v)}%`);

/** 운영 건강 (the old XP 레벨 replaced): 숫자 + 단계. [?]는 세 항목의 값과 가중치를 그대로 보여 준다. 숨은 보너스는 없다. */
export function OpsHealth({ game }: { game: HubGame }) {
  const ops = game.ops;
  const [open, setOpen] = useState(false);
  if (!ops || ops.score === null) return null;
  const ch = game.stageChange;
  const ranked = PART.map((p) => ({ p, v: ops[p.key] })).filter((x) => x.v !== null);
  const driver = !ch || !ranked.length ? null : ch.to < ch.from
    ? ranked.slice().sort((a, b) => a.v! - b.v!)[0]
    : ranked.slice().sort((a, b) => b.v! - a.v!)[0];
  return (
    <section className="gm-ops" aria-label="운영 건강" data-testid="ops-health">
      <p className="gm-ops-h">
        <b>운영 건강</b>
        <button type="button" className="gm-q" aria-expanded={open} aria-controls="gm-ops-why" aria-label="운영 건강 계산 방식" onClick={() => setOpen((o) => !o)}>?</button>
      </p>
      <p className="gm-ops-n">
        <b className="num">{ops.score ?? '—'}</b>
        {ops.stage !== null && <span className="gm-stage" data-testid="ops-stage">{ops.stage}단계</span>}
      </p>
      {ops.note && <p className="gm-ops-note" data-testid="ops-note">{ops.note}</p>}
      {ch && ops.stage !== null && <p className={`gm-ops-ch${ch.to < ch.from ? ' down' : ''}`} data-testid="ops-change">{ch.from}단계 → {ch.to}단계{driver ? `, ${driver.p.label} ${pctText(driver.v)}가 원인` : ''}</p>}
      {open && (
        <div id="gm-ops-why" className="gm-why" data-testid="ops-why">
          <ul>
            {PART.map((p) => <li key={p.key}><span>{p.label} × {p.w}</span><b className="num">{pctText(ops[p.key])}</b><i>{p.note}</i></li>)}
          </ul>
          <p>단계: {OPS_STAGE_FLOORS.map((f, i) => `${i + 1}단계 ${f}${i === OPS_STAGE_FLOORS.length - 1 ? '+' : `–${OPS_STAGE_FLOORS[i + 1]! - 1}`}`).join(' · ')}. 기록이 7일 찬 뒤부터 단계가 나와요. 숨은 보너스는 없어요.</p>
        </div>
      )}
    </section>
  );
}
