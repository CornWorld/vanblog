#!/bin/sh
set -e

# Prod entrypoint: PocketBase (API) + Astro SSR server + Caddy (HTTPS + routing)
#
# Caddy boots with bootstrap.json, then pb's OnBootstrap hook calls LoadConfig
# via admin API to inject full routes. Entrypoint is PID 1, Caddy runs in background.

ENTRYPOINT_COMMON="${VANBLOG_ENTRYPOINT_COMMON:-/usr/local/lib/vanblog/entrypoint.common.sh}"
if [ ! -f "$ENTRYPOINT_COMMON" ]; then
  ENTRYPOINT_COMMON="$(dirname "$0")/entrypoint.common.sh"
fi
# shellcheck source=docker/entrypoint.common.sh
. "$ENTRYPOINT_COMMON"

# PB listens on loopback by default (safe: not reachable outside the container).
# Set VANBLOG_PB_BIND=0.0.0.0:8090 to expose PB directly (e.g. benchmarks, when
# Caddy is not the only ingress). Keep 127.0.0.1 for normal prod.
PB_HTTP="${VANBLOG_PB_BIND:-127.0.0.1:8090}"
PB_LOCAL_URL=$(derive_pb_local_url "$PB_HTTP")
PB_DATA="${VANBLOG_DATA_DIR:-/pb_data}"
RESTARTING_FLAG="/tmp/vanblog-restarting"
CHILD_CRASHED_FLAG="/tmp/vanblog-child-crashed"
PB_PID_FILE="/tmp/vanblog-pb.pid"
MONITOR_INTERVAL="${VANBLOG_MONITOR_INTERVAL:-5}"
MAIN_PID=$$
SHUTTING_DOWN=0
ARTALK_PID=""
PI_PROXY_PID=""

# Clean stale flags from a previous run (e.g. container restarted without fresh /tmp)
rm -f "$RESTARTING_FLAG" "$CHILD_CRASHED_FLAG" 2>/dev/null || true

# --- VANBLOG_HTTP_ONLY: pick the TLS-less bootstrap config when set ---
select_bootstrap_json

# --- VANBLOG_EMAIL validation ---
if [ "${VANBLOG_EMAIL:-}" = "admin@example.com" ] || [ -z "${VANBLOG_EMAIL:-}" ]; then
  echo "[vanblog] WARNING: VANBLOG_EMAIL is not set (using default admin@example.com)."
  echo "[vanblog]          Let's Encrypt will send expiry warnings to this address."
  echo "[vanblog]          Set VANBLOG_EMAIL in docker-compose.yml or -e VANBLOG_EMAIL=you@example.com"
fi

# Shared static-dir config (respects operator overrides; Go + theme-host read the same env).
init_shared_dir_env

# --- Drop root: every service runs as the unprivileged 'vanblog' user ---
# The container still STARTS as root (docker default) only for this pass:
# fix ownership of runtime-writable volumes (bind mounts created by host
# tooling or older root-running images), then re-exec the entrypoint as
# vanblog via su-exec. Nothing below this block ever runs as root. Operators
# may also start directly with `--user 1000` (volumes must be pre-owned).
VANBLOG_RUN_USER="${VANBLOG_RUN_USER:-vanblog}"
if [ "$(id -u)" = "0" ]; then
  echo "[vanblog] running as root; adopting writable dirs, then dropping to '${VANBLOG_RUN_USER}'"
  CHOWN_DIRS="$PB_DATA /data/caddy /data/artalk /var/log /var/lib/vanblog"
  for d in "${VANBLOG_THEMES_DIR:-}" "${VANBLOG_PACKS_DIR:-}"; do
    [ -n "$d" ] && CHOWN_DIRS="$CHOWN_DIRS $d"
  done
  for d in $CHOWN_DIRS; do
    [ -d "$d" ] && chown -R "$VANBLOG_RUN_USER:$VANBLOG_RUN_USER" "$d" || true
  done
  exec su-exec "$VANBLOG_RUN_USER:$VANBLOG_RUN_USER" "$0" "$@"
