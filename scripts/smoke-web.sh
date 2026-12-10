#!/bin/sh
# Rebuild the web image, restart the server and run the browser test (headless Chromium).
# Usage: [CHROME_GL=gl] scripts/smoke-web.sh [seconds]  ->  out/web-NN.png + out/web.log
# CHROME_GL=gl: render through ANGLE/OpenGL (Mesa), closer to a real GPU than SwiftShader (default)
set -eu
cd "$(dirname "$0")/.."
SECS="${1:-40}"
docker build -q --target prod -t ctr:web . >/dev/null
docker network create ctrnet >/dev/null 2>&1 || true
docker compose down >/dev/null 2>&1 || true  # frees port 8080
docker rm -f ctr-web >/dev/null 2>&1 || true
docker run -d --name ctr-web --network ctrnet -p 8080:8080 ctr:web >/dev/null
docker run --rm --network ctrnet --ipc=host -e CHROME_GL="${CHROME_GL:-}" -v "$PWD/tests:/t:ro" -v "$PWD/assets:/assets:ro" -v "$PWD/out:/out" -w /tmp \
  mcr.microsoft.com/playwright:v1.57.0-noble \
  sh -c "{ [ -z \"\$CHROME_GL\" ] || { apt-get update -qq && apt-get install -y -qq libgl1-mesa-dri libegl1 libgles2; } >/dev/null 2>&1; } && npm i -s playwright@1.57.0 >/dev/null 2>&1 && cp /t/smoke-web.mjs . && node smoke-web.mjs http://ctr-web:8080/ /assets/ctr-u.bin $SECS /out"
