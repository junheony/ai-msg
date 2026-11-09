#!/usr/bin/env bash
# Hub UI test gate: runs the hub vitest suite with --maxWorkers=4 (heavy parallel load made a lone test flake).
# On failure it re-runs the failing files against main in a throwaway worktree and appends both outputs to a REPORT.
# usage: scripts/hub/ui-test-gate.sh [REPORT.md]   (REPORT defaults to stdout only)
set -u
report="${1:-}"
target="${GATE_TARGET:-src/ui/hub}"   # override only to exercise the failure path
root="$(git rev-parse --show-toplevel)"
cd "$root" || exit 2
emit() { if [ -n "$report" ]; then printf '%s\n' "$1" >> "$report"; fi; printf '%s\n' "$1"; }
log="$(mktemp)"
npx vitest run "$target" --maxWorkers=4 >"$log" 2>&1
code=$?
summary="$(grep -E '^\s*(Test Files|Tests)\s' "$log" | sed 's/^ *//')"
if [ "$code" -eq 0 ]; then
  emit "허브 UI 테스트 게이트: 통과 (npx vitest run src/ui/hub --maxWorkers=4)"
  emit '```'; emit "$summary"; emit '```'
  exit 0
fi
failed="$(grep -E '^\s*(FAIL|×)\s' "$log" | sed 's/^ *//' | sort -u | head -20)"
files="$(grep -oE 'src/[^ >:]+\.test\.tsx?' <<<"$failed" | sort -u)"
emit "허브 UI 테스트 게이트: 실패 (종료코드 $code, 브랜치 $(git rev-parse --abbrev-ref HEAD) @ $(git rev-parse --short HEAD))"
emit '```'; emit "$summary"; emit "$failed"; emit '```'
wt="$(mktemp -d)/main-baseline"
if git worktree add --detach "$wt" main >/dev/null 2>&1; then
  ln -s "$root/node_modules" "$wt/node_modules"
  # shellcheck disable=SC2086
  (cd "$wt" && npx vitest run ${files:-src/ui/hub} --maxWorkers=4) >"$log" 2>&1
  bcode=$?
  emit "main 기준 재실행 (main @ $(git rev-parse --short main), 같은 파일 ${files:-src/ui/hub 전체}): 종료코드 $bcode"
  emit '```'; emit "$(grep -E '^\s*(Test Files|Tests|FAIL|×)\s' "$log" | sed 's/^ *//' | sort -u)"; emit '```'
  if [ "$bcode" -eq 0 ]; then emit "→ main 에서는 통과: 이 브랜치의 변경 때문일 가능성이 큼."; else emit "→ main 에서도 실패: 이 브랜치와 무관한 기존 실패."; fi
  git worktree remove --force "$wt" >/dev/null 2>&1
else
  emit "main 기준 재실행 실패: 임시 워크트리를 만들 수 없음"
fi
exit "$code"
