STATUS: DONE — 플로우 브랜치 rebase 및 전체 검증을 완료했습니다.
결론: main b13cd099 기준 코드 f38e46f9에서 605파일·7,724테스트, 타입 검사, 빌드 모두 exit 0입니다.

상세 REPORT: /home/max/jobs/20261117-feat-flow-legibility-20261117-main/REPORT.md
증거: /home/max/jobs/20261117-feat-flow-legibility-20261117-main/evidence/
요구 대조: rebase 충돌 없음·원본 플로우와 main 보존, 원문 BRIEF 추가, 전체 검증과 로그/명령/exitcode/실행 커밋 보존 완료.
검증: npm test -- --maxWorkers=2 → Tests  7724 passed (7724), exit 0; npm run typecheck → exit 0; npm run build → ✓ built in 39.33s, exit 0.
검증 코드 커밋: f38e46f90c965df11de0f68378499c1459830398 (/home/max/ai-msg-flow1117). 이 REPORT 커밋은 문서만 변경하며 최종 해시는 잡 REPORT에 기록합니다.
스크린샷: 없음 — 이번 수리 신규 UI 변경 없음; 기존 브랜치 UI는 이번 작업에서 미촬영.
남긴 프로세스: 없음
조언: 계획/중간/최종 각 1번 (Fable), 최종 FIX 보고서 보완 반영.
후속: main은 검사 중 4566b6c2로 진행했으며 그 이후 통합 검증·머지·재시작은 브리프대로 msg-autopilot 담당. 직접 push·merge·재시작하지 않았습니다.
다음 개선 작업: autopilot의 20분 시간초과·signal·소요시간을 실제 테스트 실패와 구분하고 검증 병렬도/실행 예산을 실측하여 잘못된 수리 반복을 막습니다.
STATUS: DONE


# r13b — 자잘한 P2 2건

## 커밋
- `4061b411` NEXUS 히어로 왼쪽 막대가 머리 배지를 따른다. `NexusOverview.tsx` 에 `leadBarClass(mode) = stateClass(nexusPill(mode).state)` 를 두고 `nxo-lead` 클래스에 쓴다. 배지가 '주의'(유닛 실패 ≥1, 상태 ok)면 `.nxo-lead.warn::before` 가 `--hub-warn`(#FFB020)으로 칠한다. 테스트 2개 추가(`NexusOverview.test.tsx`: 클래스 판정 3종, 실제 렌더에서 `nx-ov-lead` 에 warn).
- `2b4e30d3` Telegram 히어로→승인함 간격 24px. `xtg.css` 에 `@media (min-width:721px) { .xtg-page > .xtg-chans ~ .xtg-inbox { margin-top:-4px } }` 한 줄(페이지 gap 28 − 4). 720px 이하는 gap 24 가 이미 있어 그대로.

## 측정 (DOM, `.xtg-chans` 아래끝 → `.xtg-inbox` 위끝, 스냅샷 미리보기)
| 폭 | 전 | 후 |
|---|---|---|
| 1440 | 28px | 24px |
| 390 | 24px | 24px |

주의: 이 스냅샷에서는 처음부터 28px 였고 지시서의 약 50px 은 재현되지 않았다. 사이의 `.tf`(공통 블록)가 비어 display:none 이라서다. 정하실 일 카드(포워딩 결정 등)가 `.tf` 를 채우면 그 카드 높이와 gap 이 더 들어가 간격이 24px 보다 커지는데, 이 경우는 측정하지 못했다.

## 검증
- `node node_modules/typescript/bin/tsc --noEmit` → 종료 코드 0
- `npm run build` → `✓ built in 6.14s` (`lint-font-size`·`check-bundle` 통과)
- `vitest run NexusOverview.test.tsx XtgTabs.test.tsx nexusCalm.test.ts` → `Test Files 3 passed (3)`, `Tests 56 passed (56)`. 전체 스위트는 안 돌림.
- `node scripts/audit-nogray-colors.mjs` → `computed-hits=0`
- 샷은 찍지 않음(지시). 미리보기 서버 2개(51777, 51778)를 띄웠고 모두 종료. 남긴 프로세스: 없음.

## 범위 메모
- 홈 자료가 있을 때 히어로(`HomeNow`/`hnw`)에는 왼쪽 막대가 없다(home-now.css 주석 "옆 막대 없음"). 막대는 홈 자료 없는 `nxo-lead` 에만 있어 거기를 고쳤다. 막대가 없는 쪽에 막대를 새로 만들지는 않았다.
- 머지·배포·push 는 하지 않음. 브랜치 `feat/no-gray-r2-20261208` 에 커밋 2개만 있다.

## 다음 단계
1. `.tf` 가 채워진 Telegram(정하실 일 카드 있음)을 스냅샷에 하나 더 만들어 1440/390 간격을 재고, 50px 이 나오면 `.xtg-page > .tf` 위아래 margin 으로 24px 에 맞춘다.
2. `leadBarClass` 와 `HubPage.tsx:676` 의 `nexusPill` 호출을 한 값으로 묶는 테스트를 만든다. 지금은 두 곳이 같은 함수를 부를 뿐 고정하는 테스트는 없다.
3. `HomeNow`(홈 자료 있는 경우) 히어로에도 배지 '주의' 신호가 있는지 보고, 필요하면 `.hnw-dot` 색을 `nexusPill` 에서 따라가게 한다. 기준: 배지 warn 이면 `--tone` 이 `--hub-warn`.

STATUS: DONE
