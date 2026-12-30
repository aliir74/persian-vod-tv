#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export TV_CONFIG=/dev/null # never read a developer's config.local.sh
npm ci
export PATH="$PWD/node_modules/.bin:$PATH"
git ls-files -z "*.js" "*.cjs" "*.mjs" | xargs -0 prettier --check
# Scan raw source so that a directive cannot suppress its own lint rule.
git ls-files -z --cached --others --exclude-standard -- '*.ts' '*.tsx' '*.js' '*.cjs' '*.mjs' | node --input-type=module -e '
import { readFileSync } from "node:fs";
const blocked = /(?:oxlint|eslint)-(?:disable|enable)|type-coverage:\s*ignore|prettier-ignore|@ts-(?:ignore|expect-error|nocheck)|(?:istanbul|v8|c8)\s+(?:ignore|disable)|node:coverage|pragma[:\s]*no\s*(?:cover|branch)|#\s*(?:noqa|type:\s*ignore|ty:\s*ignore|mypy:|ruff:|fmt:)/i;
const files = readFileSync(0,"utf8").split("\0").filter(Boolean);
if (!files.length) throw new Error("No sources found");
for (const path of files) {
  const source = readFileSync(path,"utf8");
  // Remove exactly one documented exception on the existing TV debug channel.
  const checked = path === "gateway/tvfix.js"
    ? source.replace(/^        \/\/ oxlint-disable-next-line no-eval$/m, "")
    : source;
  if (blocked.test(checked)) {
    console.error(path + ": suppression directives are forbidden");
    process.exitCode = 1;
  }
}'
oxlint --deny-warnings .
tsc
type-coverage -p tsconfig.json --strict --at-least 100 --detail
for script in scripts/*.sh; do sh -n "$script"; done
npm run test:coverage
package=$(mktemp -d)
trap 'rm -rf "$package"' EXIT
git archive -o "$package/tv.zip" HEAD -- apps gateway scripts
unzip -tq "$package/tv.zip"
