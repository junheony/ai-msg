STATUS: DONE
머지 커밋: 707bccf (main, `feat/quant-criteria-ko`) + REPORT·스크린샷 커밋. 승인 대기: 없음. push 안 함.

## 변경 (표시 전용 — 트레이딩 제어·ledger 수정 없음)
- `src/server/hub/quant.ts` `g1CriteriaItems()` — 8개 기준을 항목마다 쉬운 한국어 한 줄 + "현재 ○○ / 목표 ○○" + 통과·미달. 약어(`CI lo>0` 등)는 작은 회색 보조(hint)로만.
- 카드 제목: `8개 기준 — 중간 현황 · G0b V4 페이퍼(G1)`, 펼침 노트에 전략·모형·단위. 체결 모형 카드는 약어 나열 대신 "미충족: 1번, 7번".
- `quantResearch.ts` FillModel 에 symdayPos·h1·h2 추가(일일 JSON `symday_pos`/`h1`/`h2`).
- 테스트 갱신(quant.test.ts). vitest 435파일 5649 통과, tsc·build 통과.

## 확인한 소스
- 전략/런: `/mnt/data/re_g1/g0b_v4_g1/G1_PREREG.md` — G0b V4 전진 페이퍼 G1 (11-03~11-10 KST, 실주문 없음).
- 기준 정의: `g1_runner.py criteria()` · PREREG §4. 값: `out/daily/G1_daily_<day>.json`.
- 단위: 평균·CI·p50·전/후반 = **bp**(왕복 net, 수수료 왕복 8bp 차감 후), 낙폭 = **원(KRW)** (`worst_dd_krw`, 기준 −500,000), 비율은 소수→%. '단위 미확인' 항목 없음.

## 오너 목록과 소스 정의 차이 (소스 따름)
- #3: 단순 CI가 아니라 날짜 군집 부트스트랩 95% CI(2000회) 하한. 카드 문구는 "운이 아닌지" 유지.
- #4 "중간값" = 거래 단위 p50. #5 = 종목-일 평균>0 비율.
- #7 낙폭 = 실현 손익 + 일말 미청산 평가손 포함 최악 낙폭.
- #1~#7 은 mid 체결 모형, #8 만 pess.
- 현재(11-08 보고): 미달 = #1(1,215건·6일), #7(시간초과 15.6% > 15%); 나머지 통과.

## 스크린샷
- `shots/quant-criteria-ko-1440.png` (전체), `shots/quant-criteria-ko-1440-card.png` (카드). 라이브 읽기전용 데이터, 미리보기(9410) 사용 후 종료.

## 서비스
`systemctl --user restart ai-msg.service` 완료, :9320 → 200.

남긴 프로세스: 없음

## 다음 개선 제안
1. 통과/미달을 점 색+회색 글자만이 아니라 ✓/✗ 배지로.
2. 11-10 00:45 최종 판정 파일이 생기면 카드를 "최종 결과" 모드로 자동 전환(중간 현황 문구 제거).
3. 다른 카드에도 약어 사전 대비 쉬운 말 린트를 자동 점검(boss 감지)해 오너 피드백 없이 교정.
