# QUANT 탭 연구 카드

Quant 가 `~/quant-status/research-cards.json` 을 쓰면 MSG QUANT 탭에 카드로 붙습니다. MSG 는 이 파일을 읽기만 합니다. 파일이 없거나 `cards` 가 비어 있으면 구획을 그리지 않습니다. 배포 한 번이면 이후 카드는 파일만 고치면 됩니다.

형식은 `docs/quant-research-cards.example.json` 과 같습니다. 숫자는 이미 계산해서 적습니다. 화면이 숫자를 새로 만들지 않습니다.

- `schema_version`: 1
- `cards`: 최신 카드가 `at` 기준으로 앞에 옵니다. 최대 20개.
- 공통 필드: `id`(영어·숫자·하이픈), `title`, `period`(제목 아래 짧은 구간, 없어도 됨), `strategy`, `status`, `conclusion`, `findings`(문자열 배열, 최대 12, 접힌 「자세히」에 표시), `next`, `source`, `at`(ISO, 예: `2026-12-06T23:34:00+09:00`)
- 숫자 카드 `metrics`: `{ label, value, compare, note }` 최대 8. `value` 는 "37.9%" 처럼 이미 붙인 문자열.
- 코인별 재현율 `bars`: `{ label, signal_pct, control_pct, note }`. 없는 값은 `null` (0으로 채우지 않음).
- 정밀도 `precision`: `{ label, value, note }`. 규칙 이름은 "규칙 1" 처럼 쉬운 말. 제목은 `precision_title` (없으면 「정밀도」).
- 다음 일정 `events`: `{ label, at }`. 시각이 없으면 `at` 은 `null`.
- `status` 가 「검증 중」이면 노란 점 배지가 붙습니다. 아직 결론이 아니면 초록을 쓰지 마세요.
- 본문에 코드명(V1~V6, Mythos, Fable, FREEZE, holdout)과 파일 이름·필드 이름을 적지 마세요.
- 필드 이름에 `key` 를 넣지 마세요. 허브가 비밀로 보고 지웁니다.

파일을 통째로 덮어 씁니다. 예전 카드를 남기려면 `cards` 배열에 같이 둡니다.

화면에 그리는 규칙: 막대(재현율)는 0~100% 고정 축이고 최댓값으로 나누지 않는다. 정밀도는 막대가 아니라 작은 표(이름 · 값 · 반대 방향 · 자료에 있는 배수)다. 값이 없으면 회색 — 만 쓰고 빈 막대를 그리지 않는다. 큰 숫자 칸의 좋음/주의 색은 `tone` 필드가 있을 때만 쓴다. 일정은 지나감/지금/예정 가로 타임라인이다.
