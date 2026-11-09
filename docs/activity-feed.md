updated: 2026-11-09, source: src/server/hub/controls/activity.ts, jobs.ts (runItem/reportStatus), next.ts, loop.ts, loop-learn.ts, deploy/systemd/

# Bot activity feed and job folders (what the hub overview reads)

The overview's **에이전트가 한 일** (what got done) and **시간이 새는 곳** (where time leaks) are built from two read-only sources. The hub never writes, moves or trims either one. No secrets here, and none belong in either source: the hub masks token-looking strings, but a bot must not write them in the first place.

## 1. Job folders: `~/jobs/<name>/`
| file | read as |
|---|---|
| `BRIEF.md` | title (first `# ` heading); `작업 폴더: ~/x` line = where the work happens (used for 다음 작업) |
| `REPORT.md` | **last `STATUS:` line wins.** `DONE`, `DONE_*`, `VALIDATED`, `VERIFIED` → 완료. `BLOCKED: <이유>` → 막힘 (the reason is shown in 시간이 새는 곳). `PARTIAL: <이유>` → 일부. `RUNNING`/`WIP` → not final. The first prose paragraph is the one-line summary. The `다음 단계` / `남은 약점` / `후속` / `Next steps` sections feed 다음 작업. |
| `PROGRESS.md`, `run.log` | mtime only. No final STATUS and either file touched within **20 min** → 진행 중, even without a pid file. |
| `account.txt` | `a|b|c|codex|hermes` → engine label |
| `pid.txt`, `*.pid` | live process → 진행 중; the hub may SIGTERM it only when guard.ts allows |
| `msg-job.json` | written by the hub's own launches (engine, cwd, `nextOf`, `loop`) |

Source tag: a folder without `msg-job.json` is shown as **그록봇 · `<folder name>`**. Hub-launched folders show their mode, `~/ai-msg-*` worktrees show 워크트리.

## 2. Activity lines: `~/.msg/activity/<bot>.jsonl`
Any bot can report work without a job folder. Append one JSON object per line:

```json
{"ts":"2026-11-09T05:28:00+09:00","bot":"grok-nexus","title":"NEXUS 유닛 실패 원인 조사","status":"done","detail":"재시작 루프 원인: …","job_dir":"~/jobs/20261109-nexus"}
```

| field | required | rule |
|---|---|---|
| `ts` | yes | ISO 8601 (or epoch ms). Older than 7 days or more than 5 min in the future → ignored |
| `bot` | yes | 1-40 chars: letters, digits, `. _ -` and space |
| `title` | yes | ≤160 chars shown |
| `status` | yes | `done` / `blocked` / `partial` / `running` / `info` |
| `detail` | no | ≤1000 chars shown. For `blocked`, this is the reason shown in 시간이 새는 곳 |
| `job_dir` | no | `~/jobs/<name>` (or just `<name>`). Ties the line to that folder; anything outside `~/jobs` is ignored |

- With `job_dir`: the folder's row gets the bot's name. The line sets the status only while the folder has no final `STATUS:` in REPORT.md (the report is the record).
- Without `job_dir`: the newest line per `bot`+`title` becomes its own row. There is no report to open; its detail is shown instead.
- `running` counts as 진행 중 for 6 h after its `ts`, then as ended.
- Bad lines (not JSON, unknown status, no title) are skipped silently. The hub reads the last 512 KB of at most 40 files.

Shell one-liner:
```sh
printf '%s\n' "{\"ts\":\"$(date -Iseconds)\",\"bot\":\"grok\",\"title\":\"쇼츠 점검\",\"status\":\"done\"}" >> ~/.msg/activity/grok.jsonl
```

## 3. 다음 작업 (next task from a report)
On a 완료 or 막힘 row, **다음 작업** drafts the next BRIEF:
- Items come from the REPORT's next-step sections. With none, a 막힘 row uses its BLOCKED reason.
- The draft keeps the work folder.
- The owner picks Claude (claude-pick) / Codex / Hermes, edits the draft and confirms twice.

A draft that asks for **merge, 배포, push, 삭제, restart or a trading control** is never started. It is filed to 승인함 (정하실 일) as a `generic` request from `owner(hub)` or `msg-loop`. The check is repeated on the server on the text actually sent.

## 4. 자가 개선 루프 (off by default)
State lives in `~/.msg/loop/`:
- `config.json`: `{enabled, enabledAt, dailyCap 6, chainCap 3, codexAtWeeklyPct 85, everyMin 10}`
- `state.json`
- `decisions.jsonl`: every decision, append-only
- `KILL`

A tick (`scripts/msg-loop.ts tick`, run by `deploy/systemd/msg-loop.timer` every 10 min) continues at most **one** job per tick. It only continues 완료 jobs that ended after the switch went on.

Safeguards:
- **KILL file** → stop and SIGTERM running loop jobs. Only a manual `rm` re-enables.
- **Daily cap** of 6 launches.
- **One loop job at a time.**
- **Chain depth cap** of 3.
- **Same failure twice** (same BLOCKED reason, numbers and paths ignored) → stalled, shown in 시간이 새는 곳.
- **Risky draft** → 승인함.
- **Linked git worktree only.** The work folder's `.git` must be a file, so the main `~/ai-msg` checkout and job folders are skipped.
- **Engine choice:** Claude via claude-pick. Codex when that seat's weekly use is ≥85% or no seat is free. Wait when neither can run.

Install steps: `deploy/systemd/README.md`. Units are not installed by the repo.

## 5. What the loop learns (`loop-learn.ts`)
Learning runs only while the loop is on. It never changes a decision; an error in it is skipped.

| file | written | read |
|---|---|---|
| `metrics.jsonl` | one line per loop job once it ends: `{ts, run, root, depth, engine, status, durationMs, blockedMs, tests:{passed,failed,total,passRate}\|null, ownerRejected, ownerReverted}` | the overview's 자가 개선 루프 fold (마지막 측정); later stages |
| `lessons.jsonl` | `{ts, kind: rejected\|reverted\|manual, ref, title, note}`. Sources: drafts from `msg-loop` / `owner(hub)` that the owner **rejected** in 승인함 (note = the rejection note); `Revert "…"` commits in a loop job's worktree since it started (`git log`, read-only); `msg-loop lesson "<what not to do>" ["<why>"]` | **every** 다음 작업 draft (hub button and loop) gets the newest 8 as `## 지난 거절·되돌림 (자동 포함)`. That section is never judged for risk |
| `hooks.json` | by hand: `{"preview":{"enabled":false},"batchApproval":{"enabled":false,"at":"09:00"}}` | stage 2 plug points (`LoopDeps.stage2`). A switch on with nothing plugged in changes nothing |

- `tests` is the last test count the REPORT states. These forms are read: vitest `Tests  2 failed | 5293 passed (5295)`, `12 passed, 1 failed`, `통과 40/42`.
- `blockedMs` is how long a 막힘/일부 end had waited when it was measured.
