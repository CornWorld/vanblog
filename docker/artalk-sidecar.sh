#!/bin/sh
# 内置 Artalk sidecar 的启动段。prod / dev 两个 entrypoint 共用:
#
#   . /usr/local/lib/vanblog/artalk-sidecar.sh
#   artalk_start || exit 1
#
# 放在 PocketBase 起来之后调用(要读站点配置)。调用方的 cleanup 和子进程监视里
# 要照看 $ARTALK_PID。此前只有 entrypoint.prod.sh 有这一段,dev-artalk 镜像里
# Artalk 二进制在、却没人启动(2026-12-10 修)。
#
# 两种情况什么都不做:镜像里没有 artalk(prod、dev),或站点没启用内置 Artalk。

# shellcheck disable=SC2034  # 读它的是 source 本脚本的 entrypoint(cleanup / 子进程监视)
ARTALK_PID=""

artalk_start() {
  command -v artalk >/dev/null 2>&1 || return 0

  COMMENTS_PROVIDER=$(wget -q -O - -T 2 "${PB_LOCAL_URL:-http://127.0.0.1:8090}/api/vanblog/runtime/comments" 2>/dev/null || echo '{"provider":"disabled"}')
  case "$COMMENTS_PROVIDER" in
    *'"provider":"artalk"'*)
      echo "[vanblog] starting bundled Artalk (port 23366)..."
      ARTALK_DIR="/data/artalk"
      ARTALK_CONFIG="${ARTALK_DIR}/artalk.yml"
      # Without an explicit work dir Artalk 2.9+ moves to ~/.local/share/artalk
      # whenever the cwd has no ./data, which puts the comment db outside the
      # artalk_data volume. -w pins it; the /setup wizard (Go bootstrap) passes
      # the same flag to `artalk admin`.
      mkdir -p "$ARTALK_DIR/data"
      if [ ! -f "$ARTALK_CONFIG" ]; then
        echo "[vanblog] Artalk config not found, generating default: $ARTALK_CONFIG"
        artalk -w "$ARTALK_DIR" -c "$ARTALK_CONFIG" gen config "$ARTALK_CONFIG"
      fi
      # The theme addresses the Artalk site by site.commentsConfig.site. Artalk
      # creates its default site at startup when it is missing, so hand that
      # name over; Go leaves the field out when it cannot be scraped safely.
      ARTALK_SITE=$(printf '%s\n' "$COMMENTS_PROVIDER" | sed -n 's/.*"site":"\([^"]*\)".*/\1/p')
      (cd "$ARTALK_DIR" && exec env ATK_HOST=127.0.0.1 ATK_PORT=23366 ${ARTALK_SITE:+ATK_SITE_DEFAULT="$ARTALK_SITE"} artalk -w "$ARTALK_DIR" -c "$ARTALK_CONFIG" server) &
      ARTALK_PID=$!
      # "/" answers 302 to the relative "./sidebar/", which BusyBox wget cannot
      # follow; probe the API instead.
      wait_for "http://127.0.0.1:23366/api/v2/conf" "Artalk" 30 || return 1
      ;;
    *) echo "[vanblog] bundled Artalk is installed but disabled" ;;
  esac
  return 0
}
