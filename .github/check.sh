#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
npm ci
export PATH="$PWD/node_modules/.bin:$PATH"
git ls-files -z "*.js" "*.mjs" | xargs -0 prettier --check
oxlint .
git ls-files -z "*.js" "*.mjs" | xargs -0 tsc --allowJs --checkJs --strict --noEmit --target es2023 --module nodenext
node --test --experimental-test-coverage --test-coverage-include-all --test-coverage-lines=100 --test-coverage-functions=100 --test-coverage-branches=100 --test-coverage-include='apps/**/*.js' --test-coverage-include='gateway/*.js' --test-coverage-include='scripts/*.js' gateway/test.js gateway/tvfix.test.js scripts/*.test.js
git archive -o "$(mktemp -d)/tv.zip" HEAD -- apps gateway scripts
