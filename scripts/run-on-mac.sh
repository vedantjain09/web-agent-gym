#!/usr/bin/env bash
# Runs the whole web-agent-gym pipeline against a REAL Chromium on your machine.
# Nothing in the repo has ever been run against a real browser before this script; expect to debug.
# Every step is attempted even if an earlier one fails; a summary of exit codes is printed at the end.
set -uo pipefail
cd "$(dirname "$0")/.."

declare -a NAMES CODES
step() { # step <label> <cmd...>
  local label="$1"; shift
  echo; echo "=================== $label"; echo "+ $*"
  "$@"; local c=$?
  NAMES+=("$label"); CODES+=("$c")
  [ "$c" -eq 0 ] || echo "!!! step failed with exit code $c: $label"
}

command -v node >/dev/null || { echo "node (>=20) is required"; exit 1; }
NODE="$(command -v node)"; NODEDIR="$(dirname "$NODE")"
echo "node $($NODE -v) at $NODE  all nodes: $(which -a node | tr '\n' ' ')  $(uname -sm)"
NPMCLI="$NODEDIR/../lib/node_modules/npm/bin/npm-cli.js"; [ -f "$NPMCLI" ] || NPMCLI="$(dirname "$(readlink -f "$(command -v npm)" 2>/dev/null || command -v npm)")/../bin/npm-cli.js"
npm() { "$NODE" "$NPMCLI" "$@"; }
npx() { "$NODE" "$NPMCLI" exec -- "$@"; }
wag() { "$NODE" node_modules/@wag/harness/bin/wag.mjs "$@"; }
export PATH="$NODEDIR:$PATH"

step "npm ci"                 npm ci || true
[ "${NAMES[0]}" = "npm ci" ] && [ "${CODES[0]}" -ne 0 ] && step "npm install (fallback)" npm install
step "install chromium"       "$NODE" node_modules/playwright-core/cli.js install chromium
step "tests: driver+agents+harness" "$NODE" node_modules/vitest/vitest.mjs run packages/driver packages/agents packages/harness
step "calibrate ax plans"     wag calibrate
step "validate-verifiers"     wag validate-verifiers
step "run --suite full"       wag run --suite full
step "meta resume-test"       wag meta resume-test
step "meta throughput"        wag meta throughput
step "tests: envs (slow, real chromium)" "$NODE" node_modules/vitest/vitest.mjs run packages/envs

echo; echo "=================== SUMMARY"
for i in "${!NAMES[@]}"; do printf '  %-28s exit %s\n' "${NAMES[$i]}" "${CODES[$i]}"; done
cat <<OUT

Results (all under $(pwd)/results):
  ax-plans.json              calibrated role+name plans for the ax-oracle (wag calibrate)
  verifier-validity.json     cheater false-pass count + initial-state check (wag validate-verifiers)
  validate-verifiers.jsonl   raw cheater trials
  full.jsonl                 raw trial log for the full suite (resumable: re-running skips finished trials)
  report.md / report.json    success rates, Wilson CIs, McNemar, robustness curve (wag run / wag report)
  meta/resume.json           kill-and-resume experiment (note: resume-stubdriver.json is the OLD stub-driver run)
  meta/throughput.json       trials/min at concurrency 1, 4, 8
  cache/                     trial cache (safe to delete)

Only numbers in those files are measurements. If any step above is non-zero, read its output first.
OUT
