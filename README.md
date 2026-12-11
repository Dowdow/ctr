# CTR Web

Crash Team Racing races in the browser, built on [ctr-native](https://github.com/CTR-tools/ctr-native).
You need your own NTSC-U disc image (`ctr-u.bin`, raw 2352 BIN). It never leaves your browser.

## Run

```sh
git clone --recurse-submodules <repo-url> ctr-web && cd ctr-web
docker compose up -d --build
# open http://localhost:8080 and pick your ctr-u.bin
```

## Gamepads

Plug in a gamepad and press a button: the side panel shows its buttons. Buttons go by position
(bottom face button = accelerate). If a pad is not recognized, use "Remap buttons" in the panel.
To support a new model for everyone, remap it in the panel (`/pad-test.html` shows raw buttons), then paste "Copy as profile"
into `web/pad-profiles.js` (data only, no code change).

## Test

```sh
mkdir -p assets && cp /path/to/ctr-u.bin assets/
scripts/smoke-web.sh 60        # headless browser: lobby → race, screenshots in out/
TEST=net-web scripts/smoke-web.sh 40   # two players in one room, then a disconnect
# server limits and timeouts (no browser, no disc; needs the ctr-web container from above, ~45 s)
docker run --rm --network ctrnet -v "$PWD/tests:/t:ro" node:22-alpine node /t/server-web.mjs ws://ctr-web:8080
```

## Update upstream

```sh
git -C upstream pull origin master
git add upstream
scripts/smoke-web.sh 60        # a patch that no longer applies fails the build
```

## Layout

```
upstream/  ctr-native (submodule, never edited)
patches/   our changes to upstream
src/       our C code + web CMake build
web/       page (pads.js: gamepads, pad-profiles.js: pad layouts, icons/: Kenney Input Prompts, CC0)
server/    Rust server (page + WebSocket room relay)
tests/     browser tests (Playwright) and server test (Node)
```

## License

GPL-3.0, like ctr-native. Unofficial fan project, not affiliated with the rights holders.
