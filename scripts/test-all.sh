#!/bin/sh
# Every test, with a pass/fail summary (~21 min): the image is built once, the tests without a browser (type check,
# lockstep buffers, running server) run in the background while the browser tests run one after the other (two
# Chromium pages running the engine at once would not fit in WSL's RAM, and would skew the frame rate checks).
# A run fails if a test exits with an error or logs a failure (FAIL_MARKERS, scripts/smoke-web.sh).
# Not in it: CHROME_GL=gl (slower) and the native build.
# Usage: scripts/test-all.sh  ->  summary on stdout, every log in out/all/
set -u
cd "$(dirname "$0")/.."
rm -rf out/all && mkdir -p out/all
docker build -q --target prod -t ctr:web . >/dev/null && docker build -q --target browser-test -t ctr:browser-test . >/dev/null ||
  { echo "FAILED: image build"; exit 1; }
docker network create ctrnet >/dev/null 2>&1 || true

# name, then a command; writes out/all/<name>.log and <name>.result ("OK 12 s" or "FAILED 12 s")
check() {
  name=$1; shift
  echo "FAILED (did not finish)" > "out/all/$name.result"
  start=$(date +%s)
  if "$@" > "out/all/$name.log" 2>&1; then r=OK; else r=FAILED; fi
  echo "$r $(( $(date +%s) - start )) s" > "out/all/$name.result"
  echo "$r $name"
}

# before the browser tests, not beside them: compiling skews their frame rates
check server-unit docker build -q --target server-test .

# its own server: the browser tests restart ctr-web
docker rm -f ctr-web-srv ctr-web-pw >/dev/null 2>&1
# trusted proxy: the test picks its X-Forwarded-For addresses (Docker networks are in 172.16.0.0/12)
docker run -d --name ctr-web-srv --network ctrnet -e TRUSTED_PROXIES=172.16.0.0/12 ctr:web >/dev/null
docker run -d --name ctr-web-pw --network ctrnet -e SERVER_PASSWORD=s3cret ctr:web >/dev/null
{
  check typecheck scripts/typecheck.sh
  check net-unit docker run --rm -v "$PWD/tests:/t:ro" -v "$PWD/web:/w:ro" node:26-alpine node /t/net-unit.mjs /w/src/engine
  check server docker run --rm --network ctrnet -v "$PWD/tests:/t:ro" node:26-alpine node /t/server-web.mjs ws://ctr-web-srv:8080 ws://ctr-web-pw:8080
  docker rm -f ctr-web-srv ctr-web-pw >/dev/null 2>&1
} &

# name, seconds, then VAR=value settings for scripts/smoke-web.sh; the test's own log is kept as <name>.test.log
browser() {
  name=$1 secs=$2; shift 2
  check "$name" env SKIP_BUILD=1 "$@" scripts/smoke-web.sh "$secs"
  case " $* " in *" TEST=net-web "*) cp out/net.log "out/all/$name.test.log" ;; *) cp out/web.log "out/all/$name.test.log" ;; esac
}
browser solo 15
browser solo-cup 0 CUP=1
browser oxide-polar 30 CHARACTER=15 TRACK=12  # largest character and track
browser solo-no-bots 15 BOTS=none
browser cup-3-karts 0 CUP=1 BOTS=9,15
browser net 40 TEST=net-web
browser net-cheats 40 TEST=net-web CHEATS=1
browser net-8-humans 40 TEST=net-web HUMANS=8 TRACK=12  # Polar Pass: least memory left
browser net-latency-50 40 TEST=net-web LATENCY=50
browser net-bots 40 TEST=net-web TRACK=12 BOTS=15,14,13,11,10,9,8  # Polar Pass, bots outside the pack, the 7th gives way to the guest
browser finish-no-bots 40 TEST=net-web FINISH=1 BOTS=none
browser finish-cup 40 TEST=net-web FINISH=1
browser finish-gone 40 TEST=net-web FINISH=gone
browser finish-timeout 40 TEST=net-web FINISH=timeout
browser full-race 180 TEST=net-web FINISH=full TRACK=16 CHARS=15,1 LAPS=1
wait

echo
echo "Summary (logs in out/all/):"
failed=0
for f in out/all/*.result; do
  name=$(basename "$f" .result)
  printf '  %-16s %s\n' "$name" "$(cat "$f")"
  grep -q '^FAILED' "$f" && failed=1
done
[ "$failed" = 0 ] && echo "all tests passed" || echo "SOME TESTS FAILED"
exit "$failed"
