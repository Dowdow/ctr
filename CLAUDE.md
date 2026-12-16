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
web/        HTML/JS page (plain JavaScript with JSDoc types, types.d.ts: Emscripten Module + wasm exports)
docs/       online-audit.md: engine sites assuming "1 player = humans" / "driver 0 = me", with status
            upstream-update.md: how to update upstream (steps, fixing patches, audit, tests)
server/     Rust server (axum): static files with no-cache + WebSocket room relay
scripts/    apply-patches.sh, edit-patches.sh, upstream-check.sh, smoke-native.sh, smoke-web.sh, test-all.sh, typecheck.sh, hooks/pre-commit
tests/      smoke-web.mjs, net-web.mjs (Playwright), server-web.mjs, net-unit.mjs (Node, no browser/disc)
.github/    workflows/image.yml: on push to main, type check, build the prod image, run tests/server-web.mjs + net-unit.mjs, push to ghcr.io
package.json, tsconfig.json  type check only (TypeScript pinned by package-lock.json), see "Type check"
Dockerfile  stages: sources → native → native-run, web-build, server-build → prod
assets/     the user's ctr-u.bin (ignored by git and docker)
out/        local outputs (logs, screenshots), ignored
```

## Rules for upstream changes

- Prefer code in `src/` over a patch. In `game/`, patches are hooks: one-word call-site changes (a macro whose offline default is the original expression, e.g. `CTR_DRIVER_VIEW`) or calls guarded by `#ifdef CTR_WEB`; the logic lives in `src/`. Never copy or rewrite a whole function (a stale copy drifts silently, a patch conflict is loud). One patch per domain. Fixing the engine properly is preferred over local workarounds (user's choice), even if it touches many call sites.
- `src/web_race.c` is `#include`d into the game's unity TU by patches (005, 006) so it can use `GAME_TRACKER` and the enums directly.
- Making or changing a patch: `scripts/edit-patches.sh start` (git repo in `.patch-work/`, one commit per patch), edit and commit there (see the script header), then `scripts/edit-patches.sh finish` (rewrites `patches/`, checks they apply on a clean upstream).
- Updating upstream: follow `docs/upstream-update.md` (`scripts/upstream-check.sh` shows which patches break at which upstream commit and the new audit hits; `edit-patches.sh start` leaves failed hunks as `.rej`, `finish` refuses while one is left). Upstream is very active (≈200 commits Sep–Dec 2026, big refactors in `game/`): update often, in small steps. Never `git submodule update --remote` by accident.
- The Emscripten port (platform layer + CMake) could be proposed upstream one day; lobby/networking stay here.

## Commands

```sh
git submodule update --init                       # after a clone
git config core.hooksPath scripts/hooks           # after a clone: type check before each commit
scripts/typecheck.sh                              # JSDoc type check of web/*.js (tsc in Docker, ~2 s)
docker compose up -d --build                      # web server → http://localhost:8080 (pick the .bin in the page)
scripts/test-all.sh                               # every test below with a pass/fail summary (~10 min, logs in out/all/): run before a release
scripts/smoke-web.sh                              # headless Chromium test (lobby → race, 15 s of racing after loading) → out/web-NN.png + out/web.log
CHROME_GL=gl scripts/smoke-web.sh                 # same, rendered through Mesa instead of SwiftShader
docker run --rm --network ctrnet -v "$PWD/tests:/t:ro" node:22-alpine node /t/server-web.mjs ws://ctr-web:8080   # server rules/limits/timeouts (container ctr-web running, ~50 s)
docker run --rm -v "$PWD/tests:/t:ro" -v "$PWD/web:/w:ro" node:22-alpine node /t/net-unit.mjs /w/net.js        # lockstep buffers of web/net.js (no browser)
TEST=net-web LATENCY=50 scripts/smoke-web.sh 40   # online test with 50 ms added to every packet each way (tc netem)
docker build --target native -t ctr:native .      # native 32-bit Linux build + upstream ctest (5 tests)
docker build --target native-run -t ctr:native-run .
docker run --rm -v "$PWD/assets:/src/assets:ro" -v "$PWD/out:/out" ctr:native-run 25   # native game under Xvfb
```

