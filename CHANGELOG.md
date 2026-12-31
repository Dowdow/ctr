# Changelog

Releases are git tags `X.Y.Z` (no "v"), published as `ghcr.io/dowdow/ctr:X.Y.Z`, `:X.Y` and `:latest`.
Before 1.0, `:latest` may still be beta quality.

## 0.19.0 (2026-12-31)

- Bots, solo and online, chosen by the host:

  | Bots | Karts |
  |------|-------|
  | Original | the game picks them, 8 karts |
  | None | players only |
  | Custom | up to 7 characters, in order: players take the place of the last ones |
- Room and solo screens, less scrolling:
  - three columns on a wide screen, and "Start race" always in sight;
  - each player's name is on their character (★ = host) instead of in a separate list, and the characters of
    the others take the colour of their dot on the minimap;
  - fewer messages: "Waiting for host", the countdown between two cup races, "Connecting…" and "Copied!" are now on
    the buttons;
  - the room code and its copy button are on the title's line;
  - on a phone, four characters per row.

## 0.18.1 (2026-12-30)

- Online, steering answers sooner: 67 ms instead of 100 (`INPUT_DELAY` is now 2 by default; 1 if every ping stays under
  40 ms, 3 if races stutter).
- Online, sounds: you no longer hear the other players' falls, jumps, hits, items and voices as if they were yours. The
  final lap and finish music follow your own race, not the leader's.
- Online, fixed:
  - a player still racing froze for good when another one was already back in the room;
  - a missile could pick another target on the screen of a player who had finished (possible desync);
  - the results list was cut short or missing from the second race on.
- Online, new messages: a player who leaves the race is announced (a bot drives their kart), and after 5 s waiting for
  someone the menu opens by itself, so you can quit.
- "Race report", under the controls: a file with what happened in your last online races, to send with a bug report.
- Docker: only releases are published (`X.Y.Z`, `X.Y`, `latest`), no more `edge` and `sha-…` images.
- Tests: a whole online race driven by the engine itself, compared frame by frame between two players.

## 0.18.0 (2026-12-30)

- The page is rewritten in Vue, TypeScript and Tailwind, same look and same behaviour. `npm run dev` reloads it as you edit.
- Unit tests of the page (Vitest, jsdom): home steps, rooms, cups, disc, pause menu.
- The licenses and gamepad test pages moved to `/#/licenses` and `/#/pad-test`.
- Oldest Safari: 16.4 (iOS 16.4).
- "Could not reach the server." instead of an endless "Connecting…"; Host and Join can be tried again meanwhile.
- Dependencies: Node 22 → 26 for the checks and tests (images and `@types/node` 26.6.12).

## 0.17.0 (2026-12-30)

- Gamepad rumble, solo and online: tick "Rumble" in the room and set its strength, felt as you move the slider (Chrome,
  Edge, Safari on a Mac; Firefox and iPhones have no rumble for web pages). Only the pad you drive with, not one lying next to the keyboard.
- Home screen in steps: your name, then host or join, then the code (at once with an invite link).
- Optional server password, asked before anything else online:

  ```yaml
  environment:
    SERVER_PASSWORD: choose-one
  ```
- When the host leaves, the player who takes over stays host: the next one to join no longer takes the room.
- Fixed: the next cup race did not start by itself when the host left during the countdown.
- The original vibration option is gone from the solo pause menu: it was lost on reload, and turning it off showed "Out
  of sync" in the next online race.
- Tests: server password (rules, running server, page), home steps, rumble reaching an online guest's pad.

## 0.16.0 (2026-12-28)

- Upstream updated `abdb2a06b` → `ca5d8570c` (16 commits: bounds and NULL checks in the track renderer, HUD and
  snowballs, SDL start-up errors, reformatting): every patch applies.
- Online: snowballs and barrels start at the same place for every player; their position used to depend on what each
  browser had played before (possible desync).
