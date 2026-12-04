# msg-loop (systemd --user)

The 자가 개선 루프 ticks from a user timer. The repo ships the units; nothing installs or enables them.

Install, after the owner OKs the deploy:

```sh
mkdir -p ~/.config/systemd/user
cp ~/ai-msg/deploy/systemd/msg-loop.service ~/ai-msg/deploy/systemd/msg-loop.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now msg-loop.timer
```

The timer alone does nothing until the switch is on: either 개요 → 자가 개선 루프 → 켜기 in the hub, or
`cd ~/ai-msg && npx tsx scripts/msg-loop.ts on`.

- Status: `npx tsx scripts/msg-loop.ts status`, `systemctl --user list-timers msg-loop.timer`, `journalctl --user -u msg-loop`.
- Every decision: `~/.msg/loop/decisions.jsonl`.
- Stop now: `npx tsx scripts/msg-loop.ts kill` (or 즉시 정지 in the hub) writes `~/.msg/loop/KILL`. Only removing it by hand
  (`rm ~/.msg/loop/KILL`) lets the loop run again.
- Uninstall: `systemctl --user disable --now msg-loop.timer`.

# 보스 · 사용량 감사 (systemd --user)

| unit | when (KST) | does |
|---|---|---|
| `msg-boss.timer` | 09:00 · 13:00 · 18:00 | `msg-boss.ts scan` — 반복 실수 → `~/.claude/CLAUDE.md`·`~/.codex/AGENTS.md` 의 "반복 실수 규칙" (backup `*.bak-boss-*` first), 다음 REPORT 점검 항목, 머지 대기 승인함 |
| `msg-boss-weekly.timer` | Fri 21:00 | `msg-boss.ts weekly` — `~/wiki/log/boss/<day>.md` + 개요 한 줄 |
| `msg-usage-audit.timer` | Fri 20:30 | `msg-usage-audit.ts run` — `~/wiki/log/usage-audit/<day>.md` + 승인함 초안. 정지·삭제는 하지 않음 (제안만) |

```sh
cp ~/ai-msg/deploy/systemd/msg-{boss,boss-weekly,usage-audit}.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now msg-boss.timer msg-boss-weekly.timer msg-usage-audit.timer
```

Try without writing: `npx tsx scripts/msg-boss.ts dry`, `npx tsx scripts/msg-usage-audit.ts dry`, `npx tsx scripts/msg-route.ts --file BRIEF.md`.

# msg-autopilot (systemd --user)

Every 10 minutes, one tick of `scripts/msg-autopilot.ts run` (src/server/hub/controls/autopilot.ts). On by default once
installed, unlike msg-loop. Each tick:
- stops leftover processes of jobs that already reported, but only ones the job folder's pid file proves it started;
- resumes stalls once;
- ships DONE ai-msg worktree branches (rebase, test, build, ff-merge, restart ai-msg.service);
- files one approval for other repos;
- sends fix jobs for blocked work an agent can fix.

Limits: 12 launches a day, 4 of its own jobs at once.

```sh
cp ~/ai-msg/deploy/systemd/msg-autopilot.service ~/ai-msg/deploy/systemd/msg-autopilot.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now msg-autopilot.timer
```

- Dry run: `cd ~/ai-msg && npx tsx scripts/msg-autopilot.ts dry`. Status: `… status`, `journalctl --user -u msg-autopilot`.
- Stop: `touch ~/.msg-autopilot.stop` (checked first every tick; remove it by hand to resume).
- Log: `~/wiki/log/autopilot/YYYY-MM-DD.md`, `~/.msg/autopilot/ticks.jsonl`, and the activity line `msg-autopilot`.

# msg-health (systemd --user)

Every minute, `scripts/msg-health.ts run` (src/server/health/): ai-msg's /healthz, the 개요 page and its data
(승인 요청, 작업 기록), its open file count (주의 2000, 위험 5000), memory, the last 5 minutes of its journal, restarts; the
deploy queue (15 min unserved), ~/jobs (timed out without REPORT, stalled 30 min), the disk and the MSG timers. Result:
`~/.local/state/msg-health/latest.json` (the 개요 「서버 상태」 and the HUD read it), `history.jsonl` (2 MB, then
`history.1.jsonl`), `actions.jsonl`.

Action, only for ai-msg: 위험 for 3 minutes (fd ≥ 5000, /healthz failing, data API empty) → one
`deploy:request ai-msg-bot <serving commit>` (plain restart via the queue, at most once per 30 min, skipped when the queue
already holds a restart). Still 위험 after that restart → one 확인 필요 card in the 승인함, no second restart.

```sh
cp ~/ai-msg/deploy/systemd/msg-health.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now msg-health.timer
```

Look without acting: `npx tsx scripts/msg-health.ts dry`. Stop: `systemctl --user disable --now msg-health.timer`.

# msg-infra-health (systemd --user) — 개요 맨 위 인프라 상태판

Read-only collector, every 3 minutes → `~/.local/state/msg-infra/infra_health.json` (schema `msg-infra-health/1`). The hub's
`GET /api/hub/infra` merges it with Quant's file (`~/quant-status/infra_health.json`, else the newest `infra_health_YYYYMMDD.json`;
read only) by freshest timestamp per device. Not a Grok Bot routine. Never restarts/stops anything, no AWS credentials or S3,
no sudo, no Telegram.

```sh
mkdir -p ~/.local/share/msg-infra ~/.config/systemd/user
cp ~/ai-msg/scripts/infra-health/collect.py ~/.local/share/msg-infra/collect.py   # re-copy after changing the script
cp ~/ai-msg/deploy/systemd/msg-infra-health.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now msg-infra-health.timer
```

- Try once: `python3 ~/.local/share/msg-infra/collect.py` (or `MSG_INFRA_DIR=/tmp/x python3 …` to write elsewhere).
- Uninstall: `systemctl --user disable --now msg-infra-health.timer`.
- Computers it reads: this server, MacBook (`ssh max-macbookpro`), Mac mini (`max@100.72.114.70`), `ob-collector`, `bithumb-han`,
  `bithumb-bswife` — only the ones that already have ssh access. A host it cannot read is shown 「확인 불가」, never healthy and never "off".
  Never add the old MacBook (100.110.43.111 / `m4max` / `macbook-m4max`).
