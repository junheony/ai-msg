# guards — 같은 실수를 두 번 하면 검사로 만든다

오너 규칙(2026-12-08): AI 가 같은 실수를 **두 번** 하면 메모를 남기지 말고 **자동 검사(린트·테스트)** 를 만든다.
검사는 커밋/푸시 **전에** 자동으로 돌고, 걸리면 AI 가 **통과할 때까지 스스로 고친다.**

```bash
npm run guard            # 전체 (느린 font-floor 포함, ~7초)   → pre-push 가 호출
npm run guard:staged     # 커밋될 파일만 (~1초)               → pre-commit 이 호출
npm run guard -- --list  # 규칙과 "같은 실수" 근거
npm run hooks:install    # git hooks 켜기 (core.hooksPath=.githooks) — 저장소 공통 설정이라 오너 OK 후
npm run guard:dist -- <라이브 dist> <새 빌드 dist>   # 배포 직전: 손으로 고친 dist 잡기
```

위반 메시지는 `규칙 · 파일:줄 · 무엇이 문제 · 고치는 법` 순서로 나온다. 메시지대로 코드를 고치고 다시 돌린다. 통과할 때까지 반복.

## 규칙 (`rules/*.mjs`) — 근거는 `--list` 에서도 보인다

| 규칙 | 막는 것 | 같은 실수 근거 |
|---|---|---|
| `no-gray` | **모든 화면 파일 전부(예외·기준치 없음)**: 회색 hex·rgb·hsl·oklch, 흰색/검정 반투명, white/black 이름 색·섞기, Tailwind gray/slate/zinc/neutral/stone, `grayscale()`, 글자를 흐리게 하는 opacity (CSS·TSX·TS·HTML·manifest·sw.js·서버 HTML 문자열, 옛 테마 파일 포함) | 12/7 abf59eaa → 12/8 b6372eb0 → 구조도 두 번 → 12/8 사용량 창 "처음부터 전체 없애라고 했는데" |
| `raw-color` | ink.css 팔레트 밖 `#hex` (기존 파일은 기준치 이하로만, 새 파일은 0) | 11/15 37172827 · 11/18 a9ae0aae · 11/20 55800131 · 11/21 d032e231 |
| `no-clip` | 허브·NEXUS 글자 말줄임(`text-overflow: ellipsis`·`line-clamp`) 새로 추가 | 12/8 "PAPER ONL"(구조도, 오너 두 번) · 11/15·11/17·11/18·11/21·11/23 잘림 수정 반복 |
| `hub-readonly` | 트레이딩 화면/프록시의 POST·PUT·DELETE, 제어 API import, 제어 버튼 문구, ledger/halt/KILL 쓰기 | 상시 규칙(wiki §2) — 매 브리프 반복 |
| `no-dist` + `dist-drift` | dist/ 번들을 git 에 넣기, 소스 없이 라이브 dist 만 고친 것(배포 전 비교) | 11/26 b21f375c · 12/7 1b325eb4 |
| `case-collision` | 같은 폴더에서 대소문자만 다른 모듈 이름 (Mac 빌드 깨짐) | 12/8 HomeHero.tsx/homeHero.ts (근거 1건 + 오너 지정). main 에 이미 있는 9쌍은 `rules/case-collision.mjs` 의 KNOWN 목록 — 하나 고치면 목록에서도 지운다 |
| `no-infra-ids` | UI 코드의 IPv4·AWS 인스턴스/볼륨 ID | 오너 12/7-8 구조도 "IP·인스턴스 ID 화면에 보이지 마" 반복 |
| `no-secrets` | 토큰 모양 문자열(값은 출력 안 함), `.env`·auth.json·pem 파일 | 상시 규칙(wiki §2) |
| `font-floor` | 글자 12px 미만 (기존 `lint-font-size.mjs` 래핑) | 11/15 6ac26c18 |

## 면제와 기준치

- **한 줄 면제**: 같은/윗 줄에 `guard-ok(<규칙>): 이유`. 이유가 없으면 면제가 아니라 별도 위반이다.
- **기준치(래칫)** — `baseline.json`: 이미 있던 위반은 파일별 개수로 묶여 있고, **늘리면 실패, 줄이면 `npm run guard -- --update-baseline` 으로 같이 낮춘다.** 새 파일의 기준치는 0.
  `--init-baseline` 은 기준치를 늘릴 수 있으니 오너 OK 없이 쓰지 않는다.

## 새 규칙 추가 (같은 실수 두 번째 발생 시)

1. `rules/<이름>.mjs` 에 `{ id, title, evidence:[…커밋/경로], ratchet, appliesTo(path), scan(path, text) | scanRepo(files) }` 를 `export default` — 위반은 `{ line, found, fix }`. `fix` 에 **고치는 법**을 한 줄로.
2. `src/guards.test.ts` 에 **나쁜 예는 실패, 좋은 예는 통과** 를 넣는다.
3. `npm run guard` 가 현재 코드에서 통과하는지 본다. 기존 위반이 있으면 `ratchet: true` 로 두고 `--init-baseline`(오너에게 목록 보고).
4. 규칙은 **빠르게**(pre-commit 은 스테이지된 파일만, 수 초) 만든다. 느리면 `slow: true` (pre-push 에서만).

의존성 없는 plain node 라서 `npm ci` 전에도 돈다. git 이 없는 Mac 빌드 복사본에서는 폴더를 직접 훑는다.
