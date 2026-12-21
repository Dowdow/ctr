#!/bin/sh
# Rebuild the web image and the browser-test image, restart the server (ctr-web, after `docker compose down` to free
# port 8080, with CTR_TEST_MODE=1) and run the browser test (headless Chromium).
# Usage: [CHROME_GL=gl] [TEST=net-web] [HUMANS=n] [CHARS=a,b,...] [CHARACTER=n] [TRACK=n] [CUP=n] [SCALE=n] scripts/smoke-web.sh [seconds]  ->  screenshots and log in out/
# TEST=net-web: two players in one room (tests/net-web.mjs) instead of the solo test (tests/smoke-web.mjs)
# CHARACTER=n, TRACK=n: solo test with this character (engine ID 0-15) / track (0-17)
# CHEATS=1 (with TEST=net-web): every cheat on and extreme bots, the race must stay in sync
# HUMANS=n (with TEST=net-web, up to 8): n-2 extra players without a page (WebSocket only, neutral inputs)
# CHARS=a,b,... (with TEST=net-web): each human's character, in driver order
# FINISH=1|gone|timeout (with TEST=net-web): end of race tests (`finish` in tests/net-web.mjs)
# CUP=n: solo arcade cup n (1-4), checks the engine loads the second race by itself
# SCALE=n: internal resolution limit (?scale=n, 1 = original PSX resolution)
# CHROME_GL=gl: render through ANGLE/OpenGL (Mesa), closer to a real GPU than SwiftShader (default)
# LATENCY=ms[,jitter]: every packet between the pages and the server waits this long (tc netem on the server
# container's loopback, both ways): ping page<->server = 2x, input from one player to another = 2x
set -eu
cd "$(dirname "$0")/.."
# lines of a test log that mean a check failed: the tests log every check and go on, so a new check must word its
# failure with one of these
FAIL_MARKERS='\[test\].*(FAILED|WRONG|DIFFER|TRACE DIFF|NOT SILENT|ACTIVE|: NO\b)|DESYNC|\[crash\]|\[pageerror\]'

TEST="${TEST:-smoke-web}"
# seconds of racing: solo counts from the end of loading (15 s covers the flyover), net-web from the start
SECS="${1:-$([ "$TEST" = smoke-web ] && echo 15 || echo 40)}"
docker build -q --target prod -t ctr:web . >/dev/null
docker build -q --target browser-test -t ctr:browser-test . >/dev/null  # Playwright + Mesa, built once
LOG="out/$([ "$TEST" = smoke-web ] && echo web || echo net).log"
mkdir -p out && rm -f "$LOG"  # a test that dies before writing its log must not leave the previous run's
docker network create ctrnet >/dev/null 2>&1 || true
docker compose down >/dev/null 2>&1 || true  # frees port 8080
docker rm -f ctr-web >/dev/null 2>&1 || true
docker run -d --name ctr-web --network ctrnet -p 8080:8080 -e CTR_TEST_MODE=1 ctr:web >/dev/null  # test switches allowed
if [ -n "${LATENCY:-}" ]; then
  delay="${LATENCY%%,*}ms"; case "$LATENCY" in *,*) delay="$delay ${LATENCY#*,}ms";; esac
  docker run --rm --cap-add NET_ADMIN --network container:ctr-web alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e sh -c "apk add -q iproute2 >/dev/null && tc qdisc add dev lo root netem delay $delay"
  echo "latency: $delay each way"
fi
# the browser shares the server container's network: http://localhost is a secure origin (OPFS, remembered disc)
docker run --rm --network container:ctr-web --ipc=host -e CHROME_GL="${CHROME_GL:-}" -e CHARACTER="${CHARACTER:-}" -e TRACK="${TRACK:-}" -e CUP="${CUP:-}" -e SCALE="${SCALE:-}" -e CHEATS="${CHEATS:-}" -e FINISH="${FINISH:-}" -e HUMANS="${HUMANS:-}" -e CHARS="${CHARS:-}" -v "$PWD/tests:/t:ro" -v "$PWD/assets:/assets:ro" -v "$PWD/out:/out" -w /tmp \
  ctr:browser-test sh -c "cp /t/$TEST.mjs . && node $TEST.mjs http://localhost:8080/ /assets/ctr-u.bin $SECS /out"
# a check that logged a failure fails the run (the tests write it to their log and go on, to report every check)
[ -s "$LOG" ] || { echo "FAILED: no $LOG (the test died before writing it)"; exit 1; }
if grep -E "$FAIL_MARKERS" "$LOG"; then echo "FAILED: see $LOG"; exit 1; fi
