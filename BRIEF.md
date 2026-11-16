<!-- msg:advisor -->
> 정책 1. Fable 은 조언자(advisor)로만 쓴다 — 코드·파일은 이 잡의 실행 모델(Sonnet/Opus/Codex)이 직접 쓴다.
> 정책 2. 조언은 잡 하나에 약 3번: 계획 → 중간 검토 → 최종 검토. 매번 짧은 입력(브리프 요지, diff 요약, 테스트 끝줄)만 보낸다.
> 정책 3. Fable 한도가 차면 조언자는 Opus 로 내려 계속한다 — 조언이 실패해도 일을 멈추지 않는다.
<!-- /msg:advisor -->
# 자동 수리: hotfix/fd-leak-1116 main 위로 다시 올리기

msg-autopilot 이 `~/ai-msg-hotfix1116` (브랜치 `hotfix/fd-leak-1116`) 를 main 에 머지하려다 막혔습니다: main 충돌: 파일 1개 (jobs.ts)
이 작업의 보고: ~/ai-msg-hotfix1116/REPORT.md

## 할 일
1. `~/ai-msg-hotfix1116` 에서 `git rebase main` — 충돌은 양쪽 의도를 모두 살려 해결 (main 쪽 최근 변경을 지우지 말 것).
2. `npm test`, `npm run typecheck`, `npm run build` 가 모두 통과할 때까지 고치고 커밋. (테스트가 이유라면 위에 적힌 실패 파일·이름부터 — 경고 줄이 아니라 종료 코드와 실패한 테스트가 기준입니다.)
3. REPORT.md 첫 줄 `STATUS: DONE` (또는 `STATUS: BLOCKED — 이유`). 머지·재시작은 msg-autopilot 이 다음 주기에 테스트 후 합니다.

## 규칙
- push 금지. main 에 머지 금지. ~/ai-msg 메인 체크아웃과 다른 워크트리는 수정 금지.
- rm 으로 파일 삭제 금지. 서비스 유닛 재시작 금지.
- 띄운 dev/preview 서버는 끝날 때 끄고 REPORT 에 `남긴 프로세스:` 를 적기.

<!-- msg:rules -->
## 작업 규칙 (MSG 다음 작업이 붙임)
- 작업 폴더: `~/ai-msg-hotfix1116`
- 끝나면 `~/jobs/20261116-hotfix-fd-leak-1116-main/REPORT.md` 를 쓴다. 맨 위에 짧은 한국어 요약, 마지막 줄은 `STATUS: DONE` 또는 `STATUS: BLOCKED: <이유>`.
- 트레이딩 제어는 하지 않는다: 무장/해제, 라이브 전환, 키, 보호 서비스 재시작, 원장 쓰기 모두 금지.
- push·merge·배포·서비스 재시작·파일이나 브랜치 삭제가 필요하면 하지 말고 `msg-approve request` 로 승인함에 올린다. 커밋은 작업 폴더의 로컬 브랜치에만.
- 토큰·키 같은 비밀값을 파일·로그·리포트에 쓰지 않는다.
- REPORT 필수 형식 (채점자가 git·로그와 대조한다. 아래가 빠지면 내용이 좋아도 형식 미달로 돌아온다):
  - 마지막 줄: `STATUS: DONE` 또는 `STATUS: BLOCKED: <이유>` (이 줄이 없으면 30점 상한). 첫 줄 요약 바로 아래에는 읽을 사람이 바로 알 결론 한 줄.
  - `요구 대조:` 이 BRIEF.md 의 요구 항목마다 한 줄 — `<항목> → 했다/안 했다 — <근거 경로·커밋·숫자>`. 안 한 항목은 이유를 적는다. 브리프 원문은 작업 폴더의 BRIEF.md 로 남긴다(지우지 않는다).
  - `테스트: <돌린 명령> → <출력 끝줄 그대로>` (안 돌렸으면 `테스트: 안 돌림 — <이유>`. 분석·조사 작업도 "해당 없음" 대신 돌린 조회 명령과 그 끝줄 숫자를 적는다)
  - `커밋: <해시> (<레포 경로>)` 또는 `커밋: 없음`
  - `스크린샷: <경로>` (UI 를 바꿨으면 마지막 커밋을 빌드한 뒤) 또는 `스크린샷: 없음`
  - `남긴 프로세스: 없음` 또는 PID·이유. 승인함에 올렸으면 `승인 대기: <id>`
- 테스트·빌드 출력 원문은 `~/jobs/20261116-hotfix-fd-leak-1116-main/evidence/<이름>.txt` 로 저장한다 (채점자가 끝줄을 직접 읽는다).
- REPORT를 닫기 전 실제 실행 명령 전문을 `<evidence파일>.command`에 한 줄로 저장하고 `msg-report-line test <evidence파일>` 출력을 그대로 붙인다. 작업 폴더가 아니라 잡 폴더에서 실행한다: 먼저 `cd ~/jobs/20261116-hotfix-fd-leak-1116-main` 후 `evidence/<이름>.txt` 상대 경로로 부른다. PATH 에 없으면 `python3 ~/ai-msg/scripts/msg-report-line test evidence/<이름>.txt`.
- 예: `python3 suite.py > evidence/tests.txt 2>&1` 실행 명령은 `evidence/tests.txt.command`에 저장한다. 끝줄을 직접 요약하거나 숫자를 덧붙이지 않는다. 실패 종료 코드는 별도로 기록하고 통과로 쓰지 않는다.

## 조언자 호출 (정책: 계획·중간·최종 3번, 짧은 입력만)
- 시작할 때: `sed -n '1,80p' ~/jobs/20261116-hotfix-fd-leak-1116-main/BRIEF.md | fable-advise plan` → 나온 계획을 따른다.
- 절반쯤 됐을 때 한 번: `{ echo "<브리프 요지 3줄>"; git diff --stat main... 2>/dev/null | tail -30; git log --oneline -5; echo "<막힌 점>"; } | fable-advise mid` → 첫 줄이 `방향 수정` 이면 고친다.
- REPORT 를 닫기 전에: `{ echo "<요구 목록>"; git diff --stat main... | tail -30; echo "<테스트 끝줄>"; } | fable-advise final` → 첫 줄 `FIX` 면 지적만 고치고 다시 부르지 않는다(최대 1번 더).
- 조언 호출 기록은 `~/jobs/20261116-hotfix-fd-leak-1116-main/advisor.jsonl` 에 자동으로 남는다(지우지 않는다). 조언이 비거나 실패해도 멈추지 말고 계속한다. 파일 전체·로그 전체를 넣지 않는다.
- REPORT 에 `조언: 계획/중간/최종 <횟수>번 (<모델>)` 한 줄.
