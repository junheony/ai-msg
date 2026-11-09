# 트레이딩 루프 명세 · 결정 이벤트 → 가설 → 검증 → (오너 승인) 실전

updated: 2026-11-09 · branch `feat/sr-nexus-preview` (base 1578e1b) · 상태: **미리보기 기반만 구현** (타입·어댑터·오프라인 수집기·테스트). 서비스·크론·배포·주문·페이퍼 북 변경 없음.

목표(오너 고정, 2026-11-09): 트레이딩룸 핵심(OI · 거래량 · 소형주 · 수평 매물대/VPVR · VWMA100 · 1D MA200)과 오너의 실거래를 **같은 데이터 모델**에 넣고, MSG 안의 에이전트가 가설을 세우고 검증·채점하는 루프를 돌리되, 사람은 **실거래·키·삭제·배포**만 승인한다.

구현 위치(이 브랜치):

| 역할 | 파일 | 상태 |
|---|---|---|
| 스키마·상수 | `src/server/loop/types.ts` | 구현 (`msg_decision_event_v1`, `FEATURE_SPEC fs-2026-11-09.1`, 핵심 북 ARIA/YGG/ELSA) |
| 실체결 → 이벤트 | `src/server/loop/fills.ts` | 구현 (순수 함수, 읽기 전용 클라이언트의 `BinanceFill[]` 입력) |
| 시점 고정 피처 | `src/server/loop/features.ts` | 구현 (닫힌 봉만, VP 거리 ATR 단위, 출처 품질) |
| 전방 결과 | `src/server/loop/outcomes.ts` | 구현 (결정 이후 봉만, 수수료·슬리피지·펀딩 차감, MAE/MFE) |
| 원시 자리 피드 → 이벤트 | `src/server/loop/zonesFeed.ts` | 구현 (`lab_entry_zones.jsonl`) |
| 오프라인 수집기 | `src/server/loop/collect.ts` + `scripts/loop/collect.ts` | 구현 (로컬 파일만 읽고 지정 폴더에만 씀; 원장 경로 거부) |
| 테스트 | `src/server/loop/loop.test.ts` | 12건 |
| 가설 등록·평가 원장·그레이더 | — | **미구현** (§2, §5 로드맵) |

## 1. 정규 결정 이벤트 모델

한 줄 = 한 **결정**. 출처가 실거래 체결이든, 연구 신호든, 페이퍼 북 행동이든 같은 모양으로 둔다 (`DecisionEvent`).

```
id            origin:sourceId (중복 제거 키)
origin        live | signal | paper
source        binance-usdm-fills | lab_entry_zones:h1_shadow | lab_entry_zones:lab_v5_sr | paper:<book>
symbol, book  core(ARIA·YGG·ELSA) | tactical
side, action  long|short · entry|add|reduce|exit|flip|manual-reason-unknown
at, price     결정 시각(ISO) · 결정 가격
qtyAfter      행동 후 포지션 (실거래) · 1 (신호) · null (모름)
stop/target1/target2/riskPct   R의 분모는 |price − stop| 뿐. 확률·기대수익 필드는 없다.
feePaid       실제 낸 수수료 (실거래만)
features      FeatureSnapshot | null   (§1.2)
outcomes      HorizonOutcome[]         (§1.3)
note, extra   저널 메모 · 매핑 못 한 원본 필드 (버리지 않음)
```

### 1.1 출처별 어댑터

**실거래 (live)** — `fills.ts`. 입력은 MSG의 읽기 전용 Binance 클라이언트가 이미 만드는 `BinanceFill` (`src/server/hub/binanceAccount.ts:267 normFill`, `/fapi/v1/userTrades`). 비밀은 그 클라이언트 안에서만 다루고 여기선 절대 읽지 않는다. 심볼별로 오래된 순으로 재생해 포지션 단계를 붙인다 (`labelStep`): 0→≠0 `entry`, 같은 방향 증가 `add`, 감소 `reduce`, →0 `exit`, 부호 반전 `flip`. 시작 포지션을 모르면 첫 체결은 `manual-reason-unknown`.

