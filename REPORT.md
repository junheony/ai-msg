# BRIEF11 리서치 패널 보고

## 요약

허브에 **리서치 탭**과 **개요 하단 패널**을 추가했고 `feat/hub-research` 브랜치에 커밋했습니다. 머지, 푸시, 배포, 재시작은 하지 않았으므로 라이브 허브에는 새 빌드를 올려야 보입니다.

- **화면:** 맨 위 글을 내러티브 색의 단색 표지로 크게 싣고, 나머지는 색 띠가 있는 카드로, 그 아래에 태그 필터와 외부 리서치 목록을 둡니다. 제목은 명조 계열 Hahmlet입니다. 그라데이션, 이모지 아이콘, 가짜 숫자는 쓰지 않았습니다.
- **데이터:** `~/.msg/research/articles.json`(글 4건)과 `sources.json`(출처 14곳)을 요청마다 읽으므로 글을 추가할 때 코드 수정이나 재시작이 필요 없습니다. 추가는 `scripts/msg-research-add`, 스키마는 `docs/research.md`에 있습니다.
- **출처:** 14곳 모두 확인했고 뺀 곳은 없습니다. 추측한 도메인도 없습니다.
- **검증:** 타입체크, 빌드, 대비 검사 통과. 전체 테스트 4,514건(신규 39건 포함)은 전부 통과한 실행도 있지만, 실행마다 다른 기존 테스트가 1~2건씩 간헐적으로 실패합니다(아래 "테스트 결과" 참고). 스크린샷은 `shots-research/`에 있습니다.

**오너가 알아둘 점**

1. 글 4건 모두 요약이 비어 있어 지금은 "요약 대기"로 보입니다. 결론은 지어내지 않았으니 `articles.json`에 채워 주세요.
2. Cursor 글 링크는 로그인 없이 열면 로그인 페이지로 넘어갑니다. Cursor에 로그인한 브라우저에서만 열릴 수 있습니다.
3. Compute Markets 글은 날짜가 없어 시드 날짜 2026-11-02로 넣었습니다. "매일 갱신" 글이라 화면에는 날짜 대신 배지가 보이고, 등록일은 툴팁에 있습니다.

## 테스트 결과

최종 커밋의 전체 테스트 3회와 깨끗한 `main` 2회 결과입니다. 측정 당시 머신 부하(load average)는 약 187이었습니다.

| 대상 | 결과 | 실패한 테스트 |
| --- | --- | --- |
| 이 브랜치 1회차 | 2건 실패 / 4,514건 | `Thinking.test.tsx` 1건, `TradingRoom.test.tsx` 1건 |
| 이 브랜치 2회차 | 전부 통과 | |
| 이 브랜치 3회차 | 1건 실패 / 4,514건 | 총사령탑 `commanderHop` 테스트 (대기 시간 초과) |
| `main` 1회차 | 전부 통과 (4,475건) | |
| `main` 2회차 | 1건 실패 / 4,475건 | `#replay` 테스트 |

실패한 테스트는 매번 달랐고 리서치 테스트는 한 번도 실패하지 않았으며, 이 변경이 없는 `main`에서도 같은 양상이 나왔습니다. `Thinking`과 `TradingRoom` 두 파일은 따로 돌리면 3회 모두 통과했습니다. 그래서 부하에 따른 기존 간헐 실패로 판단했습니다. 다만 부하가 낮을 때 돌려 본 것은 아닙니다.

## 머지 확인

| 브랜치 | 결과 |
| --- | --- |
| `feat/hub-controls` | 충돌 없음. 임시 워크트리에서 머지한 뒤 타입체크 통과. |
| `feat/hub-yap-quant` | `quant.ts`, `yapping.ts`, `yapping.test.ts`, `HubPage.tsx` 4개 파일 충돌. `main`과 머지해도 똑같이 나므로 이 커밋 때문이 아닙니다. |
| `feat/terminal-redesign` | 로컬에 브랜치가 없어 확인하지 못했습니다. |

`feat/hub-controls` 머지 트리에서 허브 테스트를 돌렸을 때 `TradingRoom.test.tsx`의 한 건이 1번 실패했습니다. 이후 그 파일만 돌리면 `feat/hub-controls` 단독과 머지 트리 모두 3회 전부 통과해서 재현되지 않았습니다. 부하에 따른 간헐 실패로 보이지만 원인을 확인한 것은 아닙니다.

## 외부 리서치 URL

2026-11-02에 다시 요청해 14곳 모두 HTTP 200을 확인했습니다.

| 이름 | 기록한 최종 URL | 비고 |
| --- | --- | --- |
| Four Pillars 포필러스 (오너 픽) | https://4pillars.io/ko | `fourpillars.io`는 연결되지 않음 |
| Tiger Research 타이거리서치 (오너 픽) | https://reports.tiger-research.com/ | |
| Citrini Research 시트리니 (오너 픽) | https://www.citriniresearch.com/ | |
| Blockworks 0xResearch | https://blockworks.com/newsletter/0xresearch | `0xresearch.co`는 연결되지 않음 |
| Delphi Digital | https://delphidigital.io/ | |
| Galaxy Research | https://www.galaxy.com/insights/research | |
| a16z Frontier | https://a16zfrontier.com/posts/ | 옛 a16z crypto. `a16zcrypto.com`에서 리디렉션되며 새 이름으로 기록 |
| DeSpread | https://despread.io/ | 리서치 조직 DeSpread Research는 2차 자료로만 확인 |
| Messari | https://app.blockworks.com/ | `messari.io`가 여기로 리디렉션됨. 페이지 제목은 Blockworks Intel. Blockworks 인수는 설명에 표기 |
| Xangle 쟁글 | https://xangle.io/ | |
| Artemis | https://about.artemis.ai/ | `artemis.xyz`에서 리디렉션 |
| Token Terminal | https://tokenterminal.com/ | |
| Kaiko | https://www.kaiko.com/ | |
| SemiAnalysis | https://semianalysis.com/ | |

제외한 곳: 없음.

## 결정한 사항

- **리서치 탭 단축키 없음:** 숫자 단축키 10개가 이미 차 있어 11번째 탭에는 주지 않았습니다. 기존 단축키는 그대로입니다.
- **기존 테스트 수정:** `App.hub.test.tsx`의 모드 목록에 리서치를 추가했습니다.
- **필터와 표지:** 태그를 고르면 첫 번째 글이 표지가 되고 표지 색도 바뀝니다. 태그가 하나뿐이면 필터를 숨깁니다.
- **의존성 추가:** `@fontsource-variable/hahmlet`(OFL). 글꼴 조각은 합쳐서 약 2 MB이고, 브라우저는 페이지에 필요한 조각만 받습니다.

## 테스트 중 고친 버그

서버가 200으로 `{}`를 돌려주면 패널이 허브 페이지 전체를 죽이는 문제가 전체 테스트에서 드러났습니다. 이제 응답 형식을 검사해 오류 안내만 표시하며, 회귀 테스트도 추가했습니다.

## 검증 범위

- 다루는 상태: 파일 없음, 형식 오류, 일부 항목 오류, 빈 요약, 구버전 서버(404), 잘못된 응답 형식.
- `shots-research/`: 1440과 390 너비, 개요와 리서치 탭, 다크 테마. 개요 상단의 허브 상태는 테스트 픽스처이고 리서치 내용은 실제 파일입니다.
- 라이트 테마, 필터 색 변경, 요약이 채워진 조판, 빈 상태와 오류 상태는 임시 데이터로 확인했고 저장소에는 넣지 않았습니다.
- 이 환경의 Node는 v22.22.2이고 `engines`는 24 이상을 요구합니다. Node 24에서는 돌려 보지 않았습니다.
- `account.txt`는 건드리지 않았고 커밋하지도 않았습니다. 라이브 서버(9377)도 건드리지 않았습니다.

STATUS: DONE

---

# 허브 제어 (BRIEF9): 승인함 · 다음 작업 · 실행 관리 · 바로가기

## 요약 (한국어)

- **승인함**
  - 봇·에이전트가 `scripts/msg-approve request …` 로 `~/.msg/approvals/pending/*.json` 에 요청을 올리면, 개요 상단과 각 모드 페이지에 요청 카드가 뜹니다.
  - PR 머지 요청은 base ← head, 파일 수, +/− 와 PR 링크를 보여 줍니다. 배포 요청은 대상과 버전을 보여 줍니다.
  - 메모를 적고 승인/거절을 누르면 확인 창이 한 번 더 뜹니다. 결정하면 요청 파일이 `decided/` 로 옮겨지고 `~/.msg/msg-approvals.log` 에 한 줄이 남습니다.
  - `pr-merge`·`deploy` 는 `~/.msg/approvals/hooks/<kind>` 실행 파일이 없으면 결정만 기록합니다. 화면에도 "실행 훅 없음 · 결정만 기록합니다" 로 표시됩니다.
- **다음 작업**
  - 각 카드의 버튼을 누르면 작성 창이 열립니다. 제목, 브리프, 엔진(Claude=claude-pick a/b/c, Codex, Hermes), 작업 폴더(모드 기본값이 미리 채워짐)를 정하고 → 확인 → 실행합니다.
  - 실행하면 `~/jobs/<날짜>-<slug>/BRIEF.md` 를 만들고 REPORT/STATUS 규칙을 덧붙인 뒤 엔진을 분리 실행합니다.
  - 최근 run.log 의 "hit your usage limit … try again at" 문구를 읽어, Codex·Hermes 를 한도 해제 시각(11/4 15:41 KST)까지 회색으로 막고 Claude 를 권합니다.
  - "봇에게" 탭은 `~/.msg/tasks/<bot>/` 에 큐 파일만 씁니다. 외부로는 아무것도 보내지 않습니다.
- **실행 관리**
  - 대상: `~/jobs/*`, `~/ai-msg-*` 워크트리, `~/msg-hub-design`.
  - 줄마다 엔진·계정, 살아 있는지, 경과 시간, REPORT 의 STATUS, 한도 도달 여부를 보여 줍니다.
  - 로그 끝부분 보기(마스킹), REPORT.md 마크다운 렌더(raw HTML 없음)를 지원합니다.
  - 중지는 검증된 PID 에만 SIGTERM 을 보내고 확인 창을 거칩니다. 다시 실행은 엔진을 새로 고른 뒤 새 폴더에서 돌립니다.
- **바로가기**: 카드나 실행 줄의 "터미널" 을 누르면 그 폴더의 최신 세션이 MSG 터미널에서 열립니다. 세션이 없으면 그 폴더로 새 대화 화면이 열립니다.
- **트레이딩 금지 규칙**은 `guard.ts` 의 코드로 강제합니다.
  - 트레이딩·QUANT 모드에는 버튼이 없고 "QUANT/해당 채팅에서만 승인" 만 보입니다.
  - 무장/해제, 라이브, 키, ARMED/FSD, Cont live, nexus-engine, cblabx-*, 포트 8771/8783/8792/8793/8830, ledger 를 언급하는 요청은 읽기 전용입니다. 서버도 승인과 거절을 모두 403 으로 거부하고 그 시도를 기록합니다.
  - 브리프나 봇 작업이 이 목록에 걸리면 거부합니다.
  - 중지·다시 실행은 이런 프로세스와 유닛을 대상으로 삼지 않습니다.
  - 어떤 ledger 에도 쓰지 않습니다.
- **보안**
  - 모든 변경 요청은 세션 쿠키 + same-origin + CSRF 헤더(HMAC) + `x-msg-confirm: yes` + JSON 을 거쳐야 합니다. 거부 코드는 401/403/428/415 입니다.
  - 모든 행동은 `~/.msg/msg-actions.log` 에 남습니다. 브리프 본문은 로그에 남기지 않고 길이와 sha 만 기록합니다.
  - 작업 환경 변수에서 토큰·시크릿을 제거합니다.
- **검증**
  - 새 테스트 67개(서버 52, UI 15)가 모두 통과합니다. 금지 동작 가드 테스트를 포함합니다.
  - `npm run typecheck`, `npm run build`(번들 검사 포함) 모두 통과합니다.
  - 전체 스위트는 마지막 실행에서 4518개 중 4517개가 통과했습니다. 실패한 1개(TradingRoom SR 표)는 부하 중 대기 시간 초과였고, 단독으로 다시 돌리면 9/9 통과합니다. 앞선 실행에서 시간 초과로 실패했던 Grok·AccountRouter·TradingRoom 테스트도 단독 실행에서는 191/191 통과합니다.
  - 스크린샷: `shots-controls/` 에 데스크톱·모바일 26장. 격리된 QA 호스트(포트 9386, 임시 HOME, 가짜 프로세스 표, 실제 실행 없음)에서 찍었습니다.
  - 실제 서비스(9377)는 재시작하지 않았습니다. merge·push·deploy 도 하지 않았습니다.

## 마지막에 고친 것

- 실행 id(`jobs:<name>`)의 `:` 를 브라우저가 `%3A` 로 인코딩하는데, 서버가 인코딩된 경로를 그대로 매칭하고 있었습니다. 그래서 실제 화면에서는 로그·보고서·중지·다시 실행이 모두 404 였습니다. 이제 한 세그먼트만 디코드한 뒤 검증합니다. 인코딩된 `/` 는 여전히 거부하며, 이를 확인하는 테스트를 추가했습니다.
- 확인 창과 보기 창이 `.sec` 섹션 안에서 렌더되면서 배경이 그 섹션만 어둡게 했습니다. 이제 `.hub-main` 으로 포털해 화면 전체를 덮습니다.
- 레일 하단과 모드 메뉴 하단의 "읽기 전용" 문구를 지웠습니다. 이제 허브에서 조치를 할 수 있으므로 맞지 않는 안내였습니다.
- 승인함·실행 관리로 스크롤할 때 제목이 상단 고정 헤더에 가리지 않도록 `scroll-margin-top` 을 두었습니다.

## Files

- Server: `src/server/hub/controls/{guard,approvals,engines,jobs,http,live}.ts`, wired in `src/server/http.ts` and `src/server/server.ts`. `DECK_HUB_CONTROLS=0` turns the controls off.
- CLI: `scripts/msg-approve` (`request | status | wait | list`).
- UI: `src/ui/hub/controls/` (Approvals, Composer, Runs, CardActions, Confirm, context, api, useControls, controls.css), wired into HubView, HubOverview, HubPage and App (`openTerminal`).
- Docs: `docs/hub-controls.md` covers the forbidden list, request gating, file formats, hooks, logs and engines.
- QA: `scripts/qa/controls-demo.ts` is an isolated host (QA_PORT, which refuses 9377). `scripts/qa/shoot-controls.mjs` drives the scenes through the msg-hub-design CDP harness.

## Screenshots (`shots-controls/`, each desktop + mobile)

| file | what |
| --- | --- |
| 1-overview | Overview: inbox on top, actions on each card, runs |
| 2-inbox | Inbox: PR merge, generic and deploy requests, a locked QUANT request |
| 3-approve-confirm | Confirm before approving |
| 4-composer | Composer: Codex/Hermes greyed out until 11/4 15:41, Claude suggested |
| 5-composer-confirm | Composer review step |
| 6-runs | Runs: alive, partial, done, BLOCKED with 한도 도달 |
| 7-report | REPORT.md rendered |
| 8-stop-confirm | Stop confirm (SIGTERM, verified PID) |
| 9-rerun | Rerun with a new engine |
| 10-terminal | Shortcut into the MSG terminal |
| 11-pages | Video page with head actions; QUANT and Trading read-only |

Note: the QA host has no sessions, so 10-terminal shows the empty new-chat screen and not a resumed session. With real data, `App.tsx` resumes the folder's latest session. `controls.test.tsx` checks only that the button passes the absolute folder path; the resume step was not exercised in a test or a shot.

STATUS: DONE

---

# BRIEF10 — 야핑봇·QUANT 대시보드

## 한국어 요약

야핑봇을 @cblabx 자동 성장 파이프라인 기준으로 재구성하고, QUANT 계정을 실시간 스냅샷의 계정 메타데이터와 friends 데이터에서 동적으로 구성한다. 기존 수동 게시 rotation과 반복된 timeout 표시는 제거한다.

작업 브랜치: `feat/hub-yap-quant`, 기준: `main`의 `9485947`. 작업트리는 이미 생성되어 있어 그대로 사용했다. `src/server/hub/shared.ts`와 공용 probe/timeout은 변경하지 않는다. 서비스 재시작, ledger 수정, merge, push, deploy는 하지 않는다.

## :8095 진단

2026-11-02 KST 기준 `yapping-bot.service`는 active/running, uvicorn PID 2531074, 시작 시각 11-01 23:45:08 KST, NRestarts=0이었다. `127.0.0.1:8095`가 LISTEN 중이다. 기존 허브의 일곱 GET 경로 모두 HTTP 200을 반환했다.

| GET 경로 | 동시 요청 총시간 | 순차 요청 총시간 |
|---|---:|---:|
| /api/status | 7.661s | 2.313s |
| /api/metrics | 6.390s | 0.535s |
| /api/posts | 7.811s | 0.834s |
| /api/ai_news?days=3 | 6.054s | 0.093s |
| /api/yap | 6.389s | 0.010s |
| /api/replies?status=todo | 6.056s | 0.299s |
| /api/replies?status=done | 6.108s | 0.482s |

측정 명령: 각 경로에 `curl -sS --max-time 12 -o /dev/null -w '%{http_code} %{time_connect} %{time_starttransfer} %{time_total} %{size_download}' http://127.0.0.1:8095<path>`. 7개 동시 호출은 Python ThreadPoolExecutor(7)로 기존 collector 호출 패턴을 재현했다. 연결은 0.08~0.30ms로 빨랐다.

원래 yapping.ts는 여섯 API에 3초, ai_news에만 8초를 허용한다. 동시 요청의 6.05~7.81초 지연은 6/7 timeout 현상을 설명한다. 경로 오류나 서비스 다운이 아니다. 순차 요청은 0.01~2.31초였다. 동시 실행 시 경합/처리 지연은 실측했으나 특정 DB lock·CPU 병목을 단정할 프로파일 증거는 없다. 운영 프로세스는 수정하거나 재시작하지 않았다.

`/api/autopilot`은 `ext=`가 없어도 `qt_auto.status → plan`이 계획을 갱신할 수 있으므로 새로운 read-only 수집 경로로 사용하지 않는다. watchdog 실행 스크립트도 서비스 재시작 기능이 있으므로 실행하지 않고 이미 생성된 JSON만 읽는다.

## QUANT 진단

`http://127.0.0.1:8810/api/snapshot.json`은 HTTP 200, 90,097 bytes, curl 7.241ms였다. 프로젝트의 `fetchJsonWithTimeout(url, 3000)`으로 직접 세 번 읽었을 때도 39/48/647ms에 4개 tabs를 반환했다. 따라서 현재 환경에서는 qa_dash timeout을 재현하지 못했고 공용 probe의 별도 작업 원인을 추정해 수정하지 않았다.

확인한 데이터는 sguard/choi/re/upbit이며 re.exchange=bithumb, upbit.exchange=upbit이다. 현재 re에는 accounts 배열이 없고, upbit에는 upbit-acct1/2가 있다. friends_snapshot.json의 accts는 빗썸1/빗썸2/범수3/WILL/업비트1이다. 업비트1의 snapshot_name 중복을 합치고, 업비트2의 null 계정까지 합하면 6계정이다. 업비트2는 collector inactive / HTTP 401 서버 IP 미등록 사유가 있다.

## 구현

