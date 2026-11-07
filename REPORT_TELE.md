# REPORT_TELE — Telegram 운영 · 품질 in the @cblabx (야핑봇) tab

Branch `feat/yapping-telegram`, commit **8683222**. Nothing was merged, deployed, restarted or pushed.

## What changed
- **New section: 「Telegram 운영 · 품질」.** It sits right under the growth row, so it is visible at a glance. It shows, top to bottom:
  - **Quality bar:** 「진짜 중요하고 흥미로운 소식만」, with whether automatic enforcement is applied. Today that reads 미수집; with the planned summary it reads 미적용.
  - **Four figures:** 오늘 발송 성공 (with 시도), 실패, 대기열, 통과율. A value that is not known reads **미수집** plus a short reason. It never reads 0.
  - **채널 × 레인 · 오늘 (KST) table:** 시도 / 성공 / 실패 / 마지막 성공 / 마지막 실패. Rows with failures sort first, then public channels, then private groups. On a phone each row folds into a compact card.
  - **품질 이슈:** the post link, lane, certainty (확인됨 / 의심) and findings. Each fix status is shown as a 준비 → 테스트 → 운영반영 track, with **미적용** in amber when no step is reached.
  - **후보 · 탈락:** 후보, 탈락 and 통과율 are 미수집 with a reason. 탈락 사유 is labelled **부분 관측**. An empty list says 「탈락이 없었다는 뜻은 아니에요」, so it is never shown as 탈락 0.
  - **최근 발송 (8):** a Telegram link (public channels only) and the source link. A private group shows 「비공개 그룹 · 링크 없음」.
- When the Telegram section is present, the old 「Telegram 미러」 feed is dropped from the bottom feeds. The section's own recent list replaces it.
- **Read-only.** The only new upstream call is `GET /api/tg_status` (30 s cache, failures cached too). There are no buttons, no mutating endpoints and no tokens.

## Live data today vs. what is shown
`/api/tg_status` at 15:05 KST: 4 sends today, 0 failures. These are @cblaboratory 핫 이슈 + 스토리라인, @blockschool 데이터, and 비공개 그룹 핫 이슈. `today_by_lane` sums to the same numbers, so the day is marked complete. tg_status has no queue figure and no candidate or rejection figures, so 대기열, 후보, 탈락 and 통과율 read 미수집.

Quality issues: hub_summary has no `telegram.quality_issues` yet. Until it does, the section shows the owner review log in `TELEGRAM_REVIEW_LOG`, labelled 「운영자 검수 · 11월 7일」:
- `t.me/cblaboratory/795`: 스토리라인, 의심, 미적용. There is no photo relevance check (the image source and inflow branch are not settled), and ~임/~함 endings are allowed.
- `t.me/cblaboratory/796`: 핫 이슈, 확인됨, 미적용. A game joke was misclassified as an important OpenAI update.

The bot's own list replaces this log entirely once it ships. **This log is hard-coded, so when a fix moves forward its status will not update by itself.** Either ship `hub_summary.telegram.quality_issues` or edit the constant.

## Files
- `src/server/hub/yapping-telegram.ts` (new): the adapter. Its top-of-file doc describes the planned `hub_summary.telegram` contract, and it exports `HubSummaryTelegram`.
- `src/server/hub/yapping-telegram.test.ts` (new): 18 adapter tests.
- `src/ui/hub/YappingTelegram.tsx` and `YappingTelegram.test.tsx` (new): the section and 3 UI tests.
- `tests/fixtures/yapping-telegram.ts` (new): the real tg_status shape with a **made-up** private id, plus the planned summary for the same moment (queue 0, sourcing unknown, both issues not_applied).
- `src/shared/hub-types.ts`: adds `HubMode.telegram` and the `YappingTelegram` / `YappingTg*` types.
- `src/server/hub/yapping.ts`, `yapping-summary.ts`, `shared.ts`: pass `hub_summary.telegram` through as sent, read tg_status alongside the summary, and add a `/api/tg_status` source line.
- `src/server/hub/yapping.test.ts`: the collector now also answers tg_status (4 fetches).
- `src/ui/hub/YappingHome.tsx`, `yapping.css`: placement and styles. No green: success is neutral ink, warnings are amber, and fix steps use the mode accent.
- `scripts/qa/yapping-preview.ts` (`TG=derived|summary`) and `yapping-capture.mjs` (`SCHEME=light`).

