STATUS: DONE
승인 대기: 20261110T183041Z-feat-approved-resume-main

main 기준으로 리베이스하고 테스트 불안정을 고쳤습니다. 기본 npm test 6,146개와 빌드가 모두 통과했습니다.

목표: feat/approved-resume를 main 위로 복구하고 기본 테스트·빌드를 통과시키기.

한 일:
- main `87537bffacbfc75e3f615d48299076570da1df70` 위로 리베이스. 승인 재개 구현과 main의 배포 큐·허브 변경을 모두 보존.
- `FactoryBlockers.test.tsx`: main에 같은 수리 `cd372940`이 먼저 들어와 충돌한 우리 중복 커밋만 제외. main의 최신 화면 검증을 그대로 유지.
- `src/ui/hub/controls/controls.test.tsx`: 승인 카드 픽스처가 하나의 생성 시각을 공유하게 해 밀리초 차이에 따른 순서 실패 제거. main의 새 회귀 테스트도 유지.
- `vitest.config.ts`: 기본 worker 1개. 병렬 실행에서 재현된 부하성 실패를 방지하며 CLI `--maxWorkers=N`으로 변경 가능. 테스트 제외·skip·assertion·timeout 변경 없음.
- `WORKER.md`, `REPORT.md`: 최종 통합 결과, 검증 근거, 승인 인계를 기록.

테스트: npm test →       Tests  6146 passed (6146)
테스트 파일:  Test Files  478 passed (478)
테스트 시간:    Duration  526.89s (tests 48%, environment 30%, import 15%, transform 5%, setup 1%)
테스트 원문 마지막 비어 있지 않은 줄: `             at least ~216.64s faster with isolate: false — reuses workers across files instead of one per file`
테스트: npm run build → ✓ built in 15.29s
종료 코드: npm test 0 / npm run build 0. build의 번들 크기 검사도 통과.
추가 검증: git diff --check 통과, git merge-base --is-ancestor 87537bff HEAD 통과.
원문: `/home/max/jobs/20261111-feat-approved-resume-main/evidence/final-default-test.txt`, `/home/max/jobs/20261111-feat-approved-resume-main/evidence/final-build.txt`
이전 실패·중단·개별 통과 로그: 같은 evidence/ 및 evidence/repair/에 별도 보존.
커밋: 24f82026f1dc1d7f00e2a78b1ee1b38815b1b2ec (/home/max/ai-msg-approved-resume)
검증 코드: 24f82026f1dc1d7f00e2a78b1ee1b38815b1b2ec (이후 보고 문서만 커밋)
스크린샷: 없음 — 제품 UI 변경 없음.
남긴 프로세스: 없음

범위: 테스트 픽스처와 실행 설정은 기본 npm test를 실제로 통과시키는 데 필요해 수정. 메인 체크아웃·다른 워크트리 수정, push, main merge, 배포, 서비스 재시작은 실행하지 않음.
남은 것: 승인함 `20261110T183041Z-feat-approved-resume-main` 및 브리프가 지정한 msg-autopilot의 후속 검증·머지·배포 큐 인계. 기본 테스트가 직렬이라 검증 시간이 길어짐(이번 526.89초, autopilot 한도 20분).
다음 개선 제안: autopilot의 저장소별 테스트 검증을 단일 대기열로 묶고 실행 시간·종료 코드·원문 경로를 자동 기록한다. 동시 반영 요청 2건에서 테스트 프로세스는 1개만 돌고, 부하로 늦은 검증을 코드 결함 수리로 중복 발행하지 않는 회귀 테스트를 추가한다.

---

# REPORT: MSG 허브 탭 'Payback', 'Stock Terminal' (읽기 전용, 2026-11-10)
승인 필요(카드 안 올림): main 머지 + 허브 재시작. 브리프가 머지·재시작·승인함 카드 추가를 모두 금지해서 오너가 직접 판단.

## 정하실 일
- **main 머지와 허브 재시작**: 코드 커밋 `892f24b`. 머지 전에는 라이브 허브에 탭이 보이지 않는다.
- 탭이 실제 데이터에서 띄우는 오너 결정(화면 헤드라인 바로 아래 노란 칸):
  - Payback: 약관·면책 법률 검토 같은 준비도 감사의 결정·필수 항목, 트레이더 검증 3단계, 열린 검토 요청, 원격 푸시·머지 여부.
  - Stock Terminal (Compass): 리더·캐리 화면 머지와 운영 배포 여부. 오늘(11-10)이 카피 리더 중간 판정(2주) 날이다.

## 결과
- 브랜치 `feat/product-tabs`, 코드 커밋 **`892f24b`** (main `675499a` 위 1커밋, 16 files, +1899/−7). 이 REPORT 는 그다음 커밋.
- 허브 레일에 **Payback**(동전 아이콘)과 **Stock Terminal**(차트 아이콘)이 AI 아티스트 다음, 리서치 앞에 들어간다.
- 서버: `GET /api/hub/products/payback`, `GET /api/hub/products/stock`. 기존 허브 API 와 같은 쿠키 인증 블록 안에 있다.
  GET/HEAD 이외는 405, 모르는 id 는 404, `cache-control: no-store`. 요청마다 소스를 다시 읽으므로 재시작 없이
  최신 상태가 보인다. 파서는 관대해서 문서 모양이 바뀌거나 파일이 없으면 그 값만 **미수집**으로 보이고 나머지는 그대로 나온다.
