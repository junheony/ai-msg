# 같은 실수는 검사로 막는다 (guards)

규칙(오너, 2026-12-08): AI 가 같은 실수를 두 번 하면 **메모 대신 자동 검사**를 만든다. 린트나 테스트로, 코드를 저장·올리기 **전에 자동으로** 돌게, 걸리면 **통과할 때까지 AI 가 스스로 고친다.**

- 검사 모음: `scripts/guards/` (`npm run guard`). 규칙·근거·면제·새 규칙 추가 방법은 [scripts/guards/README.md](../scripts/guards/README.md).
- 자동 실행: `.githooks/pre-commit`(스테이지된 파일, 수 초) · `.githooks/pre-push`(guard 전체 + typecheck + 디자인 테스트). 켜기: `npm run hooks:install` (한 번, 저장소 공통 설정).
- 워커 BRIEF 에 넣을 한 줄: **"같은 실수 2번이면 메모 말고 guard/test 추가, 커밋 전 `npm run guard` 통과할 때까지 스스로 고칠 것."**
- 무거운 단계(typecheck·vitest)는 리눅스가 아니라 Mac(`msg-mac-build`)에서. pre-push 는 `MSG_GUARD_HEAVY_CMD` 로 그 명령을 대신 돌린다.
- 배포 직전: `npm run guard:dist -- <라이브 dist> <새 빌드 dist>` 로 손으로 고친 dist 를 잡는다.
- `--no-verify`·`MSG_GUARD_HEAVY=skip` 은 오너가 시킨 경우나 Mac 에서 같은 검사를 이미 통과했을 때만. 검사가 틀렸다면 우회하지 말고 규칙을 고친다(테스트 포함).
