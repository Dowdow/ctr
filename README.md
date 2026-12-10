# CTR Web

Crash Team Racing races in the browser, built on [ctr-native](https://github.com/CTR-tools/ctr-native).
You need your own NTSC-U disc image (`ctr-u.bin`, raw 2352 BIN). It never leaves your browser.

## Run

```sh
git clone --recurse-submodules <repo-url> ctr-web && cd ctr-web
docker compose up -d --build
# open http://localhost:8080 and pick your ctr-u.bin
```

## Test

```sh
mkdir -p assets && cp /path/to/ctr-u.bin assets/
scripts/smoke-web.sh 60        # headless browser: lobby → race, screenshots in out/
```

## Update upstream

```sh
git -C upstream pull origin main
git add upstream
scripts/smoke-web.sh 60        # a patch that no longer applies fails the build
```

## Layout

```
upstream/  ctr-native (submodule, never edited)
patches/   our changes to upstream
src/       our C code + web CMake build
web/       page
server/    Rust server
```

## License

GPL-3.0, like ctr-native. Unofficial fan project, not affiliated with the rights holders.
