STATUS: DONE (머지 완료, 배포는 큐 대기 — 직접 재시작 안 함)
커밋: 7b302c66 (fix/decomp-readable-20261112, main 위로 rebase)
머지: main 에 fast-forward · 배포 큐 id/ETA 는 아래 `deploy:request` 결과 줄 참고
바뀐 것: 운전 역분해 화면만. ①한 줄 결론(18–20px) ②오늘 신호 4종 큰 숫자 카드 ③예측 성적표(날짜 선택·유형 탭) 순서. 설명 2문단+3줄은 "이 화면 읽는 법"으로 접힘, 120행 사건표만 접히고 종류별 건수(32/58/30)는 항상 보임. 값이 하나도 없는 열은 숨김, 빈 칸은 '—' 대신 비움. 규칙 카드는 큰 숫자만 보이고 조건 글은 "조건 보기"로 접힘. 글자 본문·표 13–14px↑, 라벨 12px↑, 핵심 숫자 16–28px 굵게. 원인: 카드가 어두운 색을 직접 박아 밝은 패널에서 글씨가 안 보였음 → 타점(edge) 패널과 같은 --glass/--fs 토큰으로 교체.
스크린샷(라이브 데이터, 9320 오너 화면 API + 이 커밋 빌드): out/before-1440.png out/after-1440.png out/before-390.png out/after-390.png (둘 다 가로 스크롤 0)
남은 것: 사건표(펼침) 390 화면은 눈으로 안 봄 · 곁가지 변경: CrimeDriver.test.tsx 를 새 화면에 맞게 고침 · 남긴 프로세스: 없음

검증: tsc 에러 0 · `npx vitest run` 전체 Tests 6704 passed, 2 failed (loop.test 1건=rebase 후 단독 재실행 통과, CrimeDriver 1건=고쳐서 통과) · 수정 후 `vitest run src/ui/hub/pump` Tests 14 passed (14) · `npm run build` 성공 · 전체 vitest 를 최종 커밋으로 다시 돌리진 않음.
다음 개선 제안: 오늘 신호가 사건표/성적표와 어떻게 이어지는지(신호→24h 채점 결과)를 카드 클릭으로 바로 필터하게 하고, 이 화면의 스크린샷+가독성 점검(글자 크기·겹침)을 자동 잡으로 돌려 사람이 확인하지 않게 하기.
