# QUANT 탭 연구 카드

Quant 가 `~/quant-status/research-cards.json` 을 쓰면 MSG QUANT 탭 윗부분에 카드로 붙습니다. MSG 는 이 파일을 읽기만 합니다. 파일이 없거나 `cards` 가 비어 있으면 구획을 그리지 않습니다. 배포 한 번이면 이후 카드는 파일만 고치면 됩니다.

형식은 `docs/quant-research-cards.example.json` 과 같습니다.

- `schema_version`: 1
- `cards`: 최신 카드가 `at` 기준으로 앞에 옵니다. 최대 20개.
- 카드 필드: `id`(영어·숫자·하이픈), `title`, `strategy`, `status`, `conclusion`, `findings`(문자열 배열, 최대 12), `next`, `source`, `at`(ISO, 예: `2026-12-06T23:34:00+09:00`)
- `status` 가 「검증 중」이면 노란 점 배지가 붙습니다. 아직 결론이 아니면 초록을 쓰지 마세요.
- 필드 이름에 `key` 를 넣지 마세요. 허브가 비밀로 보고 지웁니다.
- 본문에 파일 이름이나 필드 이름을 적지 마세요.

파일을 통째로 덮어 씁니다. 예전 카드를 남기려면 `cards` 배열에 같이 둡니다.
