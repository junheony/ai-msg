/**
 * QUANT 탭에서 오너가 정해 준 사실·문구 (2026-11-13). 화면 문구가 코드 여기저기에 흩어지지 않게 한곳에 둔다.
 * 자료 파일(dashboard_v2.json)에 같은 값이 있으면 자료가 이긴다. 오너 결정이 바뀌면 이 파일만 고친다.
 */

/** 오렌지 등급 기준 거래대금(원). 자료의 `strategy.orange_goal_krw` 가 있으면 그 값. */
export const ORANGE_GOAL_KRW = 10_000_000_000;

/** 이벤트에서 쓰기로 정한 종목 4개 (오너 결정 11/13: 4종목 모두 사용). 자료의 계정별 종목과 합쳐 보인다. */
export const EVENT_SYMBOLS = ['BTC', 'ETH', 'XRP', 'SOL'] as const;

/** 실거래 시작 결정(판돈 입금)은 11/14 Han 실계좌 가동으로 끝났다. QUANT 탭 맨 위 둘째 줄은 이제 Han 의 현재 전략. */
export const NO_DECISION = '정하실 일 없음';

/** 빗썸 IOC 한 줄 (오너 확정 문구, 2026-11-14 23:41). */
export const IOC_CONCLUSION = '트리거 탐색 중(선행신호·내부갭), 라이브 소액 실험 준비 — Han과 분리';

/** 친구 봇 표 「어제 순익」「7일 순익」 칸 머리 아래 한 줄: 무엇을 셌는지. */
export const FRIEND_PNL_BASIS = 'OTC·입금 제외, 계좌 전체';

/**
 * 친구 봇 계정 주인 칩 (스냅샷 계정 이름 → 칩). 근거: 2026-09-02 오너 정정 기록
 * 「빗썸1=15.164.95.92=범수, 빗썸2=13.125.48.234=보섭」 + 수집 스크립트(myorder_cutover_all.sh)의 같은 박스↔이름 짝.
 * bomb = 범수 (범수 동생 계정 키 이름이 bombsis). 근거 없는 계정에는 칩을 달지 않는다.
 */
export const FRIEND_OWNER_TAGS: Readonly<Record<string, string>> = { 빗썸1: 'bomb', 빗썸2: '보섭이' };

/** 지난 항목 보관 표: 오너가 정리해 준 결과. */
export const ARCHIVE_ITEMS: { name: string; result: string; when: string }[] = [
  { name: 'G1 페이퍼', result: '불통과 확정', when: '11/10' },
  { name: 'G2', result: '멈춤', when: '11/04 이후' },
  { name: 'OKX 메이킹', result: '실패', when: '11/04' },
  { name: '퍼프 아비트라지', result: '기록 없음', when: '—' },
];
