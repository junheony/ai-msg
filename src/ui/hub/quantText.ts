import type { HubSection } from '../../shared/hub-types';
import { ownerText } from '../../shared/devtext';
import { quantNames } from '../../shared/quant-names';

/** QUANT owner wording only: never apply this to source ids, links, currency amounts or dates. */
export function quantText(value: string): string {
  if (value === 'PAPER ONLY') return value;
  value = quantNames(value);
  const words: [RegExp, string][] = [
    [/\bG1\s*[-–/]\s*G2\b/gi, '단계별 검증'], [/\bG[0123][a-z]?\b/gi, '전략 검증'], [/\bV4\b/g, '이전 검증'],
    [/\bV1\b/g, '고정 방식'], [/\bV2\b/g, '변동 방식'], [/오너\s*OK\b/g, '오너 승인'], [/\bOK\b/g, '정상'],
    [/\bHS_N4\b/g, '종목 조합'], [/\b(?:NONBN_COMB|COMB)\b/g, '거래소 조합'],
    [/\b(?:FOUND|HOLD)\b/g, '후보 검토'], [/\bmid\b/g, '중간가'], [/\bRE\b/g, '재현 실험'],
    [/\bbp\b/g, '만분율'], [/\bms\b/g, '밀리초'],
    [/\bC3\b/gi, '매도 방식 검증'], [/\bE2\b/gi, '추가 검증'],
    [/\bR\s*\/\s*P\b/g, '재현율·정밀도'], [/\bIOC\s*시험\b/gi, '즉시 체결 시험'], [/\bIOC\b/gi, '즉시 체결'],
    [/\bHan\b/g, '한'], [/\bOTC\b/g, '장외거래'], [/\bLIVE\b/g, '실계좌'],
    [/\bPAPER\b/g, '모의 거래'], [/\bpess\b/gi, '보수적 가정'],
    [/\bPID\b/g, '프로세스'], [/\bPnL\b/gi, '손익'],
    [/\bPR\s*#\d+\b/g, '변경안'], [/\s*\(#\d+\)/g, ''],
  ];
  let text = value.replaceAll('PAPER ONLY', '모의전용표시보존').replace(/([+−-]?\d[\d,]*(?:\.\d+)?)\s*bp\b/gi, (_all, amount: string) => {
    const sign = /^[+−-]/.exec(amount)?.[0] ?? '';
    const percent = Math.abs(Number(amount.replace('−', '-').replaceAll(',', ''))) / 100;
    return `${sign}${Number(percent.toFixed(6))}%`;
  });
  for (const [pattern, word] of words) text = text.replace(pattern, word);
  return ownerText(text).replaceAll('모의전용표시보존', 'PAPER ONLY').replace(/^(?:—|-|자료 없음|데이터 없음|미확인)$/, '확인 불가');
}

/** Only display fields change; routes, symbols, ids and status enum values retain their contract. */
export function quantSection(section: HubSection): HubSection {
  const display = new Set(['title', 'name', 'label', 'text', 'hint', 'body', 'note', 'desc', 'sub', 'badge', 'lead', 'detail', 'reason', 'conclusion', 'warning', 'warn', 'value', 'state', 'uptime']);
  const cells = new Set(['rows', 'columns', 'tips', 'subs']);
  const walk = (value: unknown, key = '', inCells = false): unknown => {
    if (typeof value === 'string') {
      if (key === 'state' && ['ok', 'warn', 'down', 'bad', 'info', 'unknown', 'busy', 'idle', 'error', 'offline'].includes(value)) return value;
      return display.has(key) || inCells ? quantText(value) : value;
    }
    if (Array.isArray(value) && key === 'rows' && section.kind === 'table' && section.columns[0] === 'ID') {
      return value.map((item) => Array.isArray(item) ? item.map((cell, i) => (i === 0 ? cell : walk(cell, key, true))) : walk(item, key, true));
    }
    if (Array.isArray(value)) return value.map((item) => walk(item, key, inCells || cells.has(key)));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => k !== 'run').map(([k, v]) => [k,
      // Null archive metrics use an explicit dash; keep legacy missing wording elsewhere.
      k === 'value' && v === '—' && 'label' in value && ['블록 지연', '디스크'].includes(String(value.label)) ? v : walk(v, k, cells.has(key) && key !== 'rows'),
    ]));
    return value;
  };
  return walk(section) as HubSection;
}
