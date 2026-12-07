import type { HubRecord, HubRecords } from '../../../shared/hub-types';
import { useCountUp } from './motion';

/** "+184만 원", "−1.2억 원": the sign is always shown, the unit follows the size. */
export function wonText(n: number): string {
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  const a = Math.abs(n);
  const body = a >= 1e8 ? `${(a / 1e8).toFixed(1)}억` : a >= 1e4 ? `${Math.round(a / 1e4).toLocaleString('ko-KR')}만` : a.toLocaleString('ko-KR');
  return `${sign}${body} 원`;
}
const md = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

function Best({ rec, today }: { rec: HubRecord; today: string }) {
  const shown = useCountUp(rec.value, 900);
  const fresh = rec.at === today;
  return (
    <div className="gm-rec ok" data-testid="record-best">
      <span className="gm-rec-l">QUANT 하루 최고 손익</span>
      <b className="gm-rec-v num">{wonText(fresh && shown !== null ? Math.round(shown) : rec.value)}</b>
      <span className="gm-rec-s">{fresh ? (rec.prev ? `이전 최고 ${wonText(rec.prev.value)}(${md(rec.prev.at)})보다 ${wonText(rec.value - rec.prev.value)}` : '오늘 첫 기록이에요') : `${md(rec.at)} 기록`}</span>
    </div>
  );
}

/** 개인 기록 PR (QUANT): 하루 최고 손익과 하루 최대 손실, 같은 크기. 손실에는 숫자 올라감도 강조도 없다. 표본이 모자라면 숫자 대신 이유. */
export function RecordCard({ records, today }: { records: HubRecords | undefined; today: string }) {
  const none = !records || (!records.quantBest && !records.quantWorst);
  return (
    <section className="gm-records" aria-label="개인 기록" data-testid="record-card">
      <p className="gm-rec-h"><b>개인 기록</b></p>
      {none ? (
        <p className="gm-empty" data-testid="record-empty">{records?.quantNote ?? '표본 부족'} · 체결 수를 못 읽어서 기록이 7일 쌓인 뒤부터 비교해요</p>
      ) : (
        <div className="gm-rec-row">
          {records.quantBest && <Best rec={records.quantBest} today={today} />}
          {records.quantWorst && (
            <div className="gm-rec bad" data-testid="record-worst">
              <span className="gm-rec-l">QUANT 하루 최대 손실</span>
              <b className="gm-rec-v num">{wonText(records.quantWorst.value)}</b>
              <span className="gm-rec-s">{md(records.quantWorst.at)} 기록</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
