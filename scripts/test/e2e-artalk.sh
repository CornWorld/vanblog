#!/bin/bash
# ═══════════════════════════════════════════════════════════════
# e2e-artalk.sh — 内置 Artalk(prod-artalk 镜像)从 /setup 到评论数出来的整条链路
#
# 自己起一个一次性容器,走真实的首次安装:setup/complete 里启用 Artalk →
# 重启容器 → Artalk 起来 → 用向导建的 Artalk 管理员发一条评论 → 计数接口出数。
# 守的都是踩过的坑:
#   - 容器带着 Artalk 起不来(就绪探测跟不了 Artalk 的相对 302,30s 后 exit 1)
#   - 评论库落在 /home/vanblog 而不是 /data/artalk 卷
#   - 向导生成的配置路径和 entrypoint 用的不是同一个
#   - Artalk 里没有主题点名的那个站点(Site not found),评论发不出
#   - 主题请求的计数接口在 Artalk v2.10 里不存在(404)
#
# 用法: bash scripts/test/e2e-artalk.sh <prod-artalk 镜像> [宿主端口]
#   例: bash scripts/test/e2e-artalk.sh vanblog:prod-artalk 18082
# 环境变量:
#   E2E_ARTALK_KEEP=1  跑完不删容器(排查用)
# 依赖: docker、curl、jq
# ═══════════════════════════════════════════════════════════════
set -uo pipefail

IMAGE="${1:?用法: e2e-artalk.sh <prod-artalk 镜像> [宿主端口]}"
PORT="${2:-18082}"
NAME="${E2E_ARTALK_CONTAINER:-vb-e2e-artalk}"
BASE="http://localhost:${PORT}"
ARTALK_SITE="VanBlog"

PASS=0; FAIL=0
ok()  { PASS=$((PASS + 1)); echo "  ✓ $1"; }
bad() { FAIL=$((FAIL + 1)); echo "  ✗ $1"; }
# cond 是一条靠退出码说话的命令,整段单引号传入,例:check '[ -n "$X" ]' "label"。
# 变量只在 eval 里展开这一次——响应体里有引号和 HTML,不能先拼进条件串。
# 判断「包含某段文本」用 contains(固定字符串,不是通配)。
check() { local cond="$1" label="$2"; if eval "$cond"; then ok "$label"; else bad "$label"; fi; }
contains() { case "$1" in *"$2"*) return 0 ;; *) return 1 ;; esac; }
code_of() { curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$@"; }
in_container() { docker exec "$NAME" sh -c "$1" 2>/dev/null; }

cleanup() {
  if [ "${E2E_ARTALK_KEEP:-0}" != "1" ]; then
    docker rm -f "$NAME" >/dev/null 2>&1
  else
    echo "(E2E_ARTALK_KEEP=1,容器 $NAME 保留)"
  fi
}
trap cleanup EXIT

# ── 0. 起一次性容器 ──
# HTTP_ONLY:对外只有一个 :80 的 Caddy server,带 /comments/* 路由。
# 默认形态下映射出来的 :8080 是本地管理端口(srv_mgmt),那条路由只在 :443 上。
docker rm -f "$NAME" >/dev/null 2>&1
docker run -d --name "$NAME" -e VANBLOG_HTTP_ONLY=1 -p "${PORT}:80" "$IMAGE" >/dev/null || { echo "起容器失败"; exit 2; }
for _ in $(seq 1 60); do curl -sf -o /dev/null --max-time 3 "$BASE/api/vanblog/setup/status" && break; sleep 1; done
STATUS=$(curl -s --max-time 5 "$BASE/api/vanblog/setup/status")
check 'contains "$STATUS" "\"artalk\":true"' "0 镜像里有 Artalk($STATUS)"

# ── 1. /setup 里启用 Artalk(凭据随机,不落盘不打印) ──
PW="Vb1$(openssl rand -hex 10)"
APW="At2$(openssl rand -hex 10)"
SETUP=$(jq -n --arg pw "$PW" --arg apw "$APW" --arg site "$ARTALK_SITE" \
  '{username:"e2e", email:"e2e@vanblog.local", password:$pw, passwordConfirm:$pw,
    comments:{provider:"artalk", artalkSite:$site, artalkEmail:"artalk@vanblog.local",
              artalkPassword:$apw, artalkPasswordConfirm:$apw}}')
R=$(curl -s --max-time 30 -X POST "$BASE/api/vanblog/setup/complete" -H 'Content-Type: application/json' -d "$SETUP")
check 'contains "$R" "\"ok\":true"' "1 setup/complete 启用 Artalk 成功($R)"

# ── 2. 磁盘布局:配置在 entrypoint 用的路径上,库在卷里 ──
check '[ "$(in_container "ls /data/artalk/artalk.yml")" = /data/artalk/artalk.yml ]' "2 配置在 /data/artalk/artalk.yml(entrypoint 启动用的就是它)"
check '[ "$(in_container "ls -d /data/artalk/artalk 2>/dev/null | wc -l")" = 0 ]' "2b 没有多出来的 /data/artalk/artalk/ 目录(向导此前写在这里)"
check '[ "$(in_container "ls /data/artalk/data/artalk.db")" = /data/artalk/data/artalk.db ]' "2c 评论库在 /data/artalk/data/artalk.db(artalk_data 卷里)"
check '[ "$(in_container "find /home/vanblog/.local/share/artalk -type f 2>/dev/null | wc -l")" = 0 ]' "2d /home/vanblog 下没有 Artalk 数据(库此前落在那里)"

# ── 3. 重启容器:entrypoint 这时才会启动 Artalk,并挂 /comments 路由 ──
docker restart "$NAME" >/dev/null
for _ in $(seq 1 60); do curl -sf -o /dev/null --max-time 3 "$BASE/api/vanblog/setup/status" && break; sleep 1; done
# 就绪探测的窗口是 30s:过了它还活着才算真的起来了
sleep 35
# shellcheck disable=SC2034
RUNNING=$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null)
check '[ "$RUNNING" = true ]' "3 重启 35s 后容器仍在运行(就绪探测通过,没有 exit 1)"
# 下面这些变量是经 check 的 eval 间接读的,shellcheck 看不见使用点。
# shellcheck disable=SC2034
LOGS=$(docker logs "$NAME" 2>&1 | grep -E 'Artalk' | tail -6)
check 'contains "$LOGS" "Artalk is ready"' "3b 日志:Artalk is ready"
check '! contains "$LOGS" "did not become ready"' "3c 日志:没有就绪失败"
check '! contains "$LOGS" "generating default"' "3d 日志:没有再生成一份配置"
# shellcheck disable=SC2034
CONF_CODE=$(code_of "$BASE/comments/api/v2/conf")
check '[ "$CONF_CODE" = 200 ]' "3e Caddy 把 /comments/* 反代到 Artalk(HTTP $CONF_CODE)"

