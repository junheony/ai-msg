# 좋은자리 후보 · 전략 근거 레지스트리 (fail-closed)

MSG Trading 요약의 **좋은자리 후보**는 기본값이 "추천 없음"입니다. 자리 피드(`~/.local/state/lab_entry_zones.jsonl`, 보조로 `entry_feed_v1/out/feed.json`)의 행은 모두 **원시 탐지 · 미검증**으로만 다뤄지고, 추천은 아래 레지스트리의 **검증된 근거 기록**을 참조하는 자리에만 붙습니다. 코드: `src/server/hub/strategyEvidence.ts`(판정) · `src/server/hub/labDesk.ts`(`recommended` / `raw` 분리) · `src/ui/hub/TradingLab.tsx`(`ZoneBoard`).

## 레지스트리 파일

- 위치: `<configDir>/strategy-evidence.json` (MSG 설정 디렉터리, 읽기 전용 · 선택). MSG는 이 파일을 쓰지 않습니다.
- 없으면: 근거 없음 → 추천 0. 읽기 실패·JSON 오류·스키마 불일치도 추천 0 (사유 코드만 다름).
- 허용 목록, 임계값, 등급표는 없습니다. 피드 행의 `pass`/`PASS`/`grade`/`verified`/`accounting_valid` 같은 플래그는 **읽지 않습니다**.
- **v2**: 메타데이터가 다 있어도 추천되지 않습니다. 기록 자체의 `decision`이 `accepted`여야 하고, 기록이 선언한 `acceptancePolicy`의 **모든** 기준을 MSG가 `results.metrics`(OOS 구간 측정값)로 다시 평가해 통과해야 합니다. 임계값은 전부 기록의 것이며 MSG가 정하는 값은 없습니다. 지는/실패한 전략은 필드가 완전해도 거부됩니다.

```json
{
  "schema": "msg_strategy_evidence_v1",
  "records": [
    {
      "evidenceId": "ev-example-0001",
      "strategyId": "EXAMPLE_sr_retest_v5",
      "version": "5.2.0-example",
      "configHash": "sha256:<64 hex>",
      "universe": { "exchange": "binance-usdm", "symbols": ["BTCUSDT", "ETHUSDT"] },
      "costModel": { "takerFeeBps": 5, "slippageBps": 3, "fundingIncluded": true },
      "trainWindow": { "from": "2026-03-11T00:00:00Z", "to": "2026-09-07T00:00:00Z" },
      "evaluation": { "kind": "out_of_sample", "independent": true, "reusedHistoricalOos": false,
                      "window": { "from": "2026-09-07T00:00:00Z", "to": "2026-11-05T00:00:00Z" } },
      "sampleSize": 240,
      "result": { "at": "2026-11-06T00:00:00Z", "validUntil": "2026-11-12T00:00:00Z" },
      "accountingValid": true,
      "provenance": { "source": "EXAMPLE ledger", "path": "example/evidence/ev-example-0001.json" },
      "acceptancePolicy": { "id": "EXAMPLE_policy_test", "version": "1-example",
                            "criteria": [ { "metric": "sampleSize", "op": ">=", "threshold": 100 },
                                          { "metric": "netReturnPct", "op": ">", "threshold": 0 },
                                          { "metric": "profitFactor", "op": ">=", "threshold": 1.2 },
                                          { "metric": "maxDrawdownPct", "op": "<=", "threshold": 15 } ] },
      "results": { "window": { "from": "2026-09-07T00:00:00Z", "to": "2026-11-05T00:00:00Z" },
                   "metrics": { "sampleSize": 240, "netReturnPct": 7.5, "profitFactor": 1.45, "maxDrawdownPct": 8.2 } },
      "decision": { "status": "accepted", "decidedBy": "EXAMPLE research desk", "decidedAt": "2026-11-06T01:00:00Z", "policyId": "EXAMPLE_policy_test" }
    }
  ]
}
```

위 값은 전부 **예시**입니다 (`src/server/hub/__fixtures__/strategy-evidence.ts`). 기준 4개와 임계값도 테스트용으로 지어낸 것이며 어떤 실제 기준도 아닙니다.

## 자리 행의 참조 필드

피드 행이 추천 후보가 되려면 세 필드를 **모두** 써야 합니다: `evidence_id`(기록 id), `strategy_id`, `config_hash`. 기록의 `strategyId`/`configHash`와 **정확히** 같아야 하며, 하나라도 없으면 `zone-ref-incomplete`, 다르면 `evidence-conflict`.

## 판정 기준 (순서대로, 첫 실패가 사유)

