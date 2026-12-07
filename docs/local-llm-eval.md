# 로컬 LLM (EVO) 라우팅 — 인벤토리와 eval (2026-12-07)

오너: "로컬 LLM 은 qwen4 띄워논건가? 이것도 써보자 간단한 작업만 시키면 되잖아". 간단하고 싼 LLM 호출만 EVO 박스(OpenAI 호환, tailnet)로 먼저 보낸다. 실제 작업·코딩·채점은 그대로 Opus.

## 구성

`src/server/hub/controls/localLlm.ts` — `viaLocal(job, prompt, valid, fallback)`:

| 설정 (env) | 기본 | 뜻 |
|---|---|---|
| `MSG_LOCAL_LLM` | `1` | `0` = 전부 끔 (원래 경로만) |
| `MSG_LOCAL_LLM_URL` | `http://csnas.tail88e649.ts.net:8081/v1` | OpenAI 호환 베이스 URL |
| `MSG_LOCAL_LLM_MODEL` | `qwen4-35b-a3b-fast` | 모델 이름 |
| `MSG_LOCAL_LLM_TIMEOUT_MS` | 일마다 (human 60s · tabnext 60s · route 20s) | 하드 타임아웃 |
| `MSG_LOCAL_LLM_JOBS` | `human,tabnext` | 로컬을 쓸 일 목록 (`route` 는 eval 미달이라 기본 꺼짐) |

막히지 않게 하는 장치: 호출마다 AbortController 하드 타임아웃 · 연속 3번 실패하면 5분 동안 EVO 를 건너뜀(차단기) · 동시 2건까지 · 호출하는 쪽의 `valid` 검사에 걸리면(JSON 깨짐·해요체 아님·카드 누락·과거형 제목) 원래 경로(Haiku) 실행 · EVO 때문에 reject 되는 일은 없음. EVO 서버 설정은 건드리지 않고 `/chat/completions` 만 호출 (thinking 끔: `enable_thinking:false`).

호출 기록: `~/.msg/local-llm/calls.jsonl` (일·성공/사유·지연·박스가 센 토큰 수만, 프롬프트·답 텍스트는 저장 안 함). 허브 개요에 「로컬 LLM」 접이식 줄, 토큰 장부(`scripts/msg-token-ledger.ts`) 에 「로컬 LLM (EVO)」 절.

## 인벤토리 — 지금 LLM 을 쓰는 곳

| 곳 | 모델 | 빈도 (근거) | 성격 | 결정 |
|---|---|---|---|---|
| 카드·실행 문구 한국어화 `human.ts` (live.ts) | Haiku | 7일에 카드 ≥2,856장 = 배치(12장) ≥238번 (`~/.msg/human-text.json` 캐시 상한 3000이라 하한) | 단순 재작성 | **이동** |
| 탭 '다음 할 일' 고르기 `tabnext.ts` (live.ts) | Haiku | 탭마다 30분 캐시, 상태가 바뀔 때만 (측정 기록 없음 → 이 기능이 세 주 뒤 실제 숫자를 남김) | 짧은 JSON 고르기 | **이동** |
| 라우터 두 번째 의견 `router.ts` (loop-live.ts `cheapJudge`) | Haiku | 7일에 ≤470 (캐시 적중 포함) | 분류 JSON | **유지(Haiku)** — Haiku 와 6/10 일치, 위험 항목 누락 있음. 코드는 배선만 해 두고 기본 꺼짐 |
| 루프 채점 `verify.ts` | Opus | 7일에 ~220 | 판정 (점수·돌려보냄 결정) | **유지(Opus)** — 과거 Opus 판정 10건 재채점에서 통과/불통과 일치 4~5/10(찍기 수준) |
| 루프 의도 probe `~/msg-org/lib/intent.py` (`ask-claude -m sonnet`) | Sonnet | 하루 몇 건 | A/B 고르기. 틀리면 카드로 빠지고, 답이 없으면 *디스패치 막음* (fail-closed) | **유지** — 게이트라서. 저장된 비교 샘플도 없음 |
| 참모총장 보강 `chief.sh` (`MSG_ORG_CHIEF_LLM=1` 일 때만) | Opus | 기본 꺼짐 | 계획 다듬기 | 유지 |
| 워커 잡 (pm.sh → ask-claude opus / codex) | Opus·Codex | 잡 689개/7일 | 실제 작업 | 유지 |
| 'nothing changed' 점검 `token-gate.ts`, REPORT→STATUS 줄, 토큰 장부, 봇 감사 | LLM 없음 (규칙) | — | — | 이미 0 토큰 |

