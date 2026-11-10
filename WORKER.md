# 수리 작업 기록

- 최초 전체 병렬 실행에서 오래된 공장 화면 기대값과 고부하 시간 제한 실패를 확인했다.
- `FactoryBlockers.test.tsx` 기대값을 실제 화면에 맞춰 수정했으나, 최종 리베이스 시 main의 `cd372940`이 같은 문제를 고친 것을 확인했다. 중복된 우리 커밋만 제외하고 main의 최신 회귀 테스트를 그대로 보존했다.
- `controls.test.tsx` 승인 카드 픽스처는 호출마다 `Date.now()`를 쓰면 생성 시각이 달라져 정렬 순서가 흔들렸다. 모든 카드가 같은 시각을 쓰도록 고정했다. main에 새로 추가된 승인함 접힘 테스트도 보존했다.
- `vitest.config.ts`는 기본 worker 수를 1로 제한했다. 공유 호스트에서 16개 병렬 worker로 기본 `npm test`를 실행하면 UI 대기와 엔진 기동 제한 실패가 재현됐다. assertion, 테스트 선택, skip, timeout은 바꾸지 않았다. CLI `--maxWorkers=N`으로 변경 가능하다.
- 개별 검증: 관련 서버 65개, 실패 서버 묶음 180개, 공장 화면 14개, 승인함 41개, 앱 묶음 209개 통과. 묶음 원문은 `/home/max/jobs/20261111-feat-approved-resume-main/evidence/repair/`에 보관했다.
- `main 39feed57` 기준 옵션 없는 `npm test`: 477파일·6138테스트 통과(512.02초), 빌드 통과(9.46초). 이후 `main 87537bff`로 재리베이스한 최종 검증 결과와 현재 커밋은 REPORT.md를 따른다.
- 제품 UI 변경은 없다. 기본 테스트의 직렬 실행으로 검증 시간이 늘어난다. dev/preview/watch 서버는 시작하지 않았다.
