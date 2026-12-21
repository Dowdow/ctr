# CTR Web — multiplayer racing in the browser

Layer (composition, not a fork) on top of https://github.com/CTR-tools/ctr-native (PC port of Crash Team Racing, GPLv3).

- Talk to the user in **French**. Everything in the repo is **English**: code, comments, docs, commit messages, web page.
- The user knows little C: explain choices simply and recommend one option.
- **Code over doc** (user's choice): how something works is explained in a comment next to the code, at the top of
  the file or on the function. This file keeps rules, decisions and their reasons, commands, pitfalls, and points to
  the files. When code changes, update its comments; don't restate them here.

## Goal

- Play in the browser (Emscripten → wasm32 + WebGL2), self-hosted on the user's home server via Docker.
- Races only: no adventure, no original menus → our own lobby launches a race directly.
- Online multiplayer up to 8 humans, existing AI bots fill the remaining slots.

## Layout

```
upstream/   ctr-native submodule, pinned to a commit. NEVER EDIT.
patches/    changes to upstream as .patch files (hooks), applied in alphabetical order at build time
src/        our C code + web CMakeLists. web_race.c (#included into the unity TU by patches 005, 006, 008, 013) only
            #includes its parts in order: web_icons.c (lobby icons, stats), web_net.c (race state, bridge to
            web/net.js), web_view.c (patch 010), web_humans.c (patch 011), web_online.c (models, birth resets, HUD for
            others, hand to bot), web_trace.c (snapshot, hash, ?trace), web_lockstep.c (each frame), web_lobby.c (main
            menu behind the lobby, race start, volume, exports). Also web_platform.c (window size, hidden tab),
            web_disc.c, web_input.c, web_render*.
web/        the page: plain JavaScript with JSDoc types, classic scripts sharing globals, in index.html's order:
            net.js (room, lockstep), pad-profiles.js, pads.js (gamepads, keyboard, touch), boot.js ($, Module),
            disc.js (disc, Start), lobby.js (home, room, cups, icons, window size), race.js (volume, stats, online
            menu, loading screen), controls.js (controls panel, touch mode, idle cursor). types.d.ts: Module + wasm
            exports. style.css (no inline style: the CSP has no 'unsafe-inline'). pad-test.html: raw pad viewer.
CHANGELOG.md  releases
docs/       online-audit.md: engine sites assuming "1 player = humans" / "driver 0 = me", with status
            upstream-update.md: how to update upstream (steps, fixing patches, audit, tests)
server/     Rust (axum): static files + WebSocket room relay. src/: main.rs (HTTP, headers, /ws), client.rs (one
            socket: limits, timeouts), rooms.rs (who may join), room.rs (one room's rules, ClientMsg), address.rs
            (address, trusted proxies, origin), config.rs (env), lib.rs. tests/: unit tests (Docker target server-test)
scripts/    apply-patches.sh, edit-patches.sh, upstream-check.sh, smoke-native.sh, smoke-web.sh, test-all.sh,
            typecheck.sh, hooks/pre-commit (each explains itself in its header)
tests/      smoke-web.mjs, net-web.mjs (Playwright), server-web.mjs, net-unit.mjs (Node); headers say what and how
.github/    workflows/image.yml (CI, image push), dependabot.yml
Dockerfile  stages: sources → native → native-run, web-build, server-build → server-test and prod; browser-test
assets/     the user's ctr-u.bin (ignored by git and docker)
out/        local outputs (logs, screenshots), ignored
```

## Rules for upstream changes

- Prefer code in `src/` over a patch. In `game/`, patches are hooks: one-word call-site changes (a macro whose offline
  default is the original expression, e.g. `CTR_DRIVER_VIEW`) or calls guarded by `#ifdef CTR_WEB`; the logic lives in
  `src/`. Never copy or rewrite a whole function (a stale copy drifts silently, a patch conflict is loud). One patch
  per domain. Fixing the engine properly is preferred over local workarounds (user's choice), even if it touches many
  call sites.
- Making or changing a patch: `scripts/edit-patches.sh start`, commit in `.patch-work/`, `finish` (script header).
- Updating upstream: follow `docs/upstream-update.md`. Upstream is very active (≈200 commits Sep–Dec 2026, big
  refactors in `game/`): update often, in small steps. Never `git submodule update --remote` by accident.
- Patch 008 has comment-only sentinel hunks around the HUD's Wumpa / jump meter code, which
  `WebNet_HudSimulationForOthers` (`src/web_online.c`) mirrors: an upstream change there fails loudly (`--fuzz=0`).
  The five sentinel lines must stay identical.
- The Emscripten port (platform layer + CMake) could be proposed upstream one day; lobby/networking stay here.

Patches: 001 WebGL2/GLSL ES · 002 thread callback signatures · 003 VRAM readback RGBA · 004 no dynamic vector
indexing in shaders · 005/006 race-only hook (level loads, boot level) · 007 skip boot screens and intro jingle ·
008 online humans (birth, pads, fixed frame time, HUD) · 009 pads read by the page · 010 driver → view mapping
(`src/web_view.h`) · 011 humans vs views (`src/web_humans.h`) · 012 hidden tab and window size sync at every vblank
wait · 013 characters online (8 model slots, MEMPACK +2 MiB) · 014 disc sectors from the page · 015 internal
resolution (`src/web_render.h`) · 016 garage stat table readable for the lobby. Offline defaults of the hook macros:
`include/common.h`.

## Commands

```sh
git submodule update --init                       # after a clone
git config core.hooksPath scripts/hooks           # after a clone: type check before each commit
scripts/typecheck.sh [--write]                    # tsc + biome in Docker, ~3 s; --write fixes the format
docker compose up -d --build                      # web server → http://localhost:8080 (pick the .bin in the page)
scripts/test-all.sh                               # every test, pass/fail summary (~10 min, logs in out/all/): before a release
scripts/smoke-web.sh                              # solo browser test → out/web-NN.png + out/web.log (env vars: script header)
CHROME_GL=gl scripts/smoke-web.sh                 # same through Mesa instead of SwiftShader (not in test-all)
TEST=net-web scripts/smoke-web.sh 40              # online test (HUMANS, CHARS, CHEATS, FINISH, LATENCY: tests/net-web.mjs)
docker build --target server-test .               # server fmt, clippy, unit tests, cargo deny
docker build --target native -t ctr:native .      # native 32-bit Linux build + upstream ctest (not in test-all)
docker build --target native-run -t ctr:native-run .
docker run --rm -v "$PWD/assets:/src/assets:ro" -v "$PWD/out:/out" ctr:native-run 25   # native game under Xvfb
```

The server and `net-unit` test lines are in their file headers and in `scripts/test-all.sh`.

- Dev machine: WSL2 on **Arch Linux** (no apt), 7 GB for WSL: two browser tests at once don't fit. Nothing is built
  on the host, everything goes through Docker.
- In the user's shell `cat` is a broken `bat` alias: use `/bin/cat`.
- `scripts/smoke-web.sh` rebuilds the images before each run: don't edit sources while `test-all` runs.
- Tests log every check and go on: a new check must word its failure with one of `FAIL_MARKERS`
  (`scripts/smoke-web.sh`), or the run stays green.

## Disc image `assets/ctr-u.bin` (strict rules)

- The user's own NTSC-U disc, raw MODE2/2352 BIN, verified by `upstream/match.sh verify` (605,698,800 bytes).
- Claude never reads its content (blocked in `.claude/settings.json`), never copies it, never sends it anywhere; it is only used through the build, the game and the tests.
- Never in git, never in a Docker image (mounted read-only at `docker run`), never hosted. In prod each player loads **their own** file in their browser. Same for anything extracted from it (screenshots, `memcards/`, `debug/`, `out/`).
- Serving one shared disc image to other players was discussed and rejected (it distributes copies of the game).

## Decisions

- Server: **Rust** (user's choice), axum + tower-http. Hardening (limits, timeouts, addresses, origin, headers,
  slowloris) is documented on each constant in `server/src/`. Behind a proxy, `TRUSTED_PROXIES` must be set, else
  `X-Forwarded-For` is never read (it used to be believed from any private peer: with Docker's published port every
  client comes from the private gateway, anyone could fake it).
- Supply chain: base images pinned by digest, Actions by commit, dependabot weekly (docker, actions, cargo, npm),
  `cargo deny` in `server-test`; CI pushes the very image it tested.
- Networking: **deterministic lockstep** (pad inputs per frame), WebSocket relay, 3 frames of input delay
  (`INPUT_DELAY`). Rollback (`native_savestate.c`) / WebRTC only if needed.
- `TCP_NODELAY` measured with `LATENCY` (added each way; delay between players ≈ 2×), frames/s before → after:
  25 ms 30 → 30, 50 ms 20 → 30, 80 ms 13 → 24, 150 ms 8 → 12. Up to ~100 ms between players the race runs at full
  speed; beyond, raise `INPUT_DELAY` or look at rollback. Traces identical at every latency (15 ms jitter too).
- Web main loop: **`-sASYNCIFY`**. Build flags measured (`src/CMakeLists.txt`). No `CTR_INTERNAL`: its developer
  keys act on one client only and would desync (`docs/online-audit.md`).
- Adventure code is not deleted, only bypassed. Original menus run hidden behind the lobby; don't polish them.
- Commits: only at working milestones, not for spikes or WIP (user's request).
- Page language: plain JavaScript with JSDoc types, checked by `tsc` (no TypeScript sources, no build step; user's
  choice, TypeScript was considered and dropped).
- Page style: late-90s console menus in softened colours (`:root` in `web/style.css`): the user found a flat style
  "too modern", saturated colours tiring, a faded palette too dull.
- Disc: stays a `File` read in chunks (`web/disc.js`, patch 014), never whole in memory (`[test] disc in chunks`:
  ~22 MB of array buffers, was ~600 MB). A copy is kept in OPFS (secure origins only).
- Lockstep rule: nothing that differs per client may change the simulation (`src/web_net.c` header). Every engine site
  that broke it and its fix: `docs/online-audit.md` (keep it up to date, recheck after upstream updates).
- Characters online: up to 7 models outside driver 0's pack (patch 013); on Polar Pass they leave ~1.9 MB of the
  MEMPACK arena free (log `[net] free memory before driver birth`).
- Online cups are run by the room (server), not the engine's cup mode (its screens and 8-human points would need many
  patches); solo cups use the engine's own.
- Not offered on purpose: permanent invisibility cheat (user's choice: not fun in multiplayer, don't add it back),
  unlock codes, adventure difficulty, Spyro 2 demo.
- Touch controls are the user's design (`web/pads.js`): the stick accelerates and never brakes, Drift is a stick
  (boost by leaving its circle), Item next to it. A gamepad on a touch screen hides only the on-screen controls.
- Narrow screens: the original menu stays visible in a band above the lobby, Start race sticks to the bottom (user's
  request).
- Perspective-correct textures (a simple PGXP) tried and dropped on 2026-12-16: no visible gain, ~10% missing lookups
  would make textures flicker; a real PGXP would track every vertex through the renderer.

## Type check, lint and format

- `scripts/typecheck.sh` (header): tsc 7 and Biome pinned in `package.json`, run in Docker. Required in CI and by the
  pre-commit hook.
- tsc: `checkJs`, `noImplicitAny`, `noUnusedLocals`, `strictNullChecks` (not the rest of `strict`). Shared types:
  `web/net.js` (messages, pads), `web/pads.js` (layouts), `web/types.d.ts` (Module, wasm exports: add every new
  `EMSCRIPTEN_KEEPALIVE` export there). `$(id)` is typed `HTMLInputElement`, a `<select>` needs a cast.
- Biome: 2 spaces, single quotes, 120 columns; `noUnusedVariables` / `useConst` off in `web/` (scripts share their
  top-level names, Biome sees one file at a time).
- C: no formatter (clang-format rewrote the JavaScript inside `EM_JS`); follow upstream's style by hand (tabs, Allman).
  Rust: rustfmt (120) and clippy `-D warnings`.

## Pitfalls

- wasm: every indirect call must match the exact signature ("function signature mismatch"). `--profiling-funcs` puts
  function names in `out/web.log` stacks.
- SDL sets the canvas cursor inline (CSS needs `!important`), only hears the window's resize event, drops a resize to
  its current size, and only maps "standard" gamepads: the page works around each (comments in `web/lobby.js`,
  `src/web_platform.c`, `web/pads.js`).
- `Module.SDL3.audioContext` is SDL internal: `[test] hidden tab sound` catches a rename.
- Chromium's `(pointer: coarse)` change event comes asynchronously; its device mode emulates one finger only.
- iPhone Safari: no fullscreen, no orientation lock, Web Audio muted by the silent switch unless `audioSession` is
  `playback`: untestable here, checked by the user.
- Test switches (`?testitems`, `?testfinish`) change the simulation: they only work with the server's `CTR_TEST_MODE`.
- Part of the simulation runs in the render path: every client must render once per simulation frame online.

## Known issues

- Audio: SDL renders on the main thread (~46 ms buffer): a frame longer than that crackles, no cheap fix.

## Upstream facts

- Native build is 32-bit (`-m32`, `:i386` deps), single-threaded, SDL3 vendored (`externals/SDL`). Unity build: `main.c` includes `platform/*.c`, `game/game_unity.h` includes all of `game/`.
- Disc: `platform/native_disc_image.c`; file overrides in `platform/native_cd.c`. Assets dir: `platform/native_assets.c`.
- Renderer: `platform/native_renderer.c`, GL 3.x core via glad.
- VRAM: each frame the framebuffer is packed into the VRAM texture on the GPU; `glReadPixels` (patch 003: RGBA) only
  runs when the CPU reads a GPU-drawn region (`NativeRenderer_SyncGpuVRAMToCPU`: solo pause capture, boot, lobby
  icons), never during a race. Nothing in the simulation reads VRAM.
- Input: `platform/native_input.c`. Engine: `drivers[8]`, `numPlyrCurrGame` / `numPlyrNextGame` / `numBotsNextGame` (`include/namespace_Main.h`). Number of humans = number of split-screen views (max 4) in the original; decoupled online by patches 010/011.
- RNG: `game/MixRNG` (same seed everywhere). Determinism already used by `--record` / `--replay` (`upstream/docs/REPLAYS.md`).

## Left open on purpose

Closed on 2026-12-19 for the beta, each with its reason, so they are not reopened without a new fact:
- Server: no idle-lobby timeout (dodged by sending a message now and then; the per-address room limit protects the server), client queue kept at 1024 messages (256 ≈ 1.2 s of inputs from 7 peers: a short stall would kick players).
- The HUD code mirrored for other humans is guarded by sentinel hunks in patch 008, not turned into a real hook. No `ASYNCIFY_ADD` list; `-flto` measured at 1%, not kept.
- Tests: the solo test waits on conditions (`settle` in `tests/smoke-web.mjs`); fixed waits are left only where a duration is the point (driving, frame rate windows, keys held across engine frames, fades, checks that something does NOT happen; the network test's waits are all of that kind). Not automated: Firefox/Safari (the user tests Firefox by hand; a second browser would need WebGL2 in software too), a disc read failure mid-race, C unit tests (the lockstep traces compare the whole simulation between clients).
- `getComputedStyle` 5×/s in the touch loop: negligible, kept.
- Emscripten 4.0.20 → 7.0.5 (2026-12-21, alone in its own commit, user's decision; released in 0.15.0): no source or flag change; every test passed, traces identical, same frame rates, gzipped wasm 764 → 762 KB and JS 50 → 45 KB. The solo test's `performance.memory` read 159 → 30 MB: the 128 MB wasm
  memory was counted with Emscripten 4, not with 7 (22 MB buffers + 5 MB heap = 28); the test now measures ArrayBuffer
  bytes through CDP instead. Changelog read for removed settings and `Module` properties: none used here.
- Kept: no TypeScript sources and no bundler (JS ≈ 20 KB gzipped vs 760 KB of wasm), Rust/axum, ASYNCIFY (JSPI not in every browser yet), lockstep, WebSocket relay; test switches stay in the prod binary (gated by the server's test mode).

## Roadmap and releases

- Releases and what each one brought: `CHANGELOG.md` (add an "Unreleased" section on top for the next changes, renamed to the version when tagged).
- Phases 0 native → 1 web port → 2 race-only → 3 multiplayer → 4 home hosting: all done. `0.13.0` is the official
  beta: the user brings new ideas from their tests; `1.0.0` decided from them. Tested by the user: Firefox, Android,
  2–4 players over the internet.
- Adventure mode: dropped for good (user's decision, 2026-12-19): the project offers races only, online or solo. Anyone who wants it can build it in their own fork.
- Hosting: image `ghcr.io/dowdow/ctr` (`.github/workflows/image.yml`): push to main → `:edge` + `:sha-<commit>`; git tag `X.Y.Z` (no "v", user's choice) → `:X.Y.Z`, `:X.Y`, `:latest`. README documents the image, env vars, a server compose and nginx/SWAG configs. License notices at `/licenses/`. Optional password: undecided.
- The user hosts it behind SWAG: their compose needs `TRUSTED_PROXIES`, else every player shares the proxy's limits.
- Tag only when the user says so. Internet tests are done by the user as they go; simulated latency: `LATENCY=ms[,jitter]`.
