#!/bin/sh
# Types (vue-tsc), lint, format (biome) and unit tests of the page: "npm run check" and "npm test" in Docker.
# --write fixes the format. Also run by CI and before each commit (scripts/hooks/pre-commit).
set -e
cd "$(dirname "$0")/.."
if [ "$1" = --write ]; then rw=rw; run="npx biome check --write && chown -R $(id -u):$(id -g) web tests vite.config.ts"
else rw=ro; run='npm run -s check && npm run -s test'; fi
exec docker run --rm -e npm_config_update_notifier=false -v ctr-typecheck-modules:/p/node_modules -w /p \
  -v "$PWD/web:/p/web:$rw" -v "$PWD/tests:/p/tests:$rw" -v "$PWD/tsconfig.json:/p/tsconfig.json:ro" \
  -v "$PWD/biome.json:/p/biome.json:ro" -v "$PWD/vite.config.ts:/p/vite.config.ts:$rw" \
  -v "$PWD/package.json:/p/package.json:ro" -v "$PWD/package-lock.json:/p/package-lock.json:ro" node:26-alpine \
  sh -c "npm ci --no-audit --no-fund --silent && $run"
