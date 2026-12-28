# ============================================================================
# Vanblog Dockerfile — Multi-stage build for prod and dev targets
# ============================================================================
#
# Build:
#   docker build --target prod -t vanblog:prod .
#   docker build --target dev  -t vanblog:dev .
#
#   # With mirror (China):
#   docker build --target dev --build-arg GOPROXY=https://goproxy.cn,direct \
#                --build-arg NPM_MIRROR=https://registry.npmmirror.com -t vanblog:dev .
#
# Run:
#   docker run -p 80:80 -p 443:443 -v $(pwd)/pb_data:/pb_data vanblog:prod
#
# Layer notes:
#   - ARGs declared per-stage so cache-reuse is maximized.
#   - GOPROXY/NPM_MIRROR only invalidate the download layer, not earlier COPY steps.
#

# --- Stage 0: Workspace manifests only ---
# The package.json set the image installs: root + sdk + app + every theme.
# themes/ is copied whole and pruned to package.json files. NOTE: pnpm-workspace.yaml
# enumerates themes explicitly (themes/base, themes/vanblog), so adding
# themes/<name>/ DOES need a workspace entry (theme-init registers it) and a
# regenerated lockfile, or the frozen install below fails. theme.json-only
# files are pruned here; themes/<name>/astro.config.mjs is copied again in a
# later stage. Without this a new theme reached astro-build with no
# node_modules of its own and built off whatever the root hoist happened to provide.
FROM alpine:3.24 AS workspace-manifests
WORKDIR /build
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY sdk/package.json ./sdk/package.json
COPY app/package.json ./app/package.json
COPY themes/ ./themes/
RUN find themes -type f ! -name package.json -delete && find themes -type d -empty -delete

# --- Stage 1: Install shared Node workspace dependencies ---
# Pin Node 24 (current LTS) on Alpine 3.24 — same digest as the old floating
# node:lts-alpine today, but it can no longer silently jump majors when Node 26
# flips LTS. Alpine 3.24's nodejs apk (24.18.1) matches this major, so builder
# and prod runtime (which gets nodejs from apk) stay on one line.
FROM node:24-alpine3.24 AS workspace-deps
ARG NPM_MIRROR
RUN corepack enable pnpm
WORKDIR /build

# Keep dependency installation independent from application and model sources.
# The manifests stage's output is only package.json files, so source changes
# don't invalidate this layer.
COPY --from=workspace-manifests /build/ /build/
RUN \
    --mount=type=cache,target=/pnpm/store \
    if [ -n "$NPM_MIRROR" ]; then \
      pnpm config set registry "$NPM_MIRROR"; \
    fi && \
    pnpm install --frozen-lockfile --config.store-dir=/pnpm/store

# --- Stage 2: Build the generated core schema runtime artifact ---
FROM workspace-deps AS models-build
COPY models.config.mjs ./
COPY sdk/src/models/ ./sdk/src/models/
RUN pnpm build:models

# --- Stage 3: Build Go binary (PocketBase + vanblog SDK) ---
# Pin the Go 1.27 line: PocketBase 0.40.x builds on go1.27 and, as of v0.40.6,
# recommends >= 1.27.3 (net/http and CA-validation security fixes), so the Go
# patch floats within 1.27.x to pick up security patches. The Alpine minor is
# pinned because the unversioned "-alpine" tag silently jumps base OS
# releases (3.23 -> 3.24 happened with the 2026-08 Alpine release); a
# floating builder base can break "apk add" mid-minor even though the
# CGO_ENABLED=0 artifact itself is base-independent.
FROM golang:1.27-alpine3.24 AS go-build
ARG GOPROXY
ENV GOPROXY=${GOPROXY}

# caddyadmin is a normal module dependency resolved via GOPROXY (vault/go.mod)
# — the historical codeload fetch + local replace is long gone.
COPY vault/go.mod vault/go.sum ./
RUN go mod download
COPY vault/ ./
# The Go binary consumes this artifact at runtime; it is not compiled into the binary.
COPY --from=models-build /build/runtime/core-schema/models.js /core/models.js
RUN CGO_ENABLED=0 go build -o /pocketbase -ldflags="-s -w" .