## Adapter output schema (`YappingTelegram`, what the page receives)
```ts
type YappingTgChannel = { kind: 'public'; handle: string } | { kind: 'private'; label: string }; // '비공개 그룹', '비공개 그룹 2', …
type YappingTgFixStatus = 'not_applied' | 'prepared' | 'testing' | 'live' | 'unknown';         // 미적용 · 준비 · 테스트 · 운영반영 · 확인 불가
type YappingTgValue = { value: number; reason: null } | { value: null; reason: string };         // null → 미수집 + reason
interface YappingTgLaneRow { channel: YappingTgChannel; lane: string; attempts: number|null; success: number|null; failure: number|null; lastSuccessAt: string|null; lastFailureAt: string|null }
interface YappingTgPost { at: string; channel: YappingTgChannel; lane: string; ok: boolean|null; telegramUrl: string|null; sourceUrl: string|null; title: string }
interface YappingTgIssue { postUrl: string|null; lane: string|null; findings: string[]; certainty: 'confirmed'|'suspected'|'unknown'; fix: YappingTgFixStatus }
interface YappingTelegram {
  origin: 'summary' | 'derived' | 'none'; reason: string | null; asOf: string | null; day: string /* KST YYYY-MM-DD */;
  enabled: boolean | null; policy: string | null; policyStatus: YappingTgFixStatus | null;
  today: { rows: YappingTgLaneRow[]; attempts: number|null; success: number|null; failure: number|null; complete: boolean|null };
  pending: YappingTgValue & { source: string | null };
  sourcing: { candidates: YappingTgValue; rejected: YappingTgValue; passRate: YappingTgValue /* 0–1 */ };
  rejections: { items: { reason: string; count: number }[]; reason: string | null };   // 부분 관측
  recent: YappingTgPost[];
  issues: { items: YappingTgIssue[]; origin: 'summary' | 'review' | 'none'; reviewedOn: string | null };
  coverage: string | null;
}
```
Planned input it accepts, preferred field by field over derivation:
`hub_summary.telegram = { as_of, timezone, policy, policy_enforcement_status, today.by_channel_lane[{channel, lane, attempts, success, failure, last_success_at, last_failure_at}], pending{count, source}, sourcing{candidates, rejected, pass_rate, unavailable_reason}, observed_rejections[{reason, count}], recent[{at, channel, lane, ok, telegram_url, source_url, headline?}], quality_issues[{post_url, findings[], certainty, fix_status, lane?}], coverage }`

Rules:
- A section sent as `{error}` falls back to tg_status.
- `pass_rate` is read as 0–1. A value between 1 and 100 is taken as a percent. If no rate is sent, it is computed from candidates and rejected.
- `fix_status` also accepts the aliases ready, deployed, applied and none.
- A Telegram link is kept only as `https://t.me/<public handle>/<id>` for that same public channel. `t.me/c/…` links are dropped.
- A source link must be plain https with no credentials.

## Tests
- `npx vitest run --maxWorkers=3`: **396 files, 5080 tests passed.**
- The new tests cover:
  - deriving counts from `recent` by KST day, including the 23:59 / 00:00 boundary
  - failure counts and times
  - an incomplete day, where `today_by_lane` exceeds the log
  - unknowns becoming 미수집 with a reason, never 0
  - private ids, message ids and `t.me/c` links never reaching the output or the HTML
  - numbering of multiple private groups
  - fix status mapping and the rendering of all four stages
  - an empty rejection list not rendering as 탈락 0
  - planned summary fields taking precedence
  - the 30 s fetch cache, including failures
  - the URL guards
  - the UI having no buttons, forms or inputs
- `npx tsc --noEmit`, `npm run build`, `npm run build:server` and `node scripts/contrast-check.mjs` all pass.

## Screenshots (`~/ai-msg-tele/shots-tele/`)
All shots are full-page, fixture-driven through the read-only preview host on port 9393.
- Today's live shape (derived from tg_status):
  - `yapping-tele-dark-w1440.png`
  - `yapping-tele-dark-w390.png`
  - `yapping-tele-light-w1440.png`
  - `yapping-tele-light-w390.png`
- With the planned `hub_summary.telegram`:
  - `yapping-tele-summary-dark-w1440.png`
  - `yapping-tele-summary-dark-w390.png`
  - `yapping-tele-summary-light-w1440.png`

The capture audit found no page overflow and no stacked text at 1440, 980, 390 or 360. 980 and 360 were checked during iteration but are not saved.

## Notes
- A send older than the 15-entry `recent` log cannot be attributed to a channel. In that case the totals still come from `today_by_lane` and the table says 「채널별 수치는 일부예요」.
- `BRIEF_TELE.md` was committed with the work.

STATUS: DONE
