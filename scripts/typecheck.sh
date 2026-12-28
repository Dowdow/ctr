#!/bin/sh
# Checks of the page (web/*.js, web/style.css) and the tests (tests/*.mjs): tsc reads the JSDoc types of the page
# (tsconfig.json, web/types.d.ts) and of the tests (tests/tsconfig.json), biome lints and checks the format of all of it
# (biome.json). Nothing is compiled or
# bundled, the page is served as written. Runs in Docker like everything else; the tools are pinned by
# package-lock.json, installed in a Docker volume (nothing on the host).
# Fix the format: scripts/typecheck.sh --write (rewrites web/ and tests/ with biome check --write).
# Also run by CI (.github/workflows/image.yml) and before each commit (scripts/hooks/pre-commit).
set -e
cd "$(dirname "$0")/.."
if [ "$1" = --write ]; then rw=rw; run="npx biome check --write && chown -R $(id -u):$(id -g) web tests"
else rw=ro; run='npx tsc -p tsconfig.json && npx tsc -p tests && npx biome ci --error-on-warnings'; fi
exec docker run --rm -e npm_config_update_notifier=false -v ctr-typecheck-modules:/p/node_modules -w /p \
  -v "$PWD/web:/p/web:$rw" -v "$PWD/tests:/p/tests:$rw" -v "$PWD/tsconfig.json:/p/tsconfig.json:ro" \
  -v "$PWD/biome.json:/p/biome.json:ro" \
  -v "$PWD/package.json:/p/package.json:ro" -v "$PWD/package-lock.json:/p/package-lock.json:ro" node:22-alpine \
  sh -c "npm ci --no-audit --no-fund --silent && $run"
