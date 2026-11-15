# QUANT 리포트 추가하는 법

1. `quant-reports/<날짜>-<이름>/report.html` 에 리포트(HTML 한 파일)를 둔다. 스크립트·외부 링크는 화면에서 걸러지고, 글자는 12px 밑으로 내려가지 않는다.
2. `quant-reports/index.json` 의 `reports` 맨 앞에 항목을 추가한다: `id`(폴더 이름과 같게) · `title`(카드 제목) · `headline`(한 줄 결론) · `file`.
3. 빌드·배포하면 QUANT 탭 맨 위 카드와 `#report=<id>` 화면이 생긴다. 코드는 건드리지 않는다.

권한: 파일은 `/api/hub/file/qreports/…` 로만 나가고, QUANT 탭과 같은 규칙(오너 · 손님은 QUANT 허용 시)을 탄다. 로그인 없이는 열리지 않는다.
