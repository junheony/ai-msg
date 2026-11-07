# REPORT_TELE2 — Telegram section v2 + X 영어 원글

Branch `feat/yapping-telegram`, tree `~/ai-msg-tele` only. Nothing was merged, deployed, restarted or pushed. `~/yapping-bot` was only read, for its schema. No `.env`, tokens or auth files were opened.

## Commits
- `70e7704` feat(hub): 야핑봇 X 영어 원글 block, review log as per-post fallback, plain source names
- (this report) docs: REPORT_TELE2

## Test / build results (after the changes)
| Check | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm test` (`vitest run --maxWorkers=3`) | **398 files, 5102 tests passed** (baseline before the work: 396 / 5080, also green) |
| `npm run build` | pass (bundle check included) |
| `npm run build:server` | pass |

One existing test (`HubPage.test.tsx`) had to change. It checked that a raw endpoint path appears in the 소스 상태 panel, and that path is now hidden on purpose (outcome 5).

Not done: no browser check at 360 / 1920 px. The brief rules out Playwright from the shell. Layout was checked against the CSS: the new block reuses the Telegram card's grid, which goes to 2 columns at ≤900 px, and its own mobile rules at ≤720 px stack the slot rows and use 2 metric columns. Please look at it in a real browser at both widths before merging.

## Schema used and where it was found
- **No Telegram or X own-content contract exists on the bot side.** `~/yapping-bot/app/main.py` `api_hub_summary` sends only replies, posts, actions, rising, sourcing and health. `~/yapping-bot/docs` and `~/wiki/bots/x-bot.md` say nothing about `hub_summary.telegram` or an X own section either.
- **Telegram:** the agreed contract is the planned `hub_summary.telegram` written down in v1. It lives in the top-of-file doc of `src/server/hub/yapping-telegram.ts` (`HubSummaryTelegram`), with the sample in `tests/fixtures/yapping-telegram.ts` (`tgSummaryFixture`). It is unchanged in v2. The section uses it field by field when present and falls back to `GET /api/tg_status` when it is absent or sent as `{error}`. New collector tests cover both cases end to end.
- **X 영어 원글:** a new planned contract, `hub_summary.x_own`. It is documented at the top of `src/server/hub/yapping-xown.ts` (`HubSummaryXOwn`), with the sample in `tests/fixtures/yapping-xown.ts`:
  ```
  x_own = { as_of, language, stage: off|prepared|testing|live, stage_note,
            today: { posted, cap, prepared, failed },
            plan: { day, slots: [{ at, state: planned|prepared|posted|skipped|failed, headline?, tweet_id? }] },
            metrics: { impressions, likes, replies, reposts },   // today's English originals only
            recent: [{ tweet_id, at, text, impressions, likes }],
            tests: [{ name, stage, note? }] }
  ```
  Until the bot sends this, the block reads two things the summary already has:
  - `actions.today.post` / `actions.caps.post`: the English-original lane, per `lanes.py` and `x_funnel.py`.
  - the newest `lane_posts` job's `summary_json.plan.slots` in `health.last_jobs`. The bot's `pending` + draft → 초안 준비, `pending` with no draft → 예정, `done` → 게시됨, `missed` → 건너뜀.

## What the page shows
- **X 영어 원글** (new, under the Telegram section):
  - **운영 단계:** a 준비 → 테스트 → 운영 track, plus a fixed line saying that 준비 and 테스트 are before posting and only 게시됨 means the post is live.
  - **Figures:** 오늘 게시됨 (with the daily cap), 초안 준비 · 게시 전, 실패, and 오늘 노출.
  - **게시 계획:** each slot with its state chip. 초안 준비 is dashed, 게시됨 is solid.
  - **반응 · 오늘**, **실험**, and **최근 영어 원글**.
- **Telegram 품질 이슈:** the bot's `quality_issues` win post by post. The hard-coded #795 / #796 entries in `TELEGRAM_REVIEW_LOG` show only for posts the bot has not reported. In a mixed list they carry a 「운영자 검수」 tag. The header reads 「운영자 검수 · 11월 7일 · 야핑봇 기록이 오면 대체돼요」. Each issue also gets its time and headline from the send log when that log still holds the post.
  - An **empty** bot list does **not** hide the owner review. It means "the bot reported nothing", not "the owner's findings are fixed". To retire an entry, the bot reports that post (with its fix status), or the constant is edited.
- **소스 상태 panel:** plain names (야핑봇 요약, 텔레그램 발송 상태, Rising 피드, 일별 지표, 야핑봇 서비스) instead of endpoint paths and "systemd". HTTP codes are dropped. The 「API … 캐시」 row is now 「갱신 주기」.
- No green anywhere. The new styles reuse ink, amber for warnings and failures, and the mode accent for 게시됨 and stage steps.

## What shows 미수집 today (live data, no `x_own`)
- **운영 단계** of the English lane. It is never inferred from post counts.
- **실패** count.
- **노출 / 좋아요 / 답글 / 재게시** for English originals. The summary's `posts.top` mixes all originals and has no language tag.
- **최근 영어 원글** list and **실험** (e.g. the English QT test due for review on 11-08).
- **초안 준비** when the last plan belongs to an earlier posting day (03:00 KST reset). It reads 「오늘 게시 계획이 아직 없음」.
- **Telegram** (unchanged from v1): 대기열, 후보, 탈락, 통과율, and the policy's 자동 적용 stage.

## What waits on the X bot API
1. `hub_summary.x_own` as above. In particular: `stage` (and `tests[]`), `today.failed`, `metrics` filtered to English originals, and `recent` English originals with their ids.
2. Optionally `tweet_id` on posted plan slots, so a 게시됨 slot links to the post. Today's `lane_posts` plan has no id, so those slots have no link.
3. `hub_summary.telegram` (v1 contract), especially `quality_issues[]`. Once the bot reports #795 and #796 with a `fix_status`, the hard-coded entries stop showing.

STATUS: DONE
