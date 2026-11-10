/**
 * 책상 '결정 대기' 허브판 — 기다리는 선택지가 위(버튼으로 답), 정한 것은 접힌 한 줄('정한 것 n건 · 펼치기').
 * 원본 표(질문 · 선택지 글 · 기다림)와 '결정됨' 칩 줄은 DeskNative 가 가린다(같은 항목 두 번 금지).
 */
import { TabChoice, useTab } from '../../hub/controls/TabButtons';
import { MODE, deskKey, deskOptions, sinceKo, splitDesk, type DeskDecision } from './deskChoices';
import './desk.css';

export function DeskDecisions({ rows, error }: { rows: DeskDecision[] | null; error?: string | null }) {
  const { view } = useTab(MODE);
  if (!rows) return <section className="nx-desk-dec" id="desk-dec" aria-label="결정 대기"><p className="nx-dim">{error ? `결정 목록을 못 읽었어요 — ${error}` : '결정 목록 불러오는 중…'}</p></section>;
  const { waiting, done } = splitDesk(rows, view?.decisions ?? {});
  return (
    <section className="nx-desk-dec" id="desk-dec" aria-label="결정 대기" data-testid="desk-dec">
      <h2 className="nx-desk-h">정하실 일 <b>{waiting.length}</b></h2>
      {waiting.length === 0 && <p className="nx-dim">기다리는 결정이 없어요.</p>}
      <ul className="nx-desk-list">
        {waiting.map((d) => (
          <li key={d.id} className="nx-desk-row" data-desk-id={d.id}>
            <p className="nx-desk-q"><b>{d.q}</b></p>
            <p className="nx-desk-meta">{d.days === null ? '기다린 날 모름' : `${sinceKo(d.since)}부터 ${d.days}일째 기다림`}{d.why && <> · <span className="nx-dim">{d.why}</span></>}</p>
            <TabChoice mode={MODE} itemKey={deskKey(d.id)} question={d.q} options={deskOptions(d)} fallback={`선택지: ${d.options.join(' / ')}`} />
          </li>
        ))}
      </ul>
      {done.length > 0 && (
        <details className="nx-desk-done" data-testid="desk-done">
          <summary>정한 것 {done.length}건 · 펼치기</summary>
          <ul className="nx-desk-list">
            {done.map((d) => (
              <li key={d.id} className="nx-desk-row done" data-desk-id={d.id}>
                <p className="nx-desk-q">{d.q}</p>
                {d.picked
                  ? <TabChoice mode={MODE} itemKey={deskKey(d.id)} question={d.q} options={deskOptions(d)} fallback={`정함 · ${d.picked.choice}`} />
                  : <p className="nx-desk-ans">→ {d.answer || '답 기록 없음'}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
