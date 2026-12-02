/**
 * 트레이딩 요약 카드의 한 문법 (2026-12-03 읽기 쉬운 화면): 머리(무슨 카드 · 지금 상태 하나 · 시각) → 핵심 숫자 하나 → 보조 숫자 몇 개 →
 * 카드 맨 아래 접힘 「기준과 주의」. 설명·각주는 지우지 않고 접힘 안으로만 옮긴다 — <details> 라 키보드(Enter/Space)·터치로 열린다.
 * 모양만: 숫자·문장은 부르는 쪽이 이미 가진 값 그대로 넘긴다.
 */
import type { ReactNode } from 'react';
import './trading-tokens.css';
import './trading-card.css';

export type CardTone = 'ok' | 'warn' | 'bad' | 'off' | '';

/** 카드 머리: 제목 · 상태 한 마디 · (있으면) 기준 시각. 상태는 글자로 말하고 색은 거들기만. */
export function CardHead({ id, title, state, tone = '', time, timeLabel, as: H = 'h2', children }: {
  id?: string; title: ReactNode; state?: ReactNode; tone?: CardTone; time?: string | null; timeLabel?: string; as?: 'h2' | 'h3'; children?: ReactNode;
}) {
  return (
    <header className="tc-head">
      <H id={id} className="tc-title">{title}</H>
      {state && <span className={`tc-state ${tone}`} data-testid={id ? `${id}-state` : undefined}><i aria-hidden="true" />{state}</span>}
      {children}
      {time && <span className="tc-time num" title={timeLabel}>{timeLabel ? `${timeLabel} ` : ''}{time}</span>}
    </header>
  );
}

/** 카드 맨 아래 접힘: 기준·주의·각주. 닫힌 채로 시작하고, 열면 원래 문장 그대로. */
export function Notes({ children, label = '기준과 주의', count, testid }: { children: ReactNode; label?: string; count?: number; testid?: string }) {
  return (
    <details className="tc-notes" data-testid={testid}>
      <summary><span>{label}</span>{count ? <span className="tc-notes-n num">{count}</span> : null}</summary>
      <div className="tc-notes-b">{children}</div>
    </details>
  );
}