현재 출처의 한계(그대로 명세에 적어 둠, 코드 변경은 오너 결정):
- `BinanceFill`에 **trade id / order id가 없다** (`src/shared/binance-types.ts:57`). 중복 키는 (symbol, time, side, price, qty) → 같은 밀리초의 동일 체결 2건은 1건으로 합쳐진다.
- 체결은 **열린 포지션 심볼만, 심볼당 20건** (`binanceAccount.ts:53-54 TRADES_SYMBOLS_MAX=5, TRADES_LIMIT=20`, `:464`). 닫힌 심볼의 역사는 안 온다. 결정 이벤트 수집을 위해서는 `id`·`orderId`·`startTime` 페이지네이션이 필요 → **다음 개선 1** (§7).
- 손절·목표는 체결에 없다. 저널(§6)에서 오너가 붙이거나, 당시 열린 주문(`fOrders`)의 STOP_MARKET/TP를 같은 시각에 매칭한다 (미구현).

**연구 신호 (signal)** — `zonesFeed.ts`. `~/.local/state/lab_entry_zones.jsonl` 158행(2026-11-09 05:08, source `h1_shadow` 98 · `lab_v5_sr` 60, 전부 `mode: paper`)을 그대로 이벤트로. 가격은 진입 구간 중앙, `riskPct = |price − stop| / price`. 원시 탐지·미검증이며 추천 게이트(`strategyEvidence.ts`)와는 무관하다. 연구소 `entry_finder` 시나리오(`/lab/api/entries`)도 같은 모양으로 넣을 수 있다 (어댑터 미구현; 타점 뷰가 쓰는 `EntryScenario` 타입이 입력).

**페이퍼 (paper)** — 미구현. 원장(`research_lab/ledger/ledger.jsonl`)과 `paper.db`는 **읽기만** 한다. 붙일 때 `r_paper`(순) / `r_cert`(총, 수수료 0 — `ledger_service.py:193`)를 `extra`에 둘 다 보존하고 `outcomes`는 §1.3로 다시 계산한다.

### 1.2 시점 고정 피처 (`FeatureSnapshot`, `features.ts`)

`cutoff` = 결정 시각. 입력 봉은 `open + barMs ≤ cutoff`인 것만 (`closedBefore`), **진행 중 봉은 절대 사용하지 않는다**. 값마다 `quality`(`closed-bar | forming-bar | snapshot-stale | missing | manual`)와 `asOf`가 붙어, 평가 단계에서 `forming-bar`·`missing`을 거를 수 있다.

| 피처 | 계산 | 출처 | 단위 |
|---|---|---|---|
| price, atr | 마지막 닫힌 봉 종가 · 단순 ATR(14) | 차트 피드 `fcv` bars | 가격 |
| volumeZ | 마지막 닫힌 봉 거래량의 직전 48봉 z | 같은 봉 | z |
| vp.poc/vah/val | (레벨 − price)/ATR | `fcv.zones`(poc 표시) · `fcv.va` | ATR |
| vp.hvnAbove/Below | 위/아래 가장 가까운 share ≥ 0.2 행 | `fcv.zones` | ATR |
| vp.lvnAbove/Below | 위/아래 최소 share 행 | `fcv.zones` | ATR |
| vwma100, ma200d | (레벨 − price)/ATR | `fcv.vwma`(마지막 닫힌 값) · 1D MA200(**현재 피드 없음** → missing) | ATR |
| oiChangePct24h | 그대로 | `entries.oi_chg_24h` (as-of 없음 → `snapshot-stale`) | % |
| fdvUsd, liquidityUsd | 그대로 | NEXUS 소형주 패널 (`NexusPanel.small`) · as-of = 패널 시각 | USD |
| crimeObs24h, onchainFlowUsd24h | 24h 독립 관측 **개수**, 흐름 USD | NEXUS crime/onchain | 개수·USD · 판정 아님 |

피처 명세 버전 `FEATURE_SPEC.version`을 스냅샷에 박는다. 파라미터 하나라도 바뀌면 새 버전(`fs-YYYY-MM-DD.n`), 옛 스냅샷은 재계산 전까지 섞지 않는다.