- Online, fixed:
  - △ pressed by another player was dropped by the page (possible "Out of sync");
  - a player whose page froze could get the others disconnected instead of itself;
  - race inputs must come frame by frame: a modified page can't claim to be ahead to get the others disconnected;
  - a cup race did not count when the host left during it;
  - an engine crash (wasm trap) leaves the room at once instead of blocking the others for 30 s;
  - a client that stops reading is dropped instead of keeping its connection forever;
  - the HUD's rank tracker read the wrong player's data for players 5 to 8.
- "Forget this disc" during the copy really removes it. Starting a solo race cancels a room still being joined.
- Side panel: the gamepad's "Brake / reverse" shows the d-pad (□ only brakes).
- Tests: the guest races solo before the online race (two pages with a different past), snowballs and barrels are
  compared too, a check without an explicit `OK` fails the run, more server, lockstep and gamepad unit tests.
- Checks: Biome also lints and formats the CSS, `tsc` also reads the tests, and axe checks the accessibility of the
  disc page, lobby and room.
- `web/style.css`, `src/CMakeLists.txt` and the ignore files sorted by topic, same result.
- Dependencies: Biome 2.6.12, tokio 1.55.1.
- README rewritten: examples first, details folded.
- The game's cursor stays visible until the mouse is idle (upstream now hides it for good).

## 0.15.1 (2026-12-21)

- Tests: `boot silent` stops listening when the menu level's load starts its music (load stage 8), not when the load
  ends: with a busy disk the menu music was heard first and failed the check now and then; it also fails if it never
  listened. `disc in chunks` measures the page's ArrayBuffer bytes exactly (DevTools protocol) instead of
  `performance.memory` (rounded, and counting the 128 MB wasm memory or not depending on the Emscripten version: this
  was the 159 → 30 MB drop of 0.15.0).
- Docs: the "VRAM readback every frame" known issue was wrong (the framebuffer is copied on the GPU; the CPU only reads
  VRAM for the solo pause screen, the boot and the lobby icons), replaced by the facts.

## 0.15.0 (2026-12-21)

- Room: each character's stats (speed, accel, turn, from the game's own garage table) under the character grid,
  for the hovered or picked character; the "Rendering" label no longer touches its select.
