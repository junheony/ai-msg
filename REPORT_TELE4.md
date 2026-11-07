# REPORT TELE4 — X 영어 원글 counts without lane fallback

Branch: feat/yapping-telegram (tree ~/ai-msg-tele). Code only: no merge, deploy, restart or push.

## Commit
- `c7361700dd14f8c65972d0945a47ba5511e2add1` feat(hub): 야핑봇 X 영어 원글 counts only from x_own, no lane fallback

## Change
In `buildXOwn` (src/server/hub/yapping-xown.ts), the four counts (posted, cap, prepared, failed) now come only from
`hub_summary.x_own.today`. If a key is missing, is null, is invalid, or x_own is absent or `{error}`, the count shows
**미수집** with a reason (e.g. 하루 한도를 아직 받지 못함). Nothing falls back to other data.

Fallbacks removed (all in this block only):
1. posted → `actions.today.post` (posting-lane count)
2. cap → `actions.caps.post` (posting-lane cap)
3. prepared → the number of `prepared` slots in the latest `lane_posts` job plan, including the "today's service day only"
   check and its "오늘 게시 계획이 아직 없음" reason

Kept: when `x_own.plan` is absent, the `lane_posts` plan still appears as the schedule (slot list). It is no longer
counted. Other yapping sections (Telegram, actions, etc.) still use lane data as before. `failed` had no fallback.
`buildXOwn`'s `now` input is no longer read but stays in the signature. `xServiceDay` remains exported.

## Tests
- Updated/added: x_own absent (all counts 미수집 even though the fixture has lane post 0 / cap 2), x_own without
  `today`, an `{error}` x_own, a missing count key (`{posted:1}` → cap/prepared/failed 미수집; `{cap:2, failed:0}` →
  posted/prepared 미수집), all-null counts (existing), plan prepared slots never counted, the collector-level check,
  UI figures (all 미수집 without x_own; `1건 · 하루 한도 미수집` when only posted is sent).
- Targeted: 3 files, 40 tests passed.

## Checks
- `npm run typecheck`: pass
- `npm test`: 5116 tests / 398 files. Under the default worker count, three runs each had **1 different unrelated
  timing-sensitive failure**: ReplayTrainer key repeat, hub controls badge, and GrokEngine SIGKILL. Each passes on its
  own. The machine's load average was about 29 on 16 cores. `npx vitest run --maxWorkers=4`: **398 files, 5116 tests,
  all passed**.
- `npm run build`: pass
- `npm run build:server`: pass

STATUS: DONE
