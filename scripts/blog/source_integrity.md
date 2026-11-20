# source_integrity.py

네이버 조회수 패키지의 소스 무결성 검사. 고정 코드는 baseline 해시와 비교하고, 자동 갱신 JSON 은 해시 변경만 기록하며 읽기 계약을 검사한다.

## 사용법
```
python3 scripts/blog/source_integrity.py <inventory.json> <result.json>
```
- `inventory.json` 의 `source_sha256` (경로 → sha256) 이 baseline. 비었거나 형식이 틀리거나 고정 파일이 0개면 실패.
- 결과는 `<result.json>` 에 쓰고, 실패면 종료 코드 1.
- 테스트: `python3 tests/blog/test_source_integrity.py`.

## 출처 (provenance)
- 원본: `/home/max/jobs/20261120-1-2-blog-2/out/source_integrity.py`, `out/tests/test_source_integrity.py`, 설명 `SOURCE-INTEGRITY-FIX.md`.
- 원본 커밋: `eac68d6017eee937ebe18cb15916092254887252` (job 폴더 저장소, "fix: distinguish dynamic blog statistics from fixed source integrity").
- 이관본 `source_integrity.py` 는 원본과 바이트 동일 (sha256 `b393d063c7f7e2fa659fe8db5118e726182474b2cdee9e2cc06615ca17b6e0f5`).
- 테스트는 `sys.path` 한 줄만 바꿈 (`scripts/blog` 를 가리키게). 원본 sha256 `5d4ef51a…ce52`.
- 이관하지 않음: 원본 `out/tests` 의 다른 테스트, collector, 데이터.

## 고정 코드 해시 vs 동적 JSON 계약
| 구분 | 대상 | 검사 | 실패 조건 |
|---|---|---|---|
| 고정 | `DYNAMIC_JSON_PATHS` 에 없는 모든 경로 (naver_views.py, naver_learn.py, naver_stats.py 등) | sha256 이 baseline 과 같아야 함 | 누락·변조 |
| 동적 | 정확한 경로 `/home/max/.msg/blog/naver.json` 1개 | 해시 변경(`changed`)은 기록만. 같은 bytes 로 JSON 읽기(`read_ok`) 검증 | 누락·읽기 오류·잘못된 JSON·계약 위반 |

- 동적 계약(최소): 최상위 object, `updated_at` 비어있지 않은 문자열, `posts` list 이고 각 원소는 object 이며 `id` 가 비어있지 않은 str/int. 조회수 의미는 검증하지 않음.
- 분류는 정확한 경로 문자열로만 함. 이름이 같은 다른 디렉터리의 naver.json 은 고정으로 취급.
- 동적 파일의 해시 변경은 "바뀌었다"는 관찰일 뿐 누가 썼는지 증명하지 않으므로 `live_writes=0` 같은 주장을 하지 않는다.
