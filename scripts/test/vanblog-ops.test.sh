#!/usr/bin/env bash
# 回归测试:覆盖 CORN-17 #09 #10 #11 #12 #15 #67 #68 #69 #70 #71 #104
#   - vanblog.sh BASH_SOURCE 守卫 + backup / restore / write_compose / has_image_update
#   - docker/entrypoint.common.sh + prod/dev entrypoint 崩溃监督、自定义目录与端口派生
#   - scripts/lib/common.sh clean_data_dir 不误删仓库根 pb_data / caddy_data
#   - docker-compose.yml 默认 tag 与 test-build.yml promote-edge 门禁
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

# 直接 source vanblog.sh（验证 BASH_SOURCE 守卫不执行 main）
# shellcheck source=../../vanblog.sh
source "$SCRIPT"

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

# ── BASH_SOURCE guard keeps `curl ... | bash` working ─────────────────────
echo "BASH_SOURCE guard: piped bash still runs main()"
PIPE_BASE="${WORK}/pipe-base"
# shellcheck disable=SC2034
PIPE_OUT=$(
  VANBLOG_SKIP_ROOT_CHECK=1 VANBLOG_BASE_PATH="$PIPE_BASE" \
    bash -s -- --help < "$SCRIPT" 2>&1 || true
)
check '"$PIPE_OUT" == *"Vanblog 一键管理脚本"* || "$PIPE_OUT" == *"gum"*' 'piped stdin enters main() instead of exiting silently'

# ── #11 + #68: write_compose mounts /data/artalk & omits 443 in HTTP_ONLY ─
echo "CORN-17 #11/#68: write_compose persists /data/artalk and respects HTTP_ONLY"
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
check_cmd 'grep -q -- "\"443:443\"" "${BASE}/docker-compose.yml"' 'normal mode maps 443:443'

write_compose "ghcr.io/cornworld/vanblog:prod-edge" "a@b.com" "8088" "443" "" "true" "warn"
check_cmd 'grep -q -- "\"8088:80\"" "${BASE}/docker-compose.yml"' 'HTTP_ONLY maps HTTP port'
check_cmd '! grep -q -- ":443" "${BASE}/docker-compose.yml"' 'HTTP_ONLY omits 443 port mapping'
check_cmd 'grep -q -- "VANBLOG_HTTP_ONLY=1" "${BASE}/docker-compose.yml"' 'HTTP_ONLY sets VANBLOG_HTTP_ONLY=1'

# ── #69: has_image_update normalizes sha256: prefix & top-level digest ────
echo "CORN-17 #69: has_image_update digest normalization"
MOCK_LOCAL_DIGEST=""
MOCK_BUILDX_OUT=""
MOCK_MANIFEST_OUT=""
docker() {
  if [[ "$1" = "images" ]]; then
    printf '%s\n' "$MOCK_LOCAL_DIGEST"
    return 0
  fi
  if [[ "$1" = "buildx" && "$2" = "imagetools" && "$3" = "inspect" ]]; then
    if [[ -n "$MOCK_BUILDX_OUT" ]]; then
      printf '%s\n' "$MOCK_BUILDX_OUT"
      return 0
    fi
    return 1
  fi
  if [[ "$1" = "manifest" && "$2" = "inspect" ]]; then
    if [[ -n "$MOCK_MANIFEST_OUT" ]]; then
      printf '%s\n' "$MOCK_MANIFEST_OUT"
      return 0
    fi
    return 1
  fi
  return 0
}
HEX_A="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
HEX_B="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

MOCK_LOCAL_DIGEST="sha256:${HEX_A}"
MOCK_BUILDX_OUT="Name:      ghcr.io/cornworld/vanblog:prod-edge
MediaType: application/vnd.oci.image.index.v1+json
Digest:    sha256:${HEX_A}"
MOCK_MANIFEST_OUT=""
has_image_update "ghcr.io/cornworld/vanblog:prod-edge"; rc=$?
check "$rc -eq 1" 'matching sha256 digest reports no update (no false positive)'

MOCK_BUILDX_OUT="Digest:    sha256:${HEX_B}"
has_image_update "ghcr.io/cornworld/vanblog:prod-edge"; rc=$?
check "$rc -eq 0" 'different remote digest reports update available'

MOCK_BUILDX_OUT=""
MOCK_MANIFEST_OUT="{ \"Descriptor\": { \"digest\": \"sha256:${HEX_A}\" } }"
has_image_update "ghcr.io/cornworld/vanblog:prod-edge"; rc=$?
check "$rc -eq 1" 'manifest inspect -v fallback matches identical digest without false positive'

MOCK_BUILDX_OUT=""
MOCK_MANIFEST_OUT=""
has_image_update "ghcr.io/cornworld/vanblog:prod-edge"; rc=$?
check "$rc -eq 1" 'unreachable registry conservatively reports no update'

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

# ── #70 + #71: entrypoint.common.sh preserves overrides & derives PB port ─
echo "CORN-17 #70/#71: entrypoint.common.sh custom dirs and PB port derivation"
# shellcheck disable=SC2034
PB_URL_8090=$(/bin/sh -c ". '${ROOT}/docker/entrypoint.common.sh'; derive_pb_local_url '127.0.0.1:8090'")
# shellcheck disable=SC2034
PB_URL_9090=$(/bin/sh -c ". '${ROOT}/docker/entrypoint.common.sh'; derive_pb_local_url '0.0.0.0:9090'")
# shellcheck disable=SC2034
PB_URL_IPV6=$(/bin/sh -c ". '${ROOT}/docker/entrypoint.common.sh'; derive_pb_local_url '[::]:9091'")
# shellcheck disable=SC2034
PB_URL_BARE=$(/bin/sh -c ". '${ROOT}/docker/entrypoint.common.sh'; derive_pb_local_url ':9092'")
check '"$PB_URL_8090" == "http://127.0.0.1:8090"' 'derive_pb_local_url 127.0.0.1:8090'
check '"$PB_URL_9090" == "http://127.0.0.1:9090"' 'derive_pb_local_url 0.0.0.0:9090'
check '"$PB_URL_IPV6" == "http://127.0.0.1:9091"' 'derive_pb_local_url [::]:9091'
check '"$PB_URL_BARE" == "http://127.0.0.1:9092"' 'derive_pb_local_url :9092'