- Dev machine: WSL2 on **Arch Linux** (no apt). Nothing is built on the host, everything goes through Docker.
- In the user's shell `cat` is a broken `bat` alias: use `/bin/cat`.
- `scripts/smoke-web.sh` rebuilds the `ctr:web` image and restarts the `ctr-web` container (it runs `docker compose down` first to free port 8080). It fails when the test logs a failed check (`FAIL_MARKERS`: `[test] … FAILED/WRONG/DIFFER/TRACE DIFF/NOT SILENT/ACTIVE/: NO`, `DESYNC`, `[crash]`, `[pageerror]`): tests log every check and go on, so a new check must word its failure with one of these.
- `scripts/test-all.sh`: builds once, runs type check + `net-unit` + server test in the background (own server container `ctr-web-srv`, the browser tests restart `ctr-web`) while the browser tests run one at a time (solo, solo cup, net, `HUMANS=8`, `LATENCY=50`, the three `FINISH`): each page holds the disc in memory, two browser tests at once don't fit WSL's 7 GB and would skew the frame rate checks. Not in it: `CHROME_GL=gl` (installs Mesa each run) and the native build.

## Disc image `assets/ctr-u.bin` (strict rules)

- The user's own NTSC-U disc, raw MODE2/2352 BIN, verified by `upstream/match.sh verify` (605,698,800 bytes).
- Claude never reads its content (blocked in `.claude/settings.json`), never copies it, never sends it anywhere; it is only used through the build, the game and the tests.
- Never in git, never in a Docker image (mounted read-only at `docker run`), never hosted. In prod each player loads **their own** file in their browser. Same for anything extracted from it (screenshots, `memcards/`, `debug/`, `out/`).
- Serving one shared disc image to other players was discussed and rejected (it distributes copies of the game).

## Decisions

