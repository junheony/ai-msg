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
