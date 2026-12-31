# CTR Web — multiplayer racing in the browser

Layer (composition, not a fork) on top of https://github.com/CTR-tools/ctr-native (PC port of Crash Team Racing, GPLv3).

- Talk to the user in **French**. Everything in the repo is **English**: code, comments, docs, commit messages, web page.
- The user knows little C: explain choices simply and recommend one option.
- **Code over doc** (user's choice): what is specific to this project is explained in a comment next to the code. This file keeps rules, decisions and their reasons, commands, pitfalls, and points to
  the files. When code changes, update its comments; don't restate them here.
- **Comments are short and only for what is specific to this project** (user's rule): nothing a web developer already
  knows, nothing that repeats the code. Keep the critical ones (lockstep, disc locks, SDL and Safari workarounds).
- **Two kinds of docs** (user's rule):
  - For humans (`README.md`, new `CHANGELOG.md` entries, page text): "show, don't tell". Short, commented examples,
    tables and lists before prose, rare details in `<details>`.
  - For Claude (`CLAUDE.md`, `docs/`): complete and consistent first. Never drop a detail to make them shorter; a detail
    cut from the README must still exist here or next to the code.

## Goal

- Play in the browser (Emscripten → wasm32 + WebGL2), self-hosted on the user's home server via Docker.
- Races only: no adventure, no original menus → our own lobby launches a race directly.
- Online multiplayer up to 8 humans, AI bots fill the remaining slots (host's choice).

## Layout

```
upstream/   ctr-native submodule, pinned to a commit. NEVER EDIT.
patches/    changes to upstream as .patch files (hooks), applied in alphabetical order at build time
src/        our C code + web CMakeLists. web_race.c (#included into the unity TU by patches 005, 006, 008, 013) only
            #includes its parts, in order: web_icons.c, web_net.c (race state, bridge to engine/net.ts), web_view.c,
            web_humans.c, web_online.c (models, birth resets, HUD for others, hand to bot), web_trace.c, web_lockstep.c
            (each frame), web_lobby.c (menu behind the lobby, race start). Also web_platform.c, web_disc.c, web_input.c,
            web_render.h
web/        the page: Vue 3, TypeScript, Tailwind 4, built by Vite (vite.config.ts) in the Docker build. In web/src/:
            engine/ (no Vue: module.ts = window.Module, net.ts = lockstep, pads.ts, pad-profiles.ts, audio.ts), stores/
            (shared state, plain reactive modules), components/ (ui/ = reusable, lobby/, race/, controls/), pages/ (by URL
            hash: game, #/licenses, #/pad-test), engine.d.ts (Module + wasm exports), style.css (theme, shared utilities).
            No inline style or script in the markup (CSP). web/public/: served as is
CHANGELOG.md  releases
docs/       online-audit.md: engine sites assuming "1 player = humans" / "driver 0 = me", with status
            upstream-update.md: how to update upstream (steps, fixing patches, audit, tests)
server/     Rust (axum): static files + WebSocket room relay (file roles: src/lib.rs). tests/: unit tests (Docker
            target server-test)
scripts/    apply-patches.sh, edit-patches.sh, upstream-check.sh, smoke-native.sh, smoke-web.sh, test-all.sh,
            typecheck.sh, hooks/pre-commit (each explains itself in its header)
tests/      smoke-web.mjs, net-web.mjs (Playwright), server-web.mjs, net-unit.mjs (Node); headers say what and how.
            tsconfig.json, globals.d.ts: their type check
.github/    workflows/image.yml (CI, image push), dependabot.yml
Dockerfile  stages: sources, native, native-run, web-build, rust-tools, server-build, page-build, prod, server-test-tools, server-test, browser-test
package.json  the page's dependencies and the check and test tools, versions pinned; npm run dev / build / check / format / test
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
- Updating upstream: follow `docs/upstream-update.md`. Upstream is very active (≈300 commits Sep–Dec 2026, big
  refactors in `game/`): update often, in small steps. Never `git submodule update --remote`.
- Patch 008 has comment-only sentinel hunks around the HUD's Wumpa / jump meter code, which
  `WebNet_HudSimulationForOthers` (`src/web_online.c`) mirrors: an upstream change there fails loudly (`--fuzz=0`).
  The five sentinel lines must stay identical.
- The Emscripten port (platform layer + CMake) could be proposed upstream one day; lobby/networking stay here.

Patches: 001 WebGL2/GLSL ES · 002 thread callback signatures · 003 VRAM readback RGBA · 004 no dynamic vector
indexing in shaders · 005/006 race-only hook (level loads, boot level) · 007 skip boot screens and intro jingle ·
008 online humans (birth, pads, fixed frame time, HUD) · 009 pads read by the page · 010 driver → view mapping
(`src/web_view.h`) · 011 humans vs views (`src/web_humans.h`) · 012 hidden tab and window size sync at every vblank
wait · 013 characters online (8 model slots, MEMPACK +2 MiB) · 014 disc sectors from the page · 015 internal
resolution (`src/web_render.h`) · 016 garage stat table readable for the lobby ·
017 no controllers in the options menu (the page has the rumble option) ·
018 one kart's sounds only for this client's human ·
019 fewer than 8 karts (count, item odds, ranks shown). Offline defaults of the hook macros:
`include/common.h` (added by 010, 011 and 018).

## Commands

```sh
git submodule update --init                       # after a clone
git config core.hooksPath scripts/hooks           # after a clone: type check before each commit
npm ci && npm run dev                             # page on :5173 with live reload, engine and rooms from the server on :8080
scripts/typecheck.sh [--write]                    # npm run check + npm test in Docker, ~15 s; --write fixes the format
docker compose up -d --build                      # web server → http://localhost:8080 (pick the .bin in the page)
scripts/test-all.sh                               # every test, pass/fail summary (~21 min, logs in out/all/): before a release
scripts/smoke-web.sh                              # solo browser test → out/web-NN.png + out/web.log (env vars: script header)
CHROME_GL=gl scripts/smoke-web.sh                 # same through Mesa instead of SwiftShader (not in test-all)
TEST=net-web FINISH=full LAPS=1 scripts/smoke-web.sh 180   # a whole online race, self-driven: after any lockstep change
TEST=net-web scripts/smoke-web.sh 40              # online test (HUMANS, CHARS, BOTS, CHEATS, FINISH, LATENCY: tests/net-web.mjs)
docker build --target server-test .               # server fmt, clippy, unit tests, cargo deny
docker build --target native -t ctr:native .      # native 32-bit Linux build + upstream ctest (not in test-all)
docker build --target native-run -t ctr:native-run .
docker run --rm -v "$PWD/assets:/src/assets:ro" -v "$PWD/out:/out" ctr:native-run 25   # native game under Xvfb
```

The server and `net-unit` test lines are in their file headers and in `scripts/test-all.sh`.

- Dev machine: WSL2 on **Arch Linux** (no apt), 7 GB for WSL: two browser tests at once don't fit. Nothing is built
  on the host, everything goes through Docker.
- In the user's shell `cat` is a broken `bat` alias: use `/bin/cat`.
- Don't edit `tests/` or `web/` while `test-all` runs: each run reads them when it starts.
- Tests log every check and go on: a check is a `[test] ... OK` line, one without `OK` fails the run
  (`scripts/smoke-web.sh`). Lines that only inform start with `[info]`.
- Don't build beside a browser test: the CPU load fails its frame rate checks.

## Disc image `assets/ctr-u.bin` (strict rules)

- The user's own NTSC-U disc, raw MODE2/2352 BIN, verified by `upstream/match.sh verify` (605,698,800 bytes).
- Claude never reads its content (blocked in `.claude/settings.json`), never copies it, never
  sends it anywhere; it is only used through the build, the game and the tests.
- Never in git, never in a Docker image (mounted read-only at `docker run`), never hosted. In prod each player
  loads **their own** file in their browser. Same for anything extracted from it (screenshots, `memcards/`, `debug/`,
  `out/`).
- Serving one shared disc image to other players was discussed and rejected (it distributes copies of the game).

## Decisions

- Server: **Rust** (user's choice), axum + tower-http. Hardening is documented on each constant in `server/src/`.
  Behind a proxy, `TRUSTED_PROXIES` must be set: `X-Forwarded-For` from anyone else is never read (it can be faked).
- Supply chain: base images pinned by digest, Actions by commit, dependabot weekly, `cargo deny` in `server-test`; CI
  pushes the very image it tested.
- Networking: **deterministic lockstep** (pad inputs per frame), WebSocket relay, 2 frames of input delay
  (`INPUT_DELAY`, 3 until 0.18.0: steering felt stiff). Rollback (`native_savestate.c`) / WebRTC only if needed.
- Measured per `INPUT_DELAY` (2 pages, ping to the server): 1, 2 and 3 all smooth at 10 and 30 ms; at 50 ms, 1 has a few
  hiccups, 2 none; with an unstable ping (15 ± 25 ms each way), 1 has 40 hiccups in 20 s, 2 none; at 100 ms, 2 runs at
  25–27 frames/s (3: 30). The worst connection slows everyone.
- Measured with 3 frames and `LATENCY` (added each way; delay between players ≈ 2×), frames/s: 25 ms 30, 50 ms 30, 80 ms 24,
  150 ms 12 (30, 20, 13, 8 without `TCP_NODELAY`). Up to ~100 ms between players the race runs at full speed; beyond,
  raise `INPUT_DELAY` or look at rollback.
- Web main loop: **`-sASYNCIFY`** (JSPI not in every browser yet). Build flags, measured, and why no `CTR_INTERNAL`,
  `ASYNCIFY_ADD` list or `-flto`: `src/CMakeLists.txt`.
- Adventure mode: dropped for good (user's decision, 2026-12-19), anyone who wants it can build it in their own fork.
  Its code is not deleted, only bypassed. Original menus run hidden behind the lobby; don't polish them.
- Commits: only at working milestones, not for spikes or WIP (user's request).
- Page: Vue 3 + TypeScript + Tailwind 4 (user's choice, 2026-12-30, replaces plain JavaScript). No Pinia, no vue-router:
  module-level stores and three hash pages don't need them. Measured against the old page: same frame rate and CPU in a
  race, first paint +0.1 s on a CPU slowed 4×, JS 49 KB gzipped (was 28).
- The canvas stays mounted for the page's whole life, so other pages open in a new tab. `engine/pads.ts` sets classes on
  the touch controls itself (latency). Tailwind 4 needs Safari 16.4+.
- Text fields read each `input` event, not `v-model` on a native input (it waits for the end of a word on Android).
- Page style: late-90s console menus in softened colours (`web/src/style.css`): the user found a flat style "too modern",
  saturated colours tiring, a faded palette too dull.
- Disc: stays a `File` read in chunks (`web/src/stores/disc.ts`, patch 014), never whole in memory. A copy is kept in OPFS (secure
  origins only).
- Lockstep rule: nothing that differs per client may change the simulation, and every client renders once per simulation
  frame online (part of the simulation runs in the render path): `src/web_net.c` header. Every engine site that broke
  it and its fix: `docs/online-audit.md` (keep it up to date, recheck after upstream updates).
- Characters online: up to 7 models outside driver 0's pack (patch 013); on Polar Pass they leave ~1.9 MB of the
  MEMPACK arena free (log `[net] free memory before driver birth`).
- The server only relays inputs that come frame by frame, so the racer furthest behind is the frozen one
  (`relay_input`, `stalled` in `server/src/room.rs`). A racer back in the room is announced as `left` to those still
  racing: out of sync, they would wait for it forever. The cup result comes from the lowest slot still racing
  (`reporter`), not always the host.
- Online cups are run by the room (server), not the engine's cup mode (its screens and 8-human points would need many
  patches); solo cups use the engine's own.
- Bots (user's design): original / none / custom, an ordered list of up to 7 (`bots`: null / empty / list, same meaning in
  page, server and solo options). A bot whose character a player has is skipped, then the last ones give way so that there
  are 8 karts at most (`botsFor`, `web/src/engine/net.ts`): 3 bots chosen and 2 players = 5 karts. Models:
  `WebNet_LoadCharacterModels`. The original has item tables for 2 to 6 and 8 karts; 1 and 7 use the 8 one (patch 019).
- Not offered on purpose: permanent invisibility cheat (user's choice: not fun in multiplayer, don't add it back),
  unlock codes, adventure difficulty, Spyro 2 demo.
- Touch controls are the user's design (`web/src/engine/pads.ts`): the stick accelerates and never brakes, Drift is a stick
  (boost by leaving its circle), Item next to it. A gamepad on a touch screen hides only the on-screen controls.
- Narrow screens: the original menu stays visible in a band above the lobby, Start race sticks to the bottom (user's
  request).
- Room (user's request, 2026-12-31): players' names are on the character tiles (over the character's name: a tile must
  never change size, names stay on one line), no separate list. Others' tiles take the colour of their minimap dot
  (`CHARACTER_COLOURS`), not greyed. State goes on the buttons (waiting for the host, countdown, connecting, copied);
  messages are for errors and the race in progress. Code and copy button on the title's line; one to three columns by the
  panel's own width (`RoomPanel.vue`); Start race always sticks to the bottom.
- Perspective-correct textures (a simple PGXP) tried and dropped: no visible gain, ~10% missing lookups would make
  textures flicker; a real PGXP would track every vertex through the renderer.
- Server password (`SERVER_PASSWORD`, optional): guards the rooms, not the page (no game data, solo plays offline). Sent
  as the first WebSocket message, never in the URL (proxies log it); the page keeps it in `localStorage` and checks it at
  load (`/ws?check=1`).
- Host: whoever took over keeps the room, a newcomer in a lower slot doesn't (user's choice, 2026-12-30).
- Home in steps (user's request): server password if any, name, host or join, code (`web/src/stores/lobby.ts`).
- Problem in a real race: ask both players for their "Race report" (`web/src/stores/report.ts`) and the server log
  (`slot N left, <reason>`). No "Out of sync" message while the screens disagree = a lost connection, each one racing a bot
  version of the other, not a desync.
- Rumble: a box and its strength in the room, off by default (user's choice), and the only one: patch 017 takes the
  engine's own out of the solo pause menu's options. None for the touch controls.

## Type check, lint and format

- `scripts/typecheck.sh` (header): vue-tsc (page and tests) and Biome (Vue, TypeScript, JavaScript and CSS, lint and
  format), any warning fails. TypeScript stays at 6: vue-tsc can't load 7 (`.github/dependabot.yml` ignores it).
  Required in CI and by the pre-commit hook.
- Page unit tests: `web/src/**/*.test.ts` (Vitest + jsdom, helpers in `web/src/testing.ts`), for what a browser test can't
  easily provoke (host change during a countdown, server that never answers, disc failures). Check a new test by putting
  the bug back.
- Dependencies: standard, well-maintained tools only (user's rule): jsdom rather than happy-dom (one maintainer).
- Vue only logs the exceptions of its handlers and watchers: `FAIL_MARKERS` (`scripts/smoke-web.sh`) catches them.
- Playwright: its version in `package.json` and the tag of the `browser-test` image (`Dockerfile`) must move together
  (dependabot proposes them separately).
- Accessibility: axe checks the disc page, home steps and room (`tests/smoke-web.mjs`); it can't judge contrast over gradients.
- `node_modules/` on the host (`npm ci`) serves the editor and `npm run`; the scripts use a Docker volume.
- tsc options: `tsconfig.json`, looser for the tests in `tests/tsconfig.json`. Shared types: `web/src/engine/net.ts`
  (messages, pads), `pads.ts` (layouts), `web/src/engine.d.ts` (add every new `EMSCRIPTEN_KEEPALIVE` export there). `$(id)` is typed
  `HTMLInputElement`, a `<select>` needs a cast; use it in the tests' `page.evaluate` too.
- Biome (`biome.json`): any exception is a `biome-ignore` on the line, with its reason (user's choice), never an override.
- C: no formatter (clang-format rewrote the JavaScript inside `EM_JS`); follow upstream's style by hand (tabs, Allman).
  Rust: rustfmt (120) and clippy `-D warnings`.

## Pitfalls

- wasm: every indirect call must match the exact signature ("function signature mismatch"). `--profiling-funcs` puts
  function names in `out/web.log` stacks.
- SDL hides the canvas cursor inline (CSS needs `!important`), only hears the window's resize event, drops a resize to
  its current size, and only maps "standard" gamepads: the page works around each (comments in `web/src/style.css`,
  `GameScreen.vue`, `src/web_platform.c`, `web/src/engine/pads.ts`).
- Chromium's `(pointer: coarse)` change event comes asynchronously; its device mode emulates one finger only.
- iPhone Safari (no fullscreen, no orientation lock, silent switch: `GameScreen.vue`, `web/src/engine/audio.ts`) is untestable here, checked by the
  user.
- Test switches (`?testitems`, `?testfinish`, `?testdrive`) change the race: online they only work with the server's
  `CTR_TEST_MODE` (solo, `?testfinish` always works). They stay in the prod binary on purpose.
- Audio: SDL renders on the main thread (~46 ms buffer): a frame longer than that crackles, no cheap fix.

## Upstream facts

- Native build is 32-bit (`-m32`), single-threaded, SDL3 vendored (`externals/SDL`). Unity build: `main.c` includes
  `platform/*.c`, `game/game_unity.h` includes all of `game/`.
- In `platform/`: disc `native_disc_image.c`, file overrides `native_cd.c`, assets dir `native_assets.c`, input
  `native_input.c`, renderer `native_renderer.c` (GL 3.x core via glad).
- VRAM: the framebuffer is packed into the VRAM texture on the GPU; the CPU only reads it back for the solo pause
  capture, the boot and the lobby icons (`NativeRenderer_SyncGpuVRAMToCPU`). Nothing in the simulation reads VRAM.
- Engine: `drivers[8]`, `numPlyrCurrGame` / `numPlyrNextGame` / `numBotsNextGame` (`include/namespace_Main.h`). Number
  of humans = number of split-screen views (max 4) in the original; decoupled online by patches 010/011.
- RNG: `game/MixRNG` (same seed everywhere). Determinism already used by `--record` / `--replay`
  (`upstream/docs/REPLAYS.md`).

## Left open on purpose

Closed for the beta (2026-12-19), each with its reason: don't reopen without a new fact.
- Server: no idle-lobby timeout (dodged by sending a message now and then; the per-address room limit protects the
  server), client queue kept at 1024 messages (256 ≈ 1.2 s of inputs from 7 peers: a short stall would kick players).
- The HUD code mirrored for other humans is guarded by sentinel hunks in patch 008, not turned into a real hook.
- Not automated: Firefox/Safari (the user tests Firefox by hand; a second browser would need WebGL2 in software too), a
  disc read failure mid-race, C unit tests (the lockstep traces compare the karts, pools and track objects between
  clients at every frame).
- `getComputedStyle` 5×/s in the touch loop: negligible, kept.
- Kept: Rust/axum, ASYNCIFY, lockstep, WebSocket relay.

## Roadmap and releases

- Releases and what each one brought: `CHANGELOG.md` (add an "Unreleased" section on top for the next changes, renamed
  to the version when tagged).
- In beta since `0.13.0`: the user brings new ideas from their tests; `1.0.0` decided from them. Tested by the user:
  Firefox, Android, 2–4 players over the internet.
- Hosting: image `ghcr.io/dowdow/ctr`, published on git tags only (`X.Y.Z`, no "v", user's choice; no `edge` image:
  the user doesn't use it), `.github/workflows/image.yml`; setup in README. The user hosts it
  behind SWAG: their compose needs `TRUSTED_PROXIES`, else every player shares the proxy's limits.
- Releasing: push `main`, wait for its CI run, then push the tag: the tag's run reads the cache `main` wrote (~3 min
  instead of ~11). Pushed together, both build everything.
- Tag only when the user says so. Internet tests are done by the user as they go.
