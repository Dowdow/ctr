# CTR Web — multiplayer racing in the browser

Layer (composition, not a fork) on top of https://github.com/CTR-tools/ctr-native (PC port of Crash Team Racing, GPLv3).

- Talk to the user in **French**. Everything in the repo is **English**: code, comments, docs, commit messages, web page.
- The user knows little C: explain choices simply and recommend one option.

## Goal

- Play in the browser (Emscripten → wasm32 + WebGL2), self-hosted on the user's home server via Docker.
- Races only: no adventure, no original menus → our own lobby launches a race directly.
- Online multiplayer up to 8 humans, existing AI bots fill the remaining slots.

## Layout

```
upstream/   ctr-native submodule, pinned to a commit. NEVER EDIT.
patches/    changes to upstream as .patch files, applied in alphabetical order at build time
src/        our C code (web platform, race-only mode, later networking) + web CMakeLists
web/        HTML/JS page
server/     Rust server (axum): static files with no-cache; WebSocket relay later
scripts/    apply-patches.sh, edit-patches.sh, smoke-native.sh, smoke-web.sh
tests/      smoke-web.mjs (Playwright)
Dockerfile  stages: sources → native → native-run, web-build, server-build → prod
assets/     the user's ctr-u.bin (ignored by git and docker)
out/        local outputs (logs, screenshots), ignored
```

## Rules for upstream changes

- Prefer code in `src/` over a patch. Keep patches small; in `game/` only call sites guarded by `#ifdef CTR_WEB` (later `CTR_NET`), never rewrite a function.
- `src/web_race.c` is `#include`d into the game's unity TU by patches (005, 006) so it can use `GAME_TRACKER` and the enums directly.
- Making or changing a patch: `scripts/edit-patches.sh start` (git repo in `.patch-work/`, one commit per patch), edit and commit there (see the script header), then `scripts/edit-patches.sh finish` (rewrites `patches/`, checks they apply on a clean upstream).
- Updating upstream: `git -C upstream pull origin main`, commit the submodule, rebuild; a failing patch tells you what to fix. Upstream is very active (≈200 commits Sep–Dec 2026, big refactors in `game/`): update often, in small steps. Never `git submodule update --remote` by accident.
- The Emscripten port (platform layer + CMake) could be proposed upstream one day; lobby/networking stay here.

## Commands

```sh
git submodule update --init                       # after a clone
docker compose up -d --build                      # web server → http://localhost:8080 (pick the .bin in the page)
scripts/smoke-web.sh 60                           # headless Chromium test (lobby → race) → out/web-NN.png + out/web.log
CHROME_GL=gl scripts/smoke-web.sh 60              # same, rendered through Mesa instead of SwiftShader
docker build --target native -t ctr:native .      # native 32-bit Linux build + upstream ctest (5 tests)
docker build --target native-run -t ctr:native-run .
docker run --rm -v "$PWD/assets:/src/assets:ro" -v "$PWD/out:/out" ctr:native-run 25   # native game under Xvfb
```

- Dev machine: WSL2 on **Arch Linux** (no apt). Nothing is built on the host, everything goes through Docker.
- In the user's shell `cat` is a broken `bat` alias: use `/bin/cat`.
- `scripts/smoke-web.sh` rebuilds the `ctr:web` image and restarts the `ctr-web` container (it runs `docker compose down` first to free port 8080).

## Disc image `assets/ctr-u.bin` (strict rules)

- The user's own NTSC-U disc, raw MODE2/2352 BIN, verified by `upstream/match.sh verify` (605,698,800 bytes).
- Claude never reads its content (blocked in `.claude/settings.json`), never copies it, never sends it anywhere; it is only used through the build, the game and the tests.
- Never in git, never in a Docker image (mounted read-only at `docker run`), never hosted. In prod each player loads **their own** file in their browser. Same for anything extracted from it (screenshots, `memcards/`, `debug/`, `out/`).
- Serving one shared disc image to other players was discussed and rejected (it distributes copies of the game).

## Decisions

