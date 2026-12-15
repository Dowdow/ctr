# CTR Web

Crash Team Racing races in the browser, solo or online with friends, built on [ctr-native](https://github.com/CTR-tools/ctr-native).
You need your own NTSC-U disc image (`ctr-u.bin`, raw 2352 BIN). It never leaves your browser:
no game data is included in this repository or in the Docker image, and the server never sees it.
Pick or drop it in the page; the browser keeps a private copy for next time (https or localhost only), removed with "Forget this disc".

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
| `MAX_ROOMS` | `64` | rooms open at the same time (4 players each), new rooms are refused beyond |
| `INPUT_DELAY` | `3` | online input delay in frames (1–15, 1 frame ≈ 33 ms): raise it if races stutter over a slow connection |
| `CTR_TEST_MODE` | unset | tests only: `1` lets pages use their simulation test switches; leave unset in production |

The container runs as `nobody`, has a Docker healthcheck and stops cleanly on `docker stop`.
`docker logs` shows one line per player joining or leaving a room.
The server sends a strict Content-Security-Policy and `nosniff` / `no-referrer` headers; add HSTS on the reverse proxy.
A client flooding messages (more than 600 in 5 s, a race needs about 30 per second) is disconnected.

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
    }
}
```

[SWAG](https://docs.linuxserver.io/general/swag/) (`/config/nginx/proxy-confs/ctr.subdomain.conf`; its `proxy.conf` already
forwards the WebSocket headers):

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

## Release

```sh
git tag 0.1.0 && git push origin 0.1.0    # builds :0.1.0, :0.1 and :latest (no "v" prefix)
```

## License

GPL-3.0, like ctr-native. The page lists every component and its license at `/licenses/`
(ctr-native and its third-party notices, Emscripten runtime, Rust crates, Kenney icons under CC0).

Unofficial fan project, not affiliated with or endorsed by the owners of Crash Team Racing, which is a trademark of
its respective owners. No game data is included or distributed: each player uses their own copy of the game.
