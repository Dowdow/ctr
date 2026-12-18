# syntax=docker/dockerfile:1
# Upstream (submodule) is never modified: copy it, apply patches/, then build.

# --- Sources: upstream + our patches ---------------------------------------------
FROM debian:trixie-slim AS sources
RUN apt-get update && apt-get install -y --no-install-recommends patch && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY upstream/ ./
COPY patches/ /patches/
COPY scripts/apply-patches.sh /usr/local/bin/
RUN apply-patches.sh /patches /src

# --- Native Linux reference build (32-bit) + upstream tests -----------------------
FROM debian:trixie-slim AS native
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
FROM emscripten/emsdk:4.0.20 AS web-build
WORKDIR /work
COPY --from=sources /src ./upstream
COPY src/ ./src/
RUN emcmake cmake -S src -B build -DCMAKE_BUILD_TYPE=Release -DCTR_UPSTREAM=/work/upstream \
 && cmake --build build -j"$(nproc)"

# --- Rust server (static binary) --------------------------------------------------
FROM rust:1.100-alpine3.24 AS server-build
RUN apk add --no-cache musl-dev
# license notices of the crates compiled into the server (server/about.toml, server/about.hbs)
RUN cargo install cargo-about --version 0.9.3 --locked --features cli
WORKDIR /server
COPY server/ ./
RUN cargo build --release --locked && cargo about generate --locked about.hbs -o rust-crates.txt

# --- Server unit tests (server/tests/, no network): docker build --target server-test . ---
# Not part of the prod image; scripts/test-all.sh and the CI build this target.
FROM server-build AS server-test
RUN cargo test --release --locked

# --- Final image (dev and prod): server + page + wasm, no game data --------------
FROM alpine:3.25 AS prod
WORKDIR /app
COPY --from=server-build /server/target/release/ctr-server /usr/local/bin/
COPY web/ ./public/
COPY --from=web-build /work/build/ctr_web.js /work/build/ctr_web.wasm ./public/
# license notices served at /licenses/ (web/licenses/index.html lists them)
COPY LICENSE ./public/licenses/LICENSE-GPL-3.0.txt
COPY --from=sources /src/THIRD_PARTY_NOTICES.md ./public/licenses/ctr-native-THIRD_PARTY_NOTICES.md
COPY --from=server-build /server/rust-crates.txt ./public/licenses/
# build id = hash of what the browser loads (page + engine): clients from another build are refused by the server
RUN v=$(cat public/*.js public/*.html public/ctr_web.wasm | sha256sum | cut -c1-12) \
 && sed -i "s/__BUILD__/$v/" public/net.js && echo "$v" > version \
 && gzip -k -9 public/ctr_web.wasm public/ctr_web.js
EXPOSE 8080
USER nobody
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q --spider "http://127.0.0.1:${PORT:-8080}/" || exit 1
CMD ["ctr-server"]
