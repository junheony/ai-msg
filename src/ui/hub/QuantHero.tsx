import { HubIcon } from './HubIcons';
import './hud.css';
import { LiveInventory, LoopLine, type LiveSec } from './HubSections';

/**
 * QUANT 머리 (오너 2026-11-15 06:42 「quant 화면 개편」): 실계좌 Han 을 한눈에 —
 * 상태 한 줄(점 · 실계좌 · 엔진) → 결론 한 문장 → 오늘 · 누적 손익 큰 숫자(손익 색) → 거래대금 · 수수료 보조 한 줄 →
 * 현재 전략 · 보유 재고는 접힘. 같은 숫자를 결론과 숫자 칸에 두 번 쓰지 않는다(5억 하한은 결론에만).
 */
export const TODAY = '오늘 실제 손익';
export const CUM = '누적 손익';
export const FLOOR = '5억 하한 진행률';

/** + 는 이익(up), − 는 손실(down), 0 · 집계 중은 색 없음. */
export function pnlTone(value: string): 'up' | 'down' | '' {
  if (/^\+(?!0원$)\d/.test(value)) return 'up';
  if (/^[−-]\d/.test(value)) return 'down';
  return '';
}

/** 남은 시간을 쉬운 말로: 1일 16시간 · 5시간 · 40분. */
export function leftText(h: number): string {
  const d = Math.floor(h / 24), hh = Math.floor(h % 24), m = Math.floor((h % 1) * 60);
  if (d > 0) return hh ? `${d}일 ${hh}시간` : `${d}일`;
  return hh > 0 ? `${hh}시간` : `${Math.max(1, m)}분`;
}
/** 돈을 쉬운 말로: 957,967 → 96만 원 · 1.2억 원 · 8,000원. 필요액이라 만 원 아래는 올림. */
export function wonText(v: number): string {
  if (v >= 1e8) return `${(Math.round(v / 1e7) / 10).toLocaleString('ko-KR')}억 원`;
  if (v >= 1e4) return `${Math.ceil(v / 1e4).toLocaleString('ko-KR')}만 원`;
  return `${Math.ceil(v).toLocaleString('ko-KR')}원`;
}

/** 이번 주 5억 하한을 한 문장으로 (숫자는 서버의 실데이터). 진행률은 내림이라 99.6% 가 100% 로 보이지 않는다. */
export function floorSentence(f: NonNullable<LiveSec['floor']>): string {
  const pct = Math.floor(f.ratio * 100);
  if (f.ratio >= 1) return `이번 주 목표 5억을 채웠어요. 지금 ${pct}%예요.`;
  if (f.hoursLeft <= 0 || f.perHour === null) return `이번 주 마감이 지났어요. 목표의 ${pct}%까지 왔어요.`;
  return `이번 주 목표까지 ${pct}% 왔어요. 남은 ${leftText(f.hoursLeft)}, 시간당 ${wonText(f.perHour)} 필요해요.`;
}

/** 결론 한 문장: 멈춤 · 엔진 이상이 먼저, 정상이면 이번 주 5억 하한까지 얼마나 왔는지 말로. */
export function heroVerdict(s: LiveSec): string {
  const who = s.real ? '실계좌 Han' : '모의 Han';
  if (s.engine.tone !== 'ok') return `${who} 엔진 ${s.engine.state}${s.engine.reason ? ` — ${s.engine.reason}` : ''}`;
  if (s.floor) return `${s.real ? '' : '(모의) '}${floorSentence(s.floor)}`;
  const floor = s.nums.find((n) => n.label === FLOOR);
  if (!floor || floor.missing) return `${who} 정상 가동 중이에요.`;
  // 구버전 서버(구조값 없음): 예전 한 줄 그대로
  return `${who} 정상 가동 · 이번 주 5억 하한 ${floor.value} 채움${floor.sub ? ` — ${floor.sub}` : ''}`;
}

export function QuantHero({ s }: { s: LiveSec }) {
  const big = [TODAY, CUM].map((l) => s.nums.find((n) => n.label === l)).filter((n): n is LiveSec['nums'][number] => !!n);
  const rest = s.nums.filter((n) => n.label !== TODAY && n.label !== CUM && n.label !== FLOOR);
  const inv = s.inventory;
  return (
    <section className={`qh${s.real ? ' real' : ' test'}${s.warn ? ' stale' : ''}`} data-testid="hub-lead" data-real={s.real ? 'true' : 'false'} aria-label="실계좌 Han">
      <p className="qh-meta" data-testid="live-engine">
        <i className={`hud-bot s-${s.warn || s.engine.tone === 'bad' ? 'down' : s.engine.tone === 'ok' ? 'ok' : 'warn'}`} role="img" aria-label={`QUANT 엔진 ${s.engine.state}`}><span className="av"><span className="av-core" style={{ color: 'var(--hud-bot-quant)' }}><HubIcon name="bars" size={20} /></span><i className="ring" /></span></i>
        <span data-testid="live-badge">{s.badge}</span>
        <span>엔진 {s.engine.state}</span>
        <span>{s.engine.uptime === '수집 전' ? '가동 시간 수집 전' : `${s.engine.uptime} 가동`}</span>
      </p>
      <h2 className="qh-h">{heroVerdict(s)}</h2>
      {s.warn && <p className="qh-warn" role="alert">{s.warn}</p>}
      {big.length > 0 && (
        <div className="qh-nums">
          {big.map((n) => (
            <div key={n.label} className={`qh-num${n.missing ? ' missing' : ''}`} data-label={n.label}>
              <span className="qh-l">{n.label === TODAY ? '오늘 손익' : n.label}</span>
              <b className={`qh-v ${n.missing ? '' : pnlTone(n.value)}`}>{n.value}</b>
              {n.sub && <span className="qh-s">{n.sub}</span>}
            </div>
          ))}
        </div>
      )}
      {(rest.length > 0 || s.residual) && (
        <p className="qh-sec" data-testid="hero-secondary">
          {rest.map((n) => <span key={n.label} className={n.missing ? 'missing' : undefined}>{n.label} <b>{n.value}</b></span>)}
          {s.residual && <span className={`qh-resid ${s.residual.tone}`} data-testid="live-residual">{s.residual.text}</span>}
        </p>
      )}
      <div className="qh-folds">
        <details className="qh-fold" data-testid="live-strategy">
          <summary>현재 전략{s.strategy.basis && <span className="qh-basis"> · {s.strategy.basis}</span>}</summary>
          <p className="qh-strat">{s.strategy.text}</p>
          <LoopLine loop={s.loop} />
        </details>
        {inv && (
          <details className="qh-fold" data-testid="hero-inventory">
            <summary>보유 재고 <span className="qh-basis">합계 {inv.total.hold}원 · 기준 대비 {inv.total.diff}원</span></summary>
            <LiveInventory s={s} />
          </details>
        )}
      </div>
    </section>
  );
}