### 1.3 전방 결과 (`HorizonOutcome`, `outcomes.ts`)

결정 시각 **이후** 열린 봉만(`barsAfter`), 지평 4/12/24/48봉. 손절이 닿으면 그 시점에 −1R − 비용으로 확정(뒤 봉 무시), 아니면 지평 마지막 종가. 비용 모델은 `CostModel {takerFeeBps 5, slippageBps 3, fundingBps8h 0}` 기본(타점 페이지 가정과 동일; 펀딩은 실측값을 넣을 때까지 0). MAE/MFE는 R 단위. 손절 없는 이벤트는 R null — **지어내지 않는다**. `barsSeen < horizonBars`면 아직 미완.

## 2. 누설·버전·신선도·사전등록·다중검정

1. **누설 통제**: 피처는 `cutoff` 이전 닫힌 봉만, 결과는 이후 봉만 (§1.2, §1.3; 테스트 `uses only bars closed…`, `bars before the decision are never used`). 연구소 `entry_finder`의 1h RSI/가격은 **진행 중 봉 포함**(`entry_finder.py`, 타점 뷰 연구 노트에 명시) → 이 값은 `forming-bar`로 표시하고 평가에서 제외.
2. **버전 고정**: `FEATURE_SPEC.version` + 규칙의 `configHash`(`sha256:<hex>`, 추천 게이트와 같은 형식 — `docs/STRATEGY_EVIDENCE.md`).
3. **신선도·품질**: 값마다 `asOf`·`quality`. 스냅샷 전체의 `cutoff`와 가장 오래된 `asOf` 차이가 1봉을 넘으면 `snapshot-stale` 비율로 보고.
4. **사전등록** (`Hypothesis`): 규칙 텍스트, `configHash`, `minN`, **주 지표 하나**(`meanNetR | netReturnPct | profitFactor`)와 임계값, 홀드아웃 구간(`untouched: true`), 등록 시각. 등록 뒤 수정 불가(새 버전만).
5. **홀드아웃**: 실거래 이벤트는 날짜 기준으로 마지막 30%를 홀드아웃에 넣고 어떤 탐색에도 쓰지 않는다. 연구 신호도 동일 날짜 경계.
6. **다중검정 원장** (`EvaluationEntry`): 실패한 평가도 전부 기록, 가족별 `familyTests`로 읽을 때 Holm/BH 보정. cblabx의 교훈: N≈1,438 시도에서 PASS 7개는 귀무에서도 나오는 수(`~/cblabx-lab/paper_audit_v1/REPORT.md:65`), `gpt/audit_zoo_v3.md:51`.
7. **표본·CI**: 판정은 `n ≥ minN`이고 주 지표의 95% CI 하한이 임계를 넘을 때만. 그 전엔 `insufficient-n`.
8. **추천 게이트 연동**: 통과한 가설만 `strategy-evidence.json` 기록(`decision.status = accepted`, `acceptancePolicy` = 사전등록한 주 지표·`minN`, `results.metrics` = 홀드아웃 측정)으로 **오너가** 등록. MSG는 쓰지 않는다. 그 전까지 타점 뷰의 추천은 0이다 (현재 상태).

## 3. 페이퍼 감사 (변경 없음 · 증거만)

읽기 전용 확인(2026-11-09 07:06 KST 기준, sqlite `mode=ro`). 재시작·수정 없음.

