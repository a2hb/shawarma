#!/usr/bin/env bash
# Tests that the repo root is the only pnpm workspace:   bash scripts/workspace.test.sh
# studio/ kept its own pnpm-workspace.yaml from when it was a separate repo, so pnpm run inside studio/app took
# studio/ as the root: it ignored the pinned root lockfile and resolved every range afresh.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$root"
fails=0
ok()  { echo "ok   $*"; }
bad() { echo "FAIL $*"; fails=$((fails + 1)); }

nested="$(git ls-files --cached --others --exclude-standard | grep -E '(^|/)(pnpm-workspace\.yaml|pnpm-lock\.yaml)$' | grep -vxE 'pnpm-workspace\.yaml|pnpm-lock\.yaml' || true)"
[ -z "$nested" ] && ok "no pnpm-workspace.yaml or pnpm-lock.yaml below the root" || bad "nested workspace files: $nested"
for d in studio/app studio/check-service studio/shared studio/render-service server; do
  [ -d "$d" ] || continue
  w="$(cd "$d" && pnpm root -w 2>/dev/null || true)"
  [ "$w" = "$root/node_modules" ] && ok "pnpm in $d uses the root workspace" || bad "pnpm in $d uses the workspace at '${w%/node_modules}'"
done

echo
[ "$fails" = 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }
