import { useState } from 'react';
import { relTime, untilTime } from '../time';
import { CtlConfirm } from './Confirm';
import type { ControlsFeed } from './useControls';
import type { LoopDecision, LoopStatus } from './types';

/** loop.ts decisionText, repeated so the bundle does not pull in the server module. */
const ACT: Record<LoopDecision['act'], string> = {
  killed: '정지됨', off: '꺼짐', 'daily-cap': '오늘 한도', busy: '대기', idle: '대기', 'chain-cap': '연쇄 한도', stalled: '같은 실패로 멈춤',
  'nothing-next': '다음 단계 없음', 'to-approval': '정하실 일로', 'not-worktree': '건너뜀', 'no-engine': '엔진 없음', launched: '시작', failed: '시작 실패',
  graded: '검증', 'sent-back': '돌려보냄', 'same-task': '같은 작업 반복',
};

/** The fold's one line: 켜짐 / 꺼짐 / 정지, today's count against the cap, the next tick. */
export function loopLine(l: LoopStatus, now: number): string {
  if (l.killed) return `즉시 정지됨 · 오늘 ${l.today}/${l.dailyCap}회`;
  if (!l.enabled) return `꺼짐 · 오늘 ${l.today}/${l.dailyCap}회`;
  const next = untilTime(l.nextAt, now);
  return `켜짐 · 오늘 ${l.today}/${l.dailyCap}회 · ${l.timerQuiet ? '타이머 응답 없음' : next ? `다음 예정 ${next}` : '다음 예정 기록 없음'}`;
}

const STATUS_WORD: Record<string, string> = { done: '완료', blocked: '막힘', partial: '일부', other: '기타', none: '보고 없음' };

/** One metrics line in words: how it ended, how long, the stated test pass rate. */
export function metricText(m: NonNullable<NonNullable<LoopStatus['learn']>['lastMetric']>): string {
  const min = m.durationMs === null ? null : Math.max(1, Math.round(m.durationMs / 60_000));
  const tests = m.tests ? `테스트 ${Math.round(m.tests.passRate * 100)}% (${m.tests.passed}/${m.tests.total})` : '테스트 기록 없음';
  return [STATUS_WORD[m.status] ?? m.status, min === null ? null : `${min}분`, tests, m.ownerRejected + m.ownerReverted ? `거절·되돌림 ${m.ownerRejected + m.ownerReverted}` : null].filter(Boolean).join(' · ');
}

/**
 * 자가 개선 루프: off by default. On, the systemd timer continues one finished worktree job per tick (loop.ts). The
 * switch and 즉시 정지 both go through the confirm; 즉시 정지 writes KILL, which only a manual `rm` undoes.
 */
export function LoopPanel({ feed, loop, now }: { feed: ControlsFeed; loop: LoopStatus; now: number }) {
  const [ask, setAsk] = useState<'on' | 'off' | 'kill' | null>(null);
  const canSwitch = !!feed.api.loop && !loop.killed;
  return (
    <div className="ctl-loop" data-testid="loop-panel">
      <dl className="kv one">
        <div><span>상태</span><b>{loop.killed ? '즉시 정지됨 (KILL 파일)' : loop.enabled ? '켜짐' : '꺼짐'}</b></div>
        <div><span>오늘</span><b className="num">{loop.today}/{loop.dailyCap}회 · 연쇄 최대 {loop.chainCap}단계</b></div>
        <div><span>다음 예정</span><b>{loop.enabled && !loop.killed ? (untilTime(loop.nextAt, now) ?? '기록 없음') : '꺼져 있어 예약 없음'}</b></div>
        <div><span>마지막 점검</span><b>{relTime(loop.lastTickAt, now)}</b></div>
        <div><span>마지막 결정</span><b>{loop.last ? `${ACT[loop.last.act]} · ${loop.last.why}` : '아직 없음'}</b></div>
        {loop.running && <div><span>지금 실행</span><b><code>{loop.running}</code></b></div>}
        {loop.learn && <div><span>배운 것</span><b className="num">{loop.learn.lessons ? `거절·되돌림 ${loop.learn.lessons}건 — 다음 브리프에 들어감` : '아직 없음'}</b></div>}
        {loop.learn?.lastMetric && <div><span>마지막 측정</span><b className="num">{metricText(loop.learn.lastMetric)}</b></div>}
        {loop.learn && (loop.learn.hooks.preview.enabled || loop.learn.hooks.batchApproval.enabled) && <div><span>다음 단계 훅</span><b>{[loop.learn.hooks.preview.enabled && '자동 미리보기', loop.learn.hooks.batchApproval.enabled && `묶음 승인 ${loop.learn.hooks.batchApproval.at}`].filter(Boolean).join(' · ')} (켜짐, 연결 전)</b></div>}
      </dl>
      {loop.timerQuiet && <p className="ctl-hint">켜져 있지만 타이머가 30분 넘게 돌지 않았어요. systemd 타이머가 설치되지 않았을 수 있어요 (deploy/systemd/README.md).</p>}
      {loop.killed && <p className="ctl-hint">다시 켜려면 서버에서 <code>rm ~/.msg/loop/KILL</code> 을 직접 지우세요.</p>}
      {/* the stop is loud only while there is something to stop; on an idle loop it is one quiet outline */}
      <div className="ctl-actions">
        {canSwitch && <button type="button" className="ctl-btn ghost" onClick={() => setAsk(loop.enabled ? 'off' : 'on')}>{loop.enabled ? '끄기' : '켜기'}</button>}
        {feed.api.loopKill && !loop.killed && <button type="button" className={`ctl-btn ${loop.enabled || loop.running ? 'danger' : 'ghost danger-text'}`} onClick={() => setAsk('kill')}>즉시 정지</button>}
      </div>
      {ask && (
        <CtlConfirm
          title={ask === 'on' ? '자가 개선 루프를 켤까요?' : ask === 'off' ? '자가 개선 루프를 끌까요?' : '루프를 즉시 정지할까요?'}
          confirmLabel={ask === 'on' ? '켜기' : ask === 'off' ? '끄기' : '즉시 정지'}
          tone={ask === 'kill' ? 'danger' : 'primary'}
          onClose={() => setAsk(null)}
          onConfirm={async () => {
            if (ask === 'kill') await feed.api.loopKill!(); else await feed.api.loop!(ask === 'on');
            feed.refresh();
          }}
        >
          {ask === 'on' ? <>
            <p>켜진 뒤에 끝난 워크트리 작업만 이어서 해요. 10분마다 한 건, 하루 {loop.dailyCap}회, 연쇄 {loop.chainCap}단계까지.</p>
            <p className="ctl-muted">머지·배포·push·삭제·트레이딩이 든 초안은 시작하지 않고 정하실 일로 보내요. 같은 실패가 두 번 나면 멈춰요.</p>
          </> : ask === 'off' ? <p>새 작업을 더 시작하지 않아요. 이미 도는 작업은 그대로 끝까지 가요.</p> : <>
            <p>KILL 파일을 만들고 지금 도는 루프 작업에 종료 신호를 보내요.</p>
            <p className="ctl-muted">허브에서는 다시 켤 수 없어요. 서버에서 KILL 파일을 직접 지워야 해요.</p>
          </>}
        </CtlConfirm>
      )}
    </div>
  );
}
