/**
 * QUANT 탭 화면 이름 (오너 12/9: "QUANT 개발자 글자도 고쳐서"). 디스크 경로·내부 이름을 오너가 읽는 한국어로 바꾼다.
 * 표시에만 쓴다 — 원본 데이터, QUANT 쪽 파일, 허브의 인프라 지도(오너가 이름을 아직 안 정함)는 그대로 둔다.
 */
const DISK_NAME: Record<string, string> = { data: '서버 데이터 디스크', data2: '데이터 디스크 2', t7: 'T7 외장 디스크' };

/** 마운트 경로 하나 → 오너가 읽는 디스크 이름. 모르는 경로는 "디스크" 로만 말한다. */
export function diskName(mount: string): string {
  const m = /^\/mnt\/(qbk(\d+)|data2|data|t7)\/?$/.exec(mount.trim());
  if (m) return m[2] ? `보관 디스크 ${m[2]}` : DISK_NAME[m[1]!]!;
  if (/^\/data\/?$/.test(mount.trim())) return '수집 서버 데이터 디스크';
  if (/^\/$/.test(mount.trim())) return '시스템 디스크';
  return /^\//.test(mount) ? '디스크' : mount;
}

/** 문장 속의 경로·내부 이름을 한국어 이름으로 (경로 뒤의 하위 폴더는 뺀다). */
export function quantNames(text: string): string {
  return text
    .replace(/\/mnt\/(qbk\d+|data2|data|t7)(?:\/[\w.\/@+-]*)?/g, (_all, k: string) => diskName(`/mnt/${k}`))
    .replace(/(?<![\w\/.-])\/data(?:\/[\w.\/@+-]*)?(?![\w\/])/g, '수집 서버 데이터 디스크')
    .replace(/\bqbk(\d+)\b/g, '보관 디스크 $1')
    .replace(/(디스크(?: \d+)?)=(?=\d)/g, '$1 ')
    .replace(/\bkr_trades\b/g, '한국 체결 기록')
    .replace(/\bupbit_acct(\d+)\b/g, '업비트 계정 $1')
    .replace(/\bv4-xex\b/g, '거래소 간 신호 4안');
}
