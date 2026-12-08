import { useState } from 'react';
import type { HubMode } from '../../shared/hub-types';
import { CtlLayer } from './controls/Confirm';
import { useTab } from './controls/TabButtons';
import { unreadLabels } from './game/TabGameHead';
import './tabhero.css';

/**
 * 헤더 줄 오른쪽의 칩 하나 (r11): 못 읽은 것의 이름과 「다시 읽기」가 한 칩이다. 본문에는 노란 칩도 다시 읽기 버튼도 따로 두지 않는다.
 * 못 읽은 게 없으면 아무것도 그리지 않고 헤더는 기존 새로고침 버튼을 그대로 쓴다.
 */
export function chipText(labels: readonly string[]): string {
  return labels.length <= 1 ? labels[0] ?? '' : `${labels[0]} 외 ${labels.length - 1}`;
}

export function HeadChipView({ labels, onRetry, busy }: { labels: readonly string[]; onRetry: () => void; busy?: boolean }) {
  const [sheet, setSheet] = useState(false);
  if (!labels.length) return null;
  const said = labels.join(' · ');
  return (
    <>
      <button type="button" className="hd-chip" data-testid="head-chip" disabled={busy} onClick={onRetry} title={said} aria-label={`${labels.join(', ')} · 다시 읽기`}>
        <span className="hd-chip-t">{chipText(labels)}</span>
        <span className="hd-chip-a">다시 읽기</span>
      </button>
      {/* r12: 390 에서는 칩이 한 줄을 따로 차지하던 것을 40px 아이콘 버튼으로 줄여 머리 오른쪽에 넣고, 문구는 눌렀을 때 시트로 */}
      <button type="button" className="hd-chip-ico" data-testid="head-chip-ico" aria-haspopup="dialog" aria-expanded={sheet} aria-label={`${said} · 자세히`} onClick={() => setSheet(true)}>
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 2.5 18 16.5H2L10 2.5Z" /><path d="M10 8v3.6M10 14h.01" /></svg>
      </button>
      {sheet && <CtlLayer>
        <div className="hd-sheet-back" onClick={() => setSheet(false)}>
          <div className="hd-sheet" role="dialog" aria-modal="true" aria-label="못 읽은 것" data-testid="head-chip-sheet" onClick={(e) => e.stopPropagation()}>
            <p className="hd-sheet-t">{said}</p>
            <div className="hd-sheet-a">
              <button type="button" className="th-retry" disabled={busy} onClick={() => { onRetry(); setSheet(false); }}>다시 읽기</button>
              <button type="button" className="hd-sheet-x" onClick={() => setSheet(false)}>닫기</button>
            </div>
          </div>
        </div>
      </CtlLayer>}
    </>
  );
}

/** Mode pages that also read a 다음 할 일 list: a failed read of it is the same chip (the old body panel is gone). */
function WithTab({ mode, view, dataKey, onRetry, busy }: { mode: HubMode; view?: 'x' | 'telegram'; dataKey: string; onRetry: () => void; busy?: boolean }) {
  const { view: tab, error } = useTab(dataKey);
  const labels = [...unreadLabels(mode, view), ...(!tab && error ? ['다음 할 일 못 불러옴'] : [])];
  return <HeadChipView labels={labels} onRetry={onRetry} busy={busy} />;
}

export const HEAD_CHIP_MODES: ReadonlySet<string> = new Set(['yapping', 'ops', 'nexus']);
const TAB_MODES: ReadonlySet<string> = new Set(['yapping', 'ops']);

export function HeadChip({ mode, view, dataKey, onRetry, busy }: { mode?: HubMode; view?: 'x' | 'telegram'; dataKey: string; onRetry: () => void; busy?: boolean }) {
  if (!mode || !HEAD_CHIP_MODES.has(mode.id)) return null;
  return TAB_MODES.has(mode.id)
    ? <WithTab mode={mode} view={view} dataKey={dataKey} onRetry={onRetry} busy={busy} />
    : <HeadChipView labels={unreadLabels(mode, view)} onRetry={onRetry} busy={busy} />;
}