fi

setup_go_gc_limits

echo "[vanblog] starting in PROD mode"
echo "[vanblog] pb data: $PB_DATA"

trap cleanup_children EXIT
trap on_signal INT TERM
trap supervised_restart_pb USR1

# === Caddy: bootstrap + admin API ===

# 1. Start Caddy with bootstrap.json (background, NOT exec)
echo "[vanblog] starting Caddy with bootstrap config ($BOOTSTRAP_JSON)..."
caddy run --config "$BOOTSTRAP_JSON" &
CADDY_PID=$!

# 2. Wait for Caddy admin API to be reachable
wait_for "http://127.0.0.1:2019/config/" "Caddy admin API" 30 || exit 1

# 3. Start PocketBase
start_pocketbase() {
  echo "[vanblog] starting PocketBase..."
  # hooksPool: pre-warm enough goja Runtime instances to cover peak concurrency.
  HOOKS_POOL="${VANBLOG_HOOKS_POOL:-64}"
  set -- --http="$PB_HTTP" --dir="$PB_DATA" --hooksPool="$HOOKS_POOL" --coreSchemaPath=/core/models.js
  if [ -n "${VANBLOG_PACKS_DIR:-}" ]; then
    echo "[vanblog] local Pack overrides: $VANBLOG_PACKS_DIR"
    set -- "$@" --packsDir="$VANBLOG_PACKS_DIR"
  fi
  vanblog serve "$@" &
  PB_PID=$!
  echo "$PB_PID" > "$PB_PID_FILE"
  wait_for "${PB_LOCAL_URL}/api/health" "PocketBase" 30 || return 1
}
start_pocketbase || exit 1

# 3.5. Bundled Artalk sidecar — only when the persisted site provider is
# artalk, and only in an image that ships the binary (prod-artalk).
# shellcheck source=docker/artalk-sidecar.sh
. /usr/local/lib/vanblog/artalk-sidecar.sh
artalk_start || exit 1

# 4. Start Theme Host (replaces direct Astro SSR)
DEFAULT_THEME=$(cat /etc/vanblog/default-theme 2>/dev/null || echo "vanblog")
echo "[vanblog] starting theme host (default theme: ${DEFAULT_THEME})"
VANBLOG_THEMES_DIR="${VANBLOG_THEMES_DIR}" \
VANBLOG_THEMES_BUILTIN_DIR="${VANBLOG_THEMES_BUILTIN_DIR}" \
VANBLOG_DEFAULT_THEME="${DEFAULT_THEME}" \
VANBLOG_ADMIN_DIST_DIR="${VANBLOG_ADMIN_DIST_DIR}" \
PB_URL="${PB_LOCAL_URL}" \
  node /app/theme-host.mjs &
THEME_HOST_PID=$!
wait_for "http://127.0.0.1:4321/__theme_host_health" "Theme Host" 30 || exit 1

# 5. Background monitor: if any child crashes, signal PID 1 to shut down non-zero
monitor_children() {
  while true; do
    if ! is_alive "$CADDY_PID"; then notify_child_crash "Caddy"; fi
    if [ ! -f "$RESTARTING_FLAG" ]; then
      CURRENT_PB_PID=$(cat "$PB_PID_FILE" 2>/dev/null || echo "$PB_PID")
      if ! is_alive "$CURRENT_PB_PID"; then notify_child_crash "PocketBase"; fi
    fi
    if ! is_alive "$THEME_HOST_PID"; then notify_child_crash "Theme Host"; fi
    if [ -n "${ARTALK_PID:-}" ] && ! is_alive "$ARTALK_PID"; then notify_child_crash "Artalk"; fi
    sleep "$MONITOR_INTERVAL"
  done
}
monitor_children &
MONITOR_PID=$!

# 6. Wait for Caddy process (Caddy is no longer PID 1, entrypoint is).
echo "[vanblog] all services up, caddy bootstrap will be replaced by pb OnBootstrap hook"
echo "[vanblog] container is in foreground wait mode"
wait_for_caddy_loop