| # | 문제 | 증거 |
|---|---|---|
| a | 회계 수정이 **연구 사본에만** 있다 (NaN 봉에서 보유 포지션 소거, window_stats 진입 시각 누설) | `~/cblabx-lab/research_v4_20261108/claude_fix/REPORT.md:5` (격리 사본 `engine_fix_v4_1.py`); 운영 엔진 `kakao-strategy/platform_v4/zoo3paper_v2/core.py:313` (`side = 0; pend_exit = False; pend_entry = 0` on NaN), `:475` |
| b | OOS 구간 재사용 | `claude_fix/REPORT.md:9` "H1 재사용/오염 · H2 재사용 · H3만 신규 · 어떤 구간에도 clean OOS를 주장하지 않는다"; `FINAL_SUMMARY_KO.md:16` |
| c | 레거시 PASS 무효 | `gpt/audit_zoo_v3.md:51` (Holm/DSR 미요구, CI PASS 7 중 4 global 실패), `paper_audit_v1/REPORT.md:65`; 그런데 `paper_service_v3.py:15` 헤더와 state.json `tag: "forward validation, zoo_v3 PASS"`는 아직 PASS라 부른다 |
| d | 전방 검증 너무 짧음 | 사전등록 최소 100건(`entry_fwd_v1/PREREG_FWD_V1.md:17`) vs 종료 25건(11-05 13:01 ~ 11-09 05:01); 레거시 48건(10-30~); 감사 추정 필요 표본 ≈264 (`paper_audit_v1/REPORT.md:45`) |
| e | 일시정지 상태가 **보이지 않음** | `pause_policy_v1.json`: fcv_1h·fcv_4h·zoo3_regimehold_1d, `since_ms 1794153600000`(11-09 01:00 KST), `until_ms null`, 사유 "owner … stop new entries"; `paper_service_v3.py:61-62`(로드), `:141`(`PAUSE.step`), `pause_policy_v1.py:61-70`(신호만 억제). state.json 어느 북에도 `paused` 키 없음 → 정지와 "신호 없음"이 구분 안 됨. `pause_policy_v1.load(..., start_ms)`가 `start_ms`를 안 써서 `:11` 규칙("since_ms ≥ 롤아웃 시각") 미집행 |
| f | 원장 R 필드 혼재 | `r_paper` = 순(수수료 포함, `v4lib/paper_core.py:66-71`) · `r_cert` = **총**(수수료 0, `ledger_service.py:193`) 나란히; 인증 가능 32건 평균 r_cert 0.241 vs r_paper 0.139. 미인증 8/40 (baseline 이전 open 26/28/32/42/47, 지연 실패 9/10/11 → kpb_1h 인증 0건). 원장은 `paper.db`만 추적(`ledger_service.py:32`), zoo3 북 전부 미포함. `RULE_FILES`(`:41`)가 `paper_service.py`를 해시하지만 유닛은 `paper_service_v3.py`·`zoo3paper_v2`·`pause_policy_v1.py` 실행 → 11-02 v3 교체·11-09 정지 배포 모두 미감지(rules seq 22, 10-31 그대로). zoo3 `trades`에 R 컬럼 없음(`ret_pct`만) |
| g | 무거래 해석 | `FINAL_SUMMARY_KO.md:20` "무거래≠나쁨"; volreg_4h·donchlo_4h·l0dip_1h는 11-02 03:13 시작 후 7일째 0거래·equity 60000.0 — 전략이 조용한 건지 피드가 끊긴 건지 구분할 신호(마지막 평가 봉 시각)가 state에 없음 |

남은 운영 페이퍼 문제(데이터로 확인):
- **시간 손절 없는 장기 보유**: kpb_15m BTC/SOL/DOGE 숏 10-30 08:45~09:15부터(15분 전략에 10일), kpb_1h SOL/DOGE/LINK 숏 10-30 05:00부터. 규칙상 SL/TP만 청산(`paper_core.py:104-110`) → 우측 절단, baseline 이전이라 인증 불가.
- **길이 0 거래**: zoo3_l20dca_1h AVAX·LINK `entry_ts == exit_ts`(11-06 01:00), `n_bars 0`, `ret_pct NULL`, pnl +11.27.
- **낙관적 체결**: 레거시 진입 = 신호 봉 종가(`paper_core.py:138,161`), SL/TP는 갭 무시 정확히 레벨(`:106,109`; 48건 전부 stop 21/tp 27 정확 체결), 슬리피지·펀딩 없음. 감사 민감도: 슬리피지 0.03% 추가 시 +32.65 → +12.19 (`paper_audit_v1/REPORT.md:63`).
- **summary.json 정지**: `entry_fwd_v1/summary.json` `last_cycle 2026-11-05 13:01`(closed 1, mean R −1.01)인데 `records.jsonl`은 11-09 05:01까지 275행. 재계산: 전체 25건 mean R_taker −0.449(승 7), v3 TEST 17코인 13건 −0.726, 워치리스트 8코인 12건 −0.149; 청산 sl 18 · tp+be/trail 6 · tp 1, 체결 봉에서 SL 7건. 조기 중단선(50건 이상 & ≤ −0.30)은 n 미달로 미발동. `service.log` 0바이트.
- 깨끗했던 것: 중복 체결/청산 0, 수수료 0 거래 0, `exit_ts ≤ entry_ts` 0, 11-01 이후 10분 초과 equity 공백 0, 진행 중 봉 제외됨(`paper_service_v3.py:158`, `fwd.py:26`).

