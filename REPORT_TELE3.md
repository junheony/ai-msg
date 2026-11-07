# REPORT_TELE3 — quality_issues in both shapes, X 영어 원글 kept Telegram-free

Branch `feat/yapping-telegram`, tree `~/ai-msg-tele` only. Nothing was merged, deployed, restarted or pushed. `~/yapping-bot` was not touched, and no `.env`, token or auth file was opened. `/api/tg_status` is still the Telegram source in practice. `hub_summary.telegram` stays an optional path that is tested but not relied on.

## Commits
- `06f5697` feat(hub): 야핑봇 quality_issues in both shapes, X own block stays Telegram-free
- (this report) docs: REPORT_TELE3

## Test / build results
| Check | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm test` | **398 files, 5114 tests passed** (5102 before this work; 12 new) |
| `npm run build` | pass (bundle check included) |
| `npm run build:server` | pass |

## Changes

### 1. `hub_summary.telegram.quality_issues`: both shapes
- **Accepted per entry, mixed freely in one list:**
  - **A:** `{ post_url, findings[], certainty: confirmed|suspected, fix_status, lane? }`
  - **B:** `{ post_id, issue, fix_status }`. `post_id` can be `795`, `"795"`, `"#795"` or a post link. `issue` can be a string or a list.
- **Post number:** every entry gets one, taken from the link or from `post_id`. This number is the merge key for the #795/#796 fallback. When both sides have a link, the links are compared instead, so the same number on another channel does not collide.
- **A shape-B entry for #795 or #796:**
  - It retires the owner-review entry and borrows that entry's link.
  - For any other number, a link is used only when exactly one public post in the send log has that number.
  - Otherwise it shows as 「게시물 #n · 링크 없음」.
- **Private chats** (`t.me/c/…`, or a non-public `channel` next to the id) never show a number or a link.
- **Certainty in plain Korean:** 확인됨, 의심, and 확실도 미수집 when the bot gives none. Shape B never carries a certainty, so it always shows 확실도 미수집. The old 「확인 전」 label was too close to 확인됨.
- **Tests:**
  - shape A
  - shape B mapping onto #795/#796
  - shape B with a send-log match, and with none
  - mixed A+B retiring both owner entries
  - B for #796 only, which keeps the #795 owner entry
  - private ids hidden
  - UI labels

### 2. X 영어 원글: no Telegram data, cautious stage, 미수집 for nulls
- **Telegram data:** verified that the block reads only the hub summary and never `/api/tg_status`. Two tests now pin this:
  - collector: summary down, Telegram up → every X figure 미수집
  - pure: a summary with only Telegram figures → every X figure 미수집
- **Stage:** goes past 준비 only when `x_own.stage` says exactly so. `"on"` used to map to 운영 and now reads 확인 불가; so does `"enabled"`. Posted slots, counts and experiment stages never raise the lane's stage. With no stage from the bot it stays 미수집.
- **Explicit nulls:** a count that `x_own.today` sends as `null` (posted, cap, prepared, failed) reads 미수집. It no longer falls back to the posting-lane count. A missing key still falls back as before.
- **Cap:** when the post count is known but the cap is not, the line reads 「하루 한도 미수집」 instead of borrowing another reason.

## Not done
No browser check at 360 / 1920 px (no Playwright, per the rules). The UI changes are text only, inside existing elements, so the layout is unchanged.

STATUS: DONE
