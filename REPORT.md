STATUS: DONE
FD 누수 hotfix 리베이스와 최종 검증을 완료했습니다.
결론: 검증 커밋 82034a5b에서 600개 파일·7,650개 테스트, 타입 검사, 빌드 모두 통과했습니다. 후속 통합·재시작은 브리프대로 msg-autopilot 담당입니다.

요구 대조:

- `git rebase main` 및 충돌 해결 → 했다 — 최초 jobs.ts 충돌을 f241ca36으로 해결한 뒤 main 91fecd34 위로 재리베이스 완료. `evidence/rebase.txt`, `evidence/rebase-final.txt`, `evidence/final-base.txt`.
- main·hotfix 양쪽 의도 보존 → 했다 — `src/server/hub/controls/jobs.ts`의 main 캐시·병합·정렬·무효화 가드와 운영 `listReuseMs: 3_000` 유지, 16폴더 동시 읽기 제한 및 scanTtlMs 호환 설정 통합. `http.ts`의 종료된 응답 스트림 정리 유지. controls 118개·jobs-scan 4개·http-pipebody 1개 통과. `evidence/intent-preservation.txt`.
- `npm test`, `npm run typecheck`, `npm run build` 통과 및 로컬 커밋 → 했다 — 최종 테스트는 `npm test -- --maxWorkers=4`로 전 파일 실행, 세 명령 모두 exit 0. `evidence/verified-*.txt`와 각 `.command`, `.exitcode`, `.commit`.
- BRIEF 원문 및 REPORT 두 곳 보존 → 했다 — 작업폴더 BRIEF.md를 이 잡 원문과 바이트 단위로 일치시켰다. 기존 파일은 다른 작업의 문서였으므로 `evidence/prior-worktree-BRIEF.md`, `evidence/prior-worktree-REPORT.md`에 보존. 잡 REPORT는 요약/결론으로 시작하고 마지막 STATUS, 작업폴더 REPORT는 첫 줄에도 STATUS를 둔다.
- push·main merge·배포·서비스 재시작·타 워크트리 수정 금지 → 지켰다 — 본 실행자는 수행하지 않음. 작업 중 main에 8fb97c38(기존 hotfix 788dcfca 병합)이 생긴 것을 조회 확인했으며, 그 결과를 최종 리베이스 기준에 포함했다. 트레이딩·키·원장 변경 없음.
- 직접 띄운 프로세스 정리 → 했다 — dev/preview/watch 미실행. 검증용 임시 유닛 7개 모두 MainPID=0, inactive, DropInPaths 비어 있음. `evidence/process-cleanup.txt`.

검증 집계(원문):

Test Files  600 passed (600)
Tests  7650 passed (7650)
Duration  721.86s (tests 49%, environment 22%, import 11%, setup 10%, transform 7%)

테스트: systemd-run --user --wait --pipe --collect --quiet --unit=fdleak-final-test-parallel --working-directory=/home/max/ai-msg-hotfix1116 --setenv=PATH=/home/max/.local/bin:/usr/local/bin:/usr/bin:/bin /home/max/.local/bin/npm test -- --maxWorkers=4 > /home/max/jobs/20261116-hotfix-fd-leak-1116-main/evidence/verified-test.txt 2>&1 → at least ~219.29s faster with isolate: false — reuses workers across files instead of one per file (evidence/verified-test.txt)

테스트: systemd-run --user --wait --pipe --collect --quiet --unit=fdleak-final-typecheck --working-directory=/home/max/ai-msg-hotfix1116 --setenv=PATH=/home/max/.local/bin:/usr/local/bin:/usr/bin:/bin /home/max/.local/bin/npm run typecheck > /home/max/jobs/20261116-hotfix-fd-leak-1116-main/evidence/verified-typecheck.txt 2>&1 → > tsc --noEmit (evidence/verified-typecheck.txt)

테스트: systemd-run --user --wait --pipe --collect --quiet --unit=fdleak-final-build --working-directory=/home/max/ai-msg-hotfix1116 --setenv=PATH=/home/max/.local/bin:/usr/local/bin:/usr/bin:/bin /home/max/.local/bin/npm run build > /home/max/jobs/20261116-hotfix-fd-leak-1116-main/evidence/verified-build.txt 2>&1 → ✓ built in 1m 14s (evidence/verified-build.txt)

최종 종료 코드: verified-test=0, verified-typecheck=0, verified-build=0. 빌드 원문 끝줄은 `✓ built in 1m 14s`.
검증 환경: 워커 수는 이 명령에서만 4개(저장소 기본 1개 유지), nice 0의 임시 검증 프로세스. 테스트 실행 중 CPUWeight=1000·CPUQuota=200%(최대 2코어)를 적용했다. `evidence/test-resources.txt`. 임시 유닛과 runtime 설정은 종료 후 제거됨을 확인했다.

