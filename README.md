# CTR Web

Crash Team Racing races **in your browser**, solo or online with up to 8 players.
Built on [ctr-native](https://github.com/CTR-tools/ctr-native).

[Run](#run) · [Play](#play) · [Host it](#host-it) · [Develop](#develop) · [License](#license)

> [!IMPORTANT]
> You need **your own** NTSC-U disc image: `ctr-u.bin`, raw 2352 BIN, 605,698,800 bytes.
> It never leaves your browser: no game data is in this repository, in the Docker image or on the server.

## Run

```sh
git clone --recurse-submodules https://github.com/Dowdow/ctr.git ctr-web
cd ctr-web
docker compose up -d --build
```

Open <http://localhost:8080> and pick your `ctr-u.bin`.

- **Browser**: a recent Chrome, Edge, Firefox or Safari, on a computer or Android (WebGL2 and WebAssembly).
- **Disc**: the browser keeps a private copy for next time (https or localhost only). "Forget this disc" removes it.

## Play

- **Solo**: one race or an arcade cup (4 races) against up to 7 bots.
- **Online**: host a room, then share its 4-letter code or the `?room=CODE` link. Bots fill the empty karts, if you want them.
- **The host picks** the track or cup, laps, cheats and bots: the original's, none, or up to 7 of your choice in order
  (players take the place of the last ones).
- **Each player picks** a character nobody else has, their sound volume, rendering (Sharp or Original PSX) and rumble.

Joining during a race puts you in the next one. A bot takes over the kart of a player who leaves; if it was the host,
another player becomes host for good.

Gamepads rumble as on the original if you tick "Rumble" in the room, with the strength you set there (not in Firefox or
on an iPhone, whose browsers can't).

### Controls

| Action | Keyboard | Touch screen |
|--------|----------|--------------|
| Steer | ← → or A D | left thumb, anywhere in the lower left |
| Accelerate | ↑ or W | same thumb, as long as it touches |
| Brake, then reverse | ↓ or S | Brake |
| Hop, powerslide | Space | hold Drift |
| Powerslide boost | Shift | slide out of Drift's circle, back in for the next one |
| Use item | X | Item |
| Look back / camera distance | C / V | buttons at the top |
| Pause | Esc or Enter | button at the top |

Keys go by position: WASD is ZQSD on an AZERTY keyboard. Online, pausing only opens a menu: the race goes on.

**Gamepad**: plug it in and press a button, the side panel shows what each one does. Wrong buttons? Use "Remap buttons".

<details>
<summary>Support a new gamepad model for everyone</summary>

1. Remap it in the side panel (`/#/pad-test` shows its raw buttons).
2. Click "Copy as profile".
3. Paste the result into `web/src/engine/pad-profiles.ts`.

</details>

## Host it

```yaml
# compose.yml
services:
  ctr:
    image: ghcr.io/dowdow/ctr:latest
    ports: ["8080:8080"]               # "127.0.0.1:8080:8080" if the reverse proxy runs on the same machine
    restart: unless-stopped
    environment:
      TRUSTED_PROXIES: 172.16.0.0/12   # your reverse proxy, as the container sees it; remove without a proxy
    # optional hardening: the server writes nothing and needs no privilege
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
```

| Image tag | Content |
|-----------|---------|
| `latest`, `X.Y`, `X.Y.Z` | releases, see the [changelog](CHANGELOG.md) |

### Settings

| Variable | Default | Meaning |
|----------|---------|---------|
| `TRUSTED_PROXIES` | unset | addresses or ranges of your reverse proxies, comma separated |
| `SERVER_PASSWORD` | unset | asked once, before anything online; solo races stay open to anyone |
| `INPUT_DELAY` | `2` | online input delay, 1–15 frames of 33 ms: 1 if every ping stays under 40 ms, more if races stutter |
| `MAX_ROOMS` | `64` | rooms open at the same time |
| `MAX_ROOMS_PER_ADDRESS` | `4` | same, created from one address |
| `PORT` | `8080` | port inside the container |
| `ROOT` | `public` | folder of the page, to serve a modified one |
| `CTR_TEST_MODE` | unset | for the tests only, leave unset |

> [!WARNING]
> Behind a reverse proxy, set `TRUSTED_PROXIES`. Without it every player seems to come from the proxy's address, and
> they all share one player's limits.

### Reverse proxy (HTTPS)

The proxy must forward WebSockets (`/ws`) and the `Host` header.

<details>
<summary>nginx</summary>

```nginx
# in the http block
map $http_upgrade $connection_upgrade { default upgrade; '' close; }

server {
    listen 443 ssl;
    http2 on;
    server_name ctr.example.com;
    # ssl_certificate ...; ssl_certificate_key ...;

    location / {
        proxy_pass http://192.168.1.20:8080;             # machine running the container
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;          # WebSocket
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;                     # $http_host on a port other than 443 or 80
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

</details>

<details>
<summary>SWAG</summary>

[SWAG](https://docs.linuxserver.io/general/swag/)'s `proxy.conf` already forwards the right headers.

```nginx
# /config/nginx/proxy-confs/ctr.subdomain.conf
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name ctr.*;
    include /config/nginx/ssl.conf;

    location / {
        include /config/nginx/proxy.conf;
        include /config/nginx/resolver.conf;
        set $upstream_app 192.168.1.20;   # machine running the container, or its name on SWAG's Docker network
        set $upstream_port 8080;
        set $upstream_proto http;
        proxy_pass $upstream_proto://$upstream_app:$upstream_port;
    }
}
```

</details>

<details>
<summary>Something does not work</summary>

| Symptom | Cause |
|---------|-------|
| Rooms refused with a 403 | the proxy changes `Host`, or drops its port: use `$http_host` |
| "Too many" errors for everyone | `TRUSTED_PROXIES` is missing or wrong; `docker logs` says so once |
| The container stops at startup | invalid value in `TRUSTED_PROXIES` |
| A player is disconnected | no input for 30 s while others wait (frozen page), or a flood of messages |
| A player can't join any room | 10 wrong codes or passwords in a minute: wait for the minute to end |

`docker logs` has one line per player joining, leaving or refused, **with their IP address**.

</details>

<details>
<summary>Security</summary>

- The container runs as `nobody` and has a healthcheck.
- The server sends a strict Content-Security-Policy, `nosniff` and `no-referrer`. Add HSTS on the proxy.
- WebSockets opened by another site's page are refused (`Origin` must match `Host`).
- `X-Forwarded-For` is read from `TRUSTED_PROXIES` only: anyone else could fake it.
- Every limit is explained next to its constant in `server/src/`.

</details>

## Develop

The page, with Node 24 or later:

```sh
docker compose up -d --build              # the game engine and the rooms
npm ci
npm run dev                               # http://localhost:5173, reloads as you edit web/
npm run check                             # types, lint, format (npm run format fixes the format)
npm test                                  # unit tests of the page (web/src/**/*.test.ts)
```

Everything else runs in Docker, nothing to install:

```sh
git config core.hooksPath scripts/hooks   # once per clone: checks before each commit

# no disc needed
scripts/typecheck.sh                      # npm run check and npm test, without Node
docker build --target server-test .       # server: lint, unit tests, known vulnerabilities

# in a headless browser, with your disc in assets/ (ignored by git and Docker)
mkdir -p assets && cp /path/to/ctr-u.bin assets/
scripts/smoke-web.sh                      # solo race, screenshots and log in out/
TEST=net-web scripts/smoke-web.sh         # two players in one room
TEST=net-web LATENCY=50 scripts/smoke-web.sh   # same, 50 ms added each way
scripts/test-all.sh                       # everything, before a release
```

More options (tracks, characters, 8 players...) are at the top of `scripts/smoke-web.sh`.

> [!NOTE]
> The browser tests replace the server on port 8080. To get yours back:
> `docker rm -f ctr-web && docker compose up -d`

### Layout

```
upstream/   ctr-native (submodule, never edited)
patches/    our changes to it
src/        our C code and the web build
web/        the page: Vue, TypeScript, Tailwind
server/     Rust server: page and online rooms
scripts/    tests, type check, patch and upstream tools
tests/      browser tests, server and lockstep tests
docs/       how to update upstream, audit of the engine for online play
```

### Update ctr-native

```sh
scripts/upstream-check.sh   # which of our patches break, and at which commit
```

Then follow [docs/upstream-update.md](docs/upstream-update.md).

### Release

```sh
git tag X.Y.Z && git push origin X.Y.Z   # no "v"; CI tests, then publishes :X.Y.Z, :X.Y and :latest
```

## License

GPL-3.0, like ctr-native. The page lists every component and its license at `/#/licenses`.

Unofficial fan project, not affiliated with or endorsed by the owners of Crash Team Racing, which is a trademark of
its respective owners. No game data is included or distributed: each player uses their own copy of the game.