비용 상수(엔진마다 다름 → 비교 시 §1.3 모델로 재계산):

| 엔진 | 수수료 | 슬리피지 | 펀딩 | 위치 |
|---|---|---|---|---|
| 레거시 kpb/fcv | 0.04%/편도 | 없음 | 없음 | `v4lib/paper_core.py:17,60,81` |
| zoo3 운영 | taker 0.0004 / maker 0.0002 | 15m 2/4bp, 그 외 1/2bp | 있음 | `zoo3paper_v2/core.py:29-30,42-45,762-781` |
| entry_score_v1 / v3 | 0.0005 (v3 maker 0.0002, PEN 0.0002) | 0.0003 (v3 0/3/6bp) | R에 미포함 | `entry_score_v1/backtest.py:8,121`, `entry_score_v3/backtest_v3.py:7-8,95-97` |
| entry_fwd_v1 | 0.0005/0.0002 | 0.0003 | 미반영(prereg 7행) | `entry_fwd_v1/fwd.py:11,102-104` |
| H1 shadow | 0.0004 | 0.0003 | `funding_acc` | `hypotheses/H1_crime_fade/paper_shadow/shadow_recorder.py:36-37,119` |
| 원장 r_cert | 0 | 0 | 0 | `ledger_service.py:193` |

## 4. 전략 경로: 실거래 에피소드 → 규칙 → 섀도 → 사전등록 평가 → 페이퍼 → (승인) 실전

재료: `~/job-trade-review/data/segments2.json` 56세그먼트(10/10~11/09, 20심볼), `vp7.json` 25세그먼트(11/02~11/09, YGG 제외, 19 종료 · 6 보유). 주의: **손절·계획 R을 모른다**(`REPORT_vp7.md:5`) → R 통계 불가, 결과는 USDT 순손익·MAE%·펀딩뿐. VPVR은 1h 봉 균등분배 **프록시**(`SPEC_vp.md:2-3`), HVN/LVN·VWMA100·1D MA200·OI는 그 폴더에 **없다**(이 명세에서 신규·미검증).

관찰(기술 통계, 판정 아님; `REPORT_vp7_corrected.md` + vp7.json 재집계):

| 묶음 | n | 승 | 평균 순손익 | MAE 중앙값 |
|---|---|---|---|---|
| 종료 전체 | 19 | 14 | +487 | −4.21% |
| 가장자리 rel ≤ 0.25 | 10 | 9 | +566 | −3.18% |
| 중간 0.25–0.75 | 4 | 2 | +260 | −1.28% |
| 상단 > 0.75 | 5 | 3 | +509 | −7.42% |
| 닫힌 봉 복귀(rej) 있음 | 3 | 3 | +947 | — |
| VA 바깥 진입 | 10 | 8 | +642 | −6.46% |

에피소드 → 후보 규칙(결정론적, 전부 `status: registered` 전 단계):

