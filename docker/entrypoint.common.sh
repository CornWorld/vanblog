#!/bin/sh
# Shared helpers for docker/entrypoint.prod.sh and docker/entrypoint.dev.sh.
# Sourced (not executed directly). POSIX sh compatible (Alpine /bin/sh).

# Derive loopback PocketBase base URL from a bind address like "127.0.0.1:8090",
# "0.0.0.0:9090", "[::]:9090", or ":9090" (CORN-17 #71).
derive_pb_local_url() {
  _bind="$1"
  _port="${_bind##*:}"
  case "$_port" in
    ''|*[!0-9]*) _port="8090" ;;
  esac
  printf 'http://127.0.0.1:%s' "$_port"
}

# Export shared theme/admin static directory defaults while preserving any
# operator-supplied overrides (CORN-17 #70).
init_shared_dir_env() {
  export VANBLOG_THEMES_DIR="${VANBLOG_THEMES_DIR:-/var/lib/vanblog/themes}"
  export VANBLOG_THEMES_BUILTIN_DIR="${VANBLOG_THEMES_BUILTIN_DIR:-/build/themes}"
  export VANBLOG_ADMIN_DIST_DIR="${VANBLOG_ADMIN_DIST_DIR:-/build/app/dist}"
  export VANBLOG_ENTRYPOINT=1
}

# Pick TLS vs HTTP_ONLY Caddy bootstrap config.
select_bootstrap_json() {
  # shellcheck disable=SC2034  # consumed by the sourcing entrypoint
  BOOTSTRAP_JSON="/etc/caddy/bootstrap.json"
  if [ "${VANBLOG_HTTP_ONLY:-}" = "1" ] || [ "${VANBLOG_HTTP_ONLY:-}" = "true" ]; then
    echo "[vanblog] HTTP_ONLY mode: external proxy terminates TLS"
    # shellcheck disable=SC2034  # consumed by the sourcing entrypoint
    BOOTSTRAP_JSON="/etc/caddy/bootstrap-http-only.json"
  fi
}

# Go GC tuning: derive GOMEMLIMIT from cgroup v2/v1 memory limit (80%) so GC
# acts before the kernel OOM-kills the container. Explicit VANBLOG_GOMEMLIMIT wins.
setup_go_gc_limits() {
  CGROUP_MEM_LIMIT=""
  if [ -r /sys/fs/cgroup/memory.max ]; then
    _v=$(cat /sys/fs/cgroup/memory.max 2>/dev/null)
    [ "$_v" = "max" ] || CGROUP_MEM_LIMIT="$_v"
  fi
  if [ -z "$CGROUP_MEM_LIMIT" ] && [ -r /sys/fs/cgroup/memory/memory.limit_in_bytes ]; then
    _v=$(cat /sys/fs/cgroup/memory/memory.limit_in_bytes 2>/dev/null)
    # v1 no-limit sentinel is near 2^63; anything >64GB means unlimited
    [ "$_v" -gt 68719476736 ] 2>/dev/null || CGROUP_MEM_LIMIT="$_v"
  fi
  if [ -n "$CGROUP_MEM_LIMIT" ]; then
    export GOMEMLIMIT="${VANBLOG_GOMEMLIMIT:-$((CGROUP_MEM_LIMIT * 80 / 100))}"
  else
    [ -n "${VANBLOG_GOMEMLIMIT:-}" ] && export GOMEMLIMIT="$VANBLOG_GOMEMLIMIT"
  fi
  # GOGC=50 triggers GC at 1.5x live heap (default 100 = 2x).
  export GOGC="${VANBLOG_GOGC:-50}"
}

# --- Health check helper ---
wait_for() {
  url="$1"
  name="$2"
  max="${3:-30}"
  i=0
  while [ "$i" -lt "$max" ]; do
    if wget -q -O /dev/null -T 1 "$url" 2>/dev/null; then
      echo "[vanblog] $name is ready (took ${i}s)"
      return 0
    fi
    i=$((i + 1))
    sleep 1
  done
  echo "[vanblog] ERROR: $name did not become ready within ${max}s at $url"
  return 1
}

