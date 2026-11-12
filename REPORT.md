STATUS: DONE
승인 대기: xtg-tabs-repair-20261113-5fe51ab5

X·Telegram 브랜치의 자동 머지를 막던 검사 실패를 수리했고, 새 main 위에서 전체 검증을 통과했다.

요구 대조:
- main 위 rebase → 했다 — 기준 main `5c405bc359630570b53bbef12090d8a9fc54c7dc`, 충돌 없음. `evidence/rebase-latest.txt`, `evidence/range-diff.txt`에서 수리 커밋 3개 내용 동일 확인.
- npm test/typecheck/build 통과까지 수리 → 했다 — 코드 커밋 `5fe51ab5`, 544개 파일·6,887개 테스트 통과, 타입 검사·빌드 exit 0.
- 로컬 커밋 → 했다 — `3a4d39e5`, `60cd0347`, `5fe51ab5`; 작업 브랜치 `feat/x-telegram-tabs-20261113`.
- BRIEF 원문 보존 → 했다 — `/home/max/ai-msg-xtg/BRIEF.md`, 원문과 `cmp` exit 0.
- 두 REPORT·원문 증거 보존 → 했다 — 작업 폴더와 이 작업의 REPORT, 아래 evidence 경로.
- push/main merge/배포/서비스 재시작/다른 워크트리 수정/파일·브랜치 삭제 금지 → 지켰다. 머지는 승인함에 요청만 등록하며 후속 자동화 단계로 남긴다.
- 트레이딩 제어·키·원장 변경 금지 → 지켰다. Binance 관련 변경은 모의 응답을 사용하는 테스트의 저장 완료 대기뿐이다.
- 실행 프로세스 정리 → 했다 — `evidence/processes-final.txt`: Matching test/dev/preview/fake-loop processes: 0.

한 일:
- `src/server/ws.outside.test.ts`: append와 utimes 사이의 중간 이벤트를 지나 최종 mtime을 기다린다.
- `src/server/hub/binancePool.test.ts`: 고정 30ms 대신 저장 파일의 실제 생성·권한을 확인한 뒤 재시작을 검증한다.
- `src/ui/hub/controls/controls.test.tsx`, `src/ui/nexus/crime/CrimeRadar.test.tsx`: 실제 lazy 모듈을 미리 로드하고 비동기 렌더 완료를 기다린다. 기존 assertion 유지.
- `scripts/launchd/boot.mjs`, `src/server/launchdBoot.test.ts`: 자식 spawn 이전에 종료 신호 핸들러를 등록한다. 가짜 루프 준비·TERM 수신을 확인하고 실패 때도 자식을 정리한다. 곁가지 수정 이유: 요청된 전체 검사에서 드러난 실제 시작/종료 신호 경쟁을 해결하기 위해 필요했다. 실제 서비스 조작은 없다.

검증 기준: 코드 HEAD `5fe51ab5dc662aa8f37d39794a65efe1248065e2`, main `5c405bc3`. 이후 REPORT만 추가하며 소스는 바뀌지 않는다.
테스트: `npm test -- --reporter=verbose` → `Test Files  544 passed (544)` / `Tests  6887 passed (6887)` / `Duration  1004.97s (tests 51%, environment 26%, import 15%, transform 7%, setup 1%)` (exit 0).
- 원문 마지막 비공백 줄: `             at least ~381.90s faster with isolate: false — reuses workers across files instead of one per file` (Vitest 성능 안내이며 설정 변경 없음).
- 원문: `/home/max/jobs/20261113-feat-x-telegram-tabs-20261113-main/evidence/test-final.txt`
테스트: `npm run typecheck` → `> tsc --noEmit` (exit 0, 진단 없음). 원문 `evidence/typecheck-final-5fe51ab5.txt`.
테스트: `npm run build` → `✓ built in 25.63s` (exit 0). 원문 `evidence/build-final-5fe51ab5.txt`.
테스트: `git diff --check`, `cmp BRIEF.md /home/max/jobs/20261113-feat-x-telegram-tabs-20261113-main/BRIEF.md` → 출력 없음 (각 exit 0).
- 위 상대 evidence 경로의 기준: `/home/max/jobs/20261113-feat-x-telegram-tabs-20261113-main/`.
- 진단 이력: 초기 실패는 `test-initial.txt`, 중간 검사는 `test-second.txt`; 병렬 검사 시도는 시간 초과 후 중단한 `test-parallel-aborted.txt`에 보존했다. 최종 검사는 기본 worker 1개, 재시도 없이 통과했다. 새 main rebase 전에도 `test-pre-rebase-passed.txt`에서 전체 통과했다. 초기 Grok 시작 실패는 개별·전체 재검증에서 재현되지 않아 Grok 구현은 바꾸지 않았다.

커밋: 5fe51ab5dc662aa8f37d39794a65efe1248065e2 (/home/max/ai-msg-xtg)
스크린샷: 없음 — 이번 수리에서 UI 제품 코드·레이아웃 변경 없음.
남긴 프로세스: 없음

다음 개선 작업: `src/server/hub/controls/autopilot.ts`의 ship 검사에서 20분 실행 제한 초과와 assertion 실패를 구분하고, 테스트 진행 수·종료 코드/신호·전체 로그 경로를 evidence에 남긴다. 이번 초기 검사처럼 부하로 20분을 넘는 실행을 코드 실패로 오분류해 재수리하는 루프를 줄인다. 완료 조건은 모의 프로세스로 성공/실패/시간 초과 세 경우를 검증하고 REPORT에 원인과 로그 경로가 자동 기입되는 것이다. 이 작업에서는 구현하지 않았다.

STATUS: DONE
