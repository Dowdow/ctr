# syntax=docker/dockerfile:1
# Base images pinned by digest (tag kept for reading); .github/dependabot.yml proposes the updates.
# Upstream (submodule) is never modified: copy it, apply patches/, then build.

# --- Sources: upstream + our patches ---------------------------------------------
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0 AS sources
RUN apt-get update && apt-get install -y --no-install-recommends patch && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY upstream/ ./
COPY patches/ /patches/
COPY scripts/apply-patches.sh /usr/local/bin/
RUN apply-patches.sh /patches /src

# --- Native Linux reference build (32-bit) + upstream tests -----------------------
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0 AS native
RUN dpkg --add-architecture i386 && apt-get update && apt-get install -y --no-install-recommends \
      build-essential gcc-multilib cmake python3 \
      libx11-dev:i386 libxext-dev:i386 libgl-dev:i386 libasound2-dev:i386 libudev-dev:i386 libdbus-1-dev:i386 \
      libxcursor-dev:i386 libxi-dev:i386 libxrandr-dev:i386 libxss-dev:i386 libxfixes-dev:i386 libxtst-dev:i386 libxkbcommon-dev:i386 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY --from=sources /src ./
RUN cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=ON \
      -DCMAKE_C_FLAGS="-m32" -DCMAKE_EXE_LINKER_FLAGS="-m32" \
 && cmake --build build -j"$(nproc)" \
 && ctest --test-dir build --output-on-failure

# --- Headless native run (Xvfb + 32-bit software Mesa) for smoke tests ------------
FROM native AS native-run
RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb xauth x11-apps imagemagick libgl1:i386 libgl1-mesa-dri:i386 libglx-mesa0:i386 \
      libx11-6:i386 libxext6:i386 libasound2:i386 \
    && rm -rf /var/lib/apt/lists/*
COPY scripts/smoke-native.sh /usr/local/bin/
# assets/ is mounted read-only at run time, never copied into the image.
ENTRYPOINT ["smoke-native.sh"]

# --- Web build (Emscripten -> wasm) -----------------------------------------------
FROM emscripten/emsdk:4.0.20@sha256:460fff8f8ac87e11b16447fbd66538a686eafa0e4fb977aa0989ed19fe2079f7 AS web-build
WORKDIR /work
COPY --from=sources /src ./upstream
COPY src/ ./src/
RUN emcmake cmake -S src -B build -DCMAKE_BUILD_TYPE=Release -DCTR_UPSTREAM=/work/upstream \
 && cmake --build build -j"$(nproc)"

# --- Rust server (static binary) --------------------------------------------------
FROM rust:1.100-alpine3.24@sha256:18f976945a72e7862f00f6aa3b3c96e4abb0db4316dbb098498b0eb1b936c915 AS server-build
RUN apk add --no-cache musl-dev
# license notices of the crates compiled into the server (server/about.toml, server/about.hbs)
RUN cargo install cargo-about --version 0.9.3 --locked --features cli
WORKDIR /server
COPY server/ ./
RUN cargo build --release --locked && cargo about generate --locked about.hbs -o rust-crates.txt

# --- Final image (dev and prod): server + page + wasm, no game data --------------
FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS prod
WORKDIR /app
COPY --from=server-build /server/target/release/ctr-server /usr/local/bin/
COPY web/ ./public/
COPY --from=web-build /work/build/ctr_web.js /work/build/ctr_web.wasm ./public/
# license notices served at /licenses/ (web/licenses/index.html lists them)
COPY LICENSE ./public/licenses/LICENSE-GPL-3.0.txt
COPY --from=sources /src/THIRD_PARTY_NOTICES.md ./public/licenses/ctr-native-THIRD_PARTY_NOTICES.md
COPY --from=server-build /server/rust-crates.txt ./public/licenses/
# build id = hash of what the browser loads (page + engine): clients from another build are refused by the server
RUN v=$(cat public/*.js public/*.html public/*.css public/ctr_web.wasm | sha256sum | cut -c1-12) \
 && sed -i "s/__BUILD__/$v/" public/net.js && echo "$v" > version \
 && gzip -k -9 public/ctr_web.wasm public/ctr_web.js
EXPOSE 8080
USER nobody
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q --spider "http://127.0.0.1:${PORT:-8080}/" || exit 1
CMD ["ctr-server"]

# --- Server unit tests (server/tests/, no network): docker build --target server-test . ---
# Not part of the prod image; scripts/test-all.sh and the CI build this target. Test stages come after prod: the
# legacy builder (no BuildKit) builds every stage written before its target.
FROM server-build AS server-test
# known vulnerabilities in the crates (RustSec advisory database, fetched at build: a new advisory fails this stage)
RUN apk add --no-cache git && cargo install cargo-deny --version 0.22.3 --locked && rustup component add rustfmt clippy
# format (server/rustfmt.toml) and lints: run `cargo fmt` to fix the first
RUN cargo fmt --check && cargo clippy --release --locked --all-targets -- -D warnings
RUN cargo test --release --locked && cargo deny check advisories

# --- Browser tests (tests/*.mjs with Playwright): scripts/smoke-web.sh runs them in this image -------------------
# Playwright and Mesa (CHROME_GL=gl) installed once here instead of at every test run.
FROM mcr.microsoft.com/playwright:v1.57.0-noble@sha256:3bed4b1a12f2338642f3d8cba28e291deef3c66bd4a964bbeb3e57bbff511dbd AS browser-test
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends libgl1-mesa-dri libegl1 libgles2 && rm -rf /var/lib/apt/lists/*
WORKDIR /tmp
RUN npm i -s playwright@1.57.0