| 단계 | 사유 코드 | 뜻 |
|---|---|---|
| 레지스트리 없음 | `evidence-unavailable` | 파일/`configDir` 없음 → **미제공** (거부가 아님) |
| 레지스트리 읽기 실패 | `evidence-read-error` | 읽기 예외 (권한, I/O) → 미제공 |
| 레지스트리 형식 오류 | `evidence-unparseable` | JSON 오류 · `schema`≠`msg_strategy_evidence_v1` · `records` 배열 아님 · 2 MB 초과 |
| 행에 참조 없음 | `no-evidence-ref` | `evidence_id` 없음 (레거시 피드 전부 여기) |
| 참조 대상 없음 | `evidence-not-found` | 그 id의 기록 없음 |
| 중복/불일치 | `evidence-conflict` | 같은 `evidenceId` 기록 2개 이상, 또는 행의 strategy/config가 기록과 다름 |
| 참조 불완전 | `zone-ref-incomplete` | 행에 `strategy_id` 또는 `config_hash` 없음 |
| `strategyId` | `missing-strategy-id` | 비어 있음 |
| `version` | `missing-version` | 비어 있음 |
| `configHash` | `missing-config-hash` | 없거나 `알고리즘:16+hex` 형식이 아님 (`latest`, `v2` 불가) |
| `universe` | `missing-universe` | 비어 있음 |
| `costModel` | `missing-cost-model` | 비어 있음 |
| `evaluation` | `missing-eval-window` | `kind`≠`out_of_sample`, `window.from/to` 없음 또는 from ≥ to |
| 독립성 | `eval-not-independent` | `independent !== true` 또는 `reusedHistoricalOos !== false` (과거 OOS 재사용 불가) |
| `trainWindow` (v2) | `missing-train-window` | 학습(적합) 구간 `from/to` 없음 또는 from ≥ to |
| 구간 분리 (v2) | `eval-overlaps-train` | `train.from < eval.to && eval.from < train.to` (한 순간이라도 겹침; 끝점이 맞닿는 것은 허용) |
| `sampleSize` | `missing-sample-size` | 양의 정수 아님. **표본 수만으로는 절대 통과하지 않음** — 정책의 기준 하나로만 쓰일 수 있음 |
| `result.at` / `result.validUntil` | `missing-result-date` | 날짜 없음 |
| 만료 | `expired` | `result.validUntil` ≤ 지금, 또는 자리 자체의 `valid_until` 지남 |
| `accountingValid` | `accounting-invalid` | 기록의 값이 정확히 `true`가 아님 (호출자/행의 불리언은 무시) |
| `provenance` | `missing-provenance` | `source` 또는 `path` 없음. 경로는 **표시용**일 뿐 열지도 검사하지도 않음 |
| `decision` (v2) | `decision-not-accepted` | `status`가 정확히 `accepted`가 아님(`rejected`/`pending`/없음/다른 단어), 또는 `decidedBy`/`decidedAt`/`policyId` 중 하나라도 없음, 또는 `policyId` ≠ `acceptancePolicy.id` |
| `acceptancePolicy` / `results` (v2) | `policy-or-results-missing` | 정책 `id`/`version` 없음 · `criteria` 비었거나 배열 아님 · 기준에 `metric`/`threshold`(수)/`op`(`>=`,`>`,`<=`,`<` 중 하나) 빠짐 · `results.metrics` 없음 · 기준이 가리키는 metric 값 없음(수 아님) · `results.window` ≠ `evaluation.window` (다른 구간의 측정값) · `results.metrics.sampleSize`가 있는데 기록의 `sampleSize`와 다름. UI: **판정 기준/검증 결과 미제공** |
| 기준 평가 (v2) | `policy-failed` | 기준 하나라도 `value op threshold`가 거짓. `decision`이 `accepted`인데 기준이 실패하면 **충돌**로 보고 역시 이 사유로 거부. `sampleSize` 기준의 값은 기록의 `sampleSize` |

**미제공 vs 거부**: `evidence-*` 세 코드는 레지스트리 자체의 상태(없음·읽기 실패·형식 오류)라서 UI가 "근거 파일 없음 (미제공)" / "읽기 실패"로 말합니다. 나머지는 기록 또는 행이 기준을 못 채운 **거부**입니다. 둘 다 추천 0.

## 응답 모양 (`TradingMerged.lab.zones`)

- `recommended: { zone, evidence }[]` — 추천 목록. 기본 추천 수는 **이 길이뿐**입니다.
- `raw: EntryZone[]` — 만료 전 피드 행(아이디당 최신, 최대 40). 추천 수에 절대 포함되지 않음.
- `denied: Record<사유, 수>` · `evidence: { status: absent|error|ok, records }`.

## 화면

- 기본: 추천 0이면 `검증 근거를 충족한 전략 없음 · 추천 없음` + 미추천 사유별 수.
- 원시 피드는 접힌 `원시 탐지 · 미검증 (N)` 폴드 안에만, 배지 `원시 탐지 · 미검증`, 가격 묶음 위 제목 `연구 탐지 수치 · 추천 아님`, 만료 표현은 `만료 전`(`유효` 아님). 버튼·폼 없음, 폴드가 유일한 조작.
- 추천 카드 배지는 `근거 기록 · 판정 기준 충족 (연구 기록)`. `검증 완료`, `투자` 같은 말은 쓰지 않습니다. 근거 줄에 판정 정책 id/버전, 충족한 기준 수, 판정자가 붙습니다.
- 응답의 `evidence`에 `trainWindow`, `decision{decidedBy, decidedAt, policyId}`, `policy{id, version, criteria[{metric, op, threshold, value}]}`가 추가됩니다 (`ZoneEvidence`, `ZoneCriterion`).