- 화면 구성(두 탭 공통): 헤드라인, 정하실 일, 실거래 상태 배지(꺼짐 / 페이퍼 / 읽기 전용, "오너 승인 전에는 켜지 않음"),
  출시 단계 4칸(지금 단계 표시), 지표(값, 기준일, 없으면 미수집), 만든 것, 출시를 막는 것, 작업 상태 표, 읽은 곳 목록.
  버튼은 **다시 불러오기** 하나뿐이고 거래·주문·출금·배포·머지·재시작 버튼은 없다. 60초마다 자동으로 다시 읽는다.
- Stock Terminal 은 두 갈래를 나눠 보여 준다.
  - **Semicon Alpha**: 반도체·거시 리서치 터미널. 주문 기능 없음, 데이터 조회만.
  - **Compass**: 펀딩 캐리·카피 리더 전진 기록. 실매매 꺼짐, 가상 진입으로만 기록. 사전 등록 → 2주 → 4주 판정 일정과
    최근 끊김 알림(거래소, 사유, 연속 횟수만. 지갑은 쓰지 않음)을 보여 준다.
- 실제 데이터로 확인(서비스 직접 호출): 두 탭 모두 응답, 출력에 경로·포트·유닛 이름·지갑·레퍼럴 코드·손익·em dash 없음.

## 안전
- 금지 파일(.env*, auth.json, account.txt, KOL Postgres 자격, 프린터 내부, 레퍼럴 코드 목록, 수익·ROI·PnL, 사용자 CSV,
  forward/config.json, leaders/wallets.json, 실행 패키지, 주문·계정 API)은 읽지 않는다. 네트워크는 허용된 health 두 곳뿐이고,
  health 응답의 지갑 필드는 쓰지 않는다.
- systemd 는 `list-units`/`list-timers` 조회만 한다. 서비스 시작·재시작·중지나 유닛 변경은 없다.
- 모든 문구는 한 번 정리기를 거친다. 코드 표기, 링크, URL, 도메인, 0x 주소, 포트, 환경 변수, em dash 를 지우고
  레퍼럴·수익·ROI·PnL·비밀번호·금액 문장은 버린다. 그 뒤 기존 human-text 검사를 통과한 것만 보인다.

## 디자인
- 기존 칠과 자개 토큰을 그대로 쓴다. 자개(nacre)는 출시 단계의 현재 칸에, 호박색은 정하실 일에만, 주홍은 실패·차단에만 쓴다. 초록은 없다.
- 360–1920 대응(container query 420/760/980). 980 이상에서는 Stock 의 두 갈래가 나란히 서고, 760 이하에서는 작업 표가 카드로,
  420 이하에서는 출시 단계가 2×2 로 바뀐다. reduced motion 을 지킨다.

## 테스트·빌드 (커밋 `892f24b` 상태에서 실행)
- `npm test` → `Test Files  460 passed (460)` / `Tests  5953 passed (5953)`.
  세 번 돌렸다. 1·3회는 전부 통과했고, 2회에는 손대지 않은 `TradingRoom.test.tsx` 가 3건 실패했다("Unable to find hub-entry").
  단독으로 돌리면 5번 중 4번 통과하므로 간헐 실패로 본다.
- `npm run build` → exit 0, `✓ built in 6.13s`.
- `npm run build:server` → exit 0, `build-server: …/dist/server`.
- 새 테스트 26개: 서버 `products.test.ts` 17개(파서, 누출 없음, 데이터 없음·이상한 모양, 요청마다 다시 읽기, HTTP 200/404/405),
  UI `ProductPanel.test.tsx` 9개(결정이 헤드라인 바로 아래, 미수집, 두 갈래, 버튼은 다시 불러오기뿐, 에이전트 말투·중복 없음, 실패 시 이전 내용 유지).
- `tsc` 의 `src/ui/hub/HubPage.test.tsx(283)` 오류는 이 작업 전부터 있던 것이고 손대지 않았다.

## 스크린샷
- 안 찍음. 브리프가 미리보기 서버를 금지하고 셸에서 Playwright 실행도 금지해서다. 머지 뒤 허브에서 1440·390 으로 찍어야 한다(커밋 `892f24b` 기준).

## 곁가지 변경
- `src/ui/App.hub.test.tsx`, `src/ui/hub/lab/LabEmbed.test.tsx`: 레일에 탭 두 개가 늘어서 순서·단축키 기대값만 고쳤다.
- `src/ui/hub/HubIcons.tsx`: 새 탭 아이콘 두 개(동전, 차트)를 넣었다.
- `src/server/http.ts`, `src/server/server.ts`: 새 API 경로를 연결했다.

## 다음 개선 제안
1. Compass 판정 결과 기록: 11-10(2주)과 11-24(4주) 판정 결과를 정해진 파일에 남기면 탭이 "결과" 칸을 자동으로 채운다. 지금은 미수집이다.
2. Payback 가입자 수: 서비스 DB 를 직접 읽지 않고, 오너가 승인한 요약 파일(숫자만)을 매일 쓰는 작업을 두면 미수집이 사라진다.
3. Semicon 운영 환경·고정 도메인이 생기면 단계가 '내부 검증' 다음으로 넘어가도록 기준을 문서에 적어 두기.
4. 화면 문구 전수 검사(스크린 텍스트 테스트)에 새 두 탭 포함하기.
5. `TradingRoom.test.tsx` 간헐 실패 원인(hub-entry 대기 시간) 조사와 고정.

남긴 프로세스: 없음
STATUS: DONE
