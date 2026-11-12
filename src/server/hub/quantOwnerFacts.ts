/**
 * QUANT 탭에서 오너가 정해 준 사실·문구 (2026-11-13). 화면 문구가 코드 여기저기에 흩어지지 않게 한곳에 둔다.
 * 자료 파일(dashboard_v2.json)에 같은 값이 있으면 자료가 이긴다. 오너 결정이 바뀌면 이 파일만 고친다.
 */

/** 오렌지 등급 기준 거래대금(원). 자료의 `strategy.orange_goal_krw` 가 있으면 그 값. */
export const ORANGE_GOAL_KRW = 10_000_000_000;

/** 이벤트에서 쓰기로 정한 종목 4개 (오너 결정 11/13: 4종목 모두 사용). 자료의 계정별 종목과 합쳐 보인다. */
export const EVENT_SYMBOLS = ['BTC', 'ETH', 'XRP', 'SOL'] as const;

/** 남은 결정은 이것 하나. 서면 확인·종목 선택은 오너가 이미 정했다(등급 거래량 포함 확인, 4종목 사용). */
export const LIVE_START_DECISION = '판돈 입금 후 이벤트가 적용되면 실거래 시작';

/** bithumb-han 잔고 조회 확인 (11/13 00:32). 읽기 전용 조회 결과라 자료 파일에는 없다. */
export const LIVE_ACCOUNT_CHECK = { label: 'bithumb-han 잔고 조회', at: '11/13 00:32', balanceKrw: 26_000 } as const;

/** 빗썸 IOC 한 줄 결론 (오너 확정 문구). */
export const IOC_CONCLUSION = '친구 IOC 트리거 역설계는 중단. 종목별 8~20bp 신호는 타이밍은 맞지만 따라 들어가면 손해.';

/** 지난 항목 보관 표: 오너가 정리해 준 결과. `g1` 은 판정 이유에서 숫자를 가져온다. */
export const ARCHIVE_ITEMS: { name: string; result: string; when: string }[] = [
  { name: 'G1 페이퍼', result: '불통과 확정', when: '11/10' },
  { name: 'G2', result: '멈춤', when: '11/04 이후' },
  { name: 'OKX 메이킹', result: '실패', when: '11/04' },
  { name: '퍼프 아비트라지', result: '기록 없음', when: '—' },
];
