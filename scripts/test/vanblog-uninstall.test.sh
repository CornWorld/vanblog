#!/usr/bin/env bash
# vanblog.sh 卸载逻辑的单元测试:不碰 docker、不需要 root。
# 直接 source vanblog.sh(验证 BASH_SOURCE 入口守卫),再用桩覆盖 gum/docker/dc。
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="${ROOT}/vanblog.sh"

PASS=0
FAIL=0
ok()  { PASS=$((PASS + 1)); echo "  ✓ $1"; }
bad() { FAIL=$((FAIL + 1)); echo "  ✗ $1"; }
# cond 是 [[ ]] 里的表达式,整段单引号传入,例:check '-e "$BASE/x"' "label"
check() { local cond="$1" label="$2"; if eval "[[ $cond ]]"; then ok "$label"; else bad "$label"; fi; }

# 直接 source 脚本导出函数(不得触发 main/root 检查/mkdir/ensure_gum)
# shellcheck source=../../vanblog.sh
source "$SCRIPT"

# --- 桩: gum 输出记录/吞掉,确认回答由 ANSWER 决定,docker/compose 只记录调用 ---
OK_MSGS=()
ERR_MSGS=()
gum_err() { ERR_MSGS+=("$1"); }
gum_warn() { :; }
gum_info() { :; }
gum_ok() { OK_MSGS+=("$1"); }
gum_ask() { return "$ANSWER"; }
DC_ARGS=()
DC_RC=0
dc() { DC_ARGS+=("$*"); return "$DC_RC"; }
docker() { :; }

# shellcheck disable=SC2034
DEFAULT_IMAGE="ghcr.io/example/vanblog:prod-edge"
# shellcheck disable=SC2034
CN_IMAGE="registry.example/vanblog:prod-edge"

# shellcheck disable=SC2034
ANSWER=0
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

new_install() { # new_install <dir> → 一次安装留下的东西
  local base="$1"
  mkdir -p "$base/data/pb_data" "$base/data/caddy_data"
  echo db > "$base/data/pb_data/data.db"
  printf 'services: {}\n' > "$base/docker-compose.yml"
}

echo "uninstall keeps vanblog-backup-* and non-install files"
# shellcheck disable=SC2034
BASE="${WORK}/keep"; new_install "$BASE"
# shellcheck disable=SC2034
VANBLOG_BASE_PATH="$BASE"
# shellcheck disable=SC2034
VANBLOG_DATA_PATH="${BASE}/data"
echo backup > "$BASE/vanblog-backup-20260101120000.tar.gz"
echo notes > "$BASE/notes.txt"
DC_ARGS=(); DC_RC=0; OK_MSGS=(); ERR_MSGS=()
uninstall_vanblog ""; rc=$?
check "$rc -eq 0" 'uninstall exits 0'
check '! -e "$BASE/data"' 'data dir removed'
check '! -e "$BASE/docker-compose.yml"' 'docker-compose.yml removed'
check '-e "$BASE/vanblog-backup-20260101120000.tar.gz"' 'backup kept'
check '-e "$BASE/notes.txt"' 'user file kept'
check '-d "$BASE"' 'install dir kept when not empty'
check '"${DC_ARGS[*]}" == "down -v"' 'compose down -v called once'

echo "uninstall removes the maintenance override"
# shellcheck disable=SC2034
BASE="${WORK}/maint"; new_install "$BASE"; VANBLOG_BASE_PATH="$BASE"; VANBLOG_DATA_PATH="${BASE}/data"
echo 'services: {}' > "$BASE/docker-compose.maintenance.yml"
DC_ARGS=(); DC_RC=0
uninstall_vanblog ""
check '! -e "$BASE/docker-compose.maintenance.yml"' 'docker-compose.maintenance.yml removed'
check '! -e "$BASE"' 'empty install dir removed'

echo "declining the prompt deletes nothing"
# shellcheck disable=SC2034
BASE="${WORK}/decline"; new_install "$BASE"; VANBLOG_BASE_PATH="$BASE"; VANBLOG_DATA_PATH="${BASE}/data"
# shellcheck disable=SC2034
ANSWER=1 DC_ARGS=() DC_RC=0; uninstall_vanblog ""
check '-e "$BASE/data/pb_data/data.db"' 'data intact'
check '"${#DC_ARGS[@]}" == 0' 'compose not touched'

echo "CORN-17 #24: compose down failure aborts uninstall without deleting data"
# shellcheck disable=SC2034
BASE="${WORK}/dc-fail"; new_install "$BASE"; VANBLOG_BASE_PATH="$BASE"; VANBLOG_DATA_PATH="${BASE}/data"
# shellcheck disable=SC2034
ANSWER=0 DC_ARGS=() DC_RC=1 OK_MSGS=() ERR_MSGS=()
uninstall_vanblog ""; rc=$?
check "$rc -ne 0" 'compose down failure returns non-zero'
check '-e "$BASE/data/pb_data/data.db"' 'data preserved when dc down fails'
check '-e "$BASE/docker-compose.yml"' 'docker-compose.yml preserved when dc down fails'
check '"${#OK_MSGS[@]}" -eq 0' 'never prints uninstall success on dc failure'

echo "CORN-17 #24: invalid data path fails uninstall instead of reporting success"
# shellcheck disable=SC2034
BASE="${WORK}/guard"; new_install "$BASE"
# shellcheck disable=SC2034
VANBLOG_BASE_PATH="$BASE"
for bad_path in "/" "$BASE" ""; do
  # shellcheck disable=SC2034
  VANBLOG_DATA_PATH="$bad_path"
  remove_install_files >/dev/null 2>&1; rc=$?
  check "$rc -eq 1" "refused: data path '${bad_path}'"
done
# shellcheck disable=SC2034
VANBLOG_DATA_PATH="$BASE" ANSWER=0 DC_RC=0 OK_MSGS=()
uninstall_vanblog ""; rc=$?
check "$rc -ne 0" 'uninstall returns non-zero when remove_install_files refuses'
check '"${#OK_MSGS[@]}" -eq 0' 'uninstall does not report success when cleanup refused'
check '-e "$BASE/data/pb_data/data.db"' 'nothing deleted while refusing'

echo
if [ "$FAIL" -eq 0 ]; then echo "PASS ($PASS)"; else echo "FAIL ($FAIL failed, $PASS passed)"; exit 1; fi
