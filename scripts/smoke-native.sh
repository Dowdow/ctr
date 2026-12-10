#!/bin/sh
# Run the native game under Xvfb for N seconds, screenshot into /out, then stop it.
# Usage (through docker run): smoke-native.sh [seconds]
set -u
SECS="${1:-20}"
[ -f /src/assets/ctr-u.bin ] || { echo "ERROR: mount assets/ on /src/assets"; exit 1; }
export LIBGL_ALWAYS_SOFTWARE=1 SDL_AUDIO_DRIVER=dummy DISPLAY=:99
Xvfb :99 -screen 0 1280x960x24 >/dev/null 2>&1 &
sleep 1
cd /src/build
./ctr_native > /out/native.log 2>&1 &
PID=$!
sleep "$SECS"
if kill -0 "$PID" 2>/dev/null; then
  xwd -root -silent | convert xwd:- /out/native.png
  kill "$PID"; echo "OK: still running after ${SECS}s, screenshot in out/native.png"
else
  wait "$PID"; echo "FAIL: the game exited (code $?), see out/native.log"; exit 1
fi