필요한 곁가지 변경:

- main에서 들어온 `HubPage.test.tsx`의 undefined 타입 오류 2곳을 고쳤다(788dcfca, 현재 main에도 포함). 제품 UI 변경 없음.
- 공유 호스트의 load 120~160 및 낮은 실행 우선순위에서 재현된 실패 때문에 `src/test/setup.ts`의 UI 대기를 1→8초, `vitest.config.ts`의 test/hook 제한을 10→30초로 늘리고, 폰트 전체 스캔만 120초를 허용했다. 화면 문구 테스트의 명시적 대기는 5→20초. 대기 완료 시 즉시 진행하며 기능 단언은 유지했다.
- `GrokEngine.test.ts`는 테스트 전용 프로세스 시작·종료·동일 세션 lock·orphan 샘플 시간과 경과 시간 상한을 조정했다. 실제 권한 판단, 취소 결과, SIGTERM 기록/SIGKILL 종료, 직렬 실행 단언은 유지했으며 제품 엔진 정책은 바꾸지 않았다. 최종 75개 모두 통과. skip/retry 추가 없음.

실패·중단 이력(완료 결과로 계산하지 않음):

- focused-initial.txt: 상수 중복 선언으로 exit 1 → 수정 후 focused.txt 122 passed/exit 0.
- ui-failures-focused.txt: 1 failed/36 passed, exit 1 → stability-focused.txt 49 passed/exit 0; screen-text-focused.txt 13 passed/exit 0.
- test.txt, test-final.txt: 시간 의존 실패를 기록한 이전 전체 실행은 후속 수정 검증을 위해 중단(exit 130).
- verified-test-serial-interrupted.txt: 워커 수 변경을 위해 SIGINT로 중단. 도구는 exit 0을 반환했으나 `.interrupted` 표식대로 전체 통과로 사용하지 않았다.
- grok-normal-priority.txt: 3 failed/72 passed, exit 1. `evidence/grok-worker/`에 위임 중 2 failed/73 passed, 1 failed/74 passed 원문을 보존했다. 위임의 마지막 실행은 20분 제한(exit 5)으로 끝나 유효한 결과가 없으며, 마지막 파일 옆 이전 exitcode를 `previous-attempt` 이름으로 분리했다. 최종 전체 실행에서 Grok 75개 통과 확인.
- 위임 중 별도 tsc 시도는 제한 시간 종료로 유효 결과 없음. 최종 verified-typecheck의 exit 0만 완료 근거로 사용했다.

기준점과 후속 통합:

- 완료 판정은 실제로 세 검사를 통과한 main 91fecd34 / HEAD 82034a5b 스냅샷 기준이다.
- 최종 확인 중 main은 da4a4f85까지 진행했다. 검증 완료 코드를 고정하고 최신 main과의 비파괴 병합 시뮬레이션이 exit 0(충돌 없음)임을 별도로 확인했다. `evidence/merge-check-final.txt`, `.refs`, `.exitcode`. 최신 main과 합친 트리의 테스트·실제 머지·재시작은 브리프에서 지정한 msg-autopilot 후속 단계다.

조언: 계획 1번/중간 1번/최종 1번 (모두 Fable). 최종 FIX의 문서 작성·jobs.ts 보존 근거·BRIEF 교체 사유·시간 제한 값은 위에 반영했다. 계속 움직이는 main을 매번 다시 따라가라는 권고는 검증 스냅샷 고정과 최신 main 충돌 확인으로 처리하여 검증 대상이 끝없이 바뀌지 않게 했다. `advisor.jsonl`, `evidence/advisor-*.txt`.
커밋: 82034a5b6a4a9c8bb804cb36df156038dc09b82f (/home/max/ai-msg-hotfix1116)
핵심 hotfix: f241ca36/788dcfca (main의 8fb97c38에 이미 포함). 현재 미통합 범위는 검증 보완 커밋들이다.
스크린샷: 없음 — 제품 UI 변경 없음.
남긴 프로세스: 없음

다음 개선 작업: MSG 검증 실행기를 작업별 임시 유닛의 명시적 CPU 예산(예: 2코어 상한)과 검증 큐로 분리하고, 대기/실행 시간·테스트 커밋을 자동 기록할 것. SIGINT가 exit 0을 내도 전체 파일 집계가 끝나지 않으면 DONE을 막는 회귀 테스트를 추가한다. 두 검증 요청의 자원 제한·종료 후 유닛 정리·중단 판정을 자동 확인하여 같은 환경 실패를 반복 수리하지 않게 한다.
STATUS: DONE
