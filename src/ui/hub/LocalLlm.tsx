import type { LocalLlmView } from './controls/types';
import { fmtTokens } from '../context';

/** 한 줄 요약 for the fold. */
export function localLlmLine(v: LocalLlmView): string {
  if (!v.enabled) return '꺼져 있어요';
  if (!v.calls) return '아직 호출 없음';
  return `${v.days}일간 ${v.ok}건 대신 처리 · 약 ${fmtTokens(v.tokensSaved)} 토큰 아낌${v.fallback ? ` · Claude 로 되돌림 ${v.fallback}건` : ''}`;
}

const JOB_LABEL: Record<string, string> = { human: '카드 문구', route: '작업 분류', tabnext: '탭 다음 할 일' };

/** 로컬 LLM 카운터: what the EVO box took off Claude this week. Read-only. */
export function LocalLlm({ view }: { view: LocalLlmView }) {
  return (
    <div className="ll" data-testid="local-llm">
      <p className="ba-lead">
        간단한 문구·분류 일은 EVO 의 로컬 모델이 먼저 답해요. 느리거나 답이 이상하면 바로 원래대로 Claude 가 해요.
        {view.breaker ? ' 지금은 EVO 가 답이 없어 잠시 건너뛰고 있어요.' : ''}
      </p>
      {view.jobs.length > 0 && (
        <ul className="ba-list">
          {view.jobs.map((j) => (
            <li key={j.job} className="ba-item ll-row">
              <span className="ba-kind">{JOB_LABEL[j.job] ?? j.job}</span>
              <span className="ba-problem">{j.ok}건 로컬 · {j.fallback}건 되돌림</span>
              <span className="ba-evi">평균 {j.avgMs ? `${(j.avgMs / 1000).toFixed(1)}초` : '—'} · {fmtTokens(j.tokens)} 토큰 아낌</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
