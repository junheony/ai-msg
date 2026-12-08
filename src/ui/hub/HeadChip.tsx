import type { HubMode } from '../../shared/hub-types';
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
  if (!labels.length) return null;
  return (
    <button type="button" className="hd-chip" data-testid="head-chip" disabled={busy} onClick={onRetry} title={labels.join(' · ')} aria-label={`${labels.join(', ')} · 다시 읽기`}>
      <span className="hd-chip-t">{chipText(labels)}</span>
      <span className="hd-chip-a">다시 읽기</span>
    </button>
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