- Server: **Rust** (user's choice), axum + tower-http.
- Networking: **deterministic lockstep** (exchange pad inputs per frame), WebSocket relay in the Rust server for v1, 2–4 frames of input delay. Rollback (`native_savestate.c`) / WebRTC only if needed.
- Web main loop: **`-sASYNCIFY`** (the blocking vsync loop in `upstream/platform/native_platform.c` yields via `emscripten_sleep`).
- Adventure code is not deleted, only bypassed.
- Original menus and pause will change or disappear with multiplayer; don't polish them.
- Phases: 0 native baseline ✅ → 1 web port ✅ → 2 race-only ✅ → 3 multiplayer → 4 home server hosting.

## How the web build works

- `src/CMakeLists.txt` compiles `upstream/main.c` (unity build) with Emscripten (`emscripten/emsdk:4.0.20`): ASYNCIFY, WebGL2, `-sINVOKE_RUN=0`.
- `web/boot.js` writes the chosen .bin into the virtual FS (`/assets/ctr-u.bin`, in memory, ~600 MB per tab) then calls `main()`.
- Patches: 001 WebGL2 context/glad/GLSL ES · 002 thread callback signatures · 003 VRAM readback in RGBA + highp ints · 004 no dynamic vector indexing in shaders · 005 race-only hook in `MainRaceTrack_StartLoad` · 006 same hook for the boot level · 007 skip publisher/legal boot screens.
- wasm pitfall: every indirect call must match the exact signature ("function signature mismatch"). Thread callbacks (`ThreadFunc` = `void (*)(struct Thread *)`) were checked by script. `--profiling-funcs` puts function names in `out/web.log` stacks.

## Race-only mode

- Every level load goes through `MainRaceTrack_StartLoad`, except the boot level set in `MainMain.c` (patch 006).
- Any level > `TURBO_TRACK` (17) → `WebRace_OnLevelLoad` awaits the HTML lobby (`Module.ctrLobby()`, via `EM_ASYNC_JS`) → arcade 1P, character, laps (3/5/7), track. The loader fills the 7 bots itself (`LOAD_Robots1P`). "Retry" reloads the track (≤ 17) unchanged.
- Returning to the lobby clears `ptrActiveMenu` (the skipped main menu used to close the "Quit?" box).
- The page shows its own loading screen (with a short attribution notice we wrote) and hides it when `WebRace_IsLoading()` (wasm export, polled every 250 ms) goes back to 0 after being 1.
- Tested by the user: lobby, race, quit from pause and from the end of a race.

## Known issues

- **Chrome on the user's PC** (Intel Gen12 iGPU 0x7D41, Chrome 158, ANGLE D3D11): 4/8-bit palette textures missing (Crash's skin, backgrounds). Patches 003/004 did not fix it. Firefox on the same PC is fine. Deferred by the user. Clue: in SwiftShader, reading VRAM with `texelFetch` + the old GL_RG readback reproduced the exact symptom.
- Canvas is fixed at 800×600 (scaling via CSS broke the viewport; do it on the SDL side).
- Perf: "GPU stall due to ReadPixels" — the synchronous VRAM readback will be a hotspot.
- Debug keys from upstream (`CTR_INTERNAL`: F1 wireframe, F2 textureless…) are still active.

## Upstream facts

- Native build is 32-bit (`-m32`, `:i386` deps), single-threaded, SDL3 vendored (`externals/SDL`). Unity build: `main.c` includes `platform/*.c`, `game/game_unity.h` includes all of `game/`.
- Disc: `platform/native_disc_image.c`; file overrides in `platform/native_cd.c`. Assets dir: `platform/native_assets.c`.
- Renderer: `platform/native_renderer.c`, GL 3.x core via glad.
- Input: `platform/native_input.c`. Engine: `drivers[8]`, `numPlyrCurrGame` / `numPlyrNextGame` / `numBotsNextGame` (`include/namespace_Main.h`). Number of humans = number of split-screen views (max 4) → **must be decoupled** for multiplayer.
- RNG: `game/MixRNG` (same seed everywhere). Determinism already used by `--record` / `--replay` (`upstream/docs/REPLAYS.md`).

## Later

- Push to the remote repo (being created by the user).
- Remember the .bin in the browser (OPFS) and read it in chunks instead of holding 600 MB in memory.
- Optional password on the server.