`pm.sh` 에는 단순 LLM 호출이 없다(워커를 띄울 뿐) — **pm.sh 수정 필요 없음, diff 없음.**

## eval (각 일 10건, EVO 두 포트·Haiku 기준, 박스 부하 높을 때 측정)

판정은 자동 검사 + 사람이 읽은 확인. 원본 결과(JSON, 카드 문구 포함)는 repo 밖 `~/jobs/msg-local-llm-20261207/evidence/results-2026-12-07.json`. 재실행: `nice npx tsx scripts/local-llm-eval.ts human route tabnext grade`.

| 일 | 로컬 (fast :8081) | 로컬 (main :8080) | 현재 경로 | 로컬 지연 | 현재 경로 지연 | 결과 |
|---|---|---|---|---|---|---|
| human (12장→10장 배치 1번) | 10/10 (문체 안내 붙임) · 0/10 (안내 없이: 합쇼체) | 9/10 (안내 붙임) | Haiku 10/10 | 14~16초 | 27~48초 | 이동 |
| tabnext (10개 탭, 실제 목표 파일) | 10/10 (안내 붙임) | 10/10 | Haiku 9/10 (UPDOWN 에서 못 고름) | 9~12초 | 15초 | 이동 |
| route (10건, Haiku 와 project·kind·urgency·risk 비교) | 6/10 | 3/10 | Haiku (기준) | 1.5초 | 8.4초 | 유지(Haiku) |
| grade (10건 = 통과 5·불통과 5, Opus 판정과 비교, 근사*) | 4/10 | 5/10 | Opus (기준) | 15~17초 | — | 유지(Opus) |

\* grade 는 저장된 사실(trimmed)로 프롬프트를 다시 만든 근사라 절대값은 거칠다. 그래도 찍기 수준이라 결론은 같다.

사람이 읽은 메모:
- human: 숫자(테스트 건수 등)는 전부 원문에 있는 것만 썼다. 문장 2~3개에 어색한 단어("이모 cages 축소", "로컬에 머지고")가 있었다 — Haiku 도 비슷한 정도로 어색한 문장이 있어서 허용. 카드의 원문 필드는 그대로 남는다.
- tabnext: 처음엔 이미 끝난 일처럼 과거형 제목("…돌렸어요")이 3/10 섞였다 → 프롬프트에 현재형 지시 + `PAST_TITLE` 검사를 넣어 재측정 10/10, 과거형 0. 제목·id·lane 은 Haiku 와 같은 후보를 고름. 단 *라이브 상태(facts) 없이* 목표 파일만으로 비교했다(허브 상태 패스가 토큰을 요구해서 읽지 않음).
- route: 불일치는 project 가 null 인지 아닌지, kind(code/research/ops) 경계. 위험(risk) 항목을 Haiku 보다 덜 달기도 해서(`push`, `merge`, `delete`) 승인 문턱에 영향이 있어 기본 꺼짐.

## 주당 절감 추정 (Claude 로 안 가는 토큰)

- human: 박스가 센 한 배치(12장) = 입력 3,679 + 출력 988 ≈ 4.7k. 주 ≥238배치 → **≈1.1M** (하한).
- tabnext: 한 번 입력 2,364 + 출력 591 ≈ 3.0k. 주 호출 수는 기록이 없어 추정 불가 (탭 10개 × 하루 4번이면 ≈0.8M). **카운터가 쌓이면 실측.**
- 합계 대략 1.1M ~ 1.9M 토큰/주. **전부 Haiku 토큰**이라 Opus/Codex 쿼터를 바로 줄이지는 않는다 (그건 토큰 게이트·화면 오판 수정 쪽). 채점(Opus ~220/주)은 못 옮긴다.

## 라이브로 올리려면 (오너 OK 필요)

1. 이 브랜치 머지 → 빌드(`npm ci && npm run build && npm run build:server`) → 허브 재시작 1번. (기본값이 켜짐이라 재시작하면 바로 로컬 우선으로 돈다. 끄려면 service env 에 `MSG_LOCAL_LLM=0`.)
2. 서버(max-linuxserver)에서 EVO 에 닿는지 확인됨(`csnas.tail88e649.ts.net:8081`, 13:31 KST). 다른 서비스 설정 변경 없음.
3. 롤백: `MSG_LOCAL_LLM=0` 으로 재시작하거나 이전 dist 로 되돌린다. 캐시 `~/.msg/human-text.json` 은 그대로 호환.
