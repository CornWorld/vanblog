#!/usr/bin/env bash
# 回归测试:覆盖 CORN-17 #09 #10 #11 #12 #15
#   - vanblog.sh backup / restore / write_compose (Artalk 卷持久化)
#   - docker/entrypoint.prod.sh & entrypoint.dev.sh 子进程崩溃触发主进程非零退出
#   - scripts/lib/common.sh clean_data_dir 不误删仓库根 pb_data / caddy_data
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="${ROOT}/vanblog.sh"

PASS=0
FAIL=0
ok()  { PASS=$((PASS + 1)); echo "  ✓ $1"; }
bad() { FAIL=$((FAIL + 1)); echo "  ✗ $1"; }
check() { local cond="$1" label="$2"; if eval "[[ $cond ]]"; then ok "$label"; else bad "$label"; fi; }
check_cmd() { local cmd="$1" label="$2"; if eval "$cmd"; then ok "$label"; else bad "$label"; fi; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# --- 抽取 vanblog.sh 函数 ---
extract() { sed -n "/^${1}() {$/,/^}$/p" "$SCRIPT"; }

MENU_CALLED=0
OK_MSGS=()
ERR_MSGS=()
WARN_MSGS=()
DC_CALLS=()
DC_DOWN_RC=0
DC_UP_RC=0
SPIN_RC=0
SPIN_EXEC=1
ASK_RC=0
INPUT_VAL=""

gum_info()  { :; }
gum_ok()    { OK_MSGS+=("$1"); }
gum_err()   { ERR_MSGS+=("$1"); }
gum_warn()  { WARN_MSGS+=("$1"); }
gum_ask()   { return "$ASK_RC"; }
gum_input() { printf '%s\n' "$INPUT_VAL"; }
gum_spin()  {
  local _msg="$1"; shift
  if [[ "$SPIN_EXEC" -eq 1 ]]; then
    bash -c "$*"
    return $?
  fi
  return "$SPIN_RC"
}
before_show_menu() { MENU_CALLED=$((MENU_CALLED + 1)); }
dc() {
  DC_CALLS+=("$*")
  if [[ "$1" = "down" ]]; then return "$DC_DOWN_RC"; fi
  if [[ "$1" = "up" ]]; then return "$DC_UP_RC"; fi
  return 0
}

# shellcheck disable=SC2034
VANBLOG_BASE_PATH="$WORK"
# shellcheck disable=SC2034
VANBLOG_DATA_PATH="${WORK}/data"
for fn in write_compose stop_containers stop_vanblog backup_vanblog restore_vanblog; do
  # shellcheck disable=SC1090
  eval "$(extract "$fn")"
done

reset_state() {
  MENU_CALLED=0
  OK_MSGS=()
  ERR_MSGS=()
  WARN_MSGS=()
  DC_CALLS=()
  DC_DOWN_RC=0
  DC_UP_RC=0
  SPIN_RC=0
  SPIN_EXEC=1
  ASK_RC=0
}

# ── #11: write_compose mounts /data/artalk ────────────────────────────────
echo "CORN-17 #11: write_compose persists /data/artalk"
reset_state
BASE="${WORK}/compose"
mkdir -p "$BASE"
# shellcheck disable=SC2034
VANBLOG_BASE_PATH="$BASE"
# shellcheck disable=SC2034
VANBLOG_DATA_PATH="${BASE}/data"
write_compose "ghcr.io/cornworld/vanblog:prod-artalk-edge" "a@b.com" "80" "443" "" "false" "warn"
check '-d "${BASE}/data/artalk"' 'creates host data/artalk directory'
check_cmd 'grep -q -- "${BASE}/data/artalk:/data/artalk" "${BASE}/docker-compose.yml"' 'mounts host data/artalk to /data/artalk'

# ── #10: backup_vanblog reports failures accurately & always attempts restart ─
echo "CORN-17 #10: backup_vanblog happy path and failure modes"
reset_state
BASE="${WORK}/backup-ok"
mkdir -p "${BASE}/data/pb_data" "${BASE}/data/artalk"
echo "pb-content" > "${BASE}/data/pb_data/data.db"
echo "artalk-content" > "${BASE}/data/artalk/artalk.db"
# shellcheck disable=SC2034
VANBLOG_BASE_PATH="$BASE"
# shellcheck disable=SC2034
VANBLOG_DATA_PATH="${BASE}/data"
backup_vanblog 0; rc=$?
check "$rc -eq 0" 'happy backup exits 0'
check '"${#OK_MSGS[@]}" -eq 1' 'happy backup prints success'
check '"$MENU_CALLED" -eq 0' 'CLI backup does not enter interactive menu'
archive=$(ls "${BASE}"/vanblog-backup-*.tar.gz 2>/dev/null | head -1)
check '-n "$archive" && -f "$archive"' 'archive created'
check_cmd 'tar tzf "$archive" | grep -q "data/artalk/artalk.db"' 'archive includes data/artalk'

# Archive failure: must NOT report success, must NOT leave archive, MUST still restart service
reset_state
BASE="${WORK}/backup-tar-fail"
mkdir -p "${BASE}/data/pb_data"
echo "x" > "${BASE}/data/pb_data/data.db"
# shellcheck disable=SC2034
VANBLOG_BASE_PATH="$BASE"
# shellcheck disable=SC2034
VANBLOG_DATA_PATH="${BASE}/data"
SPIN_EXEC=0; SPIN_RC=1
backup_vanblog 0; rc=$?
check "$rc -ne 0" 'tar failure returns non-zero'
check '"${#OK_MSGS[@]}" -eq 0' 'tar failure never prints backup success'
check '"${DC_CALLS[*]}" == *"up -d"*' 'tar failure still attempts dc up -d to restore service'
check_cmd '! ls "${BASE}"/vanblog-backup-*.tar.gz >/dev/null 2>&1' 'tar failure leaves no final archive'

# Restart failure after successful archive: must NOT report full success, must return non-zero
reset_state
BASE="${WORK}/backup-up-fail"
mkdir -p "${BASE}/data/pb_data"
echo "x" > "${BASE}/data/pb_data/data.db"
# shellcheck disable=SC2034
VANBLOG_BASE_PATH="$BASE"
# shellcheck disable=SC2034
VANBLOG_DATA_PATH="${BASE}/data"
DC_UP_RC=1
backup_vanblog 0; rc=$?
check "$rc -ne 0" 'restart failure returns non-zero'
check '"${#OK_MSGS[@]}" -eq 0' 'restart failure does not print full backup success'
check '"${#WARN_MSGS[@]}" -ge 1' 'restart failure warns archive exists while service stayed down'

# ── #09: restore_vanblog extracts without exiting to menu, rejects bad archives ─
echo "CORN-17 #09: restore_vanblog extracts cleanly and guards against bad archives"
reset_state
BASE="${WORK}/restore-ok"
mkdir -p "${BASE}/data/pb_data"
echo "live-old" > "${BASE}/data/pb_data/marker"
# shellcheck disable=SC2034
VANBLOG_BASE_PATH="$BASE"
# shellcheck disable=SC2034
VANBLOG_DATA_PATH="${BASE}/data"
INPUT_VAL="$archive"
restore_vanblog 0; rc=$?
check "$rc -eq 0" 'valid restore exits 0'
check '"$MENU_CALLED" -eq 0' 'restore does not exit early via before_show_menu'
check '"$(cat "${BASE}/data/pb_data/data.db" 2>/dev/null)" == "pb-content"' 'restored pb_data from archive'
check '"$(cat "${BASE}/data/artalk/artalk.db" 2>/dev/null)" == "artalk-content"' 'restored artalk data from archive'
check '! -e "${BASE}/data/pb_data/marker"' 'stale data replaced cleanly'

# Corrupt archive: must fail BEFORE stopping containers or modifying live data
reset_state
BASE="${WORK}/restore-bad"
mkdir -p "${BASE}/data/pb_data"
echo "precious-live" > "${BASE}/data/pb_data/marker"
echo "not-a-gzip-archive" > "${WORK}/corrupt.tar.gz"
# shellcheck disable=SC2034
VANBLOG_BASE_PATH="$BASE"
# shellcheck disable=SC2034
VANBLOG_DATA_PATH="${BASE}/data"
INPUT_VAL="${WORK}/corrupt.tar.gz"
restore_vanblog 0; rc=$?
check "$rc -ne 0" 'corrupt archive fails non-zero'
check '"${#DC_CALLS[@]}" -eq 0' 'corrupt archive aborts before stopping service'
check '"$(cat "${BASE}/data/pb_data/marker")" == "precious-live"' 'corrupt archive preserves live data'

# Stop failure during restore: must abort without touching live data
reset_state
BASE="${WORK}/restore-stop-fail"
mkdir -p "${BASE}/data/pb_data"
echo "precious-live" > "${BASE}/data/pb_data/marker"
# shellcheck disable=SC2034
VANBLOG_BASE_PATH="$BASE"
# shellcheck disable=SC2034
VANBLOG_DATA_PATH="${BASE}/data"
INPUT_VAL="$archive"
DC_DOWN_RC=1
restore_vanblog 0; rc=$?
check "$rc -ne 0" 'dc down failure aborts restore non-zero'
check '"$(cat "${BASE}/data/pb_data/marker")" == "precious-live"' 'dc down failure preserves live data'

# ── #15: clean_data_dir must NOT remove repo-root pb_data / caddy_data ───
echo "CORN-17 #15: clean_data_dir only cleans slot Docker volumes"
FAKE_ROOT="${WORK}/fake-repo"
mkdir -p "${FAKE_ROOT}/pb_data" "${FAKE_ROOT}/caddy_data"
echo "keep-pb" > "${FAKE_ROOT}/pb_data/data.db"
echo "keep-caddy" > "${FAKE_ROOT}/caddy_data/cert.pem"
VOL_LOG="${WORK}/vol-rm.log"
(
  # shellcheck source=../lib/common.sh
  source "${ROOT}/scripts/lib/common.sh"
  project_root() { echo "$FAKE_ROOT"; }
  docker() {
    if [[ "$1" = "volume" && "$2" = "rm" ]]; then
      echo "$3" >> "$VOL_LOG"
      return 0
    fi
    return 0
  }
  clean_data_dir "-slotA" >/dev/null 2>&1
  clean_data_dir "" >/dev/null 2>&1
)
check '-f "${FAKE_ROOT}/pb_data/data.db"' 'repo-root pb_data preserved'
check '-f "${FAKE_ROOT}/caddy_data/cert.pem"' 'repo-root caddy_data preserved'
check_cmd 'grep -q "^vanblog_dev_pb_data-slotA$" "$VOL_LOG"' 'named slot volume removed'
check_cmd 'grep -q "^vanblog_dev_pb_data$" "$VOL_LOG"' 'default slot volume removed'

# ── #12: entrypoint.prod.sh & entrypoint.dev.sh supervisor exits non-zero on child crash ─
echo "CORN-17 #12: entrypoint monitor kills PID 1 non-zero on child crash and preserves USR1 exemption"

run_supervisor_scenario() {
  local entrypoint="$1" scenario="$2"
  local ep_base tmp_sub
  ep_base="$(basename "$entrypoint" .sh)"
  tmp_sub="${WORK}/sup-${scenario}-${ep_base}"
  mkdir -p "$tmp_sub"
  local runner="${tmp_sub}/run.sh"

  # Extract the real cleanup/on_signal + monitor_children + wait loop from the entrypoint.
  cat > "$runner" <<'HEADER'
#!/bin/sh
set -e
HEADER
  cat >> "$runner" <<EOF
RESTARTING_FLAG="${tmp_sub}/restarting"
CHILD_CRASHED_FLAG="${tmp_sub}/crashed"
PB_PID_FILE="${tmp_sub}/pb.pid"
MONITOR_INTERVAL=1
MAIN_PID=\$\$
SHUTTING_DOWN=0
ARTALK_PID=""
rm -f "\$RESTARTING_FLAG" "\$CHILD_CRASHED_FLAG" 2>/dev/null || true
EOF

  # Pull real cleanup + on_signal + trap block (replace supervised_restart_pb trap with noop).
  sed -n '/^cleanup() {/,/^trap on_signal INT TERM/p' "$entrypoint" >> "$runner"

  cat >> "$runner" <<EOF
sleep 30 & CADDY_PID=\$!
sleep 30 & PB_PID=\$!
echo "\$PB_PID" > "\$PB_PID_FILE"
sleep 30 & THEME_HOST_PID=\$!
sleep 30 & PI_PROXY_PID=\$!
echo "\$CADDY_PID" > "${tmp_sub}/caddy.pid"
echo "\$THEME_HOST_PID" > "${tmp_sub}/theme.pid"
EOF

  # Pull real monitor_children + foreground wait loop verbatim.
  sed -n '/^is_alive() {/,/^done$/p' "$entrypoint" >> "$runner"

  /bin/sh "$runner" >"${tmp_sub}/out.log" 2>&1 &
  local sup_pid=$!

  # Wait briefly for pid files
  local i=0
  while [[ $i -lt 20 && ! -f "${tmp_sub}/theme.pid" ]]; do sleep 0.1; i=$((i + 1)); done

  local pb_pid theme_pid caddy_pid
  pb_pid=$(cat "${tmp_sub}/pb.pid")
  theme_pid=$(cat "${tmp_sub}/theme.pid")
  caddy_pid=$(cat "${tmp_sub}/caddy.pid")

  case "$scenario" in
    pb-crash)
      kill -KILL "$pb_pid" 2>/dev/null || true
      ;;
    theme-crash)
      kill -KILL "$theme_pid" 2>/dev/null || true
      ;;
    usr1-exempt)
      # Simulate supervised restart window: RESTARTING_FLAG prevents false crash
      touch "${tmp_sub}/restarting"
      kill -KILL "$pb_pid" 2>/dev/null || true
      sleep 1.5
      # Must still be alive during restart window
      if ! kill -0 "$sup_pid" 2>/dev/null; then
        wait "$sup_pid" 2>/dev/null || true
        return 99
      fi
      # Start replacement PB and clear flag
      sleep 30 &
      local new_pb=$!
      echo "$new_pb" > "${tmp_sub}/pb.pid"
      rm -f "${tmp_sub}/restarting"
      sleep 1.5
      if ! kill -0 "$sup_pid" 2>/dev/null; then
        kill "$new_pb" 2>/dev/null || true
        wait "$sup_pid" 2>/dev/null || true
        return 98
      fi
      # Clean SIGTERM should exit 0 and reap processes
      kill -TERM "$sup_pid" 2>/dev/null || true
      ;;
  esac

  # Wait up to 6s for supervisor exit
  local waited=0
  while kill -0 "$sup_pid" 2>/dev/null && [[ $waited -lt 60 ]]; do
    sleep 0.1
    waited=$((waited + 1))
  done
  if kill -0 "$sup_pid" 2>/dev/null; then
    kill -KILL "$sup_pid" "$caddy_pid" "$theme_pid" 2>/dev/null || true
    return 124
  fi
  wait "$sup_pid"
  return $?
}

for ep in "${ROOT}/docker/entrypoint.prod.sh" "${ROOT}/docker/entrypoint.dev.sh"; do
  name="$(basename "$ep")"
  run_supervisor_scenario "$ep" "pb-crash"; rc=$?
  check "$rc -eq 1" "${name}: PB crash causes supervisor to exit 1 (got $rc)"
  run_supervisor_scenario "$ep" "theme-crash"; rc=$?
  check "$rc -eq 1" "${name}: Theme Host crash causes supervisor to exit 1 (got $rc)"
  run_supervisor_scenario "$ep" "usr1-exempt"; rc=$?
  check "$rc -eq 0" "${name}: RESTARTING_FLAG exempts PB restart and clean SIGTERM exits 0 (got $rc)"
done

echo
if [ "$FAIL" -eq 0 ]; then echo "PASS ($PASS)"; else echo "FAIL ($FAIL failed, $PASS passed)"; exit 1; fi
