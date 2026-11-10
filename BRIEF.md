# MSG 허브 탭 Payback · Stock Terminal (2026-11-10)

오너 요청(2026-11-10): 크바연(CBLabs 브랜드) Payback 플랫폼(제품명 Feeback)과 Stock Terminal을 허브에 각각 탭으로 넣고, 상용 출시 품질로 맞추며 재귀 개선 루프도 적용한다. 이 워크트리(`~/ai-msg-products`, 브랜치 `feat/product-tabs`, main `675499a`에서 분기)에서만 탭을 만든다. 라이브 서비스는 건드리지 않는다. 재귀 루프(msg-org) 변경은 이 브리프의 범위가 아니다.

## 원하는 결과

허브에 읽기 전용 탭이 두 개 생긴다. 한글 라벨이어도 된다.

- **Payback** — Feeback / 크바연 (CBLabs)
- **Stock Terminal**

각 탭은 해당 제품의 **지금 실제 상태**를 실제 데이터로 보여 준다.

- 무엇이 만들어져 있는지
- 출시 준비도
- 구할 수 있는 라이브 지표
- 출시를 막는 것
- 오너가 정해야 하는 일

값이 없는 칸은 **미수집**으로 보여 준다. 거래·실행이 꺼져 있거나 페이퍼·읽기 전용인 구간은 그렇게 밝힌다. 이 탭들은 상업용 제품 화면처럼 보여야 하고, 에이전트 도구처럼 보이면 안 된다.

끝나면 이 워크트리에 `REPORT.md`를 쓰고, 마지막 줄은 정확히 `STATUS: DONE` 또는 `STATUS: BLOCKED: <이유>` 로 둔다. 통과한 테스트·빌드 결과와 커밋 해시를 적는다. 로컬 커밋은 해도 된다. 원격 푸시는 하지 않는다.

## 데이터

서버 쪽 읽기 전용 어댑터가 요청마다 다시 읽고, 파서는 관대해야 한다. 키가 없거나 형식이 달라도 탭이 죽지 않으며, 빠진 값은 미수집이다. 서버를 재시작하지 않아도 최신 상태가 보이게 한다. 경로·함수 이름·내부 식별자·시크릿을 화면에 쓰지 않는다.

패턴에 쓸 수 있는 출처만 쓴다. 아래 목록에 없는 자격 증명·계정 API·원장은 읽지 않는다.

### Payback

- `~/wiki/projects/feeback-risex.md`
- `~/wiki/projects/referral-payback.md`
- `~/wiki/bots/payback-referral.md`
- `~/feeback/README.md`, `~/feeback/docs/HANDOFF.md`
- `~/feeback-runs/live-readiness/REPORT.md` (같은 폴더의 `account.txt` 는 읽지 않는다)
- `~/feeback` 와 그 워크트리의 git 상태(브랜치, 커밋, 머지되지 않은 갈래). 워크트리 목록은 `git -C ~/feeback worktree list`
- `feeback-kol-*` user 타이머·유닛의 활성/대기 상태만 (`systemctl --user`). 유닛 EnvironmentFile, `.env`, 로그 본문은 읽지 않는다

읽지 말 것: `.env` 와 `.env.*`(`.env.example` 도 비밀이 들어갈 수 있으니 본문은 쓰지 않는다), KOL Postgres 접속 정보, RiseX 프린터 내부(`~/StandX_volume`, `risex-printer*`, 프린터 env), 레퍼럴 코드 목록, 우리 수익·ROI·PnL, 사용자 CSV.

### Stock Terminal

두 갈래를 한 탭에서 구분해서 보여 준다. (1) semicon-alpha 반도체·주식 리서치, (2) stock-arb-engine(SAE, Compass) 펀딩 캐리·전진 기록. 실행은 꺼진 채로 두고, 페이퍼·읽기 전용임을 분명히 한다.

