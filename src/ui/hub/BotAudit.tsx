import { useState } from 'react';
import type { CtlApi } from './controls/api';
import type { BotAuditItem, BotAuditView } from './controls/types';

const SHOW = 8;

/** 한 줄 요약 for the fold: how many, and the kinds. */
export function botAuditLine(v: BotAuditView): string {
  const kinds = [...new Set(v.items.map((i) => i.kind))].slice(0, 3).join(' · ');
  return `${v.items.length}건 — ${kinds}`;
}

/** 봇 감사 고르기 목록: the weekly script's findings; the picked ones go to the 승인함, nothing is applied from here. */
export function BotAudit({ view, api, onFiled }: { view: BotAuditView; api: Pick<CtlApi, 'botAuditPick'>; onFiled?: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [all, setAll] = useState(false);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [say, setSay] = useState<{ text: string; bad: boolean } | null>(null);
  const items: BotAuditItem[] = all ? view.items : view.items.slice(0, SHOW);
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n; });
  const file = async () => {
    if (!api.botAuditPick) return;
    setBusy(true);
    try {
      const r = await api.botAuditPick([...picked]);
      setSay({ text: r.say, bad: false }); setPicked(new Set()); setAsk(false); onFiled?.();
    } catch (e) { setSay({ text: (e as Error).message || '올리지 못했어요', bad: true }); } finally { setBusy(false); }
  };
  return (
    <div className="ba" data-testid="bot-audit">
      <p className="ba-lead">스크립트가 모은 제안이에요. 고르시면 승인함에 카드로 올라가고, 그 전에는 아무것도 바뀌지 않아요.</p>
      <ul className="ba-list">
        {items.map((i) => (
          <li key={i.id} className="ba-item">
            <label className="ba-pick">
              <input type="checkbox" checked={picked.has(i.id)} onChange={() => toggle(i.id)} disabled={!api.botAuditPick} />
              <span className="ba-body">
                <span className="ba-kind">{i.kind}</span>
                <span className="ba-problem">{i.problem}</span>
                <span className="ba-evi">{i.evidence}</span>
                <span className="ba-act">{i.saving ? `${i.saving} 절감 · ` : ''}{i.action}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {view.items.length > SHOW && <button type="button" className="ba-more" onClick={() => setAll(!all)}>{all ? '상위만 보기' : `나머지 ${view.items.length - SHOW}건 보기`}</button>}
      {api.botAuditPick && (
        <div className="ba-foot">
          {!ask && <button type="button" className="ba-go" disabled={!picked.size || busy} onClick={() => setAsk(true)}>고른 {picked.size}건 승인함에 올리기</button>}
          {ask && (
            <span className="ba-ask" role="group" aria-label="확인">
              {picked.size}건을 승인함에 올릴까요?
              <button type="button" className="ba-go" disabled={busy} onClick={file}>{busy ? '올리는 중…' : '올리기'}</button>
              <button type="button" className="ba-more" disabled={busy} onClick={() => setAsk(false)}>취소</button>
            </span>
          )}
          {say && <span className={say.bad ? 'ba-say bad' : 'ba-say'} role="status">{say.text}</span>}
        </div>
      )}
    </div>
  );
}