- Race: the mouse cursor hides over the game after 2 s without moving.
- Touch screens: touch or mouse mode follows the device live (also the browser's device mode, without a reload);
  a gamepad on a phone hides only the touch controls, the panel keeps its touch column (0.14 showed the keyboard's).
- Emscripten 4.0.20 → 7.0.5 (no source change; wasm and page script slightly smaller).
- Upstream updated `3e2c68d27` → `abdb2a06b` (7 commits, refactors only): every patch applies unchanged, no new audit site.
- Base images: Debian trixie-slim rebuild, Rust 1.100 on Alpine 3.25 (same Alpine as the served image); the latency
  test's Alpine pinned too.
- Server: the room's refusals are full sentences like the other errors.
- Code and docs: every comment checked against the code (moved files, old designs); how things work now lives in the
  code comments, CLAUDE.md keeps rules, decisions and pointers; README gains a Play section, the full keys and a
  working server test command.
- Tests: the network test now really waits for every player in the room; the solo cup test keeps the race options.

## 0.14.0 (2026-12-21)

- Online end of race: the results show our lap times again (their box flew out 10 s after we finished, so they were
  missing when the others took longer).
- Phones with a gamepad: once a pad is used the touch controls hide and the panel shows the pad, back at the next touch.
- iPhone Safari: the mute button takes the place of the missing fullscreen button; sound plays with the silent switch
  on (`navigator.audioSession`) and resumes on each tap, click or key (Safari starts or keeps it suspended otherwise).
- Dependencies: Alpine base image, Playwright 1.66.1 (test image), tower-http 0.7, tokio 1.55 and the other crates'
  compatible updates, TypeScript 7.1.2. Emscripten 7 is left for a later release on its own.

## 0.13.0 (2026-12-19), the beta

- Upstream updated `654b71bd6` → `3e2c68d27` in three tested steps (patches 010/011 fixed); `apply-patches.sh` refuses fuzzy hunks.
- Phones: the touch stick accelerates, drift stick (out of its circle = boost), a race covers the window
  (fullscreen and landscape on Android), the narrow lobby keeps a band for the menu and a sticky Start race. No boot jingle.
- Server: rooms limited per address (IPv6 by /64), `X-Forwarded-For` read only from `TRUSTED_PROXIES`,
  WebSockets from another site refused, sockets that send nothing or their headers too slowly closed after 10 s,
  unit tests (`server/tests/`), `cargo deny`.
- Page and lockstep robustness, `strictNullChecks`; end of load signalled by the engine (no polling).
- Determinism: the desync check hashes the whole trace snapshot; the HUD code mirrored for other humans is guarded by patch 008.
- CI: images and actions pinned, the tested image is the one pushed, Playwright image built once.
- Readability: page scripts and the C race code split by topic, CSS in files, CSP without `'unsafe-inline'`.
- Lint and format checks for the page, the tests and the server (CI and pre-commit); the solo test waits on conditions.
- Adventure mode is out of scope: races only, online or solo.

## 0.12.0 (2026-12-17)

Lobby in two columns with character portraits and a track carousel (icons decoded from the player's disc), the original
main menu running behind the lobby (checkered flag, music), volume slider and mute button, one disc at a time on the
disc screen; online resets of everything the menu advances (starting grid RNG, particles, frame counter, race clock).

## 0.11.0 (2026-12-16)

Disc read by chunks from its file instead of held in memory (JS heap 712 → 150 MB), sharp internal resolution (up to 8×
the PSX one, framebuffer shown directly), window size synced on slow frames too, stored disc protected while another
tab races from it. Perspective-correct textures tried and dropped.

## 0.10.0 (2026-12-16)

Responsive page (the game follows the window, narrow layout, fullscreen), late-90s console style, touch controls.

## 0.9.0 (2026-12-16)

Race options: cheats for everyone (starting item, Max Wumpa, super engine, icy tracks, super turbo pads, turbo
counter), bot difficulty (Medium by default; bots used to run easier than Easy), one-lap races.

## 0.8.0 (2026-12-16)

Cups (the 4 arcade cups: online run by the room with standings and an automatic next race, solo by the engine's cup
mode), race-in-progress banner in the room, a host racing alone is no longer dropped, `scripts/test-all.sh`.

## 0.7.0 (2026-12-16)

Keyboard read by the page (racing layout, driving and menu keys, down arrow reverses, key icons following the keyboard
layout), frame rate and ping counter, silent lobby, muted hidden solo tab, JSDoc types checked by `tsc`.

## 0.6.0 (2026-12-16)

Upstream updated `8701b4e89` → `654b71bd6`. Audit fixes: stalled racer dropped, crashed engine leaves the room, no
developer keys, first input wins, room code guessing limited, Start only once the engine is ready. `TCP_NODELAY` (full
speed up to ~100 ms between players), only the focused page reads gamepads.

## 0.5.0 (2026-12-15)

Up to 8 humans, all 16 characters online (Oxide included, bigger web memory arena).

## 0.4.0 (2026-12-15)

A human who leaves becomes a bot, a background tab keeps up with the race, kart sounds and bot voice lines for the
local human only, fixes (remembered disc size, socket races, stalled quit).

## 0.3.0 (2026-12-15)

Online race menu instead of the pause, disc drag and drop, disc remembered in the browser (OPFS).

## 0.2.0 (2026-12-12)

End of race online, one view per client whatever the number of humans, desync fixes.

## 0.1.0 (2026-12-11)

First public release: races in the browser, online rooms with lockstep, Docker image.
