#!/usr/bin/env bash
# 공개 시세용 AWS 출구: 127.0.0.1:18081 (리눅스) → MacBook → ob-collector 의 SOCKS5 (ssh -D).
# AWS 에는 아무것도 설치하지 않는다(ssh 세션만). 키·서명 요청은 이 터널을 지나지 않는다(hub/binancePool.ts 가 공개 경로만 보냄).
# 한 번 실행:   scripts/binance-relay/aws-tunnel.sh
# 상시 실행:    systemd/msg-egress-aws.service (오너 승인 후 설치)
set -euo pipefail
PORT="${MSG_EGRESS_AWS_PORT:-18081}"
HOP="${MSG_EGRESS_AWS_HOP:-macbook-m4}"
AWS="${MSG_EGRESS_AWS_HOST:-ob-collector}"
# 바깥 ssh: 리눅스 127.0.0.1:PORT → MacBook 127.0.0.1:PORT. 안쪽 ssh: MacBook 127.0.0.1:PORT 의 SOCKS → AWS 에서 나감.
# -tt: 바깥 세션이 끊기면 MacBook 쪽 안쪽 ssh 도 SIGHUP 으로 같이 끝난다(고아 ssh -D 방지).
exec ssh -tt -o BatchMode=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=4 \
  -L "127.0.0.1:${PORT}:127.0.0.1:${PORT}" "$HOP" \
  "exec ssh -N -o BatchMode=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -D 127.0.0.1:${PORT} ${AWS}"