# --- Stage 4: Build Astro frontend + SDK ---
# Each Vanblog theme is an independent Astro project that imports base
# files via the `@vanblog/base/*` alias (resolved by
# app/integrations/themes/index.mjs). The build must therefore run inside
# each theme directory. Every theme under themes/ is compiled;
# VANBLOG_ACTIVE_THEME only picks the startup default (see below).
FROM workspace-deps AS astro-build
ARG NPM_MIRROR
ARG VANBLOG_ACTIVE_THEME=vanblog

COPY sdk/ ./sdk/
COPY app/ ./app/
COPY packs/ ./packs/
COPY scripts/ ./scripts/
COPY models.config.mjs ./models.config.mjs
COPY themes/ ./themes/

# Validate at least one theme directory exists.
RUN ls themes/ > /dev/null

# SDK 无独立构建 —— 以 TS 源码经 Vite noExternal 直供（app/astro.config.mjs）。

# Build ALL themes (not just the active one).
# Each theme's astro.config.mjs reads VANBLOG_THEME_NAME to set base/assetsPrefix.
RUN for theme in themes/*/; do \
      name=$(basename "$theme"); \
      if [ -f "$theme/astro.config.mjs" ]; then \
        echo "Building theme: $name"; \
        (cd "$theme" && VANBLOG_THEME_NAME="$name" pnpm build && echo "  ✓ $name built") || { echo "  ✗ $name build FAILED"; exit 1; }; \
      fi; \
    done

# Build the standalone admin SSR app (control plane). It is served by the
# theme host for /admin, /login and /setup independently of the active theme,
# so the admin code (editor, bytemd/katex/mermaid) is NOT compiled into themes.
RUN pnpm --filter vanblog-app build

# Record the default theme so the prod entrypoint knows which one to start.
ARG VANBLOG_ACTIVE_THEME=vanblog
RUN echo "${VANBLOG_ACTIVE_THEME}" > /build/.default-theme

# Record the build version (git commit + dirty flag) for cache invalidation.
# Pass via --build-arg BUILD_VERSION=$(git describe --always --dirty --long).
# An empty value produces an empty file — the runtime treats it as "no ETag",
# so a plain `docker build` (no BUILD_VERSION) still succeeds.
ARG BUILD_VERSION=
RUN printf '%s' "${BUILD_VERSION}" > /build/.build-version

# Build Pack schema artifacts (schema.ts -> schema.js) for any Pack that ships one.
# The Go runtime reads schema.js from the Pack fs.FS to validate Pack-owned models.
RUN for pack in packs/*/; do \
      if [ -f "$pack/schema.ts" ]; then \
        node scripts/build/pack-schema-build.mjs "$pack"; \
      fi; \
    done

# --- Stage 5: PROD image (Caddy + pb + Node SSR) ---
# Alpine 3.24 is the current stable (3.21 hits EOL 2026-11). This bump also
# moves the runtime toolchain: nodejs 22.23.2 -> 24.18.1 (matches the builder
# major above) and caddy 2.8.4 -> 2.11.4 (2.x config schema unchanged —
# on_demand ask / acme / file_system storage all stable).
FROM alpine:3.24 AS prod

WORKDIR /app

# Install Caddy + Node.js (for Astro SSR) + ca-certificates
RUN apk add --no-cache caddy nodejs ca-certificates tzdata curl su-exec libcap \
    && addgroup -g 1000 vanblog \
    && adduser -D -u 1000 -G vanblog vanblog \
    && setcap cap_net_bind_service=+ep "$(command -v caddy)"

# Artalk is provided by the separate prod-artalk target.
# image intentionally has no Artalk binary; prod-artalk adds it below.



# Copy Go binary and the separately-built core schema artifact.
COPY --from=go-build /pocketbase /usr/local/bin/vanblog
COPY --from=go-build /core/models.js /core/models.js

# Runtime deps: pnpm symlink layout + builtin themes + admin SSR dist.
# Copying the whole /build workspace would ship source, scripts and build
# caches into the runtime image — keep this to what the process actually loads.
COPY --from=astro-build /build/node_modules /build/node_modules
COPY --from=astro-build /build/themes /build/themes
COPY --from=astro-build /build/app/dist /build/app/dist