# ── 4. 向导建的 Artalk 管理员能登录;主题点名的站点存在 ──
LOGIN=$(curl -s --max-time 10 -X POST "$BASE/comments/api/v2/auth/email/login" -H 'Content-Type: application/json' \
  -d "$(jq -n --arg p "$APW" '{email:"artalk@vanblog.local", password:$p}')")
check 'contains "$LOGIN" "\"is_admin\":true"' "4 向导建的 Artalk 管理员能登录,且是管理员"
# shellcheck disable=SC2034
SITE_CODE=$(code_of -G "$BASE/comments/api/v2/comments" --data-urlencode "site_name=$ARTALK_SITE" --data-urlencode 'page_key=/x')
check '[ "$SITE_CODE" = 200 ]' "4b Artalk 里有站点「$ARTALK_SITE」(主题点名的那个;此前 404 Site not found,HTTP $SITE_CODE)"

# ── 5. 发一条评论,计数接口出数 ──
TOKEN=$(curl -s --max-time 10 -X POST "$BASE/api/collections/_superusers/auth-with-password" -H 'Content-Type: application/json' \
  -d "$(jq -n --arg p "$PW" '{identity:"e2e@vanblog.local", password:$p}')" | jq -r '.token // ""')
check '[ -n "$TOKEN" ]' "5a VanBlog 管理员登录 PocketBase"
POST_ID=$(curl -s --max-time 10 -X POST "$BASE/api/collections/posts/records" -H "Authorization: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"title":"Artalk e2e","content":"正文","status":"published","private":false,"pathname":"/artalk-e2e","deleted":false}' | jq -r '.id // ""')
check '[ -n "$POST_ID" ]' "5b 建一篇公开文章(id=$POST_ID)"

# 主题用的 page_key:从首页文章卡的 data-path 原样取(不在这里猜 id 的形态)
HOME_HTML=$(curl -s --max-time 30 "$BASE/")
SPAN=$(printf '%s' "$HOME_HTML" | grep -o 'waline-comment-count" data-path="[^"]*">[^<]*<' | head -1)
PAGE_KEY=$(printf '%s' "$SPAN" | sed -n 's/.*data-path="\([^"]*\)".*/\1/p')
# shellcheck disable=SC2034
SPAN_TEXT=$(printf '%s' "$SPAN" | sed -n 's/.*>\([^<]*\)<$/\1/p')
check '[ -n "$PAGE_KEY" ]' "5c 首页文章卡带评论计数节点(data-path=$PAGE_KEY)"
check '[ "$SPAN_TEXT" = "..." ]' "5d 配了评论服务时,计数的初始内容是占位「...」,不是假 0"

ATOKEN=$(printf '%s' "$LOGIN" | jq -r '.token // ""')
if [ -n "$ATOKEN" ] && [ -n "$PAGE_KEY" ]; then
  # shellcheck disable=SC2034
  C=$(curl -s --max-time 10 -o /dev/null -w '%{http_code}' -X POST "$BASE/comments/api/v2/comments" \
    -H "Authorization: Bearer $ATOKEN" -H 'Content-Type: application/json' \
    -d "$(jq -n --arg k "$PAGE_KEY" --arg s "$ARTALK_SITE" \
      '{name:"VanBlog", email:"artalk@vanblog.local", page_key:$k, page_title:"Artalk e2e", site_name:$s, content:"第一条"}')")
  check '[ "$C" = 200 ] || [ "$C" = 201 ]' "5e 评论发得出去(HTTP $C)"
else
  bad "5e 评论发得出去(缺 Artalk token 或 page_key,跳过)"
fi
STATS=$(curl -s --max-time 10 -G "$BASE/comments/api/v2/stats/page_comment" \
  --data-urlencode "site_name=$ARTALK_SITE" --data-urlencode "page_keys=$PAGE_KEY")
# shellcheck disable=SC2034
STAT=$(printf '%s' "$STATS" | jq -r --arg k "$PAGE_KEY" '.data[$k] // "missing"' 2>/dev/null)
check '[ "$STAT" = 1 ]' "5f 计数接口 stats/page_comment 对这一页返回 1(响应:$STATS)"
# shellcheck disable=SC2034
OLD_STATS_CODE=$(code_of "$BASE/comments/api/v2/stats?site=x&path=y")
check '[ "$OLD_STATS_CODE" = 404 ]' "5g 旧的 /api/v2/stats 仍是 404(主题不再请求它,HTTP $OLD_STATS_CODE)"

echo "════ 内置 Artalk 链路: PASS=$PASS FAIL=$FAIL ════"
[ "$FAIL" -eq 0 ]
