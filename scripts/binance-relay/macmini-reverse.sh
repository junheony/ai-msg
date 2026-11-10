#!/usr/bin/env bash
# 공개 시세용 맥미니 출구: 맥미니에서 실행. 리눅스 127.0.0.1:18082 에 SOCKS5 를 열고, 그 연결은 맥미니(집 IP)에서 나감.
# OpenSSH 7.6+ 의 동적 역방향 포워딩(-R 포트만). 맥미니에 키·서비스를 두지 않는다(ssh 세션만, 리눅스로 가는 기존 `ssh linux` 경로).
# 한 번 실행(맥미니에서):  bash macmini-reverse.sh
# 상시 실행:              launchd/com.msg.egress-macmini.plist (오너 승인 후 설치)
set -euo pipefail
PORT="${MSG_EGRESS_MACMINI_PORT:-18082}"
exec ssh -N -o BatchMode=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=4 \
  -R "127.0.0.1:${PORT}" "${MSG_LINUX_HOST:-linux}"