# Copy built themes (all of them, not just active).
# Each theme has its own dist/ with server/entry.mjs + client/ assets.
COPY --from=astro-build /build/.default-theme /etc/vanblog/default-theme
# Build version file for cache invalidation (weak ETag fallback).
COPY --from=astro-build /build/.build-version /etc/vanblog/build-version
# No more symlink — the theme host (Phase B) or entrypoint reads default-theme.
# Copy the theme host (ESM module, no compilation needed). index.mjs imports
# ./core.mjs at runtime, so both must land side-by-side in /app/.
COPY --from=astro-build /build/app/src/theme-host/index.mjs /app/theme-host.mjs
COPY --from=astro-build /build/app/src/theme-host/core.mjs /app/core.mjs
# The standalone admin SSR app lives at /build/app/dist (copied above), so its
# runtime deps resolve via /build/node_modules like the themes.
# VANBLOG_ADMIN_DIST_DIR=/build/app/dist (see entrypoint.prod.sh + Go defaults).

# Copy core hooks and builtin Pack resources (with schema.js artifacts built in
# the astro-build stage — the Go runtime reads schema.js from /packs/<name>/).
COPY vault/pb_hooks /pb_hooks
COPY --from=astro-build /build/packs /packs

# Copy palettes directory (used by /api/palettes and /api/palette.css endpoints
# to enumerate and serve palette CSS at runtime).
COPY hooks/ /build/hooks/

# Copy bootstrap.json (minimal maintenance-mode config for Caddy startup)
COPY docker/bootstrap.json /etc/caddy/bootstrap.json
COPY docker/bootstrap-http-only.json /etc/caddy/bootstrap-http-only.json

# Copy entrypoint (+ shared helpers and bundled-Artalk sidecar script both entrypoints source)
COPY docker/entrypoint.prod.sh /entrypoint.sh
COPY docker/entrypoint.common.sh /usr/local/lib/vanblog/entrypoint.common.sh
COPY docker/artalk-sidecar.sh /usr/local/lib/vanblog/artalk-sidecar.sh
RUN chmod +x /entrypoint.sh

# Dedicated unprivileged runtime user. The container still STARTS as root
# (docker default) only so the entrypoint can fix ownership of volumes left
# behind by older root-running images; it then drops every service to
# `vanblog` via su-exec (see entrypoint.prod.sh). Fixed uid/gid 1000 keeps
# host bind-mount ownership predictable across upgrades.
RUN mkdir -p /pb_data /data/caddy /data/artalk /var/log /var/lib/vanblog \
    && chown -R vanblog:vanblog /pb_data /data/caddy /data/artalk /var/log /var/lib/vanblog

ENV VANBLOG_MODE=prod
# 80  = HTTP → redirect to HTTPS
# 443 = HTTPS (main site)
# 8080 = management port (HTTP fallback)
EXPOSE 80 443 8080

VOLUME ["/pb_data", "/data/caddy", "/data/artalk"]

ENTRYPOINT ["/entrypoint.sh"]

# --- Stage 6: PROD image with bundled Artalk capability ---
FROM prod AS prod-artalk
# Artalk publishes per-arch tarballs (linux_amd64 / linux_arm64); TARGETARCH is
# set by BuildKit and uses the same naming, so no mapping is needed.
ARG ARTALK_VERSION=v2.10.1
ARG TARGETARCH
RUN apk add --no-cache curl && \
    mkdir -p /tmp/artalk && \
    curl -fsSL "https://github.com/ArtalkJS/Artalk/releases/download/${ARTALK_VERSION}/artalk_${ARTALK_VERSION}_linux_${TARGETARCH}.tar.gz" -o /tmp/artalk/artalk.tar.gz && \
    tar -xzf /tmp/artalk/artalk.tar.gz -C /tmp/artalk && \
    find /tmp/artalk -type f -name 'artalk' -exec mv {} /usr/local/bin/artalk \; && \
    chmod +x /usr/local/bin/artalk && \
    rm -rf /tmp/artalk

# --- Stage 7: DEV image (plain prod capability) ---
FROM prod AS dev

RUN apk add --no-cache npm git && npm install -g pnpm@12.29.0

