#!/bin/sh
# Type check of the page's JavaScript (web/*.js): tsc reads the JSDoc types (tsconfig.json, web/types.d.ts),
# nothing is compiled or bundled, the page is served as written. Runs in Docker like everything else;
# TypeScript is pinned by package-lock.json, installed in a Docker volume (nothing on the host).
# Also run by CI (.github/workflows/image.yml) and before each commit (scripts/hooks/pre-commit).
set -e
cd "$(dirname "$0")/.."
exec docker run --rm -e npm_config_update_notifier=false -v ctr-typecheck-modules:/p/node_modules -w /p \
  -v "$PWD/web:/p/web:ro" -v "$PWD/tsconfig.json:/p/tsconfig.json:ro" \
  -v "$PWD/package.json:/p/package.json:ro" -v "$PWD/package-lock.json:/p/package-lock.json:ro" node:22-alpine \
  sh -c 'npm ci --no-audit --no-fund --silent && npx tsc -p tsconfig.json'
