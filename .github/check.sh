#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export TV_CONFIG=/dev/null # never read a developer's config.local.sh
npm ci
export PATH="$PWD/node_modules/.bin:$PATH"
git ls-files -z "*.js" "*.mjs" | xargs -0 prettier --check
# Scan raw source so that a directive cannot suppress its own lint rule.
suppressions='(oxlint|eslint)-disable|type-coverage:[[:space:]]*ignore|prettier-ignore|@ts-(ignore|expect-error|nocheck)|(istanbul|v8|c8)[[:space:]]+ignore|node:coverage'
matches=$(git grep --untracked -iE "$suppressions" -- '*.js' '*.mjs' '*.ts' '*.tsx') || {
  status=$?
  if (( status != 1 )); then exit "$status"; fi
}
# The existing TV debug channel has one documented lint exception.
if [[ "$matches" == 'gateway/tvfix.js:        // oxlint-disable-next-line no-eval' ]]; then
  matches=''
fi
if [[ -n "$matches" ]]; then
  printf '%s\n' "$matches" >&2
  exit 1
fi
oxlint --deny-warnings .
tsc
type-coverage -p tsconfig.json --strict --at-least 100 --detail
for script in scripts/*.sh; do sh -n "$script"; done
npm run test:coverage
package=$(mktemp -d)
trap 'rm -rf "$package"' EXIT
git archive -o "$package/tv.zip" HEAD -- apps gateway scripts
unzip -tq "$package/tv.zip"