- `src/server/hub/yapping.ts`, `yapping-read.ts`: :8095의 일곱 동시 poll을 제거하고 고정 Python 프로그램으로 운영 설정, watchdog JSON, SQLite를 읽는다. SQLite `mode=ro`와 `PRAGMA query_only=ON`, 고정 SELECT만 사용한다. 1.8초 실행 제한/30초 캐시/진행 중 조회 공유/실패 시 시각을 보존한 마지막 정상값을 적용했다. 오래된 날짜의 사용량은 오늘 수치로 재사용하지 않는다.
- `src/ui/hub/YappingHome.tsx`, `yapping.css`, `src/shared/yapping.ts`: 속보 5·리포트 2·전체 7·답글 40 한도를 첫 화면에 크게 표시한다. 레인은 완료+예약, 전체는 일반 QT를 포함한 완료+예약이며 실제 cap 판단식과 일치한다. 게시 운영일은 KST03시, 답글은 자정 초기화다. 팔로워는 직전 수집 대비 변화다. 조회수 변화는 회색 누락 사유다. X와 Telegram은 각각 최신3건의 독립적인 목록이다. 소스 상태는 접혀 있고 구버전6/7 timeout도 한 줄로 묶는다.
- `src/server/hub/quant.ts`: friends 파일의 동적 계정과 tabs.accounts를 snapshot_name/key/label로 합친다. 현재 6계정이며 업비트1이 중복되지 않는다. re.accounts가 없는 경우 원본 friends_snapshot.py의 ACCTS 리터럴만 AST로 읽어 표시명·거래소를 보완한다. 원본 Python을 import/실행하지 않으며 경로·자격증명은 반환하지 않는다. 계정 자체는 snapshot/friends 데이터에서만 생성한다. 128KiB/2초/60초 캐시로 제한한다.
- QUANT는 has_data=false를 우선하여 모순되는 과거 숫자도 무효화한다. snapshot만 있을 때도 타일을 표시하며 null 계정에 사유를 한 번 보여준다. 모든 계정의 사용 가능한 값과 전체 계정 수를 overview에 반영한다. QUANT 전용 snapshot 캐시는 순간 실패 때 마지막 유효값/시각/오류를 보존하며 기존3초 timeout은 유지한다.
- `HubPage.tsx`는 야핑봇 전용 화면과 source chip/footer 조건 분기, QUANT 범위 CSS만 연결했다. 다른 모드와 공용 probe는 그대로다. 디자인은 frontend-design 스킬 및 [The Seeker dashboard](https://ref.theseeker.io/?category=dashboard)를 참고하고 기존 hub 글꼴·type scale·테마 토큰을 유지했다.

구현 근거·캐시·회귀 테스트는 [야핑봇 결정 기록](docs/brief10-yapping.md), [QUANT 결정 기록](docs/brief10-quant.md)에 있다.

## 누락 metric과 필요한 endpoint (BRIEF10c 갱신)

**BRIEF10c에서 일별 비교용 원천 API가 제공되었다.** `GET http://127.0.0.1:8095/api/metrics/daily?days=30`은 KST 일자별 `{date, followers, following, views, posts}` 배열을 오래된 날짜부터 반환한다. `days`는 1–365(기본 30), upstream 캐시는 60초다. 조회수·게시 수는 해당 날짜에 작성된 원글만 포함하고 답글·리포스트는 제외한다. 팔로워·팔로잉은 최근 14일만 기록되어 그 이전은 null이다. 이번 연결로 전일·7일 전 대비와 30일 차트를 제공한다.

조회수 차이는 **오늘 작성된 원글의 조회수 합계 − 비교일 작성 원글의 조회수 합계**다. 오늘은 집계 중이므로 완결된 하루와 동일한 조건은 아니다. 같은 게시물 집합에서 지난 24시간 동안 늘어난 조회수나 최근 7일 합계 비교를 뜻하지 않는다.

아래는 BRIEF10 당시 제안한 별도 확장이다. 같은 게시물 집합의 시간별 조회수 증가량을 계산하려면 읽기 전용 `GET /api/growth/observations?from=<ISO8601>&to=<ISO8601>&scope=own_originals` 같은 관측 API가 필요하다. **BRIEF10c의 일별 비교에는 필요하지 않다.**

```json
{
  "scope": "own_originals",
  "observations": [
    {"observed_at": "ISO8601", "followers": 508, "posts": [{"tweet_id": "...", "impressions": 1000}]}
  ]
}
```

최소 두 관측 시각에 같은 게시물 집합의 누적값, 수집 누락 여부가 필요하다. upstream에 과거 관측을 저장해야24시간 변화량을 계산할 수 있다. 이 작업은 upstream을 변경하지 않았다. 로컬 DB 대신 API로 연결하려면 순수 GET `/api/growth/snapshot`에 운영일·레인별 완료/예약/cap·답글·관측시각·X/TG 최근 링크를 노출하면 된다. 이는 확장 제안이고 현재 화면은 로컬 read-only 조회로 동작한다.

업비트2는 MSG 문제가 아니라 upstream collector inactive/HTTP401 IP 미등록 상태다. 수치를 생성하지 않고 이유를 표시한다. 서비스나 키 설정을 변경하지 않았다.

## 검증

Node24.22.2를 사용했다. 재현 시 `PATH=/home/max/.npm/_npx/387698761821791d/node_modules/node/bin:$PATH`로 실행한다.

| 명령 | 결과 |
|---|---|
| `npm ci --ignore-scripts --no-audit --no-fund` | 243 packages 설치, package-lock.json 불변 |
| `npm test -- --maxWorkers=4` | 356파일 / 4,462테스트 PASS, 203.75초 |
| `npm run typecheck` | PASS (`tsc --noEmit`, exit0) |
| `npm run build` | PASS (Vite784 modules + check-bundle, 최종3.84초) |
| `git diff --check` | PASS |
| `sha256sum src/server/hub/shared.ts /home/max/ai-msg/src/server/hub/shared.ts` | 동일 `f8705487492658af29d8e07ac8b8a36a903311c1e9553a0aeb80e3b8ffd2db3c` |

계정 동적 발견·alias 중복 제거·전체 개수·snapshot fallback·null/0 구분·미수집 사유 DOM·모순되는 stale 숫자 차단·API timeout 그룹화·일자 경계·오래된 값·링크 검증을 테스트했다. 임시 SQLite reader 통합 테스트에서 조회 전후 DB SHA256/mtime이 동일했다. ACCTS parser 테스트는 소스의 파일쓰기/raise 코드를 실행하지 않고 리터럴만 읽는 것을 확인했다.

최종 수정 후 다음 대상 회귀 명령도 **6파일 / 56테스트 PASS (3.24초)**였다.

```bash
npm test -- src/server/hub/quant.test.ts src/server/hub/yapping.test.ts \
  src/server/hub/yapping-read.test.ts src/server/hub/status.test.ts \
  src/ui/hub/HubPage.test.tsx src/ui/hub/YappingHome.test.tsx --maxWorkers=4
```

최종 typecheck도 exit0이다. 모든 운영 소스는 읽기 전용이며 스냅샷 산출물에서 home/workspace 경로와 credential 표식을 확인한 결과 노출되지 않았다.

## 스크린샷과 검증 환경

`scripts/brief10-preview.ts`는 새 loopback포트9410에서 실제 빌드 App과 실제 두 collector만 실행한다. 세션·인증·usage 셸은 빈 검증 fixture이며 운영 인증을 검증한 것은 아니다. :8810 스냅샷 GET만 허용하고 :8095 및 거래 API는 차단한다. 기존 서비스는 사용/재시작하지 않는다. 재현 명령과 캡처 범위는 [캡처 안내](docs/brief10-capture.md)에 있다.

스크린샷은 `shots-yapquant/`에1440×1000 데스크톱,390×844 모바일 두 탭과 추가 실제 스크롤 화면으로 저장한다. CSS를 바꾸거나 높이를 늘리지 않고 실제 화면 배치로 캡처한다. 현재 실데이터 수집은 야핑봇 전체7/7·답글13/40·팔로워508(+3 직전 수집 대비), X/TG3건씩, QUANT6계정(빗썸4·업비트2)으로 확인했다. 수치는 실행 시각에 따라 변한다.

### 캡처 실행 결과

```bash
node --import tsx scripts/brief10-preview.ts
node scripts/brief10-capture.mjs
```

**4개 화면 / 32개 assertion PASS (exit0).** 설치된 Chromium headless 153.0.8010.12를 사용했다. API 폴링이 있으므로 networkidle 대신 DOM 및 해당 화면 준비 상태를 기다린다. 패키지/브라우저 다운로드 없이 기존 설치를 사용했다.

| 탭 | Desktop | Mobile |
|---|---|---|
| 야핑봇 | [1440×1000](shots-yapquant/yapping-desktop.png) | [390×844](shots-yapquant/yapping-mobile.png) |
| QUANT | [1440×1000](shots-yapquant/quant-desktop.png) | [390×844](shots-yapquant/quant-mobile.png) |

추가 스크롤 PNG23개까지 총27개 화면으로 전체 콘텐츠를 기록했다. 업비트2 사유는 [모바일 상세](shots-yapquant/quant-mobile-scroll-07.png)에서도 읽을 수 있다. [검증 JSON](shots-yapquant/assertions.json)에 각 viewport/scroll offset/링크/오류 결과를 기록했다. 모든 화면의 가로 넘침 없음, console/page 오류 없음, 외부 요청 없음, 야핑봇 옛 rotation 없음·X3건/TG3건·소스 기본 접힘, QUANT 업비트1/2·null 사유 렌더링을 확인했다. 상위 HTTP 조회 manifest에는 :8810 snapshot만 있다.

주 화면과 모바일 스크롤 화면을 직접 검토해 현재 글꼴 크기·한도 2열 배치·긴 사유 줄바꿈을 확인했다. preview는 이 작업에서 만든 격리 프로세스이며 검증 후 종료한다.

## 작업 방식과 운영 경계

사용자 AGENTS.md 규약대로 ask-claude에 기능 단위 위임을 시도했지만 Fable 사용 한도로 실패했다. 이 서버에 deck-run이 없어 상태를 조회하지 못했다. 반복 재시도 없이 Codex 작업 에이전트로 구현/캡처를 분담했다. 진단과 결과를 docs/brief10-*.md에 기록해 재사용했다.

shared.ts/status.ts·거래 모듈·package lock을 변경하지 않았다. 운영 API/상태는 읽기 전용이고 시스템 유닛·ledger·포트8771/8783/8792/8793/8830의 서비스에 변경하지 않았다. merge/push/deploy/restart는 수행하지 않았다.

STATUS: DONE

# BRIEF10b

## :8095 진단 정정 및 재측정

X bot 담당자의 후속 보고에 따르면 BRIEF10 당시 timeout 원인은 **호스트 과부하**(16코어에서 load 134~160, swap 8/8GiB 사용)였다. 담당자는 `/api/status`, `/api/metrics`, `/api/posts`, `/api/yap`, `/api/replies`에 짧은 stale-while-revalidate 캐시를 추가했고 약 0.03~0.27초 응답을 보고했다. 이는 upstream 담당자가 전달한 원인/수정 내용이며, 이 작업에서 upstream 코드 변경이나 서비스 재시작은 하지 않았다. 앞선 BRIEF10의 “원인을 특정할 증거 없음”은 당시 관측 범위를 설명한 기록이고, 이 후속 진단으로 보완한다.

2026-11-02 02:45 KST에 같은 호스트에서 `curl` 순차 2회와 8개 동시 GET 1회를 재측정했다. 모든 24회가 HTTP 200/exit 0이고, 기존 3초 timeout을 넘지 않았다. 아래 값은 `time_total`이다. `/api/posts` 순차 첫 요청은 0.831초로 담당자가 보고한 범위보다 길었으며, 제한된 표본으로 과부하 해소나 이후 응답시간을 보장하지 않는다.

| GET 경로 | 순차 1회 | 순차 2회 | 8개 동시 | HTTP |
|---|---:|---:|---:|---:|
| `/api/status` | 0.040867s | 0.021137s | 0.010168s | 200 |
| `/api/metrics` | 0.026285s | 0.023943s | 0.144054s | 200 |
| `/api/posts` | 0.830730s | 0.335894s | 0.053931s | 200 |
| `/api/ai_news?days=3` | 0.013542s | 0.414464s | 0.174434s | 200 |
| `/api/yap` | 0.012299s | 0.019011s | 0.065779s | 200 |
| `/api/replies?status=todo` | 0.007810s | 0.026647s | 0.058109s | 200 |
| `/api/replies?status=done` | 0.103934s | 0.030331s | 0.059566s | 200 |
| `/api/rising?limit=30` | 0.072027s | 0.148220s | 0.076827s | 200 |

측정 명령(각 경로):

```bash
curl -sS --max-time 12 -o /dev/null \
  -w '%{http_code} %{time_connect} %{time_starttransfer} %{time_total} %{size_download}' \
  'http://127.0.0.1:8095/api/rising?limit=30'
uptime
free -h
nproc
```

동시 측정은 Python `ThreadPoolExecutor(max_workers=8)`에서 같은 curl을 실행했다. 접속시간·첫 바이트·전체시간·크기·종료코드 및 시각은 [측정 원본](docs/brief10b-timings.json)에 있다. Rising 실응답은 `generated_at`, `window_h`, `count`, `items`와 30개 항목을 반환했고 요청한 항목 필드들의 자료형도 확인했다.

실제 호스트 상태:

```text
02:45:03 up 52 days, 10:11, 40 users,  load average: 126.33, 148.78, 149.86
total        used        free      shared  buff/cache   available
Mem:           187Gi        52Gi        18Gi       933Mi       119Gi       135Gi
Swap:          8.0Gi       8.0Gi        48Ki
nproc: 16
02:45:36 up 52 days, 10:12, 40 users,  load average: 130.75, 147.50, 149.40
```

캐시 적용 후 이 표본에서는 응답이 빨라졌지만, load와 swap 사용량은 여전히 높다. 기존 허브의 로컬 read-only 운영 기록 수집을 유지하고 Rising만 독립된 GET으로 추가한다.

## 작업 방식

`ask-claude -b -C /home/max/ai-msg-yapquant`에 기능 단위 위임을 시도했으나 Fable 사용 한도로 실패했다. `deck-run status`도 이 호스트에는 명령이 없어 exit 127이었다. 반복 재시도 없이 Codex 작업 에이전트에 구현·fixture·캡처 준비를 맡겼으며 오케스트레이터가 실측·통합 검증·보고서를 담당했다.

## 구현 및 최종 검증

- `src/server/hub/yapping-rising.ts`, `shared.ts`, `yapping.ts`: 고정 Rising URL을 기존 `fetchJson`/`HUB_TIMEOUTS.default`(3초)로 GET한다. 성공·실패 모두 완료 시점부터 30초 캐시하며 동시 요청은 하나로 합친다. 응답 형식·게시물 링크를 검증하고 순위 정렬/중복 제거 후 상위 10개만 반환한다. 실패하면 이전 순위를 숨기고 정제된 사유를 반환한다. 기존 로컬 운영 지표와 mode 상태는 유지한다.
- `src/shared/hub-types.ts`, `yapping.ts`, `src/ui/hub/YappingHome.tsx`, `yapping.css`: Rising 카드에 순위·작성자·한 줄 본문·조회/시간·게시 경과시간·주제 chip·외부 링크를 표시한다. 모바일에서는 속도/경과시간을 다음 줄에 배치한다. 실패는 회색 `데이터 없음 · <사유>`다.
- `tests/fixtures/yapping-rising.ts`와 collector/UI 테스트: 30개 역순 fixture로 상위 10개·정렬·자료형·안전한 링크·빈 응답·timeout/HTTP/연결/JSON 오류·30초 캐시·동시 조회·복구·기존 지표 독립성을 검증한다.
- `scripts/brief10-preview.ts`, `brief10b-capture.mjs`와 캡처 안내: 별도 loopback 미리보기에서 실제 앱을 실행한다. Rising success/error fixture와 live 모드를 명시하고 이전 스크린샷을 보존한다. 기존 BRIEF10 캡처는 fixture 사용 시 거부하도록 했다. 설계와 재현 명령은 [구현 기록](docs/brief10b-rising.md)에 있다.

Node 24.22.2 (`PATH=/home/max/.npm/_npx/387698761821791d/node_modules/node/bin:$PATH`)에서 실행:

| 명령 | 최종 결과 |
|---|---|
| `npm test -- --maxWorkers=4` | 358파일 / 4,488테스트 PASS, 162.38초 |
| `npm test -- src/server/hub/yapping.test.ts src/server/hub/yapping-rising.test.ts src/ui/hub/YappingHome.test.tsx` | 3파일 / 36테스트 PASS |
| `npm run typecheck` | PASS (`tsc --noEmit`, exit 0) |
| `npm run build` | PASS (Vite + check-bundle, 빌드 9.36초) |
| `git diff --check` | PASS |

첫 타입 검사에서 새 테스트의 불완전한 `HubDeps` 모의 객체에 TS2352가 발생했다. 전체 필드를 가진 typed stub으로 수정한 뒤 재검사/빌드가 통과했다. 실응답 JSON에도 `parseRising`을 적용해 순위 1~10, windowH=12, reason=null을 확인했다. 운영 endpoint의 실패 상황은 인위적으로 유발하지 않고 fixture로 검증했다.

## Rising 스크린샷

실제 빌드 App을 `127.0.0.1:9411`(success fixture), `:9412`(timeout fixture), `:9413`(live)에서 실행했다. 인증/세션 셸은 빈 검증용 fixture이며 운영 인증·배포 검증은 아니다. Rising fixture 외의 운영 지표는 기존 read-only 로컬 수집을 사용한다. 캡처 명령은 각 포트에 대해 다음과 같다.

```bash
BRIEF10_PORT=9411 BRIEF10B_RISING_FIXTURE=success node --import tsx scripts/brief10-preview.ts
BRIEF10_PORT=9411 node scripts/brief10b-capture.mjs
# 9412/error, 9413/live도 동일 방식으로 실행
```

**3시나리오 × 데스크톱/모바일 = 6개 화면 / 66개 assertion PASS**, 스크롤 포함 PNG 12개. Chromium headless 153.0.8010.12 사용. 최초 캡처 검토에서 Rising 제목이 고정 헤더에 가리는 문제를 발견해 캡처 스크립트가 실제 헤더 높이를 반영하도록 수정했다. 재캡처는 제목 가림 검사도 모두 통과했다. 제품 CSS나 화면 높이를 캡처용으로 변경하지 않았다.

| 데이터 | Desktop 1440×1000 | Mobile 390×844 | 검증 |
|---|---|---|---|
| 실제 Rising | [화면](shots-yapquant/brief10b-rising-live-desktop.png) | [화면](shots-yapquant/brief10b-rising-live-mobile.png) | [18개 PASS](shots-yapquant/brief10b-rising-live-assertions.json) |
| 정상 fixture | [화면](shots-yapquant/brief10b-rising-success-desktop.png) | [화면](shots-yapquant/brief10b-rising-success-mobile.png) | [24개 PASS](shots-yapquant/brief10b-rising-success-assertions.json) |
| timeout fixture | [화면](shots-yapquant/brief10b-rising-error-desktop.png) | [화면](shots-yapquant/brief10b-rising-error-mobile.png) | [24개 PASS](shots-yapquant/brief10b-rising-error-assertions.json) |

fixture 화면에는 SYNTHETIC RISING FIXTURE 배너를 명시했다. 실제 화면은 rank 1~10, 오류 없음으로 확인했다. 본문 한 줄 말줄임·안전한 외부 링크·기존 한도 카드·소스 기본 접힘·가로 넘침 없음·브라우저 console/page 오류 없음·외부 요청 없음·제목 노출을 검사했다. 실제 데스크톱/모바일 및 timeout 모바일 PNG도 직접 검토했다. 각 assertion JSON의 `screenshots`에 하위 행을 포함한 스크롤 이미지 경로가 있다. 이전 BRIEF10 산출물은 보존했다.

작업용 미리보기 세 프로세스만 종료했고 포트 9411~9413이 닫혔음을 확인했다. 운영 서비스·upstream 소스·ledger·package lock은 변경하지 않았다. shared.ts 변경은 고정 Rising URL 상수 한 줄이며 공용 timeout/transport 동작은 유지했다. 작업 범위는 `feat/hub-yap-quant`의 코드·문서·테스트·스크린샷 커밋이다. **merge/push/deploy/restart는 수행하지 않았다. 배포에는 이곳 소유자의 별도 OK가 필요하다.**

STATUS: DONE

# BRIEF10c

## 일별 API와 변화량

`GET http://127.0.0.1:8095/api/metrics/daily?days=30`을 연결했다. 2026-11-02 02:57 KST 읽기 전용 실측에서 HTTP 200, 0.202683초, 2,278 bytes였다. 실제 배열은 2026-10-04부터 11-02까지 30개 날짜이며, 앞 16개 날짜의 팔로워·팔로잉은 null이다. 이 문서의 기존 누락 endpoint 설명도 일별 비교 API가 제공된 현재 상태로 갱신했다.

- `src/server/hub/yapping-daily.ts`, `shared.ts`, `yapping.ts`: 고정 URL에 기존 3초 timeout을 적용한다. 성공·실패 모두 완료 시점부터 60초 캐시하고 동시 요청은 합친다. 날짜·순서·중복·숫자를 검증하며 실패 시 이전 일별 값을 숨기고 정제된 사유를 반환한다. 로컬 운영 지표와 Rising의 성공 여부는 독립적이다.
- `src/shared/hub-types.ts`, `yapping.ts`: KST 오늘과 정확히 어제·7일 전 날짜를 비교한다. null이나 비교일 누락은 데이터 없음이고, 실제 0과 음수는 유지한다. 7일 비교는 오늘에서 7일 전을 뺀 값이다. 최근 7일 합계 비교가 아니다.
- `src/ui/hub/YappingHome.tsx`, `YappingDailyChart.tsx`, `yapping.css`: 성장 타일의 전일·7일 전 대비와 오늘 기준 30일 차트를 표시한다. 조회수·게시물 막대와 팔로워 선은 같은 날짜 축, 각자의 숫자 범위를 사용한다. 팔로워 null과 누락 날짜에서 선을 끊으며 실제 관측점만 표시한다. 키보드·마우스·터치로 날짜별 수치를 확인할 수 있고 `팔로워 기록은 14일치`를 흐린 안내로 표시한다.
- `tests/fixtures/yapping-daily.ts`와 서버·공유·UI 테스트: 앞 16일 null/최근 14일 팔로워 fixture, 내부 null·날짜 누락, 실제 0·음수, KST 자정, 캐시 만료·요청 병합·장애 복구, 운영 지표 독립성, 차트 선 분리와 키보드 표시를 검증한다.

조회수는 각 날짜에 작성된 **원글**의 현재 조회수 합계이며 답글·리포스트는 제외한다. 화면에 날짜별 원글 조회수 차이와 `오늘 집계 중`을 명시했다. 같은 게시물의 지난 24시간 조회수 증가량으로 해석하면 안 된다. 최종 캡처 시점 값은 팔로워 509명, 전일 +5·7일 전 +6, 조회수 차이 전일 -414·7일 전 -15였다. 수치는 실행 시각에 따라 변한다.

## 검증 및 캡처

Node 24.22.2 (`PATH=/home/max/.npm/_npx/387698761821791d/node_modules/node/bin:$PATH`) 사용.

| 명령 | 결과 |
|---|---|
| `npm test -- --maxWorkers=4` | 360파일 / 4,509테스트 PASS, 148.52초 |
| `npm test -- src/ui/hub/YappingHome.test.tsx` | 최종 배열 타입 수정 후 8테스트 PASS |
| `npm run typecheck` | 최종 PASS (`tsc --noEmit`, exit 0) |
| `npm run build` | 최종 PASS (Vite + check-bundle, 2.75초) |
| `git diff --check` | PASS |

첫 타입 검사에서 차트·fixture의 배열 인덱스에 undefined 가능성 오류 4개가 발생했다. 30일 슬롯 불변식을 명시하고 날짜 레이블은 배열 순회로 변경했다. 중간 재검사 프로세스가 SIGTERM(exit 143)으로 종료되어 완료로 간주하지 않고 다시 검사했다.

`scripts/brief10-preview.ts`는 별도 loopback 포트에서 실제 빌드 App을 실행하며 daily의 live/success/error를 명시한다. 이 작업에서 사용한 포트는 9414/live, 9415/success, 9416/error다. 셸 인증·세션 응답은 빈 검증 fixture이며 배포 인증 검증은 아니다. 기존 BRIEF10/10b 캡처는 보존했다. 재현은 [BRIEF10c 캡처 안내](docs/brief10c-capture.md)를 따른다.

```bash
BRIEF10_PORT=9414 node --import tsx scripts/brief10-preview.ts
BRIEF10_PORT=9414 node scripts/brief10c-capture.mjs
# 9415는 BRIEF10C_DAILY_FIXTURE=success, 9416은 error로 preview 실행
```

3시나리오 × 데스크톱/모바일의 **6뷰, 86개 assertion PASS**, 스크롤 포함 PNG 8개다. 실제 payload와 DOM의 날짜·수치, 30개 슬롯, 막대 수, null에 따른 선 분리·관측점 위치, 변화량, 제목 가림, 가로 넘침, 브라우저 오류·외부 요청을 검증했다. fixture 화면은 `SYNTHETIC DAILY FIXTURE` 표식을 넣었다. 라이브 데스크톱·모바일 및 timeout 모바일 화면을 직접 검토했다.

| 데이터 | Desktop 1440×1000 | Mobile 390×844 | 검증 |
|---|---|---|---|
| 실제 API | [화면](shots-yapquant/brief10c-daily-live-desktop.png) | [화면](shots-yapquant/brief10c-daily-live-mobile.png) | [28개 PASS](shots-yapquant/brief10c-daily-live-assertions.json) |
| 정상 fixture | [화면](shots-yapquant/brief10c-daily-success-desktop.png) | [화면](shots-yapquant/brief10c-daily-success-mobile.png) | [36개 PASS](shots-yapquant/brief10c-daily-success-assertions.json) |
| timeout fixture | [화면](shots-yapquant/brief10c-daily-error-desktop.png) | [화면](shots-yapquant/brief10c-daily-error-mobile.png) | [22개 PASS](shots-yapquant/brief10c-daily-error-assertions.json) |

## 작업 방식과 범위

`ask-claude -b -C /home/max/ai-msg-yapquant` 기능 단위 위임은 Fable 한도로 실패했다. `deck-run status`는 이 호스트에 없고, `ask-gpt`/`ask-grok`은 키 미등록으로 사용할 수 없었다. 반복 재시도 없이 Codex 에이전트에 서버·UI·캡처를 분담하고 결과를 검토했다. 결정 기록은 [backend](docs/brief10c-backend.md), [UI](docs/brief10c-ui.md), [capture](docs/brief10c-capture.md)에 있다.

최종 타입 수정 후 빌드와 세 시나리오 캡처를 다시 실행해 통과했다. Chromium headless 153.0.8010.12를 사용했다. 이 작업의 검증용 프로세스는 정리했고 포트 9414–9416 종료를 확인했다. 운영 서비스·upstream 코드·ledger·package lock은 변경하지 않았다. 공용 transport/timeout은 유지하고 `shared.ts`에는 daily URL 한 줄만 추가했다. **merge/push/deploy/restart는 수행하지 않았다.**

STATUS: DONE

# Terminal redesign (BRIEF6)

## Changes

- Created `feat/terminal-redesign` from the fetched server main, `58b88d6`. Read `terminal-owner-1102.png` before implementation. The source repository `/home/max/ai-msg` was not modified.
- `src/ui/terminalPresentation.ts`, `MessageView.tsx`, and `Chat.tsx`: combine consecutive tool/thinking records into quiet, expandable process groups, preserving original order, tool inspection, model provenance and turn boundaries. Narrative commentary remains visible. Repeated model labels appear on hover/focus; meaningful turn and role controls remain available. Explicit leading SUCCESS/PARTIAL/BLOCKED markers become small colored status tags.
- `styles.css` and `App.tsx`: scope the redesign to Terminal, widen the normal transcript lane to 960px (wide setting 1040px), retain the larger Korean type scale, improve answer rhythm, distinguish user bubbles, and reduce repeated footer space. The hamburger remains exclusive to Terminal.
- `Composer.tsx`, `Chat.tsx`, and `UsageStrip.tsx`: integrate cache state into a solid composer, clarify model/account/approval controls, enlarge send controls and simplify header quota summaries. Existing keyboard shortcuts and controls remain mounted.
- `Sidebar.tsx`: remove markdown/status prefixes from previews, display status dots, and strengthen spacing and the active row. `FindBar.tsx` excludes content hidden inside any closed process disclosure. Historical-message memoization and grouped role summaries are covered by regression tests. `src/server/ws.tasks.test.ts` waits for server closure and uses bounded temporary-directory cleanup retries, fixing a teardown race found during validation without changing production code or assertions.
- `scripts/qa/terminal-demo.ts`, `shoot-terminal.mjs`, `terminal-README.md`, `docs/terminal-redesign-plan.md`, and `shots-terminal/`: reproducible isolated real-session comparison, design decisions and browser inspection evidence.

## Validation

| Check | Final result |
|---|---|
| `npx vitest run --maxWorkers=4` | **357 files / 4,469 tests passed**, 83.24 s, exit 0 |
| `npm run typecheck` | Passed |
| `npm run build` | Passed, including bundle checks; final UI asset `main-xnOjKvfr.js` |
| `node scripts/contrast-check.mjs` | All dark/light pairs passed |
| `node scripts/qa/shoot-terminal.mjs shots-terminal before` | Eight baseline captures; same frozen real session and answer anchor |
| `DIST="$PWD/dist/ui" node scripts/qa/shoot-terminal.mjs shots-terminal after` | Eight final captures; zero browser errors, failed API checks, error toasts or horizontal overflow |
| `DIST=/home/max/msg-hub-design/repo/dist/ui LAYOUT_CHECKS=1 RDP_PORT=9344 node scripts/qa/shoot-terminal.mjs /tmp/terminal-final-layout-shots layout` | Final build passed 1.35× type scale, actual 400px split pane and 390px mobile composer bounds/menu checks |
| Browser interactions | Process expand/collapse, options, model menu, usage menu and hamburger absence on home passed |
| `git diff --check` | Passed |

The fetched baseline passed 355 files / 4,446 tests. Validation exposed one fixed-pixel caret font-size violation and an existing WebSocket task fixture teardown race (`ENOTEMPTY` after all test assertions passed). The caret now uses the existing type token; the fixture awaits server closure before bounded cleanup. The font rule and all assertions were retained. The focused task suite passed all seven tests and typecheck after the fixture fix; the final full-suite result is above. Read-only review also identified and resolved historical-message rerenders, missing grouped role summaries and invisible nested search matches.

## Before / after screenshots

All screenshots use the same frozen long session and answer (normalized hash `cbc35fd3`). Desktop captures are 1440×900; mobile captures are 390×844 at device scale 1.

| View | Before | After |
|---|---|---|
| Desktop tool-heavy turn | [before](shots-terminal/before-desktop-turn.png) | [after](shots-terminal/after-desktop-turn.png) |
| Desktop long answer, top | [before](shots-terminal/before-desktop-answer-top.png) | [after](shots-terminal/after-desktop-answer-top.png) |
| Desktop long answer, bottom | [before](shots-terminal/before-desktop-answer-bottom.png) | [after](shots-terminal/after-desktop-answer-bottom.png) |
| Desktop session list | [before](shots-terminal/before-desktop-list.png) | [after](shots-terminal/after-desktop-list.png) |
| Mobile tool-heavy turn | [before](shots-terminal/before-mobile-turn.png) | [after](shots-terminal/after-mobile-turn.png) |
| Mobile long answer, top | [before](shots-terminal/before-mobile-answer-top.png) | [after](shots-terminal/after-mobile-answer-top.png) |
| Mobile long answer, bottom | [before](shots-terminal/before-mobile-answer-bottom.png) | [after](shots-terminal/after-mobile-answer-bottom.png) |
| Mobile session drawer | [before](shots-terminal/before-mobile-drawer.png) | [after](shots-terminal/after-mobile-drawer.png) |

Personally inspected the before/after images and iterated on excessive footer gaps, composer height and mobile title space. The final turn replaces repeated pill stacks with compact process rows, keeps explanatory text visible, and gives the answer more usable width. Metrics are in `shots-terminal/before-inspection.json`, `after-inspection.json` and `layout-inspection.json`.

## Reproduction and limits

The owned, read-only demo runs on `127.0.0.1:9381`; occupied 9377 was left untouched. It freezes a production-parser snapshot of 1,000 real transcript messages (35 user, 490 assistant, 421 tool calls) from the Agentic Harness session, plus seven real sidebar titles/previews. Secret-shaped strings are redacted and tool payloads withheld; no raw transcript is committed. Usage is explicitly offline/empty, demo pin selection is synthetic, and fork status is an isolated no-divergence fixture. These are not claims about live account state.

The browser uses a file-origin build and CDP bridge to the isolated host because HTTP main-frame navigation stalls in this environment. Unauthenticated reads return 401 and mutations return 405; the host cannot execute turns. Live queue/running-task controls were not exercised in the browser, although the full component suite passed. Leading bare uppercase status words followed by Korean text intentionally use the owner's report convention; ordinary prose beginning with the same pattern may also be tagged.

The `frontend-design` skill was applied, with calibration from [The Seeker](https://ref.theseeker.io/?category=dashboard), [Refero](https://styles.refero.design/), [glass.samasante.com](https://glass.samasante.com/), [Navbar Gallery](https://navbar.gallery/), [Cursor Agent](https://cursor.com/docs/agent/overview), [Warp](https://www.warp.dev/ai) and [Raycast AI](https://www.raycast.com/core-features/ai). Existing hub tokens take precedence. Claude delegation was quota-blocked and the other external providers were unavailable; native delegated implementation, QA and review completed the work.

No push, merge into main, deployment, unit restart, protected-service access or ledger change occurred. No required work remains blocked.

STATUS: DONE

# Terminal Hermes + polish (BRIEF7)

## Changes

- `HermesEngine.ts`, `hermesAcpBootstrap.py`, `TurnRunner.ts`, `SessionState.ts`, and `ws.ts`: Hermes is a peer engine with explicit new-session selection, ACP streaming, tool/thought events, native session resume, persisted model/title/permission mode and a bounded display transcript. The model picker shows `gpt-6-astra`; automatic routing does not silently select Hermes.
- Installed Hermes 0.18.2 reloads dotenv and had native approval bypass enabled. The version-guarded bootstrap forces manual native requests inside the child process, preserving native auth/history and modifying no global configuration. MSG resolves each permission using the current user-selected mode; default does not use YOLO, explicit auto-approve permits once, edit-only checks paths, and unsupported plan/commander modes refuse safely. No secret values or raw native stderr reach the client.
- `ModelPicker.tsx`, `NewChat.tsx`, `Pane.tsx`, `SessionChip.tsx`, `EngineMark.tsx`, and sidebar/state files: complete Hermes account identity, model selection and session reopening; five-engine accents, restrained empty-state treatment and keyboard/focus affordances. Unsupported effort/cwd actions are hidden for Hermes.
- `Chat.tsx`, `MessageView.tsx`, `stickToBottom.ts`, and `styles.css`: streaming caret, process disclosure motion, user-controlled smooth bottom scrolling with upward-scroll cancellation, code-block treatment/copy affordances and reduced-motion support. Existing theme tokens and type-scale invariants remain intact.
- CLI mocks, permission-policy fixtures, runner/socket integration tests and packaging tests cover streaming, resume, images, cancellation, live permission changes, secret-safe errors and the bundled Python resource. `scripts/qa/*` adds an isolated read-only synthetic Hermes fixture; design, runtime and independent-review notes are in `docs/terminal-brief7-*.md` and `docs/terminal-hermes-engine.md`.

## Validation

| Check | Result |
|---|---|
| `npx vitest run --maxWorkers=2` | 360 files / 4,497 tests passed; 365.01 s |
| `npm run typecheck` | Passed |
| `npm run build` | Passed, including bundle checks |
| `npm run build:server` | Passed, including Python bootstrap resource |
| `node scripts/contrast-check.mjs` | All dark/light pairs passed |
| Installed Python `-I src/server/engine/hermesAcpBootstrap.py --check-policy` | `{"msgPolicySafe": true}`; no provider turn |
| `DIST=/tmp/msg-brief7-before-header/ui node scripts/qa/shoot-terminal.mjs shots-terminal-v2 hermes` | 16 captures, desktop/mobile interaction checks passed |
| `git diff --check` | Passed |

An earlier full run exposed theme-token placement, an outdated engine-icon expectation and the packaging path allowlist; these were fixed with existing invariants retained. An unchanged Grok termination timing assertion exceeded its wall-time budget under host load; its isolated 74-test suite passed, followed by the final complete run above.

## Screenshots and review

Desktop is 1440×900, mobile 390×844. `shots-terminal-v2/hermes-inspection.json` records zero horizontal overflow, browser errors and error toasts, an editable Hermes composer, and reachable model/engine selection. Personally inspected final desktop/mobile captures and iterated after the first browser run revealed an unknown-account banner for the new Hermes seat; the account classification and regression test were corrected before final capture.

| View | Desktop | Mobile |
|---|---|---|
| Hermes session/header | [desktop](shots-terminal-v2/hermes-desktop-header.png) | [mobile](shots-terminal-v2/hermes-mobile-header.png) |
| Existing-session model picker | [desktop](shots-terminal-v2/hermes-desktop-model-picker.png) | [mobile](shots-terminal-v2/hermes-mobile-model-picker.png) |
| New-session Hermes selection | [desktop](shots-terminal-v2/hermes-desktop-new-hermes-picker.png) | [mobile](shots-terminal-v2/hermes-mobile-new-hermes-picker.png) |
| Empty state | [desktop](shots-terminal-v2/hermes-desktop-empty-state.png) | [mobile](shots-terminal-v2/hermes-mobile-empty-state.png) |

The fixture is synthetic and cannot execute turns. `header-before-*` captures retain the BRIEF6 real-session comparison. The double identity, red approval chip and misleading SUCCESS marker are retained here specifically for the separately requested BRIEF7b follow-up.

The `frontend-design` skill was applied with [The Seeker dashboard](https://ref.theseeker.io/?category=dashboard), [Refero](https://styles.refero.design/), [glass.samasante.com](https://glass.samasante.com/) and [Scrolltide](https://www.scrolltide.co/) references. No new image asset was needed. External delegation was unavailable because of quota/credentials; native delegated implementation and review completed the work.

## Limits

No paid/live provider turn was run: adapter behavior is verified with CLI mocks, installed-runtime offline policy checks, and synthetic browser evidence. The policy bridge intentionally supports Hermes 0.18.2 only; a Hermes upgrade requires a reviewed adapter update. MSG retains the last 200 display records while Hermes keeps its native full conversation. Existing non-ACP CLI sessions are not imported.

No push, deployment, unit restart, protected-port access, ledger change or modification of `/home/max/ai-msg` occurred.

STATUS: DONE

# Header fix (BRIEF7b)

## Changes

- Continued after BRIEF7 was recorded DONE and committed as `b21f4ab`. Read `header-owner-1102.png` and used the same synthetic Hermes conversation for before/after comparisons.
- `SessionChipHead.tsx` and `styles.css`: a single engine mark (or chosen custom avatar), title, small engine/model chip and aligned caret form one row. Equivalent title/folder slugs are no longer repeated; differing paths remain in the tooltip and folder actions remain in the menu. Rename, switcher, custom icon, focus and drag behavior are retained.
- `Chat.tsx` and styles: automatic approval stays visibly labeled `자동 승인` with a small amber icon and explanatory tooltip. Composer approval text follows the same quieter color. No permission semantics changed.
- `terminalPresentation.ts`, `MessageView.tsx`, and `Chat.tsx`: completed turns containing a failed tool show PARTIAL even when the answer says SUCCESS. Errors are collected across commentary and model changes, explicit turn IDs survive in-turn steering, historical null IDs reset at user boundaries, busy gaps remain unfinished, and BLOCKED stays authoritative. Original message text is preserved.
- `App.tsx`: Terminal phone layout reserves space for the session title by using existing bottom navigation for mode switching and moving quota access to the sidebar account menu's `사용량 보기`. Usage history, limits, global search/activity and focus restoration remain available. Screenshot inspection prompted this iteration when the first mobile draft left only two title characters.
- Regression tests cover failed/clean turns, cross-group errors, previous-turn isolation, steering and busy gaps, single/custom identity, path normalization, and the real phone drawer-to-usage interaction. `scripts/qa/shoot-terminal.mjs` now checks visible controls, title space, partial status and the reachable mobile usage route.

## Validation

| Check | Result |
|---|---|
| `npx vitest run --maxWorkers=2` | 360 files / 4,506 tests passed; 311.55 s |
| `npm run typecheck` | Passed |
| `npm run build` | Passed, including bundle checks; final asset `main--AzAaDYi.js` |
| `RDP_PORT=9345 HEADER_CHECKS=1 DIST=/home/max/msg-hub-design/repo/dist/ui node scripts/qa/shoot-terminal.mjs shots-terminal-v2 header-after` | 16 captures and both-width header/interaction checks passed |
| `node --check scripts/qa/shoot-terminal.mjs` | Passed |
| `git diff --check` | Passed |

## Before / after

| View | Before | After |
|---|---|---|
| Desktop header and failed-tool turn, 1440×900 | [before](shots-terminal-v2/header-before-hermes-desktop-turn.png) | [after](shots-terminal-v2/header-after-desktop-header.png) |
| Mobile header and failed-tool turn, 390×844 | [before](shots-terminal-v2/header-before-hermes-mobile-turn.png) | [after](shots-terminal-v2/header-after-mobile-header.png) |
| Desktop model picker | [before](shots-terminal-v2/hermes-desktop-model-picker.png) | [after](shots-terminal-v2/header-after-desktop-model-picker.png) |
| Mobile model picker | [before](shots-terminal-v2/hermes-mobile-model-picker.png) | [after](shots-terminal-v2/header-after-mobile-model-picker.png) |

Final capture contains sixteen views. Root personally inspected desktop/mobile header and picker images. `header-after-inspection.json` records the same source/answer hash as BRIEF7, exactly one identity, visible amber automatic approval, discoverable full Hermes model, PARTIAL with one tool error, reachable usage and no page overflow or browser errors. The final mobile title has 105.28px of visible width. Mobile usage was opened through the visible drawer account menu and closed successfully. A separate task occupied the usual CDP port during capture; only our own stalled browser was stopped, and final capture used 9345. The owned read-only QA host was stopped after completion.

The frontend-design references and design direction are documented in `docs/terminal-brief7-design.md`; independent status/header review is in `docs/terminal-brief7b-review.md`. Screenshots are synthetic UI evidence, not a live provider turn. BRIEF7's Hermes 0.18.2 runtime restriction and no-live-model verification limit still apply.

No push, merge into `/home/max/ai-msg`, deployment, unit restart, protected-port access or ledger change occurred. No required work remains.

STATUS: DONE

# Usage panel (BRIEF7c)

## Changes

- `UsageStrip.tsx`, `UsageSheet.tsx`, `usageSeats.tsx`, and `styles.css`: shared provider identity and account badges, one thin remaining-capacity bar, aligned weekly/5h/Fable rows, calm exhaustion chips containing relative reset times, exact KST tooltips, and one muted login action per logged-out account. GPT explicitly identifies Codex and the quota shared with Hermes. Fixed the inherited flex-wrap rule that pushed Grok into a clipped second column.
- `EngineMark.tsx`: local inline Claude, OpenAI, Gemini, and Grok identifiers; published Claude/Grok paths include source attribution and MIT notice in `docs/usage-brand-assets-LICENSE.txt`. No hotlinked image asset or new raster artwork.
- `codexLiveUsage.ts`, `CodexUsagePoller.ts`, HTTP/server wiring and `App.tsx`: authenticated usage refresh on open/focus, using Codex's non-inference `account/rateLimits/read` before timestamped rollout fallback. Requests coalesce and are throttled; CLI owns authentication. Complete live readings clear absent windows, while malformed readings retain fallback data.
- `UsageService.ts`, `TurnRunner.ts`, and `engineLimits.ts`: preserve original observation times, prevent older/equal/undated dashboard data from reviving old limits, clear pre-turn exhaustion/cooldown after Codex or Hermes success, persist the success timestamp against restart replay, and preserve measured new limits, credits, and newer concurrent failures. Missing or expired quota remains unknown rather than an invented remaining percentage.
- Regression tests cover live RPC/auth/timeout, source precedence, missing windows, short-interval reset/success, restart replay, concurrent failures, dynamic account labels/order, KST times, single-bar layout, login actions, and open/focus refresh. Design, implementation, QA and independent-review notes are in `docs/usage-brief7c-*.md`.

## Freshness evidence

The owner crop showed GPT exhausted until November 4. The previous poller read historical rollout records only; successful turns retained a cooldown and could re-date an old record as current. A read-only query through the new helper against the installed Codex CLI succeeded at **2026-11-02 02:48:20 KST**: **weekly used 7%, remaining 93%**. The response contained no five-hour window. This is point-in-time live evidence; no inference turn, login, credit reset, or account mutation was sent. The existing running application was not restarted or deployed, so it will receive the fix only through a later deployment.

## Screenshots and review

`shots-terminal-v2/usage-before-*` and `usage-after-*` contain 18 PNGs per revision plus inspection JSON, covering dark/light desktop popover, desktop sheet and mobile sheet. The same synthetic seven-account fixture and frozen **November 2, 02:00 KST** clock are used throughout; GPT intentionally remains exhausted in these images to compare the exhausted design. These screenshots are visual evidence, separate from the live quota observation above.

Root personally inspected dark/light popovers, the dark phone sheet and the light phone sheet's scrolled lower rows. All six after views pass strict bounds/overflow checks, display all seven accounts, use one bar for each known account and no bar for logged-out accounts, contain exactly two login buttons, and expose Grok after scrolling. No browser/API errors or external image requests were observed. The before desktop popover records the clipped Grok defect; the final layout fixes it. A later account-badge title attribute adds full-name discovery without changing the captured layout.

| View | Before | After |
|---|---|---|
| Dark desktop popover | [before](shots-terminal-v2/usage-before-dark-desktop-popover-crop.png) | [after](shots-terminal-v2/usage-after-dark-desktop-popover-crop.png) |
| Light desktop popover | [before](shots-terminal-v2/usage-before-light-desktop-popover-crop.png) | [after](shots-terminal-v2/usage-after-light-desktop-popover-crop.png) |
| Dark mobile sheet | [before](shots-terminal-v2/usage-before-dark-mobile-sheet-crop.png) | [after](shots-terminal-v2/usage-after-dark-mobile-sheet-crop.png) |
| Light mobile lower rows | [before](shots-terminal-v2/usage-before-light-mobile-sheet-bottom.png) | [after](shots-terminal-v2/usage-after-light-mobile-sheet-bottom.png) |

The `frontend-design` skill informed the plan and critique, with [The Seeker](https://ref.theseeker.io/r/5649) and [glass.samasante.com](https://glass.samasante.com/) references. Existing hub typography and surface tokens are retained. External delegation was unavailable (Claude Fable quota, missing GPT/Grok API credentials); native agents handled UI, freshness and QA, followed by independent freshness review. Its source-precedence, malformed-input and concurrent-cooldown findings were fixed and regression-tested.

## Validation

| Check | Result |
|---|---|
| `npx vitest run --maxWorkers=2` | 361 files / 4,526 tests passed; 238.81 s |
| `npm run typecheck` | Passed |
| `npm run build` | Passed, including bundle check |
| `npm run build:server` | Passed |
| `node scripts/contrast-check.mjs` | All dark/light token pairs passed |
| `node --check scripts/qa/shoot-terminal.mjs` and `node --check scripts/qa/usage-capture.mjs` | Passed |
| `QA_STATE=/tmp/msg-usage-brief7c-qa-state.json DIST=/home/max/msg-hub-design/repo/dist/ui CAPTURE=usage RDP_PORT=9345 node scripts/qa/shoot-terminal.mjs shots-terminal-v2 usage-after` | Passed, six surfaces / 18 PNGs, no errors |
| `git diff --check` | Passed |

An initial suite overlapped review edits and was stopped because its transform cache mixed old source with new tests. The subsequent settled-source suite passed 4,525 tests and found one old Grok reset-text expectation missing the now-explicit KST suffix. That expectation now asserts the exact KST timestamp; its focused nine-test suite passed before the final whole-suite run above. Dynamic account tests were also updated for the new badge structure while preserving ordering, custom names and retired-account coverage.

The owned synthetic QA host and browser were stopped after capture. No push, deployment, production restart, protected-service access or modification of `/home/max/ai-msg` occurred. Live quota fallback remains best-effort when Codex is unauthenticated, unsupported or offline; no inference test was run. No required work remains.

STATUS: DONE


## BRIEF7d

Claude's 5-hour window is gone from every display and routing decision. Claude shows Weekly (7d) and Fable when known; Codex/GPT, Grok and Antigravity keep their own displays, including GPT's 5h row.

### Changed files

- Usage intake: `src/server/usage/UsageService.ts` (single chokepoint — Claude `fiveHour` is dropped from deck cards, CLI reads and turn events, persisted values are ignored and removed on the next write; lift/stale no longer need 5h), `src/server/usage/ClaudeUsagePoller.ts` (comment).
- Routing: `src/server/routing/AccountRouter.ts`, `src/server/routing/AutoModel.ts` (comment).
- Other surfaces: `src/server/hub/self.ts`, `src/server/mini/status.ts`, `src/shared/mini-types.ts`, `src/shared/protocol.ts`, `src/ui/components/usageSeats.tsx`, `src/ui/components/AccountPicker.tsx`, `src/ui/components/SettingsView.tsx`, `src/ui/mini/render.ts`, `src/ui/styles.css` (comment), `scripts/widget/msg-widget.js`.
- Docs: `README.md`, `README.ko.md`, `docs/widget.ko.md`.
- Tests: `src/server/routing/{AccountRouter,AutoModel,AutoRoute}.test.ts`, `src/server/usage/{UsageService,ClaudeUsagePoller}.test.ts`, `src/server/hub/self.test.ts`, `src/server/mini/status.test.ts`, `src/server/ws.status.test.ts`, `src/server/turn/TurnRunner{,.accounts,.pin}.test.ts`, `src/ui/App.test.tsx`, `src/ui/mini/{main,render}.test.ts`, `src/ui/components/{UsageStrip,usageSeats,AccountPicker,Accounts}.test.tsx`.

### Behaviour that changes as a result

- Balance routing: lowest weekly use first. Within 5 points, the protected account goes last, then the drain score decides.
- A cold session moves only for a weekly gap of 25 points or more, so B 22 vs C 0 now stays. Previously a cold session could also move on a 5h difference; with no 5h data it never moved.
- Residual Claude 5h data is ignored everywhere in the router, not only in balance ordering: exclude, force-move, pin at limit, stale at-limit and the drain policy's safety check. Real rejections still go through the existing cooldown path.
- A down card with a fresh weekly observation now lifts to ok even when its old 5h row is present, so such an account becomes routable sooner.
- The hub seat table keeps its 5시간 column for GPT; Claude rows show "—". The mini API keeps `left5h` / `resets5h`, null for Claude.

### Validation

| Check | Result |
|---|---|
| `npx vitest run --maxWorkers=2` | 361 files / 4,550 tests passed |
| `npm run typecheck` | Passed |
| `npm run build` | Passed |
| `npm run build:server` | Passed |
| `git diff --check` | Passed |

Screenshot: `shots-terminal-v2/usage-no5h-desktop.png` (usage popover, dark desktop, synthetic `USAGE_FIXTURE=brief7c` data that still carries a Claude 5h value, showing it is not displayed). Inspected: Claude rows 주간/Fable only, GPT 주간/5h intact, no layout gap.

Not verified: `scripts/widget/msg-widget.js` was edited and its mini-render counterpart tested, but the widget was not run on a Scriptable device. Not changed: mockups under `scripts/render/` and `scripts/qa/usage-fixture.ts`. No live quota was read. No push, merge, deployment or restart occurred.

STATUS: DONE

## BRIEF9

MSG 허브 전 탭 디자인/UIUX 통일과 터미널 집중 개선. 표시 계층만 바꿨고 데이터, 로직, API, 수집기는 그대로입니다. 허브는 계속 읽기 전용이고 거래 제어 버튼은 없으며, PAPER ONLY 표시는 유지됩니다.

### What changed

- **Tokens** (`styles.css`, `index.html`, `prefs.ts`, `themeColor.test.ts`): graphite neutrals and one glacier-teal accent in dark and light. Per-tab hues, glass, glow, grain and entrance animations are removed (`hub-shell.css`).
- **One skeleton for every tab** (`hub/hub-shell.css`, `HubPage.tsx`): flat page header (title, state, one time line, 자세히, at most two actions), headline with the decision under it, a KPI panel with state dots, ruled sections. Scale: chips 6 px, controls 8 px, panels 12 px.
- **Global top bar and rail**: state chips without boxes or glow, a hairline usage chip where only the exhausted word is coloured, a flat active bar in the rail. Rail spacing applies only on desktop, so the phone bottom bar still shows every tab.
- **연구소**: the frame header matches the hub header. `skinLab()` maps the gateway tokens to hub tokens and hides the doubled brand header inside the frame.
- **Terminal** (`terminal.css`, `MessageView.tsx`, `Sidebar.tsx`, `terminalPresentation.ts`):
  - 800 px reading column; neutral user bubble.
  - Agent work (작업 과정) is one quiet hairline line.
  - Status is a small word with a dot: 완료 / 일부 완료 / 막힘. The aria-label carries the same word.
  - Flat composer; the session chip reads as a segmented control.
  - Permission chip is muted with a warn dot.
  - Session selection uses the hub accent instead of the engine colour; the engine colour stays on the engine mark.
  - Markdown spacing.
- **Plain words** (`hub/plain.ts` + tests): display-only rewriting of developer tokens. The raw line stays under 자세히 or in a tooltip.

### Developer strings hidden or changed

| Before | Now |
|---|---|
| `*.service` / `*.timer` units | 자동 실행 작업 |
| `systemd`, `launchd` | 자동 실행 |
| `(x_api.enabled=false)`, `(exit-code)` | removed (raw under 자세히) |
| `~/.config/…/*.env`, `.toml`, `.yaml` | 설정 파일 |
| `*.py`, `python3 scripts/… keys-check` | 스크립트, 스크립트 실행 |
| `*.json`, `*.jsonl`, `*.log`, `*.csv`, `*.db` | 기록 파일 (영상: 제작 상태 / 채널 데이터 / 조회 이력) |
| `SCREAMING_SNAKE` config keys | 설정값 |
| `.bak-YYYYMMDD…`, quoted slugs, `slug-YYYYMMDD-n` | 백업, 해당 항목 |
| DRY RUN, stale, inactive, warn, failed, (PASS/FAIL/LOST) | 모의 실행, 오래됨, 멈춤, 주의, 실패, removed |
| `codex-cli 0.159.2` | 준비됨 / 설치됨 (version in tooltip) |
| `:8830`-style ports in labels | removed (tooltip keeps the original) |
| SUCCESS / PARTIAL / BLOCKED badge | 완료 / 일부 완료 / 막힘 |
| 야핑봇 `yb.sched: job … RuntimeError …` | 로그 오류 3건 (24h) + 자세히 |
| 개요 "15초 폴링 / 실시간 푸시" pill | removed from the header (still in the 서버 section) |
| 영상: yt-dlp, SCHEMA.md, collect_youtube.py, distribution_ledger, QUEUE.md, reference_ledger, "루틴 로그 꼬리" | plain Korean sentences, 최근 실행 기록 |
| 연구소 meta / offline text | 읽기 전용 / 연구소 서버에 연결할 수 없습니다 — 잠시 뒤 다시 시도하세요 |
| Technical decision or hint lines (URLs, traces, id lists, English errors) | 아래 주의 항목 확인 + 자세히 |

Left as is: product and project names (`neon-apex-supercar`, Trading Room, Vercel), version numbers, and PAPER / PAPER ONLY.

### Validation

| Check | Result |
|---|---|
| `npm test` | 376 files / 4,809 tests passed |
| `npm run typecheck` | Passed |
| `npm run build` | Passed |
| `npm run build:server` | Passed |
| `node scripts/contrast-check.mjs` | All pairs pass |

### Screenshots

Captured from the isolated read-only preview host `scripts/qa/brief9-preview.ts` on port 9391 (frozen hub snapshot, synthetic terminal transcript; 연구소 relayed GET-only) with `scripts/qa/brief9-capture.mjs`. Port 9320 was not touched.

- Before: `shots-polish/before-{msg,nexus,video,lab,home}-desktop-dark.png`, `shots-polish/before-msg-mobile-dark.png`
- After: `shots-polish/after-{msg,nexus,video,lab,home}-desktop-dark.png`, `shots-polish/after-msg-mobile-dark.png`
- Extra: `shots-polish/after-msg-desktop-light.png`, `after-home-desktop-light.png`, `after-msg-mobile-light.png`

Other tabs (트레이딩, 게임, OPS, UPDOWN, QUANT, 야핑봇, 리서치) were checked by screenshot, but those shots are not saved in `shots-polish/`. Not verified: real devices (only Chromium at 1440×900 and 390×844 was checked), and live data beyond the frozen snapshot. No push, merge, deployment or service restart occurred.

STATUS: DONE

## BRIEF10

The 개요 no longer shows the agent's job list. 실행 관리 still works, but it no longer appears on any page. It opens as a side sheet (closed by default) only from 다음 작업's "실행 관리 보기".

### Changed files

- `src/ui/hub/HubOverview.tsx`: `RunsPanel` removed. The 개요 is now: decision line, 승인함, mode cards, 주의 목록, 리서치. The 서버 section (host, push or poll, cache) is folded into a closed `서버 상태` at the bottom.
- `src/ui/hub/HubPage.tsx`: the per-mode `RunsPanel` on mode pages is removed too.
- `src/ui/hub/controls/Runs.tsx`: `RunsPanel` → `RunsDrawer`, a right-side sheet. Each row shows the job title, 진행 중 / 끝남 / 실패 (`phaseOf`: alive → 진행 중; blocked, limit hit or no report → 실패; otherwise 끝남) and the time (`32분째` or `2시간 전 · 30분 걸림`). Folder, engine, account, ID, PID, the raw STATUS line and the 로그 / 보고서 / 터미널 / 중지 / 다시 실행 buttons are under each row's closed 자세히. The list shows running jobs plus the latest 12 finished jobs; older ones appear after "이전 작업도 보기". Esc closes the sheet. When a log, report or confirm is open on top, Esc closes only that.
- `src/ui/hub/HubView.tsx`: the sheet opens from the composer's "실행 관리 보기". It used to navigate to the 개요 and scroll to `#hub-runs`.
- `src/ui/hub/controls/Composer.tsx`: the done screen reads 작업을 시작했어요 / `<bot>` 에게 맡겼어요. The job folder, engine and PID (or the queue file) are under 자세히.
- `src/ui/hub/controls/CardActions.tsx`: the 터미널 button (folder shortcut) is gone from 개요 cards and stays on the mode page head.
- `src/ui/hub/controls/Approvals.tsx`: the empty 승인함 no longer shows the `msg-approve request --title` command and reads "지금 결정할 요청이 없어요. 봇이 승인을 요청하면 여기에 올라와요." The lock band moves the raw `mode quant` reason to a tooltip. The confirm text no longer names `msg-approvals.log` / `decided/`. The 승인함 itself stays on the 개요, with the request title, the requester, the question and 승인 / 거절.
- `src/ui/hub/ShortsFactoryHome.tsx`, `shorts.css`: 영상's "최근 실행 기록" shows "마지막 실행 N분 전". The raw log lines are under 자세히.
- `src/ui/hub/controls/controls.css`: sheet and row styles. The old grid row, the 860 px row layout and `#hub-runs` are removed.
- `src/ui/hub/controls/controls.test.tsx`: the 실행 관리 tests now go through the real entry point (다음 작업 → 실행 → 실행 관리 보기). New tests:
  - Runs show on neither the 개요 nor a mode page.
  - Each run shows the three state words.
  - Path, engine and ID appear only inside the closed 자세히.
  - Esc closes the sheet, and the report viewer before the sheet.
  - 터미널 is tested on the page head.
- `scripts/qa/brief9-preview.ts`: `CTL=1` serves synthetic `/api/hub/ctl/state` and `/runs`, plus a fake `POST jobs` that starts nothing, so the screenshot shows the 승인함.

### Hidden from the 개요 (and from mode pages)

| What | Where it is now |
|---|---|
| 실행 관리 panel (job folders `~/jobs/…`, engine Claude b/c, elapsed time, DONE / 보고 없음 badges, 로그 / 보고서 / 터미널 / 다시 실행 / 중지, lock tag, "N개 더 보기") | Sheet from 다음 작업 → 실행 관리 보기. Title, state and time up front; the rest under 자세히 |
| Same panel per mode on mode pages (`HubPage`) | Same sheet |
| 터미널 (folder) button on 개요 cards | Mode page head only |
| 서버 section (host, 푸시/폴링, 서버 캐시) | Closed `서버 상태` at the bottom of the 개요 |
| `msg-approve request --title "…"` in the empty 승인함 | Plain sentence |
| `· mode quant` after the lock band, `msg-approvals.log` / `decided/` in the confirm | Tooltip / plain sentence |
| Composer result `~/jobs/… 에서 시작했어요 · Claude · 계정 b · PID n` | 작업을 시작했어요 + 자세히 |
| 영상 "최근 실행 기록" raw log lines | 마지막 실행 + 자세히 |

### Other mode pages: grep results (listed, not changed)

`grep -rnE "~/jobs|run\.log|로그|<pre|<code|PID|jsonl|cwd" src/ui/hub` (tests excluded):

- `TradingHome.tsx:270`: when the ledger is down, its hint mentions `:8793 /health` and `ledger.jsonl / anchors.jsonl`. Not touched: this is the trading room, and the line only shows when it is down.
- `gamestudio/GameStudioHome.tsx:76`: the agent tooltip line `{job} · 마지막 로그 N분 전`. It is a hover tooltip on the studio scene, and the 퀘스트 로그 there is a game-themed activity feed. Left as is because it is unclear whether it counts.
- `ShortsFactoryHome.tsx:64` (file timestamps already under `Detail`) and `:336` (Claude account ids in the longform probe). Left as is.
- `NexusHome.tsx`: "경로" here is a trading route, not a file path. Nothing to change.
- `Approvals.tsx` PR facts (`main ← feat/x`, diff stat, PR 열기): kept, because the owner needs them to decide on the merge.

### Validation

| Check | Result |
|---|---|
| `npm test` | 376 files / 4,811 tests passed |
| `npm run typecheck` | Passed |
| `npm run build` | Passed |
| `npm run build:server` | Passed |

### Screenshot

`shots-polish/after-home-no-runs.png`: 개요, desktop 1440×900, dark. Taken from the read-only preview host on port 9391 (`CTL=1 DIST=dist/ui node --import tsx scripts/qa/brief9-preview.ts`, then `scripts/qa/brief9-capture.mjs`). The synthetic runs list is served, yet nothing from it is on the page: no `~/jobs`, no runs panel. The sheet was also checked by screenshot through the real composer path, but that shot is not saved. The preview's frozen clock makes relative times read "2일 전". Port 9320 was not touched. No push, merge, deploy or restart occurred.

STATUS: DONE

## BRIEF11

Goal: the terminal should look like the same product as 개요, NEXUS and the other tabs.

### Merge

At the start, `main` (hub themes, the gamified 개요 and the short-screen layout) was merged into `feat/ui-polish`. `origin/main` was already in the branch. The merge was a merge commit `a008469`, with no rebase or force. There were two conflicts:

- `main.tsx`: both CSS imports are kept. The order is sections, themes, shell, terminal.
- `HubOverview.tsx`: main's score ring, streak, limits, HP bars and 업적 are kept. So are this branch's `plain()` text, the `isTechnical` hint filter and the folded 서버 상태. 실행 관리 stays off the 개요. The duplicate open 서버 section was dropped.

### What made the terminal look like a different app

After the merge, every hub tab wears the glass theme: a navy ground and a violet accent. The theme's token blocks were scoped to `.app:not([data-terminal])`, so entering 터미널 swapped the whole frame to graphite and teal. That included the rail, the top bar and the sheets. Three other differences added to it:

- The mode switch moved right, because a ☰ came before it only in the terminal.
- Session avatars were messenger-style circles.
- The composer and bubbles used a different panel language from the 개요 cards.

### Changes (display only; no data, API or behaviour change)

| Commit | Files | What |
|---|---|---|
| `641d084` | `src/ui/hub/hub-themes.css`, `src/ui/hub/hubThemes.css.test.ts`, `scripts/contrast-check.mjs` | The theme token blocks now sit on `<body>`, so the terminal and the sheets portalled to body share the hub's ground, lines and accent. Each theme gains the terminal's own surfaces: the bubble, code, the filled send button, the danger tint and the focus ring. Component rules stay hub-only. The contrast check passes for all three themes. |
| `e920c6c` | `src/ui/App.tsx`, `src/ui/App.hub.test.tsx` | The desktop sidebar fold (☰) now follows the mode switch, so the switch sits in the same top-left spot on every tab. The test that pinned ☰ first was updated. |
| `a69c034` | `src/ui/terminal.css` | In the themed hub: the composer and the owner's bubble use the 개요 panel style (theme surface, edge, corner, shadow). Session avatars are the mode cards' icon tiles. The current row is a glass panel edged in the accent. The pane stands on a toned-down hub aura. The brand uses the hub's heading face. Classic and light keep the flat look. No blur or animation was added, so long conversations scroll as before. |

All required features are untouched: the session list (pins, date groups, search, new session), the stream and folded work, the approval, engine and model choice, the usage chip, the composer (@, /, attach, voice, send), shortcut hints, the phone tab bar, dark and light. No new technical text appears on screen.

### Tests

| Check | Result |
|---|---|
| `npm test` | 381 files / 4,845 tests passed |
| `npm run typecheck` | Passed |
| `npm run build` | Passed |
| `npm run build:server` | Passed |
| `node scripts/contrast-check.mjs` | All pairs pass (dark, light, glass, arcade, pastel) |

### Screenshots

Captured from the isolated read-only preview `scripts/qa/brief9-preview.ts` with `scripts/qa/brief9-capture.mjs`. The before build ran on port 9391 and the after build on port 9392, at desktop 1440×900 and mobile 390×844. Port 9320 was not touched.

- Terminal desktop, dark: `shots-polish/brief11-before-msg-desktop-dark.png` → `shots-polish/brief11-after-msg-desktop-dark.png`
- Terminal desktop, light: `shots-polish/brief11-before-msg-desktop-light.png` → `shots-polish/brief11-after-msg-desktop-light.png`
- Terminal mobile, dark: `shots-polish/brief11-before-msg-mobile-dark.png` → `shots-polish/brief11-after-msg-mobile-dark.png`
- NEXUS for reference: `shots-polish/brief11-before-nexus-desktop-dark.png`, `shots-polish/brief11-after-nexus-desktop-dark.png`
- Side by side: `shots-polish/brief11-side-by-side-nexus-terminal.png`. The top row is before and the bottom row is after; each row shows NEXUS on the left and the terminal on the right.

No push, merge to main, deploy or restart occurred.

STATUS: DONE

## BRIEF12

The owner asked for a whole-product UI/UX review "as if launching". I went through every tab (개요, 터미널, NEXUS, 트레이딩, 영상, 게임, OPS, UPDOWN, QUANT, 야핑봇, 리서치, 연구소) plus the top bar, rail, popovers and empty/error states, on desktop and phone, dark and light. Only the display layer changed. Data, API, behaviour, the hub's read-only rule and the bots' PAPER ONLY labels are all as they were. No animation or blur was added.

### Issues

| # | Grade | Where | Issue | Status |
|---|---|---|---|---|
| B1 | blocker | phone, every hub tab | The top bar wrapped onto three rows (mode switch, usage pills, split, activity), pushing the page under the fold | 수정함 — one row: mode, usage chip, activity |
| B2 | blocker | 트레이딩 SR card | Raw English feed error on the default screen ("응답 없음 · not in preview") | 수정함 — a Korean error is shown; an English one goes to the tooltip only |
| B3 | blocker | OPS, 게임, UPDOWN, alerts | Collector notes on the default screen: formulas ("PnL = …"), file names (DEPLOYMENT.md), git, ports ("대시보드 8765"), CLI asides ("agy TUI, 끝나면 q") | 수정함 — long or technical section notes fold under 집계 기준; new `plain()` rules drop ports and CLI asides |
| I1 | important | hub tabs, desktop | The tab name appeared three times (mode switch, centred title, page header) | 수정함 — the centred title is hidden at ≥721px |
| I2 | important | hub tabs | The split-view button showed on hub tabs, where it does nothing | 수정함 — terminal only |
| I3 | important | top bar | The hub usage chip listed every out/re-login pill; the terminal showed a different chip | 수정함 — one chip everywhere: remaining quota + "확인 N" |
| I4 | important | UPDOWN, QUANT | A 7-tile KPI strip left an orphan tile alone on its own row | 수정함 — 4+3 with the last tile spanning; on phone the odd last tile spans the row |
| I5 | important | QUANT, 게임, UPDOWN | KPI values cut with an ellipsis ("+0.17% P…", "supercar v3.1.0, s…") | 수정함 — values wrap |
| I6 | important | phone | Lead headline at desktop size (hub-shell's token overrode the phone rule) | 수정함 |
| I7 | important | QUANT header | The lock label looked like a button that did nothing | 수정함 — plain muted text; hidden on phone, where the approval card already says it |
| I8 | important | 야핑봇 | Four identical "데이터 없음 / 자동 성장 기록이 아직 연결되지 않음" cells and two empty growth cells | 수정함 — one line each when nothing is recorded |
| I9 | important | 야핑봇 | Alerts were plain yellow text, unlike every other page's 주의 list; @cblabx linked twice | 수정함 — the shared `.att` list; the handle in the heading is the link |
| I10 | important | 리서치 | Error and empty copy was for the developer ("서버 빌드", `~/.msg/research/articles.json`, `scripts/msg-research-add`, `docs/research.md`) | 수정함 — 해요체 for the reader; paths fold under 자세히 |
| I11 | important | 영상 (Shorts absent) | "서버가 Shorts 공장 데이터를 보내지 않았다 · 서버를 새 빌드로 올리면 보인다." | 수정함 — "Shorts 공장 기록이 아직 이 서버에 없어요. 서버가 업데이트되면 여기에 보여요." |
| I12 | important | phone rail | Exactly six whole tabs fitted, so nothing suggested the other six | 수정함 — 5.5 tabs per screen; the cut-off tab is the cue |
| M1 | minor | 개요 승인함 | Count "2" next to "결정할 것 1건" (one item can only be approved in its own chat) | 남김 — the count is all items, the text is what the hub can decide; worth a wording pass with the owner |
| M2 | minor | 개요 hero | Empty space to the right of the ring on wide desktops | 남김 |
| M3 | minor | top bar | The idle activity dot "○" has no visible label (it has an aria-label and tooltip) | 남김 |
| M4 | minor | QUANT KPI | Hint "qa_dash 2분 전" names a collector | 남김 — source name the owner uses |
| M5 | minor | 트레이딩 down state | Shows ":8771 /api/paper/state 응답 없음" | 남김 — pinned by `TradingHome.test`; it is the only clue when the room is down |
| M6 | minor | 연구소 | An embedded external app with its own look | 남김 — not this app's code |
| M7 | minor | 터미널 rail | No status dots on 터미널 (other tabs have them) | 남김 — no state source for it |
| M8 | minor | copy | Tone mix across collectors (습니다 / 해요 / 다) | 남김 — the hub's own copy touched here is 해요체; collector text is data |
| M9 | minor | 야핑봇 chart | "데이터 없음 · 일별 성장 기록 없음" still in the old shape | 남김 |

### Changed files

| Commit | Files | Change |
|---|---|---|
| `f8daaa8` | `src/ui/hub/hub-shell.css` | One top bar on every tab (B1, I1–I3) |
| `7fc81be` | `src/ui/hub/HubPage.tsx`, `src/ui/hub/hub-shell.css`, `src/ui/hub/plain.ts`, `src/ui/hub/plain.test.ts` | Shared page: section notes fold under 집계 기준, Korean-only feed errors on screen, even KPI rows, wrapping KPI values, phone lead size, lock label as text, port and CLI rules (B2, B3, I4–I7) |
| `feebdda` | `src/ui/hub/YappingHome.tsx`, `src/ui/hub/yapping.css`, `src/ui/hub/YappingHome.test.tsx`, `src/ui/hub/research/ResearchPanel.tsx`, `src/ui/hub/research/api.ts`, `src/ui/hub/research/ResearchPanel.test.tsx`, `src/ui/hub/HubPage.tsx`, `src/ui/hub/ShortsFactoryHome.test.tsx`, `src/ui/hub/hub-shell.css` | 야핑봇 empty states and alert list, research and Shorts copy, phone rail (I8–I12) |

### Tests

| Check | Result |
|---|---|
| `npm test` | 381 files / 4,847 tests passed with `--maxWorkers=4`. At the default parallelism one server timing test (`ws.outside.test.ts`, file mtime vs poll tick) failed; it passes on its own (3/3), and a clean checkout of `main` fails three other timing tests at the same load, so it is a load flake, not this change |
| `npm run typecheck` | Passed |
| `npm run build` | Passed |
| `npm run build:server` | Passed |

Updated tests: `YappingHome.test.tsx` (growth collapses to one line; a new test for the empty caps line and the alert list), `ResearchPanel.test.tsx` (the new 404 wording), `ShortsFactoryHome.test.tsx` (the new absent wording), `plain.test.ts` (ports and CLI asides).

### Screenshots

Captured from the isolated read-only preview (`scripts/qa/brief9-preview.ts`, port 9393) at desktop 1440×900 and mobile 390×844. Port 9320 was not touched.

- Desktop, dark, every tab: `shots-polish/review/review-{home,msg,nexus,trading,video,game,ops,updown,quant,yapping,research,lab}-desktop-dark.png`
- Mobile, dark: `shots-polish/review/review-home-mobile-dark.png`, `shots-polish/review/review-msg-mobile-dark.png`
- Light: `shots-polish/review/review-home-desktop-light.png`, `shots-polish/review/review-trading-desktop-light.png`

### Per tab

| Tab | State after this pass |
|---|---|
| 개요 | One top bar; ring, headline, approvals and mode cards unchanged. M1–M3 left |
| 터미널 | Same usage chip as the hub; phone hides the account name in the chip so the row fits |
| NEXUS | Notes fold under 집계 기준; KPI values wrap |
| 트레이딩 | No English feed error; PAPER ONLY kept; no control buttons |
| 영상 | Shorts-absent line in plain 해요체 |
| 게임 | "git 저장소 아님 — DEPLOYMENT.md" folds under 집계 기준; release candidates wrap instead of cutting |
| OPS | "PnL = …" formula folds; port and CLI asides gone from alerts |
| UPDOWN | 4+3 KPI rows, the last tile spanning |
| QUANT | 4+3 KPI rows; the lock label reads as text |
| 야핑봇 | One empty line for caps and for growth; alerts in the shared 주의 list; one @cblabx link |
| 리서치 | Reader-facing error and empty copy; paths under 자세히 |
| 연구소 | Unchanged (embedded app) |

### Remaining

M1–M9 above. None blocks a launch; M1 (approval count wording) is the one worth a decision from the owner.

No push, merge to main, deploy or restart occurred.

STATUS: DONE

## BRIEF13

The owner saw four things on a Galaxy Z Fold7: text overlapping in the 영상 tables and lists, the 개요 summary card breaking one syllable per line, an empty big panel beside it, and the top bar on two lines. I fixed all four, then swept every tab at every width in the brief, plus zoom, large text, a duo half-screen and the popovers. Only the display layer changed: no data, API or logic, and the hub is still read-only. Port 9320 was not touched.

### What was wrong, and the fix

The hub's layout rules were keyed to the window (720 / 1100), but what decides a layout is the page's own width. The same 840px window can be an unfolded Fold7 with the rail, a cover screen beside a split app, or a 1280 window at 150% zoom. The page is now a size container (`.hub-page { container: page / inline-size }`), and the new `src/ui/hub/hub-responsive.css` reads the page's width. Window media queries are left only for the global bar, which sits outside the page.

| What the owner saw | Cause | Fix |
|---|---|---|
| 개요 summary card split one syllable per line | At ~600–900px the headline sat beside a 168px ring and got a sliver of width | Below a 960px page the paired panels stack. Below 640px the ring sits above its headline |
| Empty big panel beside it | Two side-by-side panels of different heights | The same single column below 960px |
| Overlapping text in 영상 tables and lists | Many-column tables with cut or clamped cells. The calendar's day items ran into the next day. The day label was cut to "오!" | Below a 640px page, a table of four or more columns becomes one card per row, each value with its column name (`tableCards.ts` labels the cells). Nothing is hidden, and the 추이/수집 columns, cut off before, now show. From 640 to 1100 the 영상 tables wrap their notes so the last column stays on screen. Calendar items wrap and the day label shows 오늘 and 내일 in full. Below 640 the calendar is a list |
| Top bar on two lines | The centre slot held only the hidden title but still reserved 220px. At 900 that pushed the activity button onto a second row | That slot no longer reserves width. The bar is nowrap from 721 to 1099, and the sync time gives way below 900 |

Other fixes found by the sweep:
- **Section headers:** notes drop under their title instead of running under the count.
- **KPI strips:** 2 columns below 640, and 3 (or 4 for 7–8 tiles) up to 900.
- **NEXUS market strip:** "20건" no longer breaks one glyph a line.
- **Key–value lists:** a long name such as "메이커 페이퍼 · maker_paper.json" squeezed its value into one glyph a line on 트레이딩 at 1280. The value now keeps at least 12 characters, or drops under the name.
- **Chart ticks:** they collided at large text. Tick width now follows the font scale, and each label is checked against the last.
- **Usage popover:** it ran off the left edge at 320–412. On narrow windows it now hangs from the bar, inset from both edges.
- **Mode menu:** the Ctrl shortcut keys and their note are hidden on touch-only screens.
- **Touch targets:** every control is at least ~40px tall on a touch screen. Inline ones (자세히, names in alerts) grow by padding and give it back as negative margin, so nothing moves. The terminal session chip and the toast close button are covered too.

### Per width × per tab

Each cell is the in-page audit (`scripts/qa/responsive-audit.js`) on the full height of the tab. `0` means:
- no sideways page scroll
- no text past the screen edge
- no one-glyph-per-line split
- no two runs of text painted over each other
- no text cut without an ellipsis
- no touch target under 32px

Otherwise the cell gives `H/off/split/overlap/clip/small`.

Cases:
- `w360`–`w1280`: window width; touch below 1024.
- `duo-320`: a duo or floating half window.
- `zoom125`, `zoom150`, `zoom200`: a 1280 window at that browser zoom.
- `bigtext-390` and `bigtext-720`: the app's 아주 크게 plus a 130% Android font scale.

| 탭 | w360 | w390 | w412 | w600 | w720 | w900 | w1024 | w1280 | duo-320 | zoom125 | zoom150 | zoom200 | bigtext-390 | bigtext-720 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 개요 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 터미널 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| NEXUS | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 트레이딩 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 영상 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 게임 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| OPS | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| UPDOWN | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| QUANT | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 야핑봇 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 리서치 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 연구소 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

The baseline is the same sweep on the build before this work, run with an earlier, stricter version of the audit, so the numbers are rough. Across the 168 captures it found 58 overlaps, 5 one-glyph splits and 882 small touch targets. Some of the overlaps were audit false positives that were fixed later (text under the hub overlay, toasts, closed sections). The rest were real and are fixed above.

I checked by eye:
- 개요 at 320, 390 and 720
- 영상 tables, cards and calendar at 390, 720 and 900
- NEXUS at 720
- 트레이딩 at 600 and 1280
- the top bar at 900
- the usage popover, mode menu and activity panel at 320, 360, 412 and 600

### Changed files

| Commit | Files | Change |
|---|---|---|
| `64a03b8` | `scripts/qa/responsive-audit.js`, `scripts/qa/brief13-responsive.mjs` | Sweep runner (read-only preview on 9393 only) and the in-page audit |
| `e4e233d` | `src/ui/hub/tableCards.ts`, `src/ui/hub/tableCards.test.ts`, `src/ui/hub/HubView.tsx` | Column labels on table cells, `data-cards` for 4+ columns. A headless continuation borrows the head before it. Relabels at most once a frame on DOM changes |
| `096b06c` | `src/ui/hub/HubSections.tsx` | Chart tick spacing follows the font scale. Labels never overlap |
| `bee67c8` | `src/ui/hub/hub-responsive.css`, `src/ui/main.tsx` | All the layout above |
| `a7044ee` | `src/ui/hub/hub-responsive.css` | 영상 table heads stay on one line at mid width |

### Tests

| Check | Result |
|---|---|
| `npm test` | 382 files / 4,852 tests passed (`--maxWorkers=4`). New: `tableCards.test.ts` (labels, colspan, whole-row note, under-4-column tables stay tables, borrowed head, text untouched) |
| `npm run typecheck` | Passed |
| `npm run build` | Passed |
| `npm run build:server` | Passed |
| Responsive sweep | 168 captures (12 tabs × 14 cases), all 0 |

### Screenshots

The sweep writes `shots-polish/responsive/<tab>-<case>.png`: every tab at the full height of its scroll pane, saved at 1× and 256 colours. `all.json` holds the audit for each capture. To regenerate them:

```
TOKEN_FILE=… node scripts/qa/brief13-responsive.mjs shots-polish/responsive
```

### Remaining

- 트레이딩 is very long: about 21,000px at desktop and about 50,000px as cards at 600, because it shows every row of its ~200-row tables. Nothing is cut, and full-width notes put their label inline to keep cards short. Folding the long tables would change what the page shows, so I left it for the owner.
- From 640 to 1100, tables other than 영상 keep one-line rows in a sideways scroller with a fade edge. They are mostly numbers, and wrapping them made the rows about twice as tall.
- Real-device checks I couldn't do here: the Fold7 fold/unfold transition, Samsung Internet, and system font scaling. I emulated them in Chromium (viewport, device scale, touch, font size). The layout uses only the container width and has no JS measuring, so a fold change is a single reflow with no flicker.
- The sweep runs in the dark theme. Light uses the same layout rules.

STATUS: DONE

## BRIEF14

The owner said the 개요's 건강 점수 ring ("72, 주의") and the 주의 목록 card meant nothing to them. Both are gone. The space now holds **지금 상태 + 지금 할 일**. Only the 개요 changed: no data source, API or other tab was touched, and the hub stays read-only (no trading controls; the bots stay PAPER ONLY). Port 9320 was not touched.

**Why this content (one line):** a score and a list of raw alerts make the owner work out what to do; a short, ranked list of things only the owner can do, each with a button that goes there, answers "what now?" at a glance.

### What the 개요 shows now (top to bottom)

| Block | What it shows |
|---|---|
| 지금 상태 | The same lead as every other tab: the state counts (장애 · 주의 · 정상 …) and 다음 결정, which is the top row of 할 일 |
| 지금 할 일 | One row per thing the owner can act on, most urgent first, each with a button: **승인 요청 N건** (opens 승인함; a request locked to its own chat is not counted), **one row per 장애/주의 mode** with its next step (opens the mode), and **an account at or above 80% of its weekly limit** with when it resets (jumps to 계정 한도). When nothing is pending: "지금 할 일 없음 · 모두 스스로 돌아가는 중". Anything fixed in the last 24h (해결) is listed underneath |
| Side column | 무장애 연속 (now also "오늘 해결 N건", which used to be a chip beside the ring) and 계정 한도. Beside the panel on wide pages; below it under a 960px page, two across where they fit |
| Unchanged below | 승인함, 모드 cards, 업적, 리서치, 서버 상태 (folded) |

One row per mode, not one per alert: the old card listed every alert, and the full list is still on each mode's page.

### Removed

- The 건강 점수 ring and its legend line ("건강 점수 = 모드 상태 평균 …"), the three chips beside it, and the 주의 목록 card.
- The HP bars on the mode cards and "HP = 상태 점수": the same score drawn per mode, which duplicated the state pill.
- Now-unused code: `ScoreRing`, `HpBar`, grade helpers, `modeHp`, the heart icon, and the ring/HP/split CSS and tokens (`--fs-gx-score`, `--gx-ring-a/b`, `--gx-track`, `--gx-heart`).
- **Kept because something still uses it:** `healthScore`/`STATE_SCORE` (the server history records each day's lowest score), the `Attention` component (every mode page uses it), and `maxAttention` (the "주의 0인 하루" 업적).

### No developer text on the 개요

A to-do line or hint that carries a path, a file name, a job id (`v9pp-ex`), a `snake_case` name, a command or a lowercase service name (`nexus 서비스 확인`) is not shown. The row falls back to the mode's headline, then to "주의 상태", and its button opens the mode page, where the raw text is still available under 자세히. A raw technical fetch error is no longer printed in the 개요's error banner, and the host name is no longer in the header tooltip. It stays only in the folded 서버 상태 block, now labelled 컴퓨터.

### Checks

| Check | Result |
|---|---|
| `npx vitest run --maxWorkers=4` | 382 files / 4,855 tests passed. New or changed: no ring, HP or 주의 list; 할 일 rows and their buttons; the empty state; the limit row; job id, path, command and service name filtered; approvals row counts only unlocked requests and jumps to 승인함 |
| `npm run typecheck` | Passed |
| `npm run build` / `npm run build:server` | Passed |
| Responsive sweep (`scripts/qa/brief13-responsive.mjs`, `TABS=home`, read-only preview on 9393 with approvals and an injected streak/limits block) | 14 cases (360, 390, 412, 600, 720, 900, 1024, 1280, zoom 125/150/200, large text 390/720, Fold7 cover duo 320): all 0 |

Shots: `shots-polish/brief14/home-<case>.png` (1×, 256 colours).

### Remaining

- Without the streak/limits block (the stock demo snapshot), the large-text 390 case reported one overlap: a card under the bottom tab bar. This is a sweep artifact. Growing the window to the page height makes Chromium's mobile text autosizing enlarge every block by about 25%. At the real 300×650 size, the scroll pane ends exactly at the bar's top edge, so nothing is hidden. With the block present it audits 0.
- Some modes' own alert and headline text is technical (QUANT, Trading Room in the demo snapshot), so their rows read "주의 상태" plus a button. Better wording has to come from each mode's collector, which this brief leaves alone.
- 다음 결정 in the lead repeats the top 할 일 row on purpose: it is the same lead every tab has.

STATUS: DONE

## BRIEF15

연구소 now looks like the same product as the other tabs. Every tab stands on one flat background under one title band, and the lab no longer shows developer wording. The hub stays read-only: there are no trading controls, and the lab's title carries **PAPER ONLY**. Data connections, the server and the lab's own pages are unchanged. Only how the frame looks and the words it shows were changed.

### What changed

| Area | Change |
|---|---|
| Background, every tab | The purple glow (aura) and the grid behind the page are gone (`hub-themes.css`). Every tab, 터미널 included (`terminal.css`), stands on the theme's flat `--bg` |
| Title band, every tab | `.ph` has one spacing everywhere: 20/16px, or 14/12px at ≤720px. It starts and ends with the page's content column. The extra line between the tab row and the first section is gone (`hub-shell.css`) |
| Phone headers (영상, 게임) | The action buttons drop to one row of their own below the title instead of scattering (`.ph-end:has(.ctl-mode-acts)`) |
| 연구소 header | The hub's own title band (`LabEmbed.tsx`): the mode icon, **연구소**, a PAPER ONLY tag, the line "크바연 · 모의 거래 기록 · 검증 · 관측", then 읽기 전용, 새로고침 and 새 창에서 열기. The lab's own brand bar and duplicate "연구소" heading are hidden |
| 연구소 inside the frame (`labSkin.ts`) | The lab's colours come from the hub's theme tokens, its text from the hub's font, and its content sits in the hub's 1176px column with the hub's gutters (32px, or 16px on a phone). Inner tabs are underline tabs like the hub's. The chip row is a quiet one-line row that scrolls on a phone. KPIs are the hub's joined tiles. Panels, tables, chips, buttons and inputs use the hub's 12/8/6px corners and its table heads. The 타점 page's hard-coded dark palette now follows the theme |
| 연구소 wording | Developer words are rewritten in place, as plain Korean with the same facts. This covers file names (ledger.jsonl, REPORT.md), API paths, localStorage, strategy ids (`kpb_…` → "KPB 피벗 돌파 · 1h"), sha256, Merkle, OTS, `head <hash>`, "호스트 이전", "응답 200", "PAPER ONLY / research", "GET 전용" and "쿠키 미전달". The rewrite also runs on pages that render later, via a MutationObserver. The "터미널에서 검사" panel (shell commands) is hidden; the same check is on the 검증 page. Hashes and numbers stay |
| Raw-frame tabs (HubPage) | The meta text reads "읽기 전용 · 새 탭에서 열립니다" and "읽기 전용 · 조작 버튼은 숨김" |

### Screenshots, desktop 1440 and phone 390 (dark theme)

Shots are in `shots-polish/brief15/<tab>-w1440.png` and `-w390.png`; the "before" set is in `shots-polish/brief15-before/`. All are 1×, 256 colours. Each was opened and checked by eye.

| Tab | 1440 | 390 | Fixed after looking |
|---|---|---|---|
| 개요 | OK: flat background, title band in the column | OK | Glow removed |
| 터미널 | OK: the pane on the same `--bg` | OK | The pane had its own background; now the same as every tab |
| NEXUS | OK | OK | — |
| 트레이딩 | OK: read-only, no control buttons | OK | — |
| 영상 | OK | OK | Header buttons scattered on a phone; now one row below the title |
| 게임 | OK | OK | Same as 영상 |
| OPS | OK | OK | — |
| UPDOWN | OK | OK | — |
| QUANT | OK | OK | — |
| 야핑봇 | OK: PAPER ONLY shown | OK | — |
| 리서치 | OK | OK | — |
| 연구소 (상황판) | OK: hub title band, underline tabs, joined KPIs | OK | Header buttons wrapped on a phone; the 크바연 tag moved into the meta line |
| 연구소 · 차트 | OK | OK | — |
| 연구소 · 타점 | OK | OK | Hard-coded dark palette now follows the theme |
| 연구소 · 기록(원장) | OK: no file names, hashes wrap only in their own cell | OK | Migration line, `(seq N)` and `head` rewritten; a too-wide hash rule narrowed to `dd.hash` |
| 연구소 · 실시간 | OK | OK | — |
| 연구소 · 검증 | OK: no commands | OK | "터미널에서 검사" hidden; `head <hash>` lines in the text block rewritten |
| 연구소 · OI | OK | OK | "응답 200", "상태 ok", English tips rewritten |
| 연구소 · 코치 | OK | OK | Korean had been set in the mono face; now the hub font |
| 연구소 · 포지션 | OK | OK | Strategy ids rewritten |

A text scan of every lab page at both widths found no remaining developer words.

### Checks

| Check | Result |
|---|---|
| `npx vitest run --maxWorkers=4` | 383 files / 4,876 tests passed. New: `labSkin.test.ts` (39 cases), covering each rewrite rule, that a second pass changes nothing, that no developer word is left, tokens and the style injected once, tooltips, the hidden heading and panel, and later-rendered text being rewritten |
| `npm run typecheck` | Passed |
| `npm run build` / `npm run build:server` | Passed |
| Responsive sweep (`scripts/qa/brief13-responsive.mjs`, all 12 tabs, read-only preview on 9393) | 14 cases × 12 tabs = 168 results: 360, 390, 412, 600, 720, 900, 1024, 1280, zoom 125/150/200, large text 390/720, and Fold7 cover/duo 320. 0 horizontal scroll, off-screen, split, clipped or small-target issues. One overlap on 개요 at large text 390 (below) |
| Extra lab widths | Duo 320, 720 and 1024 checked by eye: tabs scroll, KPIs wrap, tables become cards on a phone |

### Remaining

- The overlap on 개요 at large text 390 is the sweep artifact described in BRIEF14: the grown window triggers Chromium's text autosizing. At the real size nothing is hidden.
- The lab's offline sentence comes from the server (`LAB_OFFLINE_TEXT`) and was left alone because server behaviour is out of scope. The hub shows its own plain sentence and 다시 시도 when the lab is off.
- In the light theme, the 타점 chart's canvas still draws its own colours. The page around it follows the theme.
- The "Choose File" label on the lab's file input is drawn by the browser, not by the page.
- One of six full test runs had one failure that did not repeat; the other five passed 4,876/4,876.
- The rewrites match the lab's current wording. If the lab changes a sentence, the new one shows as written until a rule is added in `labSkin.ts`.

STATUS: DONE

## BRIEF16

The hub now has one brand across all 12 tabs and both themes. The idea comes from a chronometer. At night it is a deep pine dial with brass indices and ivory numerals. In daylight it is a sage porcelain face with the same brass. The look before was the generic AI dashboard: indigo navy, a purple brand mark, and the same rounded card everywhere. That look is gone. The hub stays read-only: no trading controls were added, and bots still show PAPER/PAPER ONLY. 지금 할 일, 승인함 and 계정 한도 are unchanged. Data, the server and features are untouched. No image or library was added: the serif is Hahmlet, which the build already shipped for 리서치.

### Design system

| Role | Dark (dial at night) | Light (porcelain) |
|---|---|---|
| Page / raised / case (top bar, rail) | `#0e1b17` / `#13221d` / `#0a1411` | `#ecf0eb` / `#e3e9e3` / `#f6f8f3` |
| Panel | `#182a24`, lit from above (soft inset highlight, long shadow) | `#ffffff`, hairline ring and a short shadow |
| Text / strong / muted | `#e3ece6` / `#f7f8f1` / `#a9bbb1` | `#15231d` / `#0a1712` / `#46574f` |
| Accent (brass) | `#d9b672`; primary button brass with dark ink | `#8a6414`; primary button pine `#0f5c44` with white ink |
| States ok / warn / danger | `#63d3a0` / `#f39c55` / `#f2756d` | `#1b7a4c` / `#a84e0a` / `#bc3a2f` |
| Type | Titles, lead sentences, empty-state headings and the terminal greeting in Hahmlet (serif). Body in the system sans. Numbers in the condensed data face | Same |
| Radius by role | Panels 16, rows and inputs 10, chips and buttons fully round | Same |
| Signature | Under every page title there is a brass minute track: a short brass index followed by minute ticks, fading out to the right. It is drawn once when the page opens | Same, in darker brass |
| Motion | The track draws itself (0.9 s). Loading notices get a slow brass sheen. Hovers fade over 120 ms. With reduced motion, the track is static, there is no sheen, and nothing transitions | Same |

### What changed

| Area | Change |
|---|---|
| Colour tokens (`styles.css`, the default `glass` hub theme in `hub-themes.css`) | The indigo palette is replaced by pine and brass in dark and sage porcelain in light. The glow and blur of the default theme are off. Arcade and pastel are still opt-in in settings and were left as they were |
| Brand layer (new `hub/hub-brand.css`, loaded last) | Type, depth, radii, the minute track, the rail's selected state (brass tint and bar), round brass icon rings, row-separated 지금 할 일 lists instead of nested boxes, round buttons with a brass hover, display-face empty and loading states, and 야핑봇's heading and limit panel matched to the rest |
| Brand mark, favicon and PWA icons | The MSG mark (`DeckMark`), `favicon.svg` and the PNG icons (regenerated with `scripts/gen-icons.mjs`) are brass facets on a pine tile instead of white on indigo |
| Browser chrome | `theme-color` (index, game studio, `prefs.ts`) and the manifest colours follow the new case colour |
| Loading notice | The two "상태를 불러오는 중…" notices carry a `hub-loading` class so that only real loading notices get the sheen |

### Screens checked

Every tab was shot at 1440 and 390, in dark and light, before and after. Each shot was opened and checked by eye. The only problems were in the after shots, and they were fixed before the final set: the trading title band was not anchoring the track, the terminal greeting was still in the sans face, the brand mark was still indigo, and 야핑봇's heading and panel did not match.

| Tab | Dark 1440 / 390 | Light 1440 / 390 |
|---|---|---|
| 개요 | OK | OK |
| 터미널 | OK. Greeting in serif, brass send button | OK. Pine send button |
| NEXUS | OK | OK |
| 트레이딩 | OK. PAPER ONLY kept | OK |
| 영상 | OK | OK |
| 게임 | OK | OK |
| OPS | OK | OK |
| UPDOWN | OK. PAPER kept | OK |
| QUANT | OK | OK |
| 야핑봇 | OK after the fix | OK after the fix |
| 리서치 | OK. Empty state in serif with 다시 불러오기 | OK |
| 연구소 | OK. Inherits the tokens through its skin | OK |

The shots are in `shots-polish/brief16/`:
- `before/{dark,light}/<tab>-w{1440,390}.png` and `after/…` are full-page shots.
- `compare/<tab>-{dark,light}.png` shows the top of the 1440 view, before on the left and after on the right.

All shots are 1× and 256 colours.

### Checks

| Check | Result |
|---|---|
| `node scripts/contrast-check.mjs` | All pairs pass in dark, light and the hub themes. Light warn was moved from `#b0520c` (4.49:1) to `#a84e0a` |
| `npx vitest run --maxWorkers=3` | 383 files / 4,877 tests passed. `DeckMark.test.tsx` and `themeColor.test.ts` were updated to the new colours |
| `npm run typecheck` | Passed |
| `npm run build` / `npm run build:server` | Passed |
| Responsive sweep (`scripts/qa/brief13-responsive.mjs`, all 12 tabs, read-only preview on 9393) | 14 cases × 12 tabs × dark and light = 336 results: 360, 390, 412, 600, 720, 900, 1024, 1280, zoom 125/150/200, large text 390/720, and Fold7 cover/duo 320. 0 horizontal scroll, off-screen, split, clipped or small-target issues. Overlaps appear only at large text 390 (below) |

### Remaining

- Some lines in the 개요 to-do list come from the server snapshot and still use technical words ("스크립트 실행", "설정 파일", "Typecast API 키"). Changing them would change server data, which is out of scope.
- At large text 390, the sweep reports text under the fixed bottom tab bar on 터미널, 리서치 and 연구소. The same overlaps show on the before build, so nothing new was introduced there. On 개요 one is new: the page is 117 px shorter, so a QUANT card label now sits under the bar in the captured frame. The bar is fixed and the content scrolls beneath it. This is the large-text capture artifact described in BRIEF14.
- Session avatars in 터미널 keep the colours people chose for them.
- The arcade and pastel hub themes keep their own look. They are opt-in. The default and the light theme carry the brand.
- Test flakiness: two of the three full runs each had one failure, both in server timing tests (`ws.outside`, `setup/detect`). Each was a different test, and the machine load average was about 32. The failing file passed 3/3 when run alone, this branch has no server changes, and the third full run passed 4,877/4,877.

STATUS: DONE

## BRIEF17

The 개요 no longer asks the owner to fill in a "다음 작업" form. It now shows **추천 다음 작업**: cards the hub builds from its own status data. Each card lists its evidence, and the owner presses 진행 or 보류. Writing a brief by hand still works, but it is folded under **직접 입력**. Started after checking that the last line of REPORT.md was BRIEF16's `STATUS: DONE`.

### What the owner sees

- The 개요 still opens with the state summary and 지금 할 일. Right below them is 추천 다음 작업, split into two lanes:
  - **승인 필요** (brass band, shown first): merges, deploys and anything else that waits on an approval request. 진행 on these cards is labelled "승인함에서 결정". It only scrolls to that request's slip in the 승인함. Approving or rejecting still goes through the existing confirm dialog. Nothing is decided from the card.
  - **바로 진행**: reading, drafting and internal work. 진행 starts the job immediately, with no form.
- Each card shows the mode and lane, the suggestion, its **근거** (the facts it was built from) and one line on what 진행 will do.
- **보류** folds a card into "보류 N건", where 다시 꺼내기 restores it. The hold is stored per card together with the evidence it was based on. If that evidence changes (a new alert, an updated run), the card comes back.
- If no card has evidence, the section says "지금 추천할 작업 없음" and shows no cards.
- Engine, folder, job path, BRIEF/STATUS rules and the rules note are gone from the default screen. In 직접 입력 they sit in a closed **세부 설정** fold, and on the confirm step too. The 개요 mode cards lost their 다음 작업 button and now show only the 승인 N badge. A mode page's head keeps a small 직접 입력 button.

### Where each card comes from (`src/ui/hub/controls/recommend.ts`, a pure function)

| Card | Lane | Built only when | Evidence shown | 진행 does |
|---|---|---|---|---|
| Request decision (PR 머지 / 배포 / 요청) | 승인 필요 | A pending, unlocked approval exists in a mode the hub may act on | Requester, age, base ← head, file count, +/−, deploy target and version, detail | Scrolls to the slip. The decision still needs its confirm |
| `<alert> — 원인 조사` | 바로 진행 | The mode is 장애 or 주의, the hub may act on it, it has at least one real warn/bad alert, and no job for that mode is running or ran in the last 6 h | State, last activity, up to 3 alerts with their age | Starts a look-and-draft agent at once (below) |
| `<job> — 이어서 하기` | 바로 진행 | A job launched from MSG stopped on its usage limit in the last 3 days, and no newer job has the same title | "사용 한도에 걸려 … 멈춤", its STATUS line | Reruns it on a free engine outside the exhausted quota group |
| `<job> — 막힌 이유 읽기` | 바로 진행 | A job is BLOCKED (not a limit stop) with a REPORT, in the last 3 days | STATUS line, when it stopped | Opens the REPORT |
| `<job> — 결과 확인` | 바로 진행 | A job finished DONE with a REPORT in the last 24 h | Finished, how long ago | Opens the REPORT |

- Trading and QUANT never get a card: locked modes, locked requests and locked runs are skipped.
- A state word on its own is not evidence. 야핑봇 at 미확인 with only an info line gets no card.
- The investigation brief contains the facts as read and four rules: read only, write the cause in plain Korean, fixes as a draft on a new branch only, and no merge, deploy, service restart, outside message or setting change (raise an approval request instead). The server still appends its own rules footer.
- The server is unchanged. The trading and secret refusals in `guard.ts` and `http.ts` apply to these launches exactly as before. If the server refuses, its own words appear on the card.
- If every engine is at its limit, 진행 is disabled and the card says when one comes back.

### Tests

`controls.test.tsx` has 10 new cases under 추천 다음 작업:
- Cards come only from facts: NEXUS and OPS alerts produce cards, 야핑봇 info does not, and Trading/QUANT never appear.
- No engine, folder or rule words show on the default screen.
- A 바로 진행 launch is a single press with no dialog, on a free engine, and its brief carries the evidence and the no-merge/deploy line with no trading words.
- A server refusal shows on the card.
- A 승인 필요 card calls neither `decide` nor `launch`.
- 보류 is stored, can be restored, and a held card returns when its evidence changes.
- A mode with a running job gets no second card.
- A limit rerun avoids the exhausted quota group, and stale reports are skipped.
- With every engine limited, 진행 is disabled.
- No facts means no cards.

The existing composer and 실행 관리 tests now open the composer through 직접 입력. They also assert that 세부 설정 starts closed.

### Screenshots (`shots-polish/brief17/`)

Shot from the read-only preview (`CTL=1 node --import tsx scripts/qa/brief9-preview.ts` on 9391) with `scripts/qa/brief17-capture.mjs`. The browser clock is pinned to the snapshot's own time. The capture script aborts any non-GET to `/api/hub/ctl/` and logs it; none were attempted.

- `home-recs-w1440-{dark,light}.png`, `home-recs-w390-{dark,light}.png` show 5 cards from the frozen demo snapshot:
  - 승인 필요: 영상 "5화 업로드".
  - 바로 진행: NEXUS (스캔 정체, 유닛 실패 4), UPDOWN (스테이징 응답 없음), 야핑봇 "막힌 이유 읽기", 영상 "결과 확인".
  - MSG, 영상 and 야핑봇 are 주의 but get no investigation card, because each has a job running or one from the last 6 h. Trading and QUANT are 주의 and get nothing.
- `home-held-and-manual-w1440-dark.png`: one card held, with the 보류 1건 and 직접 입력 folds open.
- `composer-direct-w1440-dark.png`: 직접 입력 with 세부 설정 closed.
- `before/home-w{1440,390}-dark.png`: the BRIEF16 개요 for comparison.
- `capture.json`: per shot, the cards with their evidence, page errors (0), attempted writes (0), horizontal scroll (none) and developer words in the visible section (none).

All shots were opened and checked by eye. The first pass laid the lanes side by side. That left the 승인 필요 column mostly empty and the plan line was wordy, so the lanes were stacked into a card grid and the plan line shortened.

### Checks

| Check | Result |
|---|---|
| `npx vitest run --maxWorkers=4` | 383 files / 4,887 tests passed |
| `npx tsc --noEmit` | Passed |
| `npm run build` (with the bundle check) / `npm run build:server` | Passed |

### Not done / remaining

- Nothing was committed, pushed, merged, deployed or restarted. Port 9320 was not touched.
- The recommendations are rules over the hub's own data, not a model call. A mode whose only alert needs a person (for example MSG's "Gemini 로그인 필요") would still get an investigation card once it has no recent job. The agent can only report on such an alert, not fix it.
- Not checked: the responsive sweep (`brief13-responsive.mjs`) across all 14 sizes, and real devices. Only 1440 and 390 were shot.

STATUS: DONE

## BRIEF18

Removed the pine-and-brass brand from every hub tab and rebuilt the colour, type and depth as one product look. Behaviour, data, server code and the recommendation rules did not change. BRIEF17's 추천 다음 작업 (승인 필요 / 바로 진행, evidence, 진행·보류, the 직접 입력 fold) works as before; only its paint changed.

### Design system: "cobalt signal on graphite"

The hub is an instrument that tells you whether things are under control. Blue means "under control" and is both the brand and the 정상 state. Amber and red are the only colours that interrupt. Everything else is neutral graphite (dark) or porcelain (light), so the signal is the one thing that carries colour.

| Token | Dark | Light |
|---|---|---|
| Page / raised / sidebar / panel | `#16171a` / `#1b1c20` / `#111215` / `#202227` | `#f3f4f7` / `#eaecf1` / `#fbfbfd` / `#ffffff` |
| Text / strong / muted / faint | `#e8e9ed` / `#fafafb` / `#a7abb5` / `#8f949f` | `#15171c` / `#0a0b0f` / `#4a505c` / `#5a606c` |
| Accent (brand, 정상) / link | `#5b8cff` / `#86a8ff` | `#2353e6` / `#1f4cd6` |
| Primary button | `#2f62f5`, white text | `#2353e6`, white text |
| 주의 / 장애 | `#f2a93b` / `#ff6b5e` | `#b04f00` / `#c4332a` |

- **Type.** Pretendard Variable (OFL, the `pretendard` dev package) is the product face for Hangul and Latin. It replaces the system stack and the Hahmlet titles. It ships as 92 glyph-range subsets (each ≤ 43 KB), so a page downloads only the Hangul it shows. Barlow Semi Condensed stays for figures. Titles are set heavy and tight: 750 weight, -0.035em.
- **Signature.** The title scale under each tab heading (a ruled tick strip with a 48×3 px cobalt index) is the one memorable piece. It is the same on all 12 tabs. All tabs share the brand cobalt (`[data-mode] { --mode-hue: var(--accent) }`), and the title and rail say where you are.
- **승인 필요.** This lane is marked with a full-ink band, like a signature line that waits for you, not with a colour. 바로 진행 keeps the cobalt.
- **Buttons.** There is one filled button per surface, the primary cobalt with white text (승인함에서 결정, 진행, 보고서 열기). Everything else is ghost.
- **Depth.** Panels are a 2-step surface gradient with a hairline edge. Light shadows use a cool ink (`rgb(20 24 36 / …)`) instead of warm grey.
- **Motion.** Unchanged and restrained. `prefers-reduced-motion` is respected as before, and all shots were taken with it on.
- **App icon.** The crystal mark is now porcelain facets on a cobalt tile (`gen-icons.mjs` re-run). `theme-color` is `#111215` / `#fbfbfd` and the manifest background is `#16171a`.

### What changed

- `styles.css`: dark and light tokens (both light blocks), the font stack, and one mode hue for all tabs.
- `hub-themes.css`: the default glass theme now mirrors the new tokens. The opt-in arcade and pastel themes swapped their mint 정상 for a blue.
- `hub-brand.css`: Hahmlet and brass removed, plus the title-scale weights.
- `controls.css`: the solid button is the primary cobalt, edges use the new neutral, and the 승인 필요 lane is in ink. The 보류 / 직접 입력 fold headers are now 44 px tall tap targets (the responsive sweep flagged them at 25 px).
- `research.css`: the research tab follows the shared hue. The RWA tone moved from teal to sea blue. Research keeps its own serif for headlines.
- `chartTheme.ts`: the danger fallback was updated. The candle option "초록↑" still draws green up / red down, because that is a market convention the owner picks, not the brand.
- Game studio: the account avatar `acc-b` changed from mint to sky blue.
- `DeckMark`, its test, `gen-icons.mjs` and the icons: the new tile.
- `index.html`, `game-studio.html`, `prefs.ts`, the manifest and `themeColor.test.ts`: the new theme-color.

### Screens checked (`shots-polish/brief18/`)

- `before/` and `after/` each hold `{dark,light}/<tab>-w{1440,390}.png`: 12 tabs, 2 themes and 2 widths, so 48 full-height shots each, plus `capture.json`.
- `compare/` holds 48 images: the before shot on the left and the after shot on the right, with the top of each screen.
- The shots came from the read-only preview with `scripts/qa/brief18-capture.mjs`. The clock was pinned and motion reduced. The script refuses any server except the preview and aborts any non-GET to the hub API.
- Per shot it also measures the visible elements whose text, fill or border is green (hue 75–175°, saturation ≥ 25 %).

| | Before | After |
|---|---|---|
| Shots with visible green | 48 / 48 | 0 / 48 |
| Page errors | 0 | 0 |
| Horizontal scroll | 0 | 0 |
| Write requests attempted | 0 | 0 |

All after shots were opened and checked by eye. One problem was found and fixed. In the first pass, the filled buttons in dark used a pale tint of the hue with dark text and read as disabled, so they became the solid primary cobalt.

**Responsive sweep** (`brief13-responsive.mjs`, dark, all tabs): 360, 412, 720, 900 and 1024 wide; zoom 125/150/200 %; large text at 390 and 720; and Fold7 duo at 320. No horizontal scroll, offscreen, overlap or clipping. The only finding was the 25 px fold header above, which is now fixed.

### Not green on purpose (data, not brand)

- Engine colours, avatars, diff added lines, syntax highlighting, and model/account series colours in charts. They identify a thing; they don't brand the screen.
- The "초록↑" candle option (an owner setting).
- The mini page (`mini.html`), which is out of scope for the hub tabs and keeps its own palette.
- The opt-in arcade and pastel themes keep their own palettes. Their 정상 is now blue.

### Checks

| Check | Result |
|---|---|
| `npx vitest run --maxWorkers=3` | 383 files / 4,887 tests passed |
| `npm run typecheck` | Passed |
| `npm run build` (with the bundle check) / `npm run build:server` | Passed |
| `node scripts/contrast-check.mjs` (WCAG, dark and light tokens) | All pairs pass |

### Not done / remaining

- Committed on `feat/ui-polish` only. Nothing was pushed, merged, deployed or restarted, and no other service was touched. The preview ran on 9392 and 9393.
- Not checked on real devices. Fold7 and tablet sizes were checked in the emulated sweep only.
- Waiting for the owner's OK on the shots.

STATUS: DONE

## BRIEF19: a structure and priority redesign, based on references actually opened

The owner's feedback was that BRIEF16 and BRIEF18 still looked like the previous version, so a paint-only change fails. This pass changes the layout, the hierarchy and the order of information. Colour is mostly kept: graphite with cobalt.

**References:** 12 pages were actually opened, with URLs, times, observations and how each was applied in `REFERENCE_NOTES.md`. Evidence is in `shots-polish/brief19/references/`. The key pattern came from The Seeker r/13285: one sentence, a thin figure strip, then a "Needs you" list where only the first item is open.

### What changed in structure

**개요, before:**
- title band
- 지금 상태 panel (lead and 8 할 일 rows)
- 추천 다음 작업 as a grid of cards in two lanes
- 승인함
- 9 identical mode cards
- 업적

**개요, after:**
1. **One sentence as the h1**, the only display-size type on the page. Priority order:
   - 장애 → "장애 N곳을 먼저 봐야 해요"
   - 결정 대기 → "결정할 일 N건이 기다려요"
   - 주의 → "급한 장애는 없고, N곳에 주의가 있어요"
   - otherwise → "모두 제자리에서 돌고 있어요"

   Under it is one line of counts. Above it is a dateline (KST), what the page may do, and 새로고침.
2. **A figure band:** one bordered strip with hairline dividers, not cards. It holds:
   - 결정 대기, which is itself the way to the 승인함
   - 모드 (n/9 정상 plus one tick per mode, in rail order)
   - 자료
   - 계정 한도 (the highest weekly %)
   - 무장애 연속, when there is history
3. **먼저 볼 것:** the four most urgent items as ruled lines, each with one way in. The rest are reached through "나머지 N건은 모드별 상태에 있어요".
4. **The work area, in two columns** (one column below a 980px page width):
   - Left: **추천 다음 작업 as one numbered priority queue**, 승인 필요 first, then 바로 진행. Numbering runs across both lanes, because it is a real order. Only item 1 is open (근거, 결정하면/진행하면, 보류 / 진행). The others are one line each (number, who, what, first piece of evidence, lane chip) and open in place with `aria-expanded`. 보류 N건 and 직접 입력 stay folded at the end.
   - Right: the 승인함, 계정 한도 and 최근 해결.
5. **모드별 상태:** the 9 cards became 9 ruled rows (name, state, the line, two figures, last activity, actions, 열기).
   - Healthy rows are ink only: a grey state chip and the headline.
   - A troubled row gets an amber or red edge plus its next step in plain words.
   - Below about 980px each row folds to name and 열기 / line / figures and state / action chip.
6. 업적, 리서치 and the folded 서버 상태 come last, unchanged.

**Every tab (the shared frame):**
- At **1280px and wider** the 72px icon rail becomes a **212px labelled sidebar** with three groups: 작업 공간, 운영과 제작, 읽을거리. Order is still the ⌘n order, so each group is a contiguous run.
- From 721 to 1279px it stays the icon rail; on a phone it stays the bottom bar.
- On mode pages the h1 drops to label size (22px), and the mode's own sentence (the Lead) becomes the display line, mirroring the 개요.
  - The left accent bar is gone; a state dot leads the sentence instead.
  - A long collector line (over 56 characters) is set at reading size, not headline size.
- The BRIEF16/18 tick-scale title band (`.ph::after`) is removed.

**BRIEF17 behaviour kept:**
- 승인 필요 / 바로 진행 lanes, keeping `rec-lane-ask` / `rec-lane-go`
- 근거 lists
- 진행: a `go` item starts at once; an `ask` item only scrolls to the slip, whose confirm is still ahead
- 보류, kept in localStorage keyed by evidence, with 다시 꺼내기
- the 직접 입력 fold
- the report viewer and the engine-limit block

Nothing new can start anything. There are no trading control buttons, and Trading and QUANT stay out of the queue.

### Design plan (frontend-design, two passes)

The `frontend-design` skill was loaded (`/home/max/.claude-c/skills/frontend-design`).

- **Colour (kept from BRIEF18):** graphite `#121317` / ink `#fafafb` / muted `#a7abb5` / cobalt `#5b8cff`, with amber `#f2a93b` and red `#ff6b5e`. Light is porcelain, ink `#0a0b0f` and cobalt `#2353e6`. New rule: cobalt only for pressable things and where you are; 정상 is grey ink. No green anywhere: the capture script's green-element check found 0.
- **Type:** Pretendard only. The sentence is 30→52px, weight 760, tracking −.045em. Section heads are 19/720 sentence case. Body is 15–16.5.
- **Layout:** left-aligned, editorial briefing order. Blocks are separated by space and a hairline, not panels. Only two raised surfaces: the figure band and the open queue item.
- **Second-pass revisions against generic defaults:**
  - The first idea, a big-number hero with KPI cards, was the default treatment. It was replaced by a sentence hero, with the figures demoted to one strip.
  - Card grids were replaced with rows.
  - Numbers are used only on the queue, because it is a real order.
  - No ALL-CAPS eyebrows.
  - New copy uses commas instead of middle dots. Data strings from the collectors keep theirs.
  - No '→' on the new buttons.
- **Motion:** one moment, the sentence rising in once, and only under `prefers-reduced-motion: no-preference`. Focus is the existing 2px cobalt outline.

### Files

- `src/ui/hub/HubOverview.tsx`: new structure; `ModeRow` replaces `HubCard`.
- `controls/Recommend.tsx`: the queue.
- `HubRail.tsx`: group headings.
- `HubPage.tsx`: the long-lead class.
- New `src/ui/hub/overview.css` and `src/ui/hub/hub-nav.css`, imported after `hub-brand.css`.
- `hub-brand.css`: tick scale removed.
- Tests updated to the new structure, same behaviour:
  - `HubPage.test.tsx`, `App.hub.test.tsx`
  - `controls.test.tsx`: an `openRec()` helper, plus a check that numbering runs as one queue
- `scripts/qa/brief19-capture.mjs`: GET-only and preview-only. It records page errors, horizontal scroll, green elements and write attempts.

### Shots (`shots-polish/brief19/`)

- `before/` and `after/`: dark and light; 개요, NEXUS, 트레이딩, 영상, OPS and 야핑봇; at 1440 and 390.
- `after-devices/`: 개요 at 320 (Fold duo), 412 (Fold cover), 884 (Fold unfolded), 1024 (tablet) and 1280, in dark and light.
- `compare/`: 개요 before and after side by side.
- `references/`: the opened reference pages.
- Every capture has 0 page errors, 0 horizontal scroll, 0 green elements and 0 write requests.
- Shots were checked by eye. Three problems were found and fixed:
  1. the sentence wrapped to three lines at 1440
  2. on a phone, the lock tag squeezed the mode name to "Q."
  3. long collector headlines were set too large on mode pages

### Checks

| Check | Result |
|---|---|
| `npx vitest run --maxWorkers=3` | 383 files / 4,887 tests passed |
| `npm run typecheck` | Passed |
| `npm run build` / `npm run build:server` | Passed |
| `node scripts/contrast-check.mjs` | All pairs pass |
| `brief13-responsive.mjs` (all tabs; 360–1024, zoom, large text, duo 320) | No horizontal scroll, offscreen, split or clipping |

The responsive sweep had two findings:
- **Small tap target:** "모드별 상태" was 25px tall at 320. Fixed to 44px.
- **Overlap at large text, 390 wide:** 3 on 개요 and 1 on QUANT. Each pairs page content with the bottom tab bar's labels. This is content inside the page's own scroller passing under the bar; the QUANT page was not changed in this brief and shows the same thing. Left as is.

### Not done / remaining

- Committed on `feat/ui-polish` only. Nothing was pushed, merged, deployed or restarted.
- Ports 9320, 9310 and 9377 were not touched. The previews ran on 9394 (before) and 9395 (after) and are stopped.
- The untracked BRIEF*.md files are not included.
- Not checked on real devices; Fold7 and tablet were checked as emulated widths only.
- Optional references not opened: footer.design, supahero, 3dicons, glass, Mobbin, Godly and 21st.dev.

STATUS: DONE

## BRIEF20: lacquer and nacre (칠과 자개), a material and composition change on every tab

### Skill load evidence and order
- I loaded the `frontend-design` skill through the Skill tool at the start of the session. The file named in the brief, `~/.claude-c/skills/frontend-design/SKILL.md`, and the copy the tool loaded, `~/.claude-b/skills/frontend-design/SKILL.md`, have the same sha256: `d91970639e9f5c37682ac7ab60094d35f1c7c1f38d731bd56396563aee10c1d3`.
- I followed its procedure in order:
  1. Named the subject.
  2. Wrote the token plan: colour, type, layout and principles.
  3. Compared ASCII wireframes A/B/C.
  4. Reviewed the plan against the "AI default" list and revised it. The revisions are in the second-pass section of DESIGN_DIRECTION.md.
  5. Rendered specimens (`shots-polish/brief20/direction/specimen-v1.png`, `specimen-v2.png`).
  6. Implemented.
  7. Critiqued from screenshots and fixed what I found.
- Order: DESIGN_DIRECTION.md, the specimens and the before shots went in as their own commit, `7e9d42b` ("written before any product code"). No product code had been changed when that commit was made. All product code is in the BRIEF20 commit that follows it.

### What changed visibly (not paint-only)
- **Frame and sheet on every tab.** The top bar and the rail now sit on a lacquer frame (`#140e0c`, and `#1e1613` in light). The content is one inset sheet with a 24px radius and a cast shadow. This is the same in dark and light: in light, the frame stays lacquer and only the sheet becomes paper. Every tab, from the terminal to 리서치, sits in the same case, which is the shared product language.
- **Depth model, three levels.** Frame, then sheet, then raised panel. KPI strips, the 먼저 볼 것 queue, cards and panels are raised panels with no border lines. Radii follow the hierarchy: sheet 24, panel 16, row 8, chips full.
- **Typography.** I added Hahmlet Variable, a Korean serif, as the voice face. It sets page titles, the opening sentence, section titles and KPI figures. Pretendard stays the working face for body text and controls. The 개요 sentence is clamp(36–68px) at weight 560. Barlow, the old hub number face, is gone.
- **Colour.** Status uses nacre `#a8d2ee` for 정상, amber `#f0b04a` for 주의 and cinnabar `#ff7a5c` for 장애. There is no green and no purple anywhere, and no brand colour. The primary button is nacre with lacquer ink.
- **The one bold place: the 자개 inlay on the 개요.** The nine modes are inlaid in a lacquer tray, each tile showing its name, state and one figure. Healthy tiles carry the nacre sheen. Each tile opens its mode. The only motion is a single nacre sweep on page load, which is disabled under reduced-motion.
- **개요 structure.** The old "모드 n/9 + dots" cell moved into the inlay. The figure band below is now plain type separated by hairlines (결정 대기, 자료, 계정 한도, Streak), not a box.
- **Mode pages.** `.ph` is sticky and blurred. The lead sentence is set in Hahmlet at clamp(26–40px). Spacing is 48px. KPI figures scale to their cell (`cqi`) and never split mid-number.

### Kept
- The BRIEF17 추천 다음 작업 behaviour is unchanged: 승인 필요 and 바로 진행, 근거, 진행·보류 and the 직접 입력 fold. The hub stays read-only, with no trading control buttons, and bots stay PAPER ONLY. No product logic changed. The only TSX change is the 개요 layout (`Inlay`).

### Files
- `DESIGN_DIRECTION.md` and `shots-polish/brief20/direction/*`, in commit 7e9d42b.
- `src/ui/hub/lacquer.css` (new): the frame, sheet, depth, type and inlay layer, imported last.
- Tokens: `src/ui/styles.css` (dark, light and prefers-light) and `src/ui/hub/hub-themes.css` (glass).
- `src/ui/main.tsx`: imports Hahmlet and lacquer.css.
- `src/ui/hub/HubOverview.tsx`: adds `Inlay` and reorganises the band.
- `src/ui/prefs.ts`, `index.html` and `game-studio.html`: the theme-color now follows the frame.
- `src/ui/themeColor.test.ts`: updated to the new intent. The status bar matches `--frame`, which is now the top-bar colour in both themes.
- `scripts/qa/brief20-capture.mjs`.

### Shots (`shots-polish/brief20/`)
- `before/` and `after/`: 12 tabs × dark/light × 1440/390.
- `before-fold/` and `after-fold/`: 개요, NEXUS, OPS and 터미널 at the Fold7 cover (412) and inner (884) widths.
- `compare/`: 56 side-by-side images, before on the left and after on the right.
- Capture checks for all 72 after shots: 0 console errors, 0 horizontal scroll, 0 green elements and 0 POST requests (the capture is GET-only).

### Checks
- `npx vitest run --maxWorkers=3`: 383 files and 4887 tests passed.
- `npm run typecheck`: passed.
- `npm run build`: passed.
- `npm run build:server`: passed.
- `node scripts/contrast-check.mjs`: all pairs pass.

### Not done or limits
- Not checked on real devices. Phone and Fold were checked as emulated widths only.
- The previews ran on ports 9396 and 9397, and both have been stopped. Ports 9310, 9320 and 9377 were not touched.
- Nothing was merged, deployed, restarted or pushed. The untracked BRIEF*.md files are not in the commit.
- Developer strings that come from the data, such as some OPS item names, were not changed in this pass.
- At 884px the inlay wraps as 6+3.

STATUS: DONE

## BRIEF21: the 개요 answers three questions; lighter to load

### What the owner sees now (개요)
The page reads top to bottom.

1. **One sentence, chosen by priority.**
   - When there are decisions: 정하실 일 N건만 보시면 돼요.
   - Otherwise: X에서 시간이 가장 많이 새고 있어요.
   - Otherwise: 정하실 일도, 막힌 곳도 없어요.
   - Under it, one line: 최근 24시간 / 지난번(N시간 전) 이후, 에이전트가 N건을 끝냈고, M건을 하고 있어요.
2. **The 자개 inlay (BRIEF20).** Every mode is one tile, one press away.
3. **The three answers.**
   - **에이전트가 한 일**
     - 배움 / 보완 / 검증 counts.
     - The finished runs, each tagged and linking to its report.
     - 지금 하는 중.
     - 그 사이 풀린 문제, with how long each problem lasted.
   - **시간이 새는 곳**
     - Ranked: 장애 first; then a run stopped mid-way; then standing alerts, longest-standing first; then accounts near their limit; then alerts that keep flapping.
     - Each row shows how long it has stood (N일째) and gives one way in: 원인 조사 맡기기 (opens the matching 추천 card), 보고서, 한도 보기 or 보기.
     - Only 4 rows are shown; the rest are folded.
   - **정하실 일**
     - At most 3, oldest first.
     - Each one is one press: 승인 or 보류. A merge, a deploy, or anything that starts a run goes through 확인하고 승인 (a confirm dialog).
     - 보류 is kept only in this browser. It sends nothing.
     - Locked requests (QUANT/해당 채팅) are one line saying they are not decided here.
4. **Folded, closed until opened.** These are each one ruled line:
   - 추천 다음 작업, with the BRIEF17 behaviour unchanged: 승인 필요 / 바로 진행, 근거, 진행·보류, 직접 입력;
   - 승인함 전체;
   - 계정 한도;
   - 기록과 업적;
   - 서버 상태.
5. **Removed from the 개요:**
   - the figure band;
   - 먼저 볼 것;
   - the nine mode rows (the inlay replaces them);
   - the 리서치 panel (it has its own tab).

### Developer strings
- Every alert line on the 개요 goes through `humanize()` in `src/ui/hub/briefing.ts`. It:
  - drops everything after ": ", which is where raw errors sit;
  - drops unit and slug names, paths, file names, dates and parentheses holding English;
  - maps known phrases, for example 유닛 실패 4 (전체 15) → 자동 작업 15개 중 4개 실패, 하트비트 → 마지막 신호, DOWN → 멈춤 and stale >24h → 자료가 오래됨 (24시간 넘음).
- If nothing human is left, the row says 확인이 필요한 알림. Raw text is never shown.
- The capture audit checks visible text inside the 개요 for `~/`, `/home/`, `.service`, `.json`, `{"`, snake_case and kebab-slugs.
  - Before: 5 hits per width (shorts-bot, quant-bot, neon-apex…).
  - After: 0 at every width, in both themes.
- Mode pages were not reworded in this pass.

### Layout, 360 to 1920
- **Split removed.** The `@container page (min-width: 980px)` two-column split, with its narrow text column and tall side panel, is gone.
- **Three answers by container width:**
  - 3 columns from 1080px;
  - 2 columns from 640–1079, where 정하실 일 spans the top as one row per request with 보류 and 승인 on the right;
  - 1 column below 640, where 정하실 일 comes first whenever it has anything.
- **Inlay by container width:** 9 across from 1080, 5+4 at 640–1079, 3×3 below 640 (no figures there).
- **Audited:** 390, 768, 980, 1100 and 1440, dark and light, 개요 and NEXUS. All 20 shots had 0 vertically stacked Korean text, 0 horizontal scroll and 0 console errors.
- **Limitation of the before shots.** They are of the BRIEF20 build (`a4913bb`), not live :9320 (BRIEF17). The brief said not to touch the live port, so I did not capture it. The stacking audit found 0 stacked text in the BRIEF20 build at 980, so the stacking the owner saw on live is not shown in my before shots. The after layout removes the cause anyway: no column goes below its text width.

### Lighter: measured, before vs after
Both runs used the same read-only preview and data, on a throttled link: 20/5 Mbps, RTT 40ms, CPU ×4, 390px, median of 5. Before is BRIEF20 served the way prod serves it (WIRE=prod-before); after is this branch (WIRE=brief21).

| | before | after |
|---|---|---|
| Cold load, bytes over the wire | 2607 kB | **1092 kB** (−58%) |
| Cold load, first 개요 on screen | 1729 ms | **968 ms** (−44%) |
| Cold load, DOMContentLoaded | 904 ms | **458 ms** |
| Refresh (warm), bytes | 184 kB | **56 kB** (−70%) |
| Refresh (warm), first 개요 | 457 ms | 443 ms |
| One status poll | 178 kB | **50 kB** (−72%), even though the after status also carries the preview's synthetic `game` |

How:
- `src/server/compress.ts`: brotli or gzip as the browser offers, for static text and for `/api/hub/status`. Static files are compressed once per (file, mtime, size) into a bounded 48 MB cache.
- Vite's content-hashed assets are served `immutable` for a year, so a refresh fetches none of them again.
- The hub socket uses permessage-deflate (`ws.ts`).
- HubPage and ResearchPage are lazy chunks, loaded when a mode tab opens instead of with the 개요.
- The warm first-개요 time barely moved: on refresh it is bound by JS parse and render, not by the network.
- Raw numbers: `shots-polish/brief21/perf-before.json` and `perf-after.json`.

### Where the data comes from: real, derived or missing
- **Real (read as is):**
  - finished, running and blocked runs (`/api/hub/ctl/runs`: title, status, end time, report);
  - approval requests and their lock (`/api/hub/ctl/state`);
  - engine availability;
  - weekly account limits;
  - each mode's alerts (`/api/hub/status`).
- **Derived, with no new collector:**
  - **배움/보완/검증.** From the run's own words: STATUS VALIDATED/PASS or a checking title → 검증; a looking-into title → 배움; else 보완. This is a heuristic on the title, not a field the agents write.
  - **"Since last time".** The previous visit is kept in this browser (`deck.hub.seen`). A refresh within 30 minutes keeps the same window. A first visit reads the last 24 hours, and the window is capped at 7 days.
  - **How long an alert has stood.** This is new on the server, in `hub-history.ts`. The history it already keeps now also exposes `open`: each open alert with the time it was first seen.
  - **Alerts that keep flapping.** An alert that clears within 10 minutes no longer counts as 해결. It is counted under `flaps` instead, kept for 7 days, and shown as a leak from 3 occurrences.
  - **Ranking, and the sentence on top.** Pure functions in `briefing.ts`.
- **Missing, and said so:**
  - An alert first seen before the history recorded it shows 시작 기록 없음.
  - With no run feed, 에이전트가 한 일 shows 작업 기록을 읽지 못했어요.
  - With no approval feed, 정하실 일 shows 승인 요청을 읽지 못했어요.
  - An empty tally shows 아직 없음.
- **Not live yet.** `open` and `flaps` exist only once this server code runs. Live :9320 is untouched, so until a deploy the real hub will show 시작 기록 없음 instead of N일째.
- **Synthetic, preview shots only.** The demo snapshot has no `game`. For the shots, `scripts/qa/brief9-preview.ts` (WIRE=brief21) makes up:
  - the start times of 7 open alerts (the alert texts are the snapshot's own);
  - 2 resolved items;
  - a NEXUS flap count of 7;
  - two limits (41%, 86%);
  - two extra finished runs.

  None of this ships.

### Safety
- 승인 calls the existing `decide` endpoint only. Weighty items go through a confirm dialog.
- 보류 is local to the browser.
- No new endpoint can start a run, trade, restart or deploy. The hub stays read-only and the bots stay PAPER ONLY.
- The capture blocks any non-GET hub request and recorded 0 such requests.
- Ports 9320, 9310 and 9377 were not touched. The previews ran on 9398 (before) and 9397 (after), and both are stopped.
- Nothing was merged, deployed, restarted or pushed.

### Files
- **New:**
  - `src/ui/hub/briefing.ts` and `briefing.test.ts`;
  - `src/ui/hub/modeFacts.ts`;
  - `src/server/compress.ts` and `compress.test.ts`;
  - `scripts/qa/brief21-capture.mjs` and `brief21-perf.mjs`.
- **Changed:**
  - `HubOverview.tsx`, rewritten;
  - `overview.css`, a new layout;
  - `lacquer.css`, a compact inlay and the raised 정하실 일;
  - `Recommend.tsx` (a `focus` prop);
  - `HubView.tsx` (lazy pages);
  - `hub-history.ts` and `hub-types.ts` (`open`, `flaps`);
  - `http.ts` and `ws.ts` (compression, immutable caching);
  - tests.
- **Shots, in `shots-polish/brief21/`:**
  - `before/dark/` (390, 768, 980, 1100, 1440);
  - `after/{dark,light}/` (개요 and NEXUS at the same widths, plus `capture.json`);
  - `compare-w980.png` and `compare-w390.png`, before on the left;
  - `DIRECTION.md`, the frontend-design plan, its wireframes and the second-pass review.

### Checks
- `npx vitest run --maxWorkers=3`: 385 files, 4906 tests passed.
- `npm run typecheck`, `npm run build`, `npm run build:server` and `node scripts/contrast-check.mjs`: all pass.

---

# 트레이딩 × 연구소 합치기 (feat/trading-lab-merge)

## 요약

트레이딩 탭이 이제 한 흐름으로 읽힙니다. **가설 게이트**(어디서 막혔나), **페이퍼 북**(지금 얼마나 벌고 잃나), **좋은자리 후보**(지금 유효한 자리) 순서이고, 그 아래로 기존 트레이딩룸·페이퍼 엔진·원장 섹션이 이어지며 맨 끝에 **연구 증빙 · 원장과 검증**이 붙습니다. 연구소 탭 머리에는 「요약은 트레이딩」 링크 하나만 추가했습니다. 머지, 푸시, 배포, 재시작은 하지 않았습니다.

- **중복 제거.** 연구 증빙 블록에서 북 그리드, 열린 모의 포지션, 최근 청산을 뺐습니다. 북은 위 페이퍼 북 보드 한 곳에만 있습니다. 트레이딩 엔진 섹션의 북 카드 격자도 같은 이유로 지웠습니다.
- **문구.** 화면에 포트, 서비스·유닛 이름, 절대 경로, 원시 오류 JSON이 남지 않게 했습니다. 오류는 `saidError()`가 「응답 없음」·「시간 초과」나 사람이 읽을 수 있는 한국어 이유로 바꿉니다. 테스트가 포트(8771/8783/8792/8793/8830/9320), `/api/`, `.service`, `.json(l)`, `cblabx-`가 없는지 확인합니다.
- **주장을 올리지 않음.** 「검증됨」은 어디에도 없습니다. 배지는 PAPER, 레거시, 후보 · 섀도우, 프록시 · 판정 제외뿐입니다. 막힌 단계는 「지금 통과」가 아니라 「멈춘 곳 통과 · 0/12 기준 미달」로 씁니다. 첫 샷에서 「지금 **통과**」가 통과한 것처럼 읽혀서 고쳤습니다.
- **제어 없음.** 버튼, 백테스트 요청, 접기 모두 없습니다. 트레이딩룸의 "컨트롤 0개" 불변식(`TradingRoom.test.tsx`이 `details`/`summary`까지 금지)을 지키려고 처음 설계한 접기는 정적 섹션과 압축 목록으로 바꿨습니다(DESIGN_TRADINGLAB.md 4절 5번).

## 실제 데이터와 파생 값

샷은 실데이터입니다. 프리뷰가 트레이딩 모드를 운영 수집기 `collectTrading`(운영 읽기 전용 deps: 로컬 봇 GET과 파일 읽기)로 채웠고, 다른 탭은 고정 데모 스냅샷입니다.

**그대로 읽어 보여주는 값 (실제)**
- 가설 4종(H1, H1b, H2, H3)의 사전등록 상태: `PREREG.md`의 `STATUS:` 줄.
- 백테스트 변형 수, 기본 변형의 n, 평균 R, 95% 구간, 생성 시각: `backtest/metrics.json`(H2는 `sim/metrics.json`도).
- H3 유동성 대리 실행: `backtest_liqproxy/metrics.json`. 프록시 행으로만 보이고 PASS 계산에서 빠집니다.
- H1 섀도우 상태, 열린 수, 진입 수: `paper_shadow/last_scan.json`.
- 페이퍼 북별 자산, 체결, 승률 원자료, 평균 R, 최대 낙폭, 자산 곡선: 페이퍼 엔진.
- 원장 인증 진행(예: 14/100): 원장 통계.
- 좋은자리 행: `lab_entry_zones.jsonl`. 비었을 때만 피드 사본을 읽고 화면에 「보조 사본에서 읽음」을 붙입니다.

**허브가 계산한 값 (파생)**
- **PASS 수.** ALL 구간 n ≥ 30이고 평균 R 95% 하한 > 0인 변형만 셉니다. 사전등록이 초안(stub)이면 옆에 실행 결과가 있어도 게이트 결과로 쓰지 않습니다. 지금 값은 통과 0, 변형 30개입니다.
- **게이트 단계 5개**(사전등록 → 백테스트 → 통과 → 섀도우 → 페이퍼 북)와 그 상태. 위 파일들에서 규칙으로 만듭니다.
- **가설과 북 연결.** `hyp_<폴더>` 이름일 때만 1:1로 잇습니다. `kpb_`, `fcv_`, `zoo3_`는 레거시라 잇지 않습니다. 지금은 가설 북 0개, 레거시 11개입니다.
- **수익률 %.** (자산 − 시작 자금) / 시작 자금. 북 정렬도 이 값 기준입니다.
- **승률 %.** 승 / 체결.
- **최대 낙폭 막대 길이.** 가장 큰 낙폭(지금 3.20%)을 100%로 잡은 상대 길이입니다. 숫자 자체는 엔진 값입니다.
- **좋은자리 필터.** `valid_until_kst`가 지난 행은 숨기고, 같은 `id`는 가장 최근 것 하나로 합치고, `mode`가 paper가 아니거나 깨진 행은 버립니다. 그 수(만료 N 숨김, 중복 N 합침)를 머리말에 씁니다.
- **유효 수와 가장 빠른 만료.** 목록은 최근 40곳까지만 싣지만 「지금 유효 N곳」과 「가장 빠른 만료」는 잘리기 전 전체로 계산합니다. 첫 샷에서 40(상한)을 유효 수로 잘못 보여서 고쳤고, 실제로는 50곳이었습니다.
- **남은 시간.** 만료 시각에서 지금을 뺍니다. 1시간 미만이면 호박색입니다.
- **가격 눈금자(ruler).** 손절, 진입 구간, 목표 1·2를 한 세로축에 놓은 위치 그림입니다. 가격 목록은 높은 가격부터 씁니다.

## 산출물

- `shots-tradinglab/dark/`, 모두 다크이고 페이지 전체(`-fold`는 첫 화면)입니다.
  - `trading-w1440.png`, `trading-w980.png`, `trading-w390.png`;
  - `lab-w1440.png`, 연구소 레일과 「요약은 트레이딩」 링크;
  - `capture-*.json`, 페이지 오류 0, 가로 스크롤 없음, `/api/hub/`로 간 GET 외 요청 0.
- `DESIGN_TRADINGLAB.md`: frontend-design 방향, 와이어프레임, 자체 검토, 접기를 뺀 이유.
- `scripts/qa/tradinglab-preview.ts`: 9380–9399 전용 읽기 전용 프리뷰. GET 아닌 요청은 모두 405입니다. 샷 뒤에 종료했고 9393은 닫혀 있습니다.
- 새 테스트: `src/server/hub/labDesk.test.ts`(11건), `src/ui/hub/TradingLab.test.tsx`(7건).

## 남은 점

- 390px에서 소스 줄 「라이브 전환 체크 8/39 · 참고용」이 좁게 접힙니다. 캡처 감사에서 STACKED 1건으로 잡혔습니다. 이 브랜치가 건드리지 않은 기존 소스 스트립 요소입니다.
- 폰에서는 좋은자리 카드 9장이 길게 이어집니다(장당 약 330px). 폰에서 카드 수를 줄이는 것은 후속으로 남깁니다.
- 가설 전용 `hyp_` 북이 아직 없어서 「후보 · 섀도우」 북 배지는 테스트에서만 보입니다.

## 검사

- `npx vitest run --maxWorkers=3`: 387 files, 4924 tests passed.
- `npm run typecheck`, `npm run build`, `npm run build:server`, `node scripts/contrast-check.mjs`: 모두 통과.

STATUS: DONE

---

# 모바일 두 곳 (feat/trading-lab-merge, 배포 직전)

- **390 소스 노트 세로 쌓임 → 0.** 원인: 폰 공통 규칙이 소스 패널 폭을 `left/right`로만 정합니다. `<details>`가 닫혀 있으면 내용 상자가 content-visibility로 격리되어, 패널 폭이 페이지가 아니라 68px짜리 알약 기준으로 잡혀 44px까지 줄었습니다. 그래서 「라이브 전환 체크 8/39 · 참고용」이 한 글자씩 쌓였습니다. 고친 방법: `trading.css`, `.hub-page[data-mode="trading"]` 범위, ≤720에서 `width: calc(100vw - 32px)`. 그러면 패널이 열려 있든 닫혀 있든 358px이고, 노트는 `keep-all`로 줄바꿈합니다. 공통 `styles.css`는 건드리지 않았습니다.
- **폰 좋은자리 카드 압축.** ≤720(`useIsPhone`)에서 카드가 심볼, 롱/숏, 「후보 · 섀도우」, 진입 구간, 남은 시간·만료 시각을 바로 보여줍니다. 눈금자, 손절·목표 가격, 무효 조건, rationale(펼치면 전문), 출처는 닫힌 접기 「손절·목표 · 무효 조건 · 근거」 안에 있습니다. 카드 높이는 약 330px에서 156px로 줄었습니다. 980 이상은 마크업과 레이아웃이 전과 같고 접기도 없습니다.
- **불변식.** 이 접기가 트레이딩 페이지의 유일한 컨트롤입니다. 버튼, 링크, 폼, 요청은 없습니다. 새 테스트가 폰 모드에서 이것을 확인합니다(`details`는 `tl-zone-more`만 허용). 데스크톱의 "컨트롤 0개" 테스트는 그대로입니다. DESIGN_TRADINGLAB.md 4절 5번에 예외로 적었습니다.
- **샷.** `shots-tradinglab/dark/final-trading-w390.png`, `final-trading-w980.png`(+`-fold`), `final-zone-w390-open.png`(펼친 카드). 감사 결과 `capture-final.json`: 390·980 모두 STACKED 0, 가로 스크롤 없음, 페이지 오류 0, GET 외 요청 0. 프리뷰는 9393에서 띄웠고 종료했습니다. 9320은 건드리지 않았고, 머지와 push도 하지 않았습니다.
- **검사.** `vitest` 387 files, 4925 tests 통과. `typecheck`, `build`, `build:server`, `contrast-check` 통과.

STATUS: DONE

## BRIEF22: 한도 at a glance; OPS 멈춤 is not 장애; real names, no placeholders

### Top-bar chip and 한도 popover
The chip and the popover now follow one rule and use the same words.

- **The chip** shows the best usable seat (남음 C 98%) and then the blocked seats by reason: 소진 N, 쿨다운 N, 로그인 N. Only non-zero reasons appear. A phone shows a single 못 씀 N.
  - The chip words use their own classes (`out-spent`, `out-cooldown`, `out-login`, `out-out`). The old bare `login` class collided with the global `.login` page style and drew a large odd pill.
  - When two seats tie, the fresher reading wins.
- **The popover** opens with one sentence: 8곳 중 5곳을 쓸 수 있어요. If some seats have no reading, it adds · N곳은 남은 양 모름. Such a seat is not counted as blocked, but the sentence doesn't overstate it either.
  - Usable seats come first. Each row appears once: name, a bar, 남음 % and 리셋까지. The value is the tightest window (Claude: the weekly; GPT: its 5h).
  - A row gets a note only when another window is spent or ≤20% (e.g. Fable 소진, 5h 15% 남음 · 2시간 후 리셋), or when the number is old (3시간 전에 읽은 값). No number appears twice.
  - Blocked seats sit in a separate tray, 못 쓰는 곳 N, ordered 소진, then 쿨다운, then 로그인.
    - 소진 shows a red word, a red empty track and when it comes back (1일 19시간 후).
    - 로그인 필요 shows no bar and no number, only the amber words and a 로그인 button.
    - The two can't be mistaken for each other.
  - Every window and the exact KST times stay one press away, under 주간·Fable·5h 자세히 (the existing sheet).
- **Layout:** the popover is `min(420px, 100vw − 16px)` wide, and names no longer truncate at 980.
  - At ≤380 px the small bar is dropped, because the % next to it says the same. Without this, "Claude" truncated to "Cla…" at 360.
  - There is no horizontal scroll and no vertically stacked text from 360 to 1920 px, in dark or light. The geometry checks are in `inspection.json`.
- **Real data only.** `USAGE_FIXTURE=brief22` exists only in the isolated QA server (port 9381) for the shots. The app reads the live usage snapshot.

### OPS 멈춤 (a mode the owner paused on purpose)
- **Signal used: systemd, not a file list.**
  - `systemctl --user show` now also reads `UnitFileState`.
  - A server printer is paused (`off`) when it is `inactive` with `Result=success` (or none) and its unit file is `disabled` or `masked`.
  - A clean stop of an enabled unit, or a MacBook printer whose reachable launchd probe shows no process, counts as stopped (`clean`). It is not a failure, but it is also not a pause on its own.
- **OPS reads 멈춤 only when all of these hold:**
  - every printer is down;
  - each one is `off` or `clean` (or is remote and can't be checked);
  - at least one unit was deliberately turned off.
- **Live state today:**

  | Printer | State |
  |---|---|
  | main | `disabled` / inactive / success |
  | sub1 | clean stop |
  | sub2 | `masked` |
  | sub3 | `disabled`, on the MacBook |

  - The 8765 status API agrees: `enabled: disabled`, `service is not running`.
  - Because systemd gives a reliable signal, no owner-paused file was added.
- **What a paused mode does:**
  - State `idle`, label 멈춤, `paused: { since, signal }`.
  - Headline: 프린터 N대 모두 멈춤 · 실패 아님 (…유닛 꺼 둠…).
  - Decision: 조치 없음.
  - Alerts are info only.
  - It counts in no 장애 or 주의 total, adds nothing to the health score (`history.ts` filters out paused modes), and is not a 새는 곳 or a flap.
  - Its old open alerts are dropped, neither carried over nor counted as 해결.
  - The 개요 adds one quiet line: OPS는 일부러 멈춰 둔 상태라 새는 곳으로 세지 않았어요 · N시간 전부터.
- **What still counts as a failure:**
  - a failed unit;
  - an enabled unit that stopped while the others run;
  - a launchd process that runs but stays silent.
  - One printer turned off while the rest print shows that printer as 멈춤 (info) and leaves the mode's state to the others.

### Real names instead of placeholders
- **기타 → real names.** An unknown mode now has no label (and no badge) instead of 기타. A run's mode is read from its `mode` field, or from a hub mode id that appears as a word in its name or title.
- **이름 없는 작업 → a slug name.** An unnamed run now shows its slug as words (`sprinkler-independent-activation-20261104` becomes sprinkler independent activation).
- **해당 항목 / 작업 하나 → the actual name in 「」**, e.g. 「v9pp-ex」 실패 or 「vf alba theater」.
- **알림 하나 → the alert in plain words.**
- **The quant "기타 N" red alert** now names the tiles: 붉은 타일 N — 디스크 · ….
- **Category names left unchanged.** Legitimate category names outside the 개요 stay as they are: the token-family legend and the ShortsFactory 기타 platform.
- **Tests:** they assert that none of 기타, 이름 없는 작업, 해당 항목, 작업 하나 or 알림 하나 appears on the 개요.

### Verification
- `npx vitest run --maxWorkers=3`: 385 files, 4919 tests passed.
  - New: OPS 멈춤 (5 cases), the history pause, the briefing pause and real names, the 개요 paused note, and `outSummary`/`limitRows`.
- `npm run typecheck`, `npm run build`, `npm run build:server` and `node scripts/contrast-check.mjs`: all pass.
- **Shots:**
  - Before: `shots-polish/brief22/before/{dark,light}/w{390,980}-{bar,chip,open,pop}.png`.
  - After: `shots-polish/brief22/after/{dark,light}/w{360,390,980,1920}-{bar,chip,open,pop}.png`, plus `after/inspection.json`. All 8 views pass geometry.
  - The only console errors are 404s for `/api/hub/ctl/*`, which the QA demo server doesn't serve.
  - Owner limits: `shots-polish/brief22/owner-limits.png`.
- QA ran only on port 9381 (Chrome DevTools on 9344). Both are stopped. Nothing was deployed, pushed or restarted.

STATUS: DONE

## BRIEF23: 개요 = 운영 고리 (에이전트 작전 지도)

### What changed
- **The BRIEF20/21 inlay strip is replaced by one map, the 운영 고리** (`OpsMap.tsx`, derivation in `opsmap.ts`, styles in `opsmap.css`).
  - It is a lacquer tray in both themes.
  - Five stations sit on a carved ring, clockwise: 계획 (참모장), 배분 (PM), 실행 (워커), 검증 (채점자) and 학습 (되먹임). The ring closes back from 학습 to 계획.
  - Each hand-off between stations is labelled with its count. It is inlaid nacre only when its count is above 0; otherwise the groove stays dotted and the label reads 없음.
  - The pass dial sits in the middle.
  - The field bots sit on the left (above the ring below 1020px). Bots raising a live 주의 tick amber into a bus that enters the ring at 학습.
  - The 작업 일지 runs under the map.
- **Honest roles.** A role with no data behind it is drawn as an empty, dashed plaque and says 「…아직 연결 안 됨」.
  - With the org loop linked (addendum), 참모장, PM and 채점자 fill from it.
  - Today's plan is written by rules (`engine: script`), and the 참모장 plaque says so: 「규칙으로 쓴 계획, 모델 참모장은 아직 연결 안 됨」.
  - If the org files are missing or unreadable, those three roles say 연결 안 됨 and the map runs on the hub's feeds alone.
- **Org state, read-only.** New `GET /api/hub/org` (`src/server/hub/org.ts`, types in `src/shared/org-types.ts`). It sits inside the authenticated `/api/` block.
  - It reads `~/msg-org`: `state.json`, today's `plan/<date>.json`, `queue/{ready,running,done,waiting_quota}`, `memory/grades.jsonl` and the 교훈 section of `memory/MEMORY.md`.
  - Every read is size-capped and tolerates a torn line. A missing or broken file becomes null.
  - Paths, pids and file words are rewritten into plain Korean on the server (e.g. a path ending in `REPORT.md` becomes 보고서, a `/mnt/…` path becomes 다른 디스크, `STATUS 줄` becomes 끝줄).
  - The UI polls it every 30 s. Nothing is written.
- **Org-job titles.** An org job's run is titled with its job id (its brief is headed by the id). The 개요 now titles it with the job's goal, so 한 일 and the log show words, not a slug.
- **The three answers stay below the map, unchanged** (한 일, 시간이 새는 곳, 정하실 일).
  - 새는 곳 still leaves out exhausted limits and intentionally paused modes, using main's `leaksOf`.
  - 정하실 일 additionally lists 참모장's `owner_cards` as quiet drafts, up to 3 in total, labelled 「참모장이 올린 초안, 승인함에는 아직 없음」. Drafts have no buttons.
- **Motion.** One orchestrated moment: lit hand-offs inlay in loop order on mount. A worker bead breathes only while a worker is really running. Both are gated by `prefers-reduced-motion: no-preference`. With no activity, nothing moves.
- **Layout by width.**
  - Phones (<600px container): the ring becomes a spine of station, hand-off, station, ending with 다음 계획 back to the top. A small conic dial sits on top. Bots are in 2 columns with full names.
  - 600–1019px: the ring, with the field above it.
  - ≥1020px: the field column on the left, the ring, and a 2-column log.
- **No trading controls.** Bot plaques only open the mode (PAPER bots say 모의). No developer strings were added.

### What each element reads (all real, nothing estimated)
| Element | Source |
|---|---|
| 계획 figure and line | org `plan/<today>.json`: item count, first sentence of `summary`, `engine` (when linked). Otherwise the hub's `recommend()` go-lane cards, labelled as rules |
| 배분 | org `state.json` `budgets.jobs_started_today / max_jobs_per_day` and the queue folder counts. Otherwise usable engines and the engine picker |
| 실행 | hub runs feed: `alive` runs, engine family Claude/GPT, `/max_concurrent` from the org |
| 검증 dial | org `grades.jsonl`: today (KST), each job's latest verdict, pass ÷ (pass + fail); `blocked_ok`/`needs_owner` held out and shown as 대기. Otherwise the share of finished reports whose last line is DONE, with quota stops left out |
| 검증 second line | the workers' own last lines in the window (작업 끝줄로는 N건 중 M건 완료) |
| 학습 | lessons in today's grades + resolved alerts in `hub-history` + 배움 runs. Second line: 교훈 count in `MEMORY.md` handed to the next plan |
| Hand-offs | 맡김 = org jobs queued today (otherwise MSG-launched runs) · 시작 = runs started in the window · 채점/보고서 = graded jobs today / finished runs · 교훈 = the 학습 inputs · 다음 계획 = go-lane cards + MEMORY 교훈 |
| 작업 일지 | run start/end, approvals pending/decided, alerts opened/resolved (`hub-history`), 참모장 plan written, PM 배정 (`queued_at`), 채점자 verdicts with score and lesson count. Newest first, nothing from the future |
| Field | `HubStatus.modes`: state, live non-paused 주의, one short KPI |

### Shots (`shots-opsmap/brief23/{dark,light}/home-w{360,390,980,1440,1920}{,-fold}.png`, `capture.json`)
- **Isolated preview on 127.0.0.1:9393** (`WIRE=brief23 CTL=1 scripts/qa/brief9-preview.ts`). It refuses 9320 and is stopped after the shots.
- **Data provenance:**
  - Runs are the real `~/jobs` scan.
  - Alert history is the real `hub-history.json`.
  - Org state is the real `~/msg-org`. At capture time that was 1 plan item, 1 done job, and grades fail 20 → pass 90, so today reads 1/1.
  - Approvals are the real queue, which is empty (`~/.msg/approvals` does not exist), so 정하실 일 shows only the two 참모장 drafts.
  - Bot states come from the frozen demo snapshot.
- **Audit:** no horizontal scroll and no stacked overlaps at any width or theme.
  - The one dev-string hit, 「v9pp-ex」 실패, is BRIEF22's 새는 곳 naming of a real job, which I did not change.

### Checks
- `npx vitest run --maxWorkers=3`: 389 files, 4953 tests passed.
  - New: `opsmap.test.ts` (10 tests): 연결 안 됨 labels, no activity means nothing lit, unread vs zero, quota stops out of the grade, window, log order, paused modes out, org latest-verdict grading, held verdicts, org retitling.
  - New: `org.test.ts` (4 tests): no state means not linked, a torn file, a full read, cleaning paths and pids.
- `npm run typecheck`, `npm run build`, `npm run build:server` and `node scripts/contrast-check.mjs`: all pass.
- **Load budget.** A/B on the same preview (`brief21-perf.mjs`, 4× CPU, slow network, 5 runs, median):
  - First 개요: 1173 → 1200 ms cold and 1150 → 1151 ms warm.
  - DCL: 813 → 820 ms.
  - Bundle: +~5 KB gzip (HubView 24.1 → 27.8 KB, main CSS 15.6 → 16.9 KB), and one extra small request (`/api/hub/org`).
- Nothing was deployed, merged, pushed or restarted. Port 9320 was not touched. I did not edit NEXUS files, `hub-types.ts` or `HubPage.tsx`.

STATUS: DONE

## BRIEF24 — 개요 운영 고리 한 단계 업그레이드

The owner said BRIEF23 felt 「조금 모자란데」. This pass makes the ring the hero, turns the roster into a live field, folds the repeated log lines, and gives the three answers one big figure each. It still uses real records only.

### What changed
- **The ring.** It is bigger (1200×750 stage, up to 1160 px wide). Each station is a round medallion with a nacre rim. The words sit outside the ring, so no text is boxed in. Roles with no data get a dashed rim and say 「아직 연결 안 됨」.
- **Hand-offs as beads.** Each arc carries one white bead per real hand-off in the window, capped at 6. The count is on the arc chip. Arcs with nothing in them stay dark and read 없음.
- **Motion only on real activity.** Only the 배분 → 실행 arc gets a running dash, and only while a worker is alive. When a worker is alive the 실행 medallion breathes and gets a 지금 chip. 배분 gets it when work is queued or running, and 검증 when a verdict landed in the last 30 minutes. Under `prefers-reduced-motion: reduce` nothing moves (the dash shows still and faint).
- **현장 (field).** The rows are ordered by what needs a look. Each row shows what that place is doing now: the worker's task, the top alert in plain words (plus 외 N건), or 일부러 멈춰 둠. Places that are calm or paused on purpose fold into a 조용한 곳 pill row. The header counts 주의, 정상 and 작업 중.
- **지금 고리 위의 일.** Up to 4 cards for today's live work and org jobs. Each card has a 배분 / 실행 / 검증 track that shows where the work is, plus the verdict.
- **작업 일지.** Entries are grouped per subject, so the four 「BRIEF17 …」 runs read as one row with a step trail (앞서 N건 · 시작×2 · 통과×3 …). Repeated alerts group even when their numbers differ. Rows that are bad, warn or a verdict stand out. The log shows 6 groups, with the rest under 이전 기록 N건.
- **Three answers.** Each is a raised panel. A Hahmlet heading sits next to one large figure: 한 일 N건, 새는 곳 N곳 (amber, or cinnabar when a row is bad), and 정하실 일 N건 or 없음. Identical 한 일 rows fold into ×n. Zero tallies are hidden. The first leak row is emphasised.
- **Type.** Nothing renders below 12 px. Station verbs are 23 px, bot names 16 px, and log rows 14 px.

### Honesty
- Beads, counts and 지금 chips come from `/api/hub/org` and hub history only. Nothing animates without a live worker, a queue entry or a fresh verdict. Exhausted usage limits and intentional pauses stay out of bottlenecks, the headline and 새는 곳 (unchanged from BRIEF22/23).
- Read-only, PAPER ONLY. No new endpoints and no new writes.

### Shots (`shots-opsmap/brief24/`)
- `dark/` and `light/`: `home-w{360,390,980,1440,1920}.png` and `-fold.png`. `before/` holds the BRIEF23 state.
- Audit: no page errors, no horizontal scroll and no stacked text at any width. The one dev-string hit is 「v9pp-ex」 실패. That is the QUANT strategy name in a 새는 곳 row, and it already appeared in BRIEF23.

### Checks
- `npx vitest run --maxWorkers=3`: 389 files, 4956 tests passed. New tests in `opsmap.test.ts` cover `groupLog` folding (subject trails and digit-insensitive alert grouping) and live/moving derivation.
- `npx tsc --noEmit -p .`, `npm run build`, `npm run build:server` and `node scripts/contrast-check.mjs`: all pass.
- **Load** (`brief21-perf.mjs`, 4× CPU, slow network, 5 runs, median):
  - First 개요 is 1243–1265 ms cold, against 1200 ms at BRIEF23. Warm is 1196–1240 ms.
  - This is roughly 50 ms slower. It is near run-to-run noise, but I did not A/B it on the same build.
  - Transfer is unchanged at 2279 kB over 44 requests (no new request).
  - Bundle: HubView JS 27.8 → 31.4 KB gzip, main CSS 16.9 → 18.4 KB gzip.
- Nothing was deployed, merged, pushed or restarted. Port 9320 was not touched. NEXUS files were not edited.

STATUS: DONE

## 수정 v2

트레이딩 룸 안에 연구소 화면이 들어갈 때만 연구소의 상단 바(브랜드·탭·모의 전용 배지)와 페이지 제목이 숨고, 숨긴 탭이 가리키던 9개 화면은 모두 트레이딩 보기 줄의 탭으로 옮겼습니다. 요약의 원장 두 구역은 제목 하나짜리 한 구역으로 합쳤고, 폰에서는 보기 줄이 줄바꿈합니다. 머지·푸시·배포·재시작은 하지 않았고, 연구소 서비스와 게이트웨이 코드는 읽기 전용 GET으로 HTML만 받아 보았습니다.

### 실제 연구소 HTML에서 찾은 선택자 (읽기 전용 GET, 2026-11-08, 비밀값 없음)

`/lab/`, `/lab/chart`, `/lab/oi`, `/lab/ledger`, `/lab/live`, `/lab/coach` 여섯 페이지 모두 같은 틀이었습니다. `tests/fixtures/lab-html/*.html`에 그대로 저장했습니다.

| 요소 | 실제 선택자 | 내용 |
| --- | --- | --- |
| 상단 바 | `.top > .bar` | 아래 셋을 담는 줄 |
| 브랜드 | `.top > .bar > a.brand[href="/lab"]` | 「연구소 크바연」 |
| 탭 줄 | `.top > .bar > nav.tabs[aria-label="화면"]` | 홈 `/lab` · 차트 `/lab/chart` · 타점 `/lab/entry` · 인증 원장 `/lab/ledger` · 모의 거래 `/lab/live` · 검증 `/lab/verify` · OI 스캔 `/lab/oi` · 포지션 코치 `/lab/coach` · 내 포지션 `/lab/positions`; 현재 탭은 `a.on[aria-current=page]` |
| 배지 | `.top > .bar > .bar-end > .chip.paper` | 「모의 전용」 |
| 상태 띠 | `.top > .tape#tape[aria-label="현재 상태 요약"]` | 중복이 아니라서 남김 |
| 페이지 제목 | `.page > .head > h1` | 홈 「연구소」, 차트 「차트」, OI 「OI 패턴 스캐너」, 원장 「인증 원장」, 모의 「모의 거래」, 코치 「포지션 코치」 |
| 문서 제목 | `<title>` | 「포지션 코치 \| 크바연」 꼴 |
| 코치 경로 | `/lab/coach` | 실제 경로 확인 |

### 1) 임베드에서만 숨김 (`src/ui/hub/lab/labSkin.ts`)

- 전에는 `.top .brand`와 `.bar-end`만 숨기고 `nav.tabs`는 허브 모양으로 다시 꾸몄습니다. 이제 `html:root .top .bar{display:none}`으로 브랜드·탭·배지가 든 줄 전체를 숨기고, `.head h1`은 화면에서만 치웁니다(스크린 리더용 1px 클립). DOM에서 지우지는 않아 연구소의 `chrome.js`가 찾는 요소는 그대로 있습니다. `.tape`는 남깁니다.
- 이 스타일은 `LabEmbed`의 iframe `onLoad`에서 `skinLab()`이 넣는 `<style id="msg-hub-skin">` 하나뿐입니다. 직접 연 `/lab`(:8792)이나 「새 창에서 열기」(릴레이 `/lab/...`)에는 들어가지 않습니다. 릴레이의 `neutralizeLabLinks`는 localhost 링크만 바꾸고 탭 링크는 건드리지 않는 것도 테스트로 확인했습니다.
- 숨긴 탭의 9개 화면은 `TRADING_LAB_TABS`(`src/ui/hub/tradingViews.ts`)에 모두 올렸습니다. 매핑: 요약 `#` | 연구소: 홈 `#lab=home` → `/lab`, 차트 `#lab=chart`, OI 스캔 `#lab=oi`, 장부 `#lab=ledger`, 페이퍼 `#lab=live`, 타점 `#lab=entry`, 검증 `#lab=verify`, **포지션 코치 `#lab=coach` → `/lab/coach`**, 내 포지션 `#lab=positions`. 테스트가 실제 HTML의 `nav.tabs` 링크 집합과 탭 집합이 서로 같음을 확인합니다(빠진 화면도, 연구소에 없는 탭도 없음).

### 2) 요약의 원장 한 구역 (`src/ui/hub/HubPage.tsx`)

- 구역 하나 `[data-testid=hub-ledger]`, `id=hub-lab`(출처 카드의 「연구 증빙으로 ↓」 링크 유지), 제목 하나 「원장 · 연구 증빙」, 오른쪽에 PAPER ONLY · LIVE OFF 배지 하나.
- 첫 부분 `LedgerPart`(`TradingHome.tsx`에서 분리, `data-source=paper-engine`): 제목 줄 「원장 — 출처 · 페이퍼 엔진(트레이딩-ver2) 원장 서비스」, 기존 검증·엔진 준비·오류·지연 한도, 북별 통계 표, 최근 기록 표 그대로.
- 둘째 부분 `LabPanel part`(`data-source=lab-summary`): 「연구 증빙 · 검증 — 출처 · 연구소 요약 서비스」, 기준 시각, 엔진 상태, 인증 진행, 원장 무결성, 추가 보고 항목, 면책 문구 그대로. 자체 `<section>`·`h2`·배지는 만들지 않습니다.
- 트레이딩 보드(`TradingHome`)에서는 원장 구역을 뺐습니다. 포트·경로·유닛 이름 금지 검사는 그대로 통과합니다.

### 3) 폰 390 보기 줄 (`src/ui/hub/trading.css`)

`.tr-tabs`를 `flex-wrap: wrap; overflow: visible`로 바꿨습니다. 390에서 세 줄로 접히고 탭 10개가 모두 화면 안에 있습니다(캡처 감사 `tabsRows: 3, tabsOverflow: false, tabsAllInView: true`). 1440에서는 한 줄입니다.

### 테스트

- 새 파일 `src/ui/hub/lab/labSkin.fixtures.test.ts`(16건): 실제 HTML 여섯 장에서 위 선택자 존재, 탭 집합 일치(코치 포함), 스킨 CSS의 `.top .bar{display:none}`과 `.head h1` 클립, 단독 `/lab`은 릴레이를 거쳐도 탭·브랜드·제목·링크가 그대로이고 스킨 id가 없음.
- `TradingRoom.test.tsx`: 탭 10개 순서와 href, `#lab=coach` 딥링크, 원장 구역 제목 1개·h2 0개·두 부분의 출처 라벨·배지 1개, 「원장」 단독 제목과 「연구 증빙 · 원장과 검증」 제목 없음. `TradingHome.test.tsx`는 `LedgerPart` 단독 렌더로 바꿨습니다. `labEmbed.test.ts`의 `/lab` 401 테스트는 손대지 않고 함께 돌렸습니다.
- 대상 테스트 9파일 120건 통과. `tsc --noEmit`, `npm run build`, `npm run build:server` 통과.
- 전체 `vitest run --maxWorkers=3` 1회: 398 파일 5,140건 전부 통과(91.4초, 10분 한도 안). 이번 실행에서는 알려진 간헐 실패 `controls.test.tsx`도 통과했습니다. 다만 1회뿐이라 부하가 높을 때의 간헐 실패가 사라졌다고는 말할 수 없습니다.

### 스크린샷 (`shots/`, 격리 프리뷰 9387/9388, 종료함)

`trading-summary`, `trading-summary-ledger`(원장 구역으로 스크롤), `trading-lab-oi`, `trading-lab-coach`, `standalone-lab-coach`(프레임 밖: 스킨 없음, 바 보임, 탭 9개, 제목 보임) × desktop-1440 · mobile-390. 프리뷰의 대체 게이트웨이(`tradinglab-merge-preview.ts`)는 실제 HTML과 같은 클래스 구조로 바꿨습니다. 프리뷰의 트레이딩 픽스처에는 페이퍼 엔진 블록이 없어 샷의 원장 구역에는 연구소 부분만 보입니다. 두 부분이 함께 있는 경우는 테스트로 확인했습니다.

### 산출물

- 커밋: `feat/trading-lab-merge`에 새 커밋 1개(amend 없음), 제목 「feat(hub): 연구소 chrome hidden in the Trading frame only; every gateway view a tab; one 원장 section」.
- `patches-v2/`: `git format-patch 7bc419e..HEAD`.

STATUS: DONE

# 좋은자리 후보 fail-closed (feat/rec-failclosed)

## v2

v1(커밋 2c8f3db)의 `validateEvidence`는 메타데이터 필드가 모두 있으면 기록을 통과시켰습니다. 그래서 지는/실패한 전략도 필드만 완전하면 추천될 수 있었습니다. v2는 기록 자체의 **판정**과 **판정 기준·측정값**을 요구하고, 기준을 MSG가 다시 평가합니다. MSG가 정하는 임계값은 없습니다. 머지·푸시·배포·재시작 없음, 리서치 없음, 운영 근거 파일 없음, UI 재설계 없음.

### 추가된 술어 (순서대로, 첫 실패가 사유) — `src/server/hub/strategyEvidence.ts`

기존 v1 술어(strategyId · version · 정확한 configHash · universe · costModel · OOS 평가 구간 · 독립성 · sampleSize 양의 정수 · result.at/validUntil · 만료 · accountingValid===true · provenance)는 그대로이고, 다음이 끼어들거나 뒤에 붙습니다.

1. **`trainWindow` 필수** (독립성 검사 직후): `isObj(trainWindow) && toIso(from) && toIso(to) && from < to`, 아니면 `missing-train-window`.
2. **구간 분리**: `train.from < eval.to && eval.from < train.to` 이면 `eval-overlaps-train`. 끝점이 맞닿는 경우(`train.to === eval.from`)는 허용.
3. **`sampleSize`만으로는 통과 불가**: 양의 정수 검사는 그대로지만, 아래 4~6이 필수라 표본 수 하나로 추천되는 경로가 없습니다. 테스트: sampleSize 100,000이어도 정책 없음/결과 없음/판정 rejected 각각 거부.
4. **`decision` 필수** (provenance 직후): `status ∈ {accepted, rejected, pending}` 이고 **정확히 `accepted`**, `decidedBy`(문자열) · `decidedAt`(ISO) · `policyId`(문자열) 모두 있음. 하나라도 아니면 `decision-not-accepted`. 또한 `decision.policyId !== acceptancePolicy.id` 이면 `decision-not-accepted` (다른 정책 아래의 승인).
5. **`acceptancePolicy` + `results` 필수**: `policy.id`, `policy.version`, `policy.criteria`(비어 있지 않은 배열, 각 원소 `{metric: string, op ∈ {'>=','>','<=','<'}, threshold: 유한수}`), `results.metrics`(객체), `results.window`(ISO from<to) 이고 `results.window.from/to === evaluation.window.from/to`. 기준이 가리키는 metric 값이 `results.metrics`에 유한수로 없으면 역시 실패. `results.metrics.sampleSize`가 있는데 기록의 `sampleSize`와 다르면 실패. 전부 `policy-or-results-missing` (UI: **판정 기준/검증 결과 미제공**).
6. **기준 평가**: 모든 기준에 대해 `holds(value, op, threshold)` (`>=`: value ≥ t · `>`: value > t · `<=`: value ≤ t · `<`: value < t). `sampleSize` 기준의 value는 기록의 `sampleSize`, 나머지는 `results.metrics[metric]`. 하나라도 거짓이면 `policy-failed`. `decision`이 `accepted`인데 기준이 실패하는 충돌도 `policy-failed`.
7. **provenance.path는 표시용**: 존재만 확인하고 열거나 검사하지 않음 (v1과 같음, 문서에 명시).

통과 시 `ZoneEvidence`에 `trainWindow`, `decision{decidedBy, decidedAt, policyId}`, `policy{id, version, criteria[{metric, op, threshold, value}]}`가 추가됩니다 (`src/shared/hub-types.ts`, `ZoneCriterion`).

### UI (`src/ui/hub/TradingLab.tsx`)

- 추천 배지 `REC_WORD` = `근거 기록 · 판정 기준 충족 (연구 기록)`. 테스트가 `검증 완료`·`투자`가 화면에 없음을 확인.
- 원시 카드의 가격 묶음 위에 제목 `연구 탐지 수치 · 추천 아님` (`RAW_NUMS`, `data-testid=tl-zone-nums-<id>`); 추천 카드에는 없음. `<dl>` 바깥의 `<div class="tl-zone-nums">`에 넣어 마크업 유효.
- 추천 카드 근거 줄에 `판정 <policy id> <version> · 기준 N개 충족 · 판정자 <decidedBy>` 추가.
- `DENY_KO` 추가: 학습 구간 없음 · 평가 구간이 학습 구간과 겹침 · 연구 판정 미승인 · 판정 기준/검증 결과 미제공 · 판정 기준 미충족.

### 픽스처 (`src/server/hub/__fixtures__/strategy-evidence.ts`, 합성·EXAMPLE 표기)

`trainWindow`(OOS 시작 180일 전~OOS 시작), `acceptancePolicy` `EXAMPLE_policy_test 1-example`에 기준 4개(`sampleSize >= 100`, `netReturnPct > 0`, `profitFactor >= 1.2`, `maxDrawdownPct <= 15` — 테스트용으로 지어낸 값), `results`(OOS 구간과 같은 window, 측정값 240 / 7.5 / 1.45 / 8.2), `decision accepted` by `EXAMPLE research desk`.

### 테스트 (`strategyEvidence.test.ts` v2 추가분)

요청한 8건 모두 포함: 완전한 기록 + decision rejected → `decision-not-accepted` · accepted인데 metric이 정책 실패(profitFactor 1.1) → `policy-failed` · 음수 수익률(netReturnPct −3.2) → `policy-failed` · 정책 없음 → `policy-or-results-missing` · 학습/평가 겹침 → `eval-overlaps-train` · 학습 구간 없음 → `missing-train-window` · 표본 30 + 완전한 메타데이터, 정책은 ≥100 → `policy-failed` · 유효한 예시 → 추천(기준 4개 value까지 확인). 그 외: pending, 서명 없는 승인, 다른 policyId, 빈 criteria, 모르는 op, 결과 없음, metric 빠짐, 다른 구간의 결과, sampleSize 불일치, 드로다운 초과, `>`에서 같은 값, 학습 구간 from≥to, 학습 구간이 OOS 안/같음, 끝점 맞닿음 허용, `>=`에서 같은 값 통과, 표본 수만으로 불가 3건. `judgeZone` 경유 3건, UI 테스트에 배지 문구·원시 수치 제목·금지어 확인.

### 검증

- 대상 테스트 4파일(`strategyEvidence`, `labDesk`, `TradingLab`, `TradingSummary`) 86건 통과.
- `tsc --noEmit` 통과. `npm run build`(vite + check-bundle) 통과. `npm run build:server` 통과. 각 1회.
- 전체 스위트는 돌리지 않았습니다(15분 시간 한도). 손댄 파일을 가져다 쓰는 테스트 4파일만 돌렸습니다.

### 산출물

새 커밋 1개(amend 없음), 같은 워크트리 `feat/rec-failclosed`. 푸시·머지·배포·재시작 없음.

STATUS2: DONE