# Dev inherits the prod layout (NO symlink at /var/lib/vanblog/themes).
# It is a drop-in substitute for prod: the dev scripts mount the same data
# volumes (pb_data / caddy_data / themes_data / pack_data), so user themes
# land in the volume and builtin themes stay in /build/themes — identical to
# prod, not a divergent "symlink points at builtin" hack.

# Pi coding agent — the "msys2 git-bash" equivalent: a minimal, zero-config
# AI assistant pre-installed in the dev container. Default provider is
# OpenCode Zen free models (no API key needed). See refs/agent-platform-selection.md.
# NPM_MIRROR 与头部文档化入口一致:registry.npmjs.org 直连抖动时用
# --build-arg NPM_MIRROR=https://registry.npmmirror.com 兜底(2026-10-04
# 实测连续 ECONNRESET)。
ARG NPM_MIRROR
RUN if [ -n "$NPM_MIRROR" ]; then npm config set registry "$NPM_MIRROR"; fi \
  && npm install -g --ignore-scripts @earendil-works/pi-coding-agent

# Keep dev workspace layout identical to the source workspace so Astro can
# resolve app/integrations, root packs/, themes/, and the workspace SDK consistently.
WORKDIR /workspace

# Workspace manifests first, then install: the dependency layer must only
# rerun when the lockfile/deps change, not when any source file does (a full
# workspace install is ~6 min). Same pattern as workspace-deps above.
COPY --from=workspace-manifests /build/ /workspace/
COPY lab/package.json /workspace/lab/package.json
RUN \
    --mount=type=cache,target=/pnpm/store \
    pnpm install --frozen-lockfile --config.store-dir=/pnpm/store

COPY sdk/ /workspace/sdk/
COPY app/ /workspace/app/
COPY packs/ /workspace/packs/
COPY themes/ /workspace/themes/
ARG CACHE_BUST
COPY scripts/ /workspace/scripts/
COPY models.config.mjs /workspace/models.config.mjs
# Agent knowledge layer: docs/ (live, version-synced) + AGENTS.md (navigation index).
# Agents read these instead of relying on pre-baked Skills, so knowledge never
# drifts from the code. See AGENTS.md for the contract.
COPY docs/ /workspace/docs/
COPY docker/agent-AGENTS.md /workspace/AGENTS.md
# Pi agent project config: skill package + model settings + init scripts.
# Model is a placeholder — init-pi-config.mjs resolves a live Zen free model
# at container startup (run from entrypoint.dev.sh).
COPY .pi/ /workspace/.pi/
COPY .agents/ /workspace/.agents/

# Copy dev entrypoint (bootstrap.json was already COPYed in the prod stage)
COPY docker/entrypoint.dev.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

ENV VANBLOG_MODE=dev
EXPOSE 80 443 4321 8080

ENTRYPOINT ["/entrypoint.sh"]

# Development image with bundled Artalk capability.
FROM prod-artalk AS dev-artalk
ARG NPM_MIRROR
RUN apk add --no-cache npm git && if [ -n "$NPM_MIRROR" ]; then npm config set registry "$NPM_MIRROR"; fi && npm install -g pnpm@12.29.0
RUN npm install -g --ignore-scripts @earendil-works/pi-coding-agent
# Manifests first (see dev stage note): install only reruns on lockfile change.
COPY --from=workspace-manifests /build/ /workspace/
COPY lab/package.json /workspace/lab/package.json
WORKDIR /workspace
RUN \
    --mount=type=cache,target=/pnpm/store \
    pnpm install --frozen-lockfile --config.store-dir=/pnpm/store
COPY sdk/ /workspace/sdk/
COPY app/ /workspace/app/
COPY packs/ /workspace/packs/
COPY themes/ /workspace/themes/
COPY scripts/ /workspace/scripts/
COPY models.config.mjs /workspace/models.config.mjs
COPY docs/ /workspace/docs/
COPY docker/agent-AGENTS.md /workspace/AGENTS.md
COPY .pi/ /workspace/.pi/
COPY .agents/ /workspace/.agents/
COPY docker/entrypoint.dev.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
ENV VANBLOG_MODE=dev
EXPOSE 80 443 4321 8080
ENTRYPOINT ["/entrypoint.sh"]
