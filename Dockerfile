# syntax=docker/dockerfile:1

# --- Upstream + our patches ---
FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS sources
RUN apt-get update && apt-get install -y --no-install-recommends patch && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY upstream/ ./
COPY patches/ /patches/
COPY scripts/apply-patches.sh /usr/local/bin/
RUN apply-patches.sh /patches /src

# --- Native Linux reference build (32-bit) + upstream tests -----------------------
FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS native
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
FROM emscripten/emsdk:7.0.5@sha256:b65cf3fb6a6737d45401458342164e1e5a1f20b5917bc4dc6c445bae6a0f10c1 AS web-build
WORKDIR /work
COPY --from=sources /src ./upstream
COPY src/ ./src/
RUN emcmake cmake -S src -B build -DCMAKE_BUILD_TYPE=Release -DCTR_UPSTREAM=/work/upstream \
 && cmake --build build -j"$(nproc)"

# --- Rust server (static binary) --------------------------------------------------
FROM rust:1.100-alpine3.25@sha256:1906bb6dd3d6de828a5b0707f06fb35c1f1de4e79c3bceb0193df54e7caa6d32 AS rust-tools
RUN apk add --no-cache musl-dev
# license notices of the crates compiled into the server (server/about.toml, server/about.hbs)
RUN cargo install cargo-about --version 0.9.3 --locked --features cli

FROM rust-tools AS server-build
WORKDIR /server
COPY server/ ./
RUN cargo build --release --locked && cargo about generate --locked about.hbs -o rust-crates.txt

# --- Page (Vue, TypeScript, Tailwind -> static files) ------------------------------
FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS page-build
WORKDIR /page
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund --silent
COPY vite.config.ts tsconfig.json ./
COPY web/ ./web/
RUN npm run build

# --- Final image: server + page + wasm, no game data ---
FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS prod
WORKDIR /app
COPY --from=server-build /server/target/release/ctr-server /usr/local/bin/
COPY --from=page-build /page/dist/ ./public/
COPY --from=web-build /work/build/ctr_web.js /work/build/ctr_web.wasm ./public/
COPY LICENSE ./public/licenses/LICENSE-GPL-3.0.txt
COPY --from=sources /src/THIRD_PARTY_NOTICES.md ./public/licenses/ctr-native-THIRD_PARTY_NOTICES.md
COPY --from=server-build /server/rust-crates.txt ./public/licenses/
COPY --from=page-build /page/node_modules/vue/LICENSE ./public/licenses/LICENSE-vue.txt
COPY --from=page-build /page/node_modules/tailwindcss/LICENSE ./public/licenses/LICENSE-tailwindcss.txt
# build id = hash of what the browser loads: the server refuses pages from another build (web/src/engine/net.ts)
RUN v=$(cat public/index.html public/assets/* public/ctr_web.js public/ctr_web.wasm | sha256sum | cut -c1-12) \
 && sed -i "s/__BUILD__/$v/" public/index.html && echo "$v" > version \
 && gzip -k -9 public/ctr_web.wasm public/ctr_web.js public/assets/*
EXPOSE 8080
# writes nothing at run time: also runs with read_only, cap_drop: ALL, no-new-privileges (README compose)
USER nobody
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q --spider "http://127.0.0.1:${PORT:-8080}/" || exit 1
CMD ["ctr-server"]

# --- Server unit tests (server/tests/, no network): docker build --target server-test . ---
# Not part of the prod image; scripts/test-all.sh and the CI build this target. Test stages come after prod: the
# legacy builder (no BuildKit) builds every stage written before its target.
# From rust-tools: a change in server/ must not install the tools again (minutes).
FROM rust-tools AS server-test-tools
RUN apk add --no-cache git && cargo install cargo-deny --version 0.22.3 --locked && rustup component add rustfmt clippy

# Apart from its tools: the CI caches them but always runs this stage (known vulnerabilities in the crates: RustSec advisory
# database, fetched at build, a new advisory fails it).
FROM server-test-tools AS server-test
COPY --from=server-build /server /server
WORKDIR /server
# format (server/rustfmt.toml) and lints: run `cargo fmt` to fix the first
RUN cargo fmt --check && cargo clippy --release --locked --all-targets -- -D warnings
RUN cargo test --release --locked && cargo deny check advisories

# --- Browser tests (tests/*.mjs with Playwright): scripts/smoke-web.sh runs them in this image -------------------
# Playwright, axe, Mesa (CHROME_GL=gl) and tc (LATENCY) installed once here instead of at every test run. Versions:
# package-lock.json; Playwright's must match this image's tag (its browsers). The packages land in
# /tmp/node_modules: scripts/smoke-web.sh copies the test into /tmp so node finds it.
FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199 AS browser-test
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends libgl1-mesa-dri libegl1 libgles2 iproute2 && rm -rf /var/lib/apt/lists/*
WORKDIR /tmp
COPY package.json package-lock.json ./
RUN npm ci -s