- Server: **Rust** (user's choice), axum + tower-http.
- Server hardening: ping every 15 s, client dropped after 40 s of silence, 1 KB max message, 1024-message queue per client (full → kicked), env `MAX_ROOMS` (64), SIGTERM handled, runs as `nobody`, HEALTHCHECK, `Cargo.lock` + pinned base images. Logs: one line per join/leave (with reason)/refusal in `docker logs`. Clients over 600 messages per 5 s are dropped (a flood would fill the others' queues; the window absorbs the burst after a network stall). Names stripped of control characters. A racer that sends no input for 30 s is dropped (a frozen page still answers pings, and lockstep waits for it), unless it is alone in its race (its page then runs a solo race and sends no input; it used to be dropped with "connection lost"). Binary inputs are relayed only from players in the race. Unknown room codes: 10 tries per address and minute, then every join from it is refused (address = TCP peer, or the last `X-Forwarded-For` entry when the peer is a private/loopback address, i.e. the reverse proxy). Headers: strict CSP (`script-src 'self' 'wasm-unsafe-eval'`, so no inline scripts: `pad-test.js` is separate), `nosniff`, `no-referrer`, COOP. Works with `read_only`, `cap_drop: ALL`, `no-new-privileges` (README compose).
- Build id: the Docker build hashes the page + wasm, writes it into `web/net.js` (`__BUILD__`) and `/app/version`; the server refuses a page from another build ("reload the page"). wasm/js are served pre-gzipped (2.4 MB → 0.8 MB).
- Networking: **deterministic lockstep** (exchange pad inputs per frame), WebSocket relay in the Rust server for v1, 2–4 frames of input delay. Rollback (`native_savestate.c`) / WebRTC only if needed.
- Server sockets use `TCP_NODELAY` (no Nagle): inputs are tiny messages, Nagle held each one until the previous was acknowledged. Measured with `LATENCY` (tc netem, added each way between pages and server; delay between players ≈ 2×), 3-frame input delay, frames/s before → after: 25 ms 30 → 30 (hidden tab 23 → 28), 50 ms 20 → 30, 80 ms 13 → 24, 150 ms 8 → 12. So up to ~100 ms between players the race runs at full speed; beyond, raise `INPUT_DELAY` or look at rollback. Traces stay identical at every latency (with 15 ms jitter too).
- Web main loop: **`-sASYNCIFY`** (the blocking vsync loop in `upstream/platform/native_platform.c` yields via `emscripten_sleep`).
- Adventure code is not deleted, only bypassed.
- Original menus and pause will change or disappear with multiplayer; don't polish them.
- Phases: 0 native baseline ✅ → 1 web port ✅ → 2 race-only ✅ → 3 multiplayer (2–4 players tested by the user in Firefox, up to 8 in the automated tests) → 4 home server hosting.
- Commits: only at working milestones, not for spikes or WIP (user's request).
- Page language: plain JavaScript with JSDoc types, checked by `tsc` (no TypeScript sources, no build step, the page is served as written; user's choice, TypeScript was considered and dropped).

## How the web build works

- `src/CMakeLists.txt` compiles `upstream/main.c` (unity build) with Emscripten (`emscripten/emsdk:4.0.20`): ASYNCIFY, WebGL2, `-sINVOKE_RUN=0`. No `CTR_INTERNAL` (upstream's developer build): its keys (F8 load state, F9 replay…) act on one client only and would desync an online race (`docs/online-audit.md`, "Local input outside the pads").
- `web/boot.js` enables Start only once the engine is initialized (`onRuntimeInitialized`: `Module.FS` exists before the wasm is ready; on a slow connection a remembered disc made Start clickable too early and crashed `FS.writeFile`, found with `LATENCY=50`), then writes the chosen .bin into the virtual FS (`/assets/ctr-u.bin`, in memory, ~600 MB per tab) then calls `main()`. The .bin can be picked or dropped; a copy is kept in the browser's private storage for the site (OPFS, secure origins only: https or localhost) so the next visit starts without picking it ("Forget this disc" removes it). Only a disc of the expected size (605,698,800 bytes) is remembered, and a remembered file of another size (copy cut short) is dropped at load.
- Tests: the Playwright container shares the server container's network (`--network container:ctr-web`, URL `http://localhost:8080`) so the page is a secure origin; `tests/smoke-web.mjs` uses a profile on disk (the temporary one's quota is too small for the disc) and checks the disc is remembered (`[test] disc remembered: yes`).
- Patches: 001 WebGL2 context/glad/GLSL ES · 002 thread callback signatures · 003 VRAM readback in RGBA + highp ints · 004 no dynamic vector indexing in shaders · 005 race-only hook in `MainRaceTrack_StartLoad` · 006 same hook for the boot level · 007 skip publisher/legal boot screens · 008 online humans (driver birth, pad install, fixed frame time, HUD) · 009 gamepads read by the page instead of SDL · 010 driver → view mapping: every `pushBuffer[driverID]` / `cameraDC[driverID]` goes through `CTR_DRIVER_VIEW` / `CTR_DRIVER_CAMERA` (`src/web_view.h`, offline defaults in `include/common.h`); online the local driver gets view 0, the others a scratch view that draws nowhere; camera init and the camera's look-back pad use the mapping too; missile target from the kart online · 011 humans vs views (`src/web_humans.h`, defaults in `include/common.h`): number of humans for rules (item odds, bot targets, starting grid, rank icons), local human for sounds (engine, turbo, skid, wall, crash, terrain, bot voice lines) / results / HUD instances / visibility, look-back read from the pad, menu RNG and no pad auto-pause online. · 012 hidden tab: the vblank wait calls `WebPlatform_HiddenYield` (`src/web_platform.c`) instead of sleeping. · 013 characters online: extra model slots (3 → 8) loaded by `WebNet_LoadCharacterModels`, MEMPACK arena +2 MiB.
- wasm pitfall: every indirect call must match the exact signature ("function signature mismatch"). Thread callbacks (`ThreadFunc` = `void (*)(struct Thread *)`) were checked by script. `--profiling-funcs` puts function names in `out/web.log` stacks.

## Type check

- `scripts/typecheck.sh`: `tsc -p tsconfig.json` (TypeScript 7, pinned in `package.json` / `package-lock.json`) in `node:22-alpine`, `node_modules` in the Docker volume `ctr-typecheck-modules` (nothing on the host, files mounted read-only). Covers `web/*.js` + `web/types.d.ts`; not `tests/` (Playwright is only installed in the test container).
- Settings: `checkJs`, `noImplicitAny` (every parameter, empty array/Map and `null`-initialized variable needs a JSDoc type), not `strict` (null checks would need a cast on every `$('id')`, ~300 errors for little gain).
- Required: CI step before the image build (`.github/workflows/image.yml`), and `scripts/hooks/pre-commit` (enable once per clone: `git config core.hooksPath scripts/hooks`; runs only when a `web/*.js`, `*.d.ts`, `tsconfig.json` or `package*.json` is staged).
- Shared types: server messages, pads and lockstep state in `web/net.js` (`ServerMessage`, `Pad`…), pad layouts in `web/pads.js` (`Action`, `Layout`), the Emscripten `Module` and the wasm exports in `web/types.d.ts` (add a new `EMSCRIPTEN_KEEPALIVE` export there). The scripts are classic `<script>` files sharing globals (`net`, `pads`, `PAD_PROFILES`, `Module`), so a typedef in one is visible in the others.
- `$(id)` is typed `HTMLInputElement` (checks `.value` / `.disabled` names), a `<select>` needs a cast (`trackSelect`).

## Race-only mode

- Every level load goes through `MainRaceTrack_StartLoad`, except the boot level set in `MainMain.c` (patch 006).
- Any level > `TURBO_TRACK` (17) → `WebRace_OnLevelLoad` awaits the HTML lobby (`Module.ctrLobby()`, via `EM_ASYNC_JS`) → arcade 1P, character, laps (3/5/7), track. The loader fills the 7 bots itself (`LOAD_Robots1P`). "Retry" reloads the track (≤ 17) unchanged.
- Returning to the lobby clears `ptrActiveMenu` (the skipped main menu used to close the "Quit?" box) and stops all audio with `howl_StopAudio(1, 1, 1)` (the skipped menu used to replace the race music), then `Channel_UpdateChannels()`: the stop only marks the voices, the engine sends it to the sound chip at the next vblank, which never comes while the lobby waits, and SDL keeps rendering voices on its own (pull model: the browser asks for samples). Without it the last race's engine and music voices droned on in the lobby (measured: peak 0.10, `[test] lobby silent` in the `FINISH=1` test). The page no longer suspends the AudioContext for the lobby.
- Audio: SDL renders on the main thread (`ScriptProcessorNode`, ~46 ms buffer): a frame longer than that crackles, no cheap fix. A hidden tab outside an online race drops to ~1 frame/s and the music (ticked per frame) would hang on held notes: the page suspends SDL's AudioContext (`Module.SDL3.audioContext`, SDL internal: `[test] hidden tab sound` in the solo test catches a rename) while hidden. Online with other humans it keeps playing (real-time speed).
- Counter top right of the game screen (`#stats`, web/boot.js, once a second): game frames per second from `WebRace_Frames()` (incremented in `WebNet_InstallRemotePads`, once per game frame, solo too; the pads are read per vblank, 60 Hz, so they can't be the count) and, online, the round trip to the server (`ping` every 2 s in `web/net.js`, answered by `pong` to the sender only: WebSocket pings are invisible to JavaScript). Hidden in the lobby and while loading. Checked by the solo test (`[test] stats`), the network test (with `LATENCY=50` it reads ~100 ms) and the server test.
- The page shows its own loading screen (with a short attribution notice we wrote) and hides it when `WebRace_IsLoading()` (wasm export, polled every 250 ms) goes back to 0 after being 1.
- Tested by the user: lobby, race, quit from pause and from the end of a race.

## Gamepads (web)

- SDL on Emscripten only maps pads the browser reports as `mapping: "standard"`; many pads are not (e.g. PowerA Switch pad in Chrome/Windows: raw buttons, d-pad as a hat on one axis). So the page reads them: `web/pads.js` (Gamepad API → PSX bits, once per vblank via `src/web_input.c`, patch 009).
- Keyboard: also read by the page (`web/pads.js`, `pads.KEYS`, merged into the first pad); upstream's SDL keyboard mapping is emptied in `WebInput_ApplyPads` (one key per button, no menu/driving modes). By position (`KeyboardEvent.code`): WASD on QWERTY/QWERTZ is ZQSD on AZERTY. Two layouts, switched every vblank: driving (↑/W accelerate, ↓/S brake then reverse (d-pad down, the engine's reverse; ◻ only brakes), ←→/AD steer, Space hop/powerslide R1, Shift powerslide boost L1, X item, C look back R2, V camera distance L2, Esc/Enter pause) and menus when an engine menu (`WebRace_MenuOpen()`: `ptrActiveMenu`) or the page's online menu is open (arrows/WASD navigate, Enter/Space confirm, Esc/Backspace back). Keys held when the layout switches are ignored until released (the Enter that paused must not confirm). No Ctrl: Ctrl+W closes the tab and a page can't prevent it. Panel icons (Kenney Input Prompts, only the keys used) follow the player's layout: Chrome's `navigator.keyboard.getLayoutMap()`, else learned from typed letters (Firefox). Tests: `[test] keyboard layout`, `keyboard pause`, `driving keys` in the solo test, `reverse` (engine flag `ACTION_REVERSING_ENGINE`) in the network test.
- Layout order: player's own remap (localStorage) → browser "standard" → `web/pad-profiles.js` (data only, keyed by `vendor:product`, format `b1` / `a6+` / `h9`) → standard guess. "Copy as profile" in the panel gives a line for that file. Buttons by position: bottom face button = ✕.
- Only the focused page drives: Chromium gives pads to every visible window, so an unfocused page reports them connected but at rest (two test windows side by side no longer both move).
- Sticks: inner dead zone 0.15, outer 0.85 (past it = fully pushed: the engine only steers fully at 127 from the centre, and real sticks stop short, e.g. DualShock 4 at -0.90 / +0.94).
- `/pad-test.html`: raw Gamepad API viewer + report, to add new pads.
- Icons: Kenney Input Prompts (CC0) in `web/icons/`, only the files used.

## Online races (phase 3, lockstep)

- Server: `/ws?room=name` in `server/src/main.rs`. JSON lobby (`welcome`, `room`, `pick`, `settings`, `lobby`, `start`, `result`, `left`, `hash`, `error`, `ping`/`pong`); 12-byte binary inputs `[frame][buttons][sticks]`, relayed with the sender's slot prepended. The server never simulates.
- Page: `web/net.js` (room + lockstep buffers, input delay from the server: env `INPUT_DELAY`, default 3 frames), lobby UI in `web/boot.js`: home (name, solo / host a room / join with a 4-letter code, `?room=CODE` invite link) → room (players, 4×4 character grid locked when taken, track/laps chosen by the host only). Host = lowest slot; the server checks host, distinct characters (IDs 0–15) and that everyone is in the lobby. Names 2–16 characters, room codes exactly 4 letters/digits: checked by the page (buttons disabled) and refused by the server. The first input received for a frame is kept (a second one could reach clients before and after they play it); one for a frame already played is dropped. If the engine crashes, `Module.onAbort` leaves the room (the others would wait for our inputs).
- SDL (and `web/pads.js`) only listen to the keyboard on the canvas (`SDL_EMSCRIPTEN_KEYBOARD_ELEMENT=canvas` set in `Module.preRun`), otherwise it swallows typing in the lobby.
- Engine (`src/web_race.c` + patch 008): humans are drivers 0..n-1 on every client (sorted by slot), bots fill the rest. Each race frame `WebNet_InstallRemotePads` sends the local pad for frame+3 and waits (asyncify) for every human's pad, then installs them in `gamepad[0..n-1]`. Fixed 32 ms frame time, RNG reset before driver birth. Views: see patch 010 (driver → view mapping); the HUD loop starts at the local driver's thread (`WebNet_HudThread`).
- Characters online: all 16, distinct. The 1P arcade pack of driver 0's character holds it plus 7 others; `WebNet_LoadCharacterModels` (patch 013, in `LOAD_DriverMPK`) loads the high-LOD model of each human whose character is not in the pack into the extra model slots (8 on the web instead of 3, found by name at birth), then gives humans their characters and bots the pack's leftovers. The web MEMPACK arena is 2 MiB bigger than the PSX one (`platform/native_memory.c`, and the PSX pointer window in `226_00_DrawLevelOvr1P.c`): 7 extra models on Polar Pass leave ~1.9 MB free (log `[net] free memory before driver birth`).
- Cups (room "Mode": single race or one of the 4 arcade cups, host only): run by the room, not by the engine's cup mode (its "press X" screens, podium level and 8-human points would need many patches). The server holds the cup (`CUPS` table, same in `web/boot.js`), picks each race's track, and at the end of each race adds 9/6/3/1 points by character from the finish order the host's page reports (`WebNet_JsResult` at the first `END_OF_RACE` frame, solo path included for a host alone in its room; every page sends it, the server counts the host's once). Points belong to characters (bots score too), so characters are locked from the first race until the cup is over; a player joining mid-cup takes over the points of the bot that drove their character. Back in the room: standings, then the next race starts by itself after 10 s (sent by the host's page, the host can start sooner). A race whose result never came is run again. Changing the mode resets the cup; after the 4th race the next start begins a new cup. Solo cups use the engine's own arcade cup instead (`WebRace_OnLevelLoad` sets `CUP_ANY_KIND`, `cup.cupID` like `MM_CupSelect.c`; lobby config bits 24+): original standings screens, the engine loads each next track, and its final `GEM_STONE_VALLEY` load brings the lobby back. Room banner (`#room-status`): who is racing and which cup race, shown to a player who joined or came back while the others race (Start disabled meanwhile).
- Race options (room "Race" section, host only online, remembered in `localStorage` in solo): laps 1/3/5/7 (3 by default), bot difficulty Easy/Medium/Hard/Extreme (default Medium), cheats for everyone (bots included). Sent in `settings` / `start` (server: `CHEATS` mask, at most one starting item), read by `WebRace_OnLevelLoad` at each lobby load: `gameMode2` cheat bits (Max Wumpa, infinite masks / turbos / bombs (one of the three: the engine gives a single starting item and stops consuming every item), super engine, icy tracks, super turbo pads, turbo counter) and `arcadeDifficulty` as the original arcade menu sets it (80/160/240; Extreme = 240 + the `CHEAT_SUPERHARD` bit, 320). Before this the skipped menu left `arcadeDifficulty` at 0, easier than Easy. Not offered on purpose: permanent invisibility (user's choice, not fun in multiplayer: don't add it back), the unlock codes (everything is already unlocked), adventure difficulty, the Spyro 2 demo. Nothing is locked during a cup: a change applies from the next race. Checked by `CHEATS=1` in the network test (traces identical, every kart at 99 Wumpa).
- Desync check: every 30 frames each client hashes kart positions + RNG; mismatches log `[net] DESYNC` in the console.
- Lockstep rule: nothing that differs per client (`g_netMe`, view 0 / `pushBuffer[0]`, camera, HUD, menus, local pad hardware) may change the simulation. Every engine site that assumed "1 player = humans" or "driver 0 = me", how it was fixed and what is left: `docs/online-audit.md` (keep it up to date, rerun it after upstream updates). Part of the simulation runs in the render path: every client must render once per simulation frame online.
- End of race: the race ends when every human still connected has finished (`CTR_HUMANS_TO_FINISH`, patch 011), or 60 s after the first one (`WEBNET_FINISH_TIMEOUT`; the others are blasted, like the original). Finished humans become bots and keep driving. Each client shows its own results; the solo end menu stays closed online (it reads driver 0's pad); 8 s after the end (`WEBNET_END_FRAMES`) every client loads the main menu level on the same frame → all pages back to the room.
- Online menu (no pause): START never reaches the engine online (stripped from every human's lockstep pad in `WebNet_InstallRemotePads`, so the original pause can't open). Instead the engine passes the local taps to the page each frame (`WebNet_JsMenu` → `Module.ctrPauseMenu` in `web/boot.js`), which shows its own menu (Resume / Quit race) over the running race; our kart gets neutral inputs while it is open. Quit = leave the room (same path as a disconnection for the others) and load the main menu level locally → home screen.
- Disconnections: a human who left gets neutral inputs flagged `WEBNET_GONE` (`web/net.js`) from the frame after its last one, same on every client, no longer counts for the end of race, and its kart is handed to the AI at that frame (`WebNet_HandToBot`: `BOTS_Driver_Convert`, then aimed at the nav frame after the one nearest to the kart, since Convert aims at the path's first frame); losing our own connection → the other humans become bots, the race goes on alone + notice; desyncs are shown in the page (`#toast`).
- Background tab: browsers run timers at most ~once a second in hidden tabs, and the engine yields with `setTimeout` (vblank wait: `SDL_DelayPrecise` → `emscripten_sleep`; SDL's buffer swap: `emscripten_sleep(0)`), so a hidden client would drop to ~1 frame/s and lockstep would slow everyone. Patch 012 + `src/web_platform.c`: while hidden in an online race with another human still in it (`net.hiddenRace()`), the vblank wait yields through `MessageChannel` messages (not throttled) instead of sleeping, until the vblank is due (real-time speed, even if every player is hidden; costs one CPU core while hidden), and SDL's swap yield is off (`SDL_HINT_EMSCRIPTEN_ASYNCIFY`). The hidden player sends neutral inputs and is back in the race when the tab shows again.
- Bots online: every client simulates all 8 drivers in lockstep; bot AI only reads the shared state + RNG (covered by the 30-frame hash). No host-side bot authority needed.
- Desync diagnosis: open pages with `?trace` (snapshot of RNGs, pools and per-driver fields every frame, `WebNet_Trace` / `TRACE_FIELDS` in `web/net.js`); `tests/net-web.mjs` compares both players and logs the first differing frame per field (`[test] TRACE DIFF` or `[test] traces identical`). `?testitems` gives humans an item every 150 frames (the test's guest fires them).
- Solo test with a given character / track: `CHARACTER=13 TRACK=12 scripts/smoke-web.sh 30`. `CUP=n scripts/smoke-web.sh` plays solo cup n with `?testfinish` (works in solo without the server's test mode) and checks the engine loads the second race (`[test] solo cup: OK`).
- Test: `TEST=net-web scripts/smoke-web.sh 40` (two pages in one room, B opens and closes the online menu, B's tab is hidden then shown, B drops its connection mid-race and its kart becomes a bot on A, A quits from the menu) → `out/net.log` (`[test] menu: OK`, `disconnect OK`, `hidden tab OK`, `bot took over OK`, `quit OK`), `out/net-{a,b}-NN.png`. Test switches (`?testitems`, `?testfinish=N`) change the simulation, so they only work when the server runs with `CTR_TEST_MODE=1` (sent in `start`; `scripts/smoke-web.sh` sets it). End of race tests (`?testfinish=N`: the last N humans start on their last lap past the start line, end timeout 10 s): `FINISH=1` (a Wumpa Cup) guest finishes ~frame 300, host ~1 s later, the race waits for it, both back in the room, same standings on both pages (`[test] cup standings OK`), second race starts by itself on the cup's next track (it ends by itself too: `?testfinish` applies to every race, so the test stops there; menu, hidden tab, disconnect and quit are checked by the default run); `FINISH=gone` the idle host leaves after the guest finished, the guest's race ends and it goes back to the room; `FINISH=timeout` the idle host never finishes, the race ends 10 s after the guest. Hidden tab (simulated on B: `document.hidden` + `setTimeout` clamped to 1 s): frames/s of both pages visible, hidden without the fix (control, ~2), hidden (~25) and visible again (`[test] hidden tab OK`). `TRACK=n` picks the track. The log is written even if a page crashes (`[crash]`).
- Up to 8 humans (`MAX_PLAYERS` in `server/src/main.rs`): every driver can be human. The engine's tables sized for 4 players (or 2 in arcade) are handled by patches 010/011, audit in `docs/online-audit.md` ("Up to 8 humans"). `HUMANS=n` in the network test adds n-2 ghost players (WebSocket only, neutral inputs) so the guest page is driver n-1. `CHARS=a,b,...` picks each human's character in driver order (default `12,8,9,10,11,14,7,13`: outside driver 0's pack, so up to 7 extra models).

## Known issues

- Nitros Oxide (not playable in the original) used to run out of MEMPACK memory on some tracks (Polar Pass); fine since the bigger web arena (patch 013), solo and online.
- Canvas is fixed at 800×600 (scaling via CSS broke the viewport; do it on the SDL side).
- Perf: "GPU stall due to ReadPixels" — the synchronous VRAM readback will be a hotspot.

## Upstream facts

- Native build is 32-bit (`-m32`, `:i386` deps), single-threaded, SDL3 vendored (`externals/SDL`). Unity build: `main.c` includes `platform/*.c`, `game/game_unity.h` includes all of `game/`.
- Disc: `platform/native_disc_image.c`; file overrides in `platform/native_cd.c`. Assets dir: `platform/native_assets.c`.
- Renderer: `platform/native_renderer.c`, GL 3.x core via glad.
- Input: `platform/native_input.c`. Engine: `drivers[8]`, `numPlyrCurrGame` / `numPlyrNextGame` / `numBotsNextGame` (`include/namespace_Main.h`). Number of humans = number of split-screen views (max 4) in the original; decoupled online by patches 010/011.
- RNG: `game/MixRNG` (same seed everywhere). Determinism already used by `--record` / `--replay` (`upstream/docs/REPLAYS.md`).

## To do (agreed with the user, in order)

Phase 3 — multiplayer:
1. ✅ All 16 characters online (patch 013, Oxide included).

Phase 4 — hosting: image published to `ghcr.io/dowdow/ctr` by `.github/workflows/image.yml` (edge and 0.1.0 builds OK). Channels: push to main → `:edge` + `:sha-<commit>`; git tag `X.Y.Z` (no "v", user's choice) → `:X.Y.Z`, `:X.Y`, `:latest`. README documents the image, env vars, a server compose and nginx/SWAG configs. License notices served at `/licenses/` (`web/licenses/index.html`, upstream `THIRD_PARTY_NOTICES.md`, Rust crates via cargo-about at build). Optional password: undecided.

Releases (user's plan):
- `0.1.0` tagged and published on 2026-12-11 (repo and image public); the user is testing it on their home server behind SWAG.
- `0.2.0` tagged on 2026-12-12: end of race online, patches 010/011, desync fixes.
- `0.3.0` tagged on 2026-12-15: online race menu instead of the pause, disc drag and drop + remembered in the browser (OPFS), online audit doc.
- `0.4.0` tagged on 2026-12-15: a human who leaves becomes a bot, a background tab keeps up with the race, kart sounds and bot voice lines for the local human only, review fixes (remembered disc size, socket races, stalled quit).
- `0.5.0` tagged on 2026-12-15: up to 8 humans, all 16 characters online (Oxide unlocked, bigger web MEMPACK arena). Cups not in it.
- `0.6.0` tagged on 2026-12-16: upstream updated `8701b4e89` → `654b71bd6` (47 cleanup refactors, patches 002/010/011/013 fixed, procedure in `docs/upstream-update.md`), whole-project audit fixes (stalled racer dropped, crashed engine leaves the room, no developer keys, first input wins, room code guessing limited, Start only once the engine is ready), `TCP_NODELAY` (full speed up to ~100 ms between players), only the focused page reads gamepads, `LATENCY` test option.
- `0.9.0` tagged on 2026-12-16: race options: cheats for everyone (starting item, Max Wumpa, super engine, icy tracks, super turbo pads, turbo counter), bot difficulty (Medium by default, bots used to run easier than Easy), one-lap races; `CHEATS=1` network test.
- `0.8.0` tagged on 2026-12-16: cups (the 4 arcade cups: online run by the room with standings and automatic next race, solo by the engine's cup mode), race-in-progress banner in the room, a host racing alone is no longer dropped ("connection lost"), `scripts/test-all.sh` (every test, fails on any logged failure), shorter solo test.
- `0.7.0` tagged on 2026-12-16: keyboard read by the page (common racing layout, driving / menu keys, down arrow reverses, Kenney icons following the keyboard layout), frame rate and ping counter, silent lobby (stop sent to the sound chip at once) and muted hidden solo tab, JSDoc types checked by `tsc` (CI + pre-commit hook). Cups postponed.
- Tag only when the user says so.
- Still to do: a deeper security and performance pass, maybe bundle the page (Vite or similar), to decide.
- Before 1.0, releases may still be beta quality on `:latest`; from 1.0 on, `:latest` = tested releases only and testing goes to `:edge`.

Later (user's ideas, not planned yet):
- Real character and track icons in the page, read at runtime from the player's own disc (the engine already loads them into VRAM); never extracted to files, never served.
- Dynamic resolution / responsive page, maybe playable on mobile (touch controls).
- Finer rendering where cheap (internal resolution, texture filtering…), without big renderer changes.

Deferred: canvas scaling (SDL side), read the remembered .bin from OPFS in chunks instead of ~600 MB in memory.
- Internet tests: done by the user as they go (not a to-do item). Simulated latency: `LATENCY=ms[,jitter]` in `scripts/smoke-web.sh`.