| id | 에피소드 | 규칙 초안 | 필요 피처 | 반대 증거 |
|---|---|---|---|---|
| C1 edge-reclaim | JCT 롱 11/08 14:12 rel 0.03 · rej · +1,188 (MAE −4.2%, MFE +29.7%) | 직전 3개 닫힌 봉 중 VAL(롱)/VAH(숏) 관통 후 안으로 종가 복귀 **그리고** price가 VAL/VAH ±0.5 ATR | vp.val/vah, 닫힌 봉 | rej=true는 19건 중 3건뿐 (`SPEC_vp.md:6`, H2 "임계 임의") |
| C2 far-zone-chase-block | JCT 숏 20:41 rel −1.73 −178 → 롱 20:46 rel 3.31 −256, 각 ~2분, 합 −433 | \|rel\| > 1 (VA 바깥 1폭 이상)이고 직전 결정 후 < 15분이면 **flip 금지** (리뷰 플래그) | vp 거리, 직전 이벤트 시각 | VA 바깥 진입 전체는 10건 중 8승 (LYN −0.56 +2,380, ELSA 1.37 +1,615) → H1은 flip 한 쌍에 의존 |
| C3 funding-core-sep | ARIA 보유: 순 −410.59 중 펀딩 −403.45, 진입 5회 rel 0.57~2.31 | 핵심 북은 펀딩 누적을 별도 집계, 전술 북 R에 섞지 않음; 펀딩 `fundingBps8h` 실측값 투입 | feePaid, funding | 다른 세그먼트 펀딩 ≤ ~15 → 핵심 북 전용 |
| C4 mae-depth | AIN 롱 rel −0.01 +364 (MAE −18.4%), ELSA 11/05 −12.2%, LYN 숏 −9.2% | 손절 없이 MAE > 2 ATR 허용된 에피소드는 `manual-reason-unknown` 유지, 저널 사유 필수 | atr, outcomes.maeR | 손절 자체를 모름 |

단계(각 단계 산출물·통과 조건):
1. **수집** (`scripts/loop/collect.ts`, 구현): 원시 자리 피드 + 체결 JSON → `events.jsonl`. 체결은 페이지네이션 가능한 클라이언트 전까지 열린 심볼 최근 20건뿐 (§1.1).
2. **피처·결과 채우기** (미구현, 순수 함수는 있음): 이벤트마다 `snapshotAt`·`forwardOutcomes`; 봉은 연구소 `fcv` 피드(오프라인 파일 캐시). 산출: `events.enriched.jsonl` + 품질 요약(stale/missing 비율).
3. **섀도 채점만**: 후보 규칙 C1~C4를 이벤트에 적용해 "규칙이 허용/차단했을 때" 결과 분포를 기술 통계로. 주문·페이퍼 북 없음. 산출: `shadow/<rule>@<configHash>.json`.
4. **사전등록** (`Hypothesis`): 주 지표 1개·`minN`·홀드아웃 선언 후 고정. 평가 결과는 `EvaluationEntry`로 가족 단위 원장에 전부 기록.
5. **페이퍼** (오너 승인): 통과 가설만 새 페이퍼 북. 현재 페이퍼의 문제(§3)를 피해 §1.3 비용 모델·시간 손절·일시정지 표시를 요구.
6. **실전**: 오너 승인 + 추천 게이트 기록(§2-8). MSG는 주문 기능이 없다(유지).

## 5. MSG 재귀 루프 설계

기존 `~/msg-org`(참모총장 → PM BRIEF → 워커 → 그레이더 GRADE.md → 학습, `msg-org.timer`, `SCHEMA.md`) 위에 **트레이딩 가족**을 추가한다. 새 서비스·타이머 없음; 트레이딩 잡은 같은 큐에 `family: trading`으로 들어간다.

에이전트 잡(각각 BRIEF.md → REPORT.md, `STATUS: DONE|BLOCKED`):

| 잡 | 입력 | 산출 | 자동 검증기(그레이더가 돌림) | 사람 |
|---|---|---|---|---|
| collect | 자리 피드, 체결 JSON(오너가 내보낸 것) | `events.jsonl`, manifest | 스키마 `msg_decision_event_v1`, 중복 0, `at` 단조 | 없음 |
| enrich | events + 봉 캐시 | enriched + 품질 요약 | `cutoff ≥ max(asOf)`, forming 0, stale 비율 보고 | 없음 |
| shadow-score | enriched + 규칙 목록 | 규칙별 기술 통계 | 규칙 configHash 일치, n 명시, R 없는 행 제외 명시 | 없음 |
| hypothesis-draft | shadow 결과 | `Hypothesis` JSON (status registered) | 주 지표 1개, minN ≥ 30, 홀드아웃 미접촉 선언 | **등록 승인** (오너, 되돌릴 수 있으니 가벼운 확인) |
| evaluate | registered 가설 + 홀드아웃 | `EvaluationEntry` | 원장 추가만(수정 금지), familyTests 증가, CI 포함 | 없음 |
| paper-propose | pass 가설 | 새 북 제안서 | 비용 모델·시간 손절·정지 표시 포함 여부 | **오너 승인 (페이퍼 북 생성)** |
| review-queue | 위 전부의 REPORT | GRADE.md(pass/fail/needs_owner) | `msg-org` 그레이더 | 없음 |