# shellcheck disable=SC2034
CUSTOM_DIRS=$(VANBLOG_THEMES_DIR=/custom/themes VANBLOG_ADMIN_DIST_DIR=/custom/admin /bin/sh -c ". '${ROOT}/docker/entrypoint.common.sh'; init_shared_dir_env; printf '%s|%s' \"\$VANBLOG_THEMES_DIR\" \"\$VANBLOG_ADMIN_DIST_DIR\"")
check '"$CUSTOM_DIRS" == "/custom/themes|/custom/admin"' 'init_shared_dir_env preserves operator overrides'

for ep in "${ROOT}/docker/entrypoint.prod.sh" "${ROOT}/docker/entrypoint.dev.sh"; do
  ep_name=$(basename "$ep")
  check_cmd "grep -q 'VANBLOG_THEMES_DIR=\"\${VANBLOG_THEMES_DIR}\"' '$ep'" "${ep_name} passes VANBLOG_THEMES_DIR to theme host"
  check_cmd "grep -q 'VANBLOG_ADMIN_DIST_DIR=\"\${VANBLOG_ADMIN_DIST_DIR}\"' '$ep'" "${ep_name} passes VANBLOG_ADMIN_DIST_DIR to theme host"
  check_cmd "grep -q 'PB_URL=\"\${PB_LOCAL_URL}\"' '$ep'" "${ep_name} passes derived PB_LOCAL_URL to theme host"
done

# ── #12: entrypoint.prod.sh & entrypoint.dev.sh supervisor exits non-zero on child crash ─
echo "CORN-17 #12: entrypoint monitor kills PID 1 non-zero on child crash and preserves USR1 exemption"

run_supervisor_scenario() {
  local entrypoint="$1" scenario="$2"
  local ep_base tmp_sub
  ep_base="$(basename "$entrypoint" .sh)"
  tmp_sub="${WORK}/sup-${scenario}-${ep_base}"
  mkdir -p "$tmp_sub"
  local runner="${tmp_sub}/run.sh"

  cat > "$runner" <<EOF
#!/bin/sh
set -e
. "${ROOT}/docker/entrypoint.common.sh"
RESTARTING_FLAG="${tmp_sub}/restarting"
CHILD_CRASHED_FLAG="${tmp_sub}/crashed"
PB_PID_FILE="${tmp_sub}/pb.pid"
MONITOR_INTERVAL=1
MAIN_PID=\$\$
SHUTTING_DOWN=0
ARTALK_PID=""
rm -f "\$RESTARTING_FLAG" "\$CHILD_CRASHED_FLAG" 2>/dev/null || true
trap cleanup_children EXIT
trap on_signal INT TERM
sleep 30 & CADDY_PID=\$!
sleep 30 & PB_PID=\$!
echo "\$PB_PID" > "\$PB_PID_FILE"
sleep 30 & THEME_HOST_PID=\$!
sleep 30 & PI_PROXY_PID=\$!
echo "\$CADDY_PID" > "${tmp_sub}/caddy.pid"
echo "\$THEME_HOST_PID" > "${tmp_sub}/theme.pid"
EOF

  # Pull each entrypoint's real monitor_children() definition + run wait_for_caddy_loop.
  sed -n '/^monitor_children() {/,/^MONITOR_PID=\$!/p' "$entrypoint" >> "$runner"
  echo "wait_for_caddy_loop" >> "$runner"

  /bin/sh "$runner" >"${tmp_sub}/out.log" 2>&1 &
  local sup_pid=$!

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
      touch "${tmp_sub}/restarting"
      kill -KILL "$pb_pid" 2>/dev/null || true
      sleep 1.5
      if ! kill -0 "$sup_pid" 2>/dev/null; then
        wait "$sup_pid" 2>/dev/null || true
        return 99
      fi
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
      kill -TERM "$sup_pid" 2>/dev/null || true
      ;;
  esac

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

# ── #67 + #104: compose default tag and gated promote-edge job ────────────
echo "CORN-17 #67/#104: docker-compose default tag and CI promote-edge gate"
check_cmd "grep -q 'VANBLOG_IMAGE_TAG:-prod-latest' '${ROOT}/docker-compose.yml'" 'docker-compose.yml defaults to published prod-latest tag'
check_cmd "grep -q '^  promote-edge:' '${ROOT}/.github/workflows/test-build.yml'" 'test-build.yml defines promote-edge job'
check_cmd "grep -q 'needs: \[test, js, docs, lint, docker, e2e, browser, e2e-artalk\]' '${ROOT}/.github/workflows/test-build.yml'" 'promote-edge requires all test/lint/e2e/browser gates'
check_cmd "! grep -q 'matrix.target }}-edge' '${ROOT}/.github/workflows/test-build.yml'" 'docker build job no longer pushes unverified -edge tags'

echo
if [ "$FAIL" -eq 0 ]; then echo "PASS ($PASS)"; else echo "FAIL ($FAIL failed, $PASS passed)"; exit 1; fi
