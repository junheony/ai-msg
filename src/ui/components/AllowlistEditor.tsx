import { useState } from 'react';
import { allowEntryProblem } from '../../shared/command-allow';
import { tr } from '../locale';

/** 승인 없이 실행해도 되는 명령 목록. 항목은 명령의 앞부분(예: "git status"). 위험한 명령은 서버가 한 번 더 거른다. */
export function AllowlistEditor({ list, onChange }: { list: readonly string[]; onChange: (next: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const problem = draft.trim() ? allowEntryProblem(draft.trim()) : null;
  const add = () => {
    const v = draft.trim().replace(/\s+/g, ' ');
    if (!v || problem || list.includes(v)) return;
    onChange([...list, v]);
    setDraft('');
  };
  return (
    <div className="settings-row allowlist" data-testid="allowlist">
      <span id="allowlist-label">{tr('승인 없이 실행할 명령')}</span>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0, flex: 1 }}>
        {list.length === 0 && <span style={{ fontSize: 14, opacity: 0.7 }}>{tr('아직 없습니다. 목록 밖 명령은 승인 카드가 뜹니다.')}</span>}
        <div role="list" aria-labelledby="allowlist-label" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {list.map((c) => (
            <span role="listitem" key={c} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 14, padding: '4px 8px', border: '1px solid currentColor', borderRadius: 6, maxWidth: '100%', overflowWrap: 'anywhere' }}>
              <code>{c}</code>
              <button type="button" aria-label={`${c} ${tr('삭제')}`} onClick={() => onChange(list.filter((x) => x !== c))} style={{ fontSize: 14, minWidth: 24, minHeight: 24 }}>×</button>
            </span>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} placeholder="git status" aria-label={tr('허용할 명령 추가')} style={{ fontSize: 14, flex: '1 1 160px', minWidth: 0 }} />
          <button type="button" onClick={add} disabled={!draft.trim() || !!problem} style={{ fontSize: 14 }}>{tr('추가')}</button>
        </div>
        {problem && <span role="alert" style={{ fontSize: 14 }}>{problem}</span>}
      </div>
    </div>
  );
}