# --- Child liveness & crash signalling ---
is_alive() {
  pid="$1"
  [ -n "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  if [ -r "/proc/$pid/stat" ]; then
    state=$(sed -E 's/^.*\) ([^ ]+).*/\1/' "/proc/$pid/stat" 2>/dev/null || true)
    [ "$state" = "Z" ] && return 1
  fi
  return 0
}

notify_child_crash() {
  echo "[vanblog] FATAL: $1 died — shutting down container"
  touch "$CHILD_CRASHED_FLAG"
  kill -TERM "$MAIN_PID" 2>/dev/null || true
  exit 1
}

# --- Cleanup & signal traps ---
cleanup_children() {
  if [ "$SHUTTING_DOWN" = "1" ]; then
    return 0
  fi
  SHUTTING_DOWN=1
  echo "[vanblog] shutting down..."
  [ -n "${MONITOR_PID:-}" ] && kill "$MONITOR_PID" 2>/dev/null || true
  CURRENT_PB_PID=$(cat "$PB_PID_FILE" 2>/dev/null || echo "${PB_PID:-}")
  for p in "$CURRENT_PB_PID" "${THEME_HOST_PID:-}" "${CADDY_PID:-}" "${PI_PROXY_PID:-}" "${ARTALK_PID:-}"; do
    [ -n "$p" ] && kill "$p" 2>/dev/null || true
  done
  for p in "$CURRENT_PB_PID" "${THEME_HOST_PID:-}" "${CADDY_PID:-}" "${PI_PROXY_PID:-}" "${ARTALK_PID:-}"; do
    [ -n "$p" ] && wait "$p" 2>/dev/null || true
  done
  rm -f "$CHILD_CRASHED_FLAG" "$RESTARTING_FLAG" 2>/dev/null || true
}

on_signal() {
  if [ -f "$CHILD_CRASHED_FLAG" ]; then
    exit 1
  fi
  exit 0
}

# --- Supervised PocketBase restart (triggered by SIGUSR1) ---
# Relies on the caller entrypoint defining start_pocketbase().
supervised_restart_pb() {
  if [ -f "$RESTARTING_FLAG" ]; then
    echo "[vanblog] restart already in progress, ignoring"
    return 0
  fi
  echo "[vanblog] supervised PocketBase restart initiated (SIGUSR1)"
  touch "$RESTARTING_FLAG"

  kill -TERM "$PB_PID" 2>/dev/null || true
  for _i in $(seq 1 15); do
    kill -0 "$PB_PID" 2>/dev/null || break
    sleep 1
  done
  if kill -0 "$PB_PID" 2>/dev/null; then
    echo "[vanblog] PocketBase did not exit gracefully, force killing"
    kill -KILL "$PB_PID" 2>/dev/null || true
    wait "$PB_PID" 2>/dev/null || true
  fi

  echo "[vanblog] restarting PocketBase..."
  start_pocketbase || {
    echo "[vanblog] FATAL: PocketBase failed to restart"
    rm -f "$RESTARTING_FLAG"
    exit 1
  }

  rm -f "$RESTARTING_FLAG" 2>/dev/null || true
  echo "[vanblog] PocketBase restarted successfully (PID $PB_PID)"
  # Cooldown: absorb queued SIGUSR1 that arrived during restart.
  sleep 5
}

# --- Foreground wait loop over Caddy PID ---
# SIGUSR1 (supervised restart) interrupts wait (exit >= 128); resume waiting
# unless Caddy actually exited or monitor_children flagged a fatal child crash.
wait_for_caddy_loop() {
  while true; do
    exit_code=0
    wait "$CADDY_PID" 2>/dev/null || exit_code=$?
    if [ -f "$CHILD_CRASHED_FLAG" ]; then
      exit 1
    fi
    if [ "$exit_code" -lt 128 ]; then
      echo "[vanblog] Caddy exited (code $exit_code), shutting down"
      exit "$exit_code"
    fi
    is_alive "$CADDY_PID" || { echo "[vanblog] Caddy exited during restart, shutting down"; exit 1; }
  done
}
