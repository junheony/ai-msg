# BRIEF_TELE — Telegram ops & quality section in the @cblabx (yapping) hub tab

## Outcome
The owner opens the @cblabx tab and, in one glance, sees how Telegram is operating and whether its quality bar ("진짜 중요하고 흥미로운 소식만") is being met:
- Per channel x lane, today (KST): posted (success), failures, attempts, last successful send, last failure.
- Candidates / rejected (with reasons) / pass rate when known; queue (pending) count.
- Quality issues with each fix status clearly distinguished as 준비 / 테스트 / 운영반영 (and 미적용 = not_applied).
- Recent posts linking to the Telegram post and its source.

## Data (read-only)
- Existing: GET http://127.0.0.1:8095/api/tg_status -> enabled, today_by_channel (a LIST of lanes per channel, NOT counts), today_by_lane, recent[] (time, channel, lane, message_id, ok, source URL), binance_ann. Derive today per channel x lane counts from `recent` (KST day). hub_summary has no telegram section yet.
- Build a typed adapter + fixture that ALSO accepts these planned hub_summary.telegram fields when they appear (prefer them over derivation): as_of, timezone, policy, policy_enforcement_status (e.g. not_applied), today.by_channel_lane[{channel, lane, attempts, success, failure, last_success_at, last_failure_at}], pending{count, source}, sourcing{candidates, rejected, pass_rate (nullable), unavailable_reason}, observed_rejections[{reason, count}] (label as partial observation / 부분 관측), recent[{at, channel, lane, ok, telegram_url, source_url}], quality_issues[{post_url, findings[], certainty, fix_status: not_applied|prepared|testing|live}], coverage. Export the TypeScript type and document it at the top of the adapter file.
- Current reality: 4 sent today, 0 failures, queue 0. Candidates/rejected/pass_rate are UNKNOWN -> show 미수집 with a short human reason, never 0. Zero queue-drop/curate records must NOT be presented as "탈락 0".
- Any missing field shows 미수집 or 확인 불가, never a fake zero.
- Public vs private channels: public may link t.me/<name>/<id>; private ones are shown as "비공개 그룹" and their numeric ids must NEVER be rendered or sent to the UI.
- Fixture quality issues (fix_status not_applied for both):
  - https://t.me/cblaboratory/795 — storyline lane: no photo relevance check (image URL / inflow branch undetermined), allows ~임/~함 endings.
  - https://t.me/cblaboratory/796 — hot lane: a game joke misclassified as an important OpenAI update (confirmed).

## Constraints
- Branch feat/yapping-telegram in this worktree only. No merge to main, no deploy, no restart, no force push. Commit on branch.
- Read-only: no send/delete/retry buttons; never call mutating endpoints; never print or store tokens/secrets.
- Korean UI, commercial-grade, no green accent, no AI slop, no developer-facing text in the UI. Works 360-1920 (incl. ~980), light and dark.
- Follow existing hub patterns (src/server/hub/yapping*.ts, src/ui/hub/Yapping*.tsx). Add adapter tests (derivation from recent, unknowns -> 미수집, private id redaction, fix status mapping). Full test suite must pass.
- Screenshots at 1440 and 390 (dark; plus light 1440) saved to ~/ai-msg-tele/shots-tele/.
- Write REPORT_TELE.md: what changed, files, tests result, commit hash, shot paths, the final adapter schema, ending with a line `STATUS: DONE` or `STATUS: BLOCKED`.