지표(요약 카드로 노출, 진단 벽 금지): 이벤트 수(출처별), stale/missing 비율, 등록 가설 수 / 평가 수 / 통과 수, 가족 `familyTests`, 홀드아웃 접촉 0 여부, 오너 대기 승인 수.

금지(코드로 집행): 워커는 브랜치·워크트리·REPORT만 만든다. 머지·배포·재시작·주문·원장 수정·`cblabx-*`·포트 8771/8783/8792/8793/8830·키 출력 금지 (`~/wiki/00-start-here-rules.md`). 수집기는 원장 경로 출력 거부(`collect.ts LEDGER_RE`), 지정 폴더 밖 쓰기 거부(`scripts/loop/collect.ts`).

## 6. UI 배치 (합쳐진 타점 페이지 안)

현재(이 브랜치): `#entry=<SYM>` 뷰의 오른쪽 열 = 캡션 · 레이어 · 차트 · 계획 · **근거**(SR 핵심 / 매물대 / 추세·과열 / 파생) · NEXUS 맥락 · 닫힌 연구 노트. 추천 0 배지는 헤더.

추가 위치(미구현, 데이터가 생기면):
- **근거**에 피처 스냅샷 한 줄: `VP POC −2.5 ATR · VAH +4 · VWMA100 +0.8 · OI 24h +6.5% (as-of 06:00)` — `FeatureSnapshot`을 그대로, 품질이 `missing`이면 "—", `snapshot-stale`면 회색.
- **기록** (선택 코인의 결정 이벤트): 최근 이벤트 ≤ 5줄 `11/08 14:12 롱 entry 0.1195 · 비용 후 24봉 +1.8R · MAE −0.4R`; R 없는 체결은 "손절 미기록". 저널 메모는 `note`. 오너의 사유 라벨 입력은 **MSG에 쓰기 경로가 없으므로** 파일(`~/.msg/loop/journal.jsonl`)을 서버가 읽기만 — 컨트롤 0 규칙 유지.
- **분석** (닫힌 폴드 `details.sr-fold`): 섀도 규칙 C1~C4의 기술 통계 표(n, 평균 순R, MAE 중앙값, 비용), 가설 상태(`registered/shadow/evaluated`), 다중검정 `familyTests`. 추천과 분리: 폴드 제목에 "미검증 · 연구용".
- 서버: `GET /api/hub/loop?symbol=` 읽기 전용(파일 → JSON), `HubPage` props로 주입. 쓰기 라우트 없음.

## 7. 다음 개선 (오너 결정 필요 항목 표시)

1. **체결 클라이언트 확장** — `userTrades`에 `id/orderId/startTime` 페이지네이션 + `BinanceFill.id`. 읽기 전용이지만 요청량 증가 → 오너 결정(가중치 한도 `WEIGHT_CEILING 1800`).
2. **봉 캐시** — 연구소 `fcv`를 오프라인 파일로 저장해 `enrich`를 재현 가능하게 (새 크론 없이 잡 안에서).
3. **1D MA200 피드** — 현재 어느 피드에도 없음. 연구소 fcv에 `tf=1d` 요청이 가능하면 그걸로.
4. **저널 파일** — `~/.msg/loop/journal.jsonl` 형식 확정 후 서버 읽기 라우트.
5. **cblabx 쪽**(변경은 그쪽 오너 승인): 정지 상태를 state.json에 노출, `RULE_FILES`에 v3·zoo3·pause 추가, `summary.json` 재계산, 시간 손절, 갭 체결.
