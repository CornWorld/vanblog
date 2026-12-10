#!/usr/bin/env bash
# vanblog.sh 卸载逻辑的单元测试:不碰 docker、不需要 root。
# 被测函数用 sed 从脚本里抽出来执行——脚本底部是入口(root 检查、mkdir、装 gum),
# 直接 source 会跑起来。
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="${ROOT}/vanblog.sh"

PASS=0
FAIL=0
ok()  { PASS=$((PASS + 1)); echo "  ✓ $1"; }
bad() { FAIL=$((FAIL + 1)); echo "  ✗ $1"; }
# cond 是 [[ ]] 里的表达式,整段单引号传入,例:check '-e "$BASE/x"' "label"
check() { local cond="$1" label="$2"; if eval "[[ $cond ]]"; then ok "$label"; else bad "$label"; fi; }

# --- 桩: gum 输出吞掉,确认回答由 ANSWER 决定,docker/compose 只记录调用 ---
gum_err() { :; }
gum_warn() { :; }
gum_info() { :; }
gum_ok() { :; }
gum_ask() { return "$ANSWER"; }
DC_ARGS=()
dc() { DC_ARGS+=("$*"); }
docker() { :; }

extract() { sed -n "/^${1}() {$/,/^}$/p" "$SCRIPT"; }
# 下面这些变量经 eval 进来的函数在用,shellcheck 看不到使用点。
# shellcheck disable=SC2034
VANBLOG_BASE_PATH="/var/vanblog"
# shellcheck disable=SC2034
VANBLOG_DATA_PATH="${VANBLOG_BASE_PATH}/data"
for fn in list_backups remove_install_files uninstall_vanblog; do
  # shellcheck disable=SC1090
  eval "$(extract "$fn")"
done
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
DC_ARGS=(); uninstall_vanblog ""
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
uninstall_vanblog ""
check '! -e "$BASE/docker-compose.maintenance.yml"' 'docker-compose.maintenance.yml removed'
check '! -e "$BASE"' 'empty install dir removed'

echo "declining the prompt deletes nothing"
# shellcheck disable=SC2034
BASE="${WORK}/decline"; new_install "$BASE"; VANBLOG_BASE_PATH="$BASE"; VANBLOG_DATA_PATH="${BASE}/data"
# shellcheck disable=SC2034
ANSWER=1 DC_ARGS=(); uninstall_vanblog ""
check '-e "$BASE/data/pb_data/data.db"' 'data intact'
check '"${#DC_ARGS[@]}" == 0' 'compose not touched'

echo "an invalid data dir is refused"
# shellcheck disable=SC2034
BASE="${WORK}/guard"; new_install "$BASE"; VANBLOG_BASE_PATH="$BASE"
for bad_path in "/" "$BASE" ""; do
  # shellcheck disable=SC2034
  VANBLOG_DATA_PATH="$bad_path"
  remove_install_files >/dev/null 2>&1; rc=$?
  check "$rc -eq 1" "refused: data path '${bad_path}'"
done
check '-e "$BASE/data/pb_data/data.db"' 'nothing deleted while refusing'

echo
if [ "$FAIL" -eq 0 ]; then echo "PASS ($PASS)"; else echo "FAIL ($FAIL failed, $PASS passed)"; exit 1; fi
