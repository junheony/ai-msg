import { useState } from 'react';
import { relTime, spanText } from './time';
import { DECISIONS_TOP, NO_REASON, detailKo, koWords, type DecisionLine } from './decisionClarity';
import { say } from '../../shared/human-text';
import './decision-list.css';

/**
 * 개요 결정 목록 하나 (오너 12/8): 항목마다 무슨 일 · 왜 멈췄나 · 왜 자동이 아닌가 · 승인하면, 그리고 구체적인 버튼 하나.
 * 급한 순서로 위 DECISIONS_TOP 개, 나머지는 "외 N건".
 */
export function DecisionList({ lines, now, canAct, onApprove, onOpenInbox }: {
  lines: DecisionLine[] | null;
  now: number;
  /** 제어 API 가 있을 때만 승인 버튼 (읽기 전용 허브는 내용 보기만) */
  canAct: boolean;
  onApprove: (line: DecisionLine) => void;
  onOpenInbox: () => void;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  if (!lines) return <p className="gl-quiet">승인 요청을 읽지 못했어요.</p>;
  const shown = lines.slice(0, DECISIONS_TOP);
  const hidden = lines.length - shown.length;
  return (
    <div className="dl" data-testid="decision-list">
      <p className="dl-head">
        <span className="dl-h">오너가 정할 일</span>
        <b className="num">{lines.length}</b><span>건</span>
        {hidden > 0 && <span className="dl-more-n">· 위에 급한 {shown.length}건</span>}
      </p>
      {shown.length === 0
        ? <p className="quest-none">지금은 정하실 일이 없어요</p>
        : (
          <ol className="dl-list">
            {shown.map((l, i) => {
              const detailOpen = !!open[l.id];
              const waited = spanText(Math.max(0, now - Date.parse(l.item.createdAt)));
              return (
                <li key={l.id} className="dl-item" data-decide={l.id} data-testid={`decision-${l.id}`} data-action={l.action.kind}>
                  <div className="dl-body">
                    <p className="dl-meta"><span className="dl-rank num">{i + 1}</span><span>{l.tab}</span><span>· {waited} 기다림</span><span className="dl-at">· {relTime(l.item.createdAt, now)}</span></p>
                    <p className="dl-what" data-testid="dl-what">{l.what}</p>
                    <dl className="dl-kv">
                      <dt>왜 멈췄나</dt>
                      <dd data-testid="dl-why" data-missing={l.why ? '0' : '1'}>{l.why ?? NO_REASON}</dd>
                      <dt>왜 자동이 아닌가</dt>
                      <dd data-testid="dl-rule">{l.rule}</dd>
                      <dt>승인하면</dt>
                      <dd data-testid="dl-then">{l.then}</dd>
                    </dl>
                    {detailOpen && (
                      <div className="dl-detail" data-testid="dl-detail">
                        {l.viewWhy && <p className="dl-viewwhy">{l.viewWhy}</p>}
                        {l.item.humanSummary && <p>{koWords(say(l.item.humanSummary))}</p>}
                        <p className="dl-raw">{detailKo(l.item.detail || l.item.title)}</p>
                      </div>
                    )}
                  </div>
                  <div className="dl-act">
                    {l.action.kind === 'approve' && canAct
                      ? <button type="button" className="hud-btn primary" data-decision-act="approve" data-testid="dl-action" onClick={() => onApprove(l)}>{l.action.label}</button>
                      : <button type="button" className="hud-btn ghost" data-decision-act="view" data-testid="dl-action" aria-expanded={detailOpen} onClick={() => setOpen({ ...open, [l.id]: !detailOpen })}>{detailOpen ? '내용 접기' : l.action.kind === 'approve' ? '요청 내용 보기' : l.action.label}</button>}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      {hidden > 0 && (
        <p className="dl-rest">외 <b className="num">{hidden}</b>건은 승인함에 있어요 · <button type="button" className="gl-link" onClick={onOpenInbox}>승인함 전체 보기</button></p>
      )}
    </div>
  );
}
