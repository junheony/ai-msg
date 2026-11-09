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