- `~/wiki/projects/stock-arb-semicon.md`
- `~/stock-arb-engine/docs/HANDOFF.md`, `~/stock-arb-engine/CLAUDE.md`, `~/stock-arb-engine/forward/PREREG.md`, `~/stock-arb-engine/forward/ALERT` (텍스트 상태만)
- SAE 읽기 API `http://127.0.0.1:8790/health` 만. 다른 SAE 경로, 실행·계정 API는 호출하지 않는다
- semicon 데이터 전용 `http://127.0.0.1:8002/health` 만. 실행·계정 엔드포인트는 호출하지 않는다
- `sae-*`, `semicon-*` user 유닛의 활성/대기 상태만. 유닛 EnvironmentFile 과 키는 읽지 않는다
- SAE git 상태(`~/stock-arb-engine`). 리모트는 없을 수 있다

읽지 말 것: `forward/config.json`, `forward/leaders/wallets.json`, API 키, 실행 패키지, 주문·계정 API, 지갑 주소. 화면에 지갑·계정 식별자를 쓰지 않는다. semicon/sae/feeback 서비스는 시작·재시작·중지하지 않는다.

기존 허브의 아티스트 탭(`~/ai-msg-artist`, 브랜치 `feat/artist-tab`)은 읽기 전용 탭 패턴을 참고할 수 있다. 그 워크트리와 미리보기(:9399)는 수정하지 않는다. 이 브랜치는 main에서 나왔으므로 아티스트 탭 코드를 이 브랜치에 가져오지 않는다.

## 제약

- 이 워크트리와 브랜치에서만 작업한다. `~/ai-msg` main 작업 트리, `studio/games/*`, 다른 워크트리를 건드리지 않는다.
- 머지, 배포, 라이브 재시작, push, force-push 금지. systemd 유닛을 바꾸지 않는다. 승인함(approval card)에 머지·재시작 카드를 넣지 않는다.
- `cblabx-*`, 포트 8771/8783/8792/8793/8830/9320/9399, `trading-status`, `go-live-status`, `hermes-*`, semicon/sae/feeback 서비스를 시작·재시작·중지하지 않는다.
- 탭은 읽기 전용이다. 거래·주문·출금·배포·머지·재시작 같은 조작 버튼이 있으면 안 된다. 허브의 기존 읽기 전용 규칙과 브랜드를 유지한다.
- 개발자 문구(경로, 함수 이름, 스키마, 내부 API 이름, 포트 번호, 유닛 파일 이름)를 UI에 넣지 않는다. AI 슬롭 느낌 금지. 브랜드 강조색으로 초록을 쓰지 않는다. 기존 브랜드가 유지되어야 한다.
- 너비 360부터 1920까지, 980 포함, 모두 쓰일 수 있어야 한다.
- 디자인에 `frontend-design` 스킬을 쓴다. 레퍼런스: The Seeker (https://ref.theseeker.io/?category=dashboard), scrolltide.co, navbar.gallery, footer.design, cta.gallery, styles.refero.design, supahero.io, 3dicons.co, glass.samasante.com. 결과는 결과와 제약만으로 판단한다. 레이아웃·색·구현 순서를 이 브리프가 지시하지는 않는다.
- 테스트를 추가한다. `npm test`, `npm run build`, `npm run build:server` 가 모두 통과해야 한다.
- 셸에서 Playwright를 실행하지 않는다. 인증 토큰·`~/.config/deck/token`·`.env`·`auth.json` 을 읽거나 출력하지 않는다.
- 미리보기 서버는 이 작업에서 띄우지 않는다. 미리보기는 브리프를 맡긴 쪽이 끝난 뒤에 띄운다.
- 시크릿을 출력하지 않는다. 원장을 편집하지 않는다.

## 완료 기준

두 탭이 실제 데이터로 제품 상태·출시 준비·지표·막힌 점·오너 결정을 보여 주고, 빈 값은 미수집이며, 위 제약을 지키며, 세 명령이 통과하고, `REPORT.md` 마지막 줄이 STATUS 로 끝난다.
