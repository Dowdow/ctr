# CTR Web

Crash Team Racing races in the browser, solo or online with friends, built on [ctr-native](https://github.com/CTR-tools/ctr-native).
You need your own NTSC-U disc image (`ctr-u.bin`, raw 2352 BIN, 605,698,800 bytes). It never leaves your browser:
no game data is included in this repository or in the Docker image, and the server never sees it.
Pick or drop it in the page; the browser keeps a private copy for next time (https or localhost only), removed with "Forget this disc".
Needs a browser with WebGL2 and WebAssembly (recent Chrome, Edge, Firefox, Safari, Android).

## Run

```sh
git clone --recurse-submodules <repo-url> ctr-web && cd ctr-web
docker compose up -d --build
# open http://localhost:8080 and pick your ctr-u.bin
```

## Host it

The image is published on the GitHub registry. It holds the page, the WebAssembly engine and the Rust server
(static files + WebSocket rooms), and nothing else.

| Tag | Content |
|-----|---------|
| `latest`, `X.Y`, `X.Y.Z` | releases (git tags `X.Y.Z`) |
| `edge`, `sha-<commit>` | every push to `main`, for testing |

```yaml
# compose.yml on the server
services:
  ctr:
    image: ghcr.io/dowdow/ctr:latest
    ports: ["8080:8080"]        # or "127.0.0.1:8080:8080" if the reverse proxy runs on the same machine
    restart: unless-stopped
    environment:
      TRUSTED_PROXIES: 172.16.0.0/12   # your reverse proxy's address (here: any Docker network); remove without a proxy
    # optional hardening, the server writes nothing and needs no privilege
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
```

Environment variables:

| Variable | Default | Meaning |
|----------|---------|---------|
| `PORT` | `8080` | port the server listens on (inside the container) |
| `ROOT` | `public` | folder of the static files (relative to `/app`), only useful to serve a modified page |
| `MAX_ROOMS` | `64` | rooms open at the same time (8 players each), new rooms are refused beyond |
| `MAX_ROOMS_PER_ADDRESS` | `4` | rooms open at the same time created from one address (an IPv6 /64 counts as one) |
| `TRUSTED_PROXIES` | unset | addresses or ranges of your reverse proxies, e.g. `172.16.0.0/12` (Docker networks) or `192.168.1.10`, comma separated: only their `X-Forwarded-For` is read. **Set it behind a reverse proxy**, else every player counts as the proxy's address (one shared limit for everyone) |
| `INPUT_DELAY` | `3` | online input delay in frames (1–15, 1 frame ≈ 33 ms): raise it if races stutter over a slow connection |
| `CTR_TEST_MODE` | unset | tests only: `1` lets pages use their simulation test switches; leave unset in production |

The container runs as `nobody`, has a Docker healthcheck and stops cleanly on `docker stop`.
`docker logs` shows one line per player joining or leaving a room, and each refusal, with the player's address.
The server sends a strict Content-Security-Policy and `nosniff` / `no-referrer` headers; add HSTS on the reverse proxy.
A client flooding messages (more than 600 in 5 s, a race needs about 30 per second) is disconnected, and so is a player
who sends no input for 30 s during a race (a frozen page would make the others wait).
A connection must send its request headers within 10 s, else it is closed.
Room codes are short: an address that tries 10 unknown codes in a minute can't join any room until the minute ends.
Behind a reverse proxy listed in `TRUSTED_PROXIES`, the player's address is the last one the proxy adds to
`X-Forwarded-For` (without it the header is ignored: anyone could send one, and the log says so once).
WebSockets opened by another site's page are refused: the browser's `Origin` must match the `Host` the proxy forwards
(`proxy_set_header Host $host`, as below), or its `X-Forwarded-Host`.

### Behind a reverse proxy (HTTPS)

Online races use a WebSocket on `/ws`: the proxy must forward the `Upgrade` and `Connection` headers.
The server pings every client every 15 s, so the usual 60 s proxy read timeout is enough.

nginx:

```nginx
# in the http block
map $http_upgrade $connection_upgrade { default upgrade; '' close; }

server {
    listen 443 ssl;
    http2 on;
    server_name ctr.example.com;
    # ssl_certificate ...; ssl_certificate_key ...;

    location / {
        proxy_pass http://192.168.1.20:8080;   # machine running the container
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;   # per-player limits: set TRUSTED_PROXIES on the container
    }
}
```

[SWAG](https://docs.linuxserver.io/general/swag/) (`/config/nginx/proxy-confs/ctr.subdomain.conf`; its `proxy.conf` already
forwards the WebSocket and `X-Forwarded-For` headers):

```nginx
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name ctr.*;
    include /config/nginx/ssl.conf;

    location / {
        include /config/nginx/proxy.conf;
        include /config/nginx/resolver.conf;
        set $upstream_app 192.168.1.20;   # machine running the container (or its name on SWAG's Docker network)
        set $upstream_port 8080;
        set $upstream_proto http;
        proxy_pass $upstream_proto://$upstream_app:$upstream_port;
    }
}
```

## Play

Race solo, or host a room and share its 4-letter code (or the `?room=CODE` link): up to 8 players, bots fill the
other karts. The room picks a single race or an arcade cup, laps, bot difficulty and cheats; each player picks a
character (its speed, acceleration and turn bars show under the grid) and their own sound volume and rendering
(Sharp or Original PSX resolution).

## Controls

Keyboard: arrows or WASD (ZQSD on AZERTY, keys go by position) to drive, Space to hop and powerslide, Shift for the
powerslide boost, X for items, ↓/S brakes then reverses, C looks back, V changes the camera distance,
Esc or Enter to pause; in menus Enter confirms and Esc goes back.
The side panel lists every key with the letters of your keyboard.

Touch screens (tablet, phone): on-screen controls appear during a race. Put your left thumb anywhere on the left half:
a stick appears, steers and accelerates while your thumb is on it. On the right, hold Drift to hop and powerslide and
slide your thumb out of its circle for the boost; Item fires, Brake brakes then reverses. The controls fade out after a
few seconds and light up under your finger. On Android a race goes fullscreen and landscape at the first touch.

Plug in a gamepad and press a button: the side panel shows its buttons. Buttons go by position
(bottom face button = accelerate). On a phone, using a gamepad hides the touch controls until the next touch. If a pad is not recognized, use "Remap buttons" in the panel.
To support a new model for everyone, remap it in the panel (`/pad-test.html` shows raw buttons), then paste "Copy as profile"
into `web/pad-profiles.js` (data only, no code change).

## Test

```sh
mkdir -p assets && cp /path/to/ctr-u.bin assets/
scripts/test-all.sh            # every test below, one after the other, with a pass/fail summary (~10 min): before a release
scripts/smoke-web.sh 60        # headless browser: lobby → race, screenshots and log in out/
TEST=net-web scripts/smoke-web.sh 40   # two players in one room: sync, menu, hidden tab, disconnect, bot, quit
TEST=net-web LATENCY=50 scripts/smoke-web.sh 40   # same with 50 ms added to every packet, each way
# server rules, limits and timeouts (no browser, no disc, ~55 s): its own server, without test mode, trusting the test network
docker network create ctrnet 2>/dev/null; docker run -d --name ctr-web-srv --network ctrnet -e TRUSTED_PROXIES=172.16.0.0/12 ctr:web
docker run --rm --network ctrnet -v "$PWD/tests:/t:ro" node:22-alpine node /t/server-web.mjs ws://ctr-web-srv:8080
# lockstep buffers of web/net.js (no browser, no server)
docker run --rm -v "$PWD/tests:/t:ro" -v "$PWD/web:/w:ro" node:22-alpine node /t/net-unit.mjs /w/net.js
# JSDoc types, lint and format of the page and tests (--write fixes the format); also run by CI and before each commit once hooks are enabled:
scripts/typecheck.sh
git config core.hooksPath scripts/hooks
```

More options (characters, tracks, 8 players, end of race) are listed at the top of `scripts/smoke-web.sh` and of each test in `tests/`.

## Update upstream

Follow [docs/upstream-update.md](docs/upstream-update.md): `scripts/upstream-check.sh` shows which of our patches break
at which upstream commit, then update in small steps, fix the patches, check the online audit and run the tests.

## Layout

```
upstream/  ctr-native (submodule, never edited)
patches/   our changes to upstream
src/       our C code + web CMake build
web/       page, plain JavaScript with JSDoc types (pads.js: gamepads, keyboard and touch controls, pad-profiles.js: pad layouts,
           types.d.ts: engine types, icons/: Kenney Input Prompts, CC0)
server/    Rust server (page + WebSocket room relay)
scripts/   build/test helpers: smoke tests, type check, patch editing, upstream update check, git hooks
tests/     browser tests (Playwright), server and net.js tests (Node)
docs/      online-audit.md (engine sites that assume one local player), upstream-update.md
CHANGELOG.md  what each release brought
```

## Release

```sh
git tag X.Y.Z && git push origin X.Y.Z   # builds :X.Y.Z, :X.Y and :latest (no "v" prefix); see CHANGELOG.md
```

## License

GPL-3.0, like ctr-native. The page lists every component and its license at `/licenses/`
(ctr-native and its third-party notices, Emscripten runtime, Rust crates, Kenney icons under CC0).

Unofficial fan project, not affiliated with or endorsed by the owners of Crash Team Racing, which is a trademark of
its respective owners. No game data is included or distributed: each player uses their own copy of the game.
