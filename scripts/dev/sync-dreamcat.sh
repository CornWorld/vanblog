#!/usr/bin/env bash
# sync-dreamcat.sh — 把独立主题仓 CornWorld/vanblog-theme-dreamcat 同步到
# 本仓 themes/dreamcat/(被 .gitignore 排除的本地开发副本),并独立安装依赖。
#
# 为什么不进 workspace:pnpm-workspace.yaml 显式枚举 themes/base、themes/vanblog。
# 若用 glob themes/*,根目录 pnpm install 会把这个被忽略副本扫进根
# pnpm-lock.yaml(importer themes/dreamcat 含 file:themes/dreamcat/mdui-lite),
# 干净 checkout 上 --frozen-lockfile 必然不一致。
#
# 同步后副本的 @vanblog/sdk 改为 link:../../sdk(规范源里是 workspace:*,
# 只在拷进本树时可解析;link: 而非 file: 是直连软链,本树 SDK 改动实时生效),
# 再用 --ignore-workspace 独立安装,生成副本自有 pnpm-lock.yaml
# (整目录被忽略,不进本仓)。改主题请改独立仓后重跑本脚本,不要直接改副本——
# 副本改动会被下一次同步覆盖。副本自身依赖变更才需重跑本脚本装依赖。
#
# 用法:
#   scripts/dev/sync-dreamcat.sh [--no-install]
# 环境变量:
#   DREAMCAT_REPO  独立仓路径,默认 <vanblog 同级>/vanblog-theme-dreamcat
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SRC="${DREAMCAT_REPO:-$ROOT/../vanblog-theme-dreamcat}"
DST="$ROOT/themes/dreamcat"
INSTALL=1
for arg in "$@"; do
  case "$arg" in
    --no-install) INSTALL=0 ;;
    *) echo "unknown arg: $arg" >&2; exit 2 ;;
  esac
done

[ -d "$SRC/.git" ] || { echo "sync-dreamcat: $SRC 不是独立主题仓(设 DREAMCAT_REPO)" >&2; exit 1; }
if [ -n "$(git -C "$SRC" status --porcelain)" ]; then
  echo "sync-dreamcat: 警告:独立仓有未提交改动,照样同步" >&2
fi

mkdir -p "$DST"
rsync -a --delete \
  --exclude node_modules --exclude dist --exclude .astro --exclude .git \
  --exclude pnpm-lock.yaml --exclude pnpm-lock.local.yaml \
  "$SRC/" "$DST/"

# 副本限定:workspace:* 在独立安装下不可解析,改直连本树 sdk。
node -e '
const fs = require("fs");
const p = process.argv[1];
const pkg = JSON.parse(fs.readFileSync(p, "utf8"));
pkg.dependencies["@vanblog/sdk"] = "link:../../sdk";
fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + "\n");
' "$DST/package.json"

if [ "$INSTALL" = 1 ]; then
  rm -f "$DST/pnpm-lock.local.yaml"
  (cd "$DST" && pnpm install --ignore-workspace --no-frozen-lockfile)
fi

echo "sync-dreamcat: $SRC → $DST 完成"
echo "开发: cd themes/dreamcat && pnpm --ignore-workspace run dev"
