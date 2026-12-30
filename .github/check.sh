#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export TV_CONFIG=/dev/null # never read a developer's config.local.sh
npm ci
export PATH="$PWD/node_modules/.bin:$PATH"
git ls-files -z "*.js" "*.mjs" | xargs -0 prettier --check
oxlint --deny-warnings .
tsc
type-coverage -p tsconfig.json --strict --at-least 100 --detail
for script in scripts/*.sh; do sh -n "$script"; done
npm run test:coverage
git archive -o "$(mktemp -d)/tv.zip" HEAD -- apps gateway scripts
