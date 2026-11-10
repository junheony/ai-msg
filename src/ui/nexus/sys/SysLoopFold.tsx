/**
 * 시스템 탭 > 자기수리·루프 (접힘) — 2026-11-11 오너 "홈 맨 위가 수리 목록·점수 표"에 따라 NEXUS 홈에서 옮겨 온 것(삭제 아님 · 이동):
 *  - 서버 고장 줄(유닛 실패 · 고장·알람 건수)과 주의 — 홈의 OvAttSec 그대로.
 *  - 다음 할 일 · 루프가 최근 한 일(점수 타임라인) — 다른 탭 머리의 TabNext 그대로(NEXUS 는 여기서만).
 *  - 자기개선 루프 스코어보드(RsiLoopSec).
 * 펼쳐야 보인다. 접힌 줄에는 건수만.
 */
import { useState } from 'react';
import { TabNext } from '../../hub/controls/TabNext';
import { coveredAlert } from '../homeVerdict';
import { OvAttSec } from '../NexusOverview';
import { RsiLoopSec } from '../RsiLoopSec';
import { useNexusMode } from '../nexusModeCtx';

export default function SysLoopFold() {
  const ctx = useNexusMode();
  const [open, setOpen] = useState(false);
  const mode = ctx?.mode;
  const now = ctx?.now ?? Date.now();
  const broken = mode ? mode.alerts.filter(coveredAlert).length : 0;
  return (
    <details className="nx-ov nxo-sec nxo-fold-sec nxs-loop" open={open} data-testid="sys-loop-fold">
      <summary className="nxo-sh" onClick={(e) => { e.preventDefault(); setOpen((o) => !o); }}>
        <span className="nxo-title">자기수리 · 루프</span>
        <span className="nxo-note">{broken ? `서버 고장 ${broken}줄 · ` : ''}다음 할 일 · 루프가 최근 한 일(점수) · 자기개선 루프 — 홈에서 옮겨 옴</span>
      </summary>
      {open && (
        <div className="nxo-body">
          {mode && <OvAttSec mode={mode} now={now} />}
          <TabNext mode="nexus" now={now} />
          <RsiLoopSec now={now} />
        </div>
      )}
    </details>
  );
}
