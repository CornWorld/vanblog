#!/bin/bash
# shellcheck disable=SC2034  # 下面那些 *_PAGE/_HTML/REV... 变量都是在 check "… \$VAR …" 里被 eval 间接读取的,shellcheck 看不见
# ═══════════════════════════════════════════════════════════════
# e2e-journey.sh — 容器全栈人类旅程验证(解锁流/feed 别名/可见性/theme 切换)
#
# 前提: scripts/dev/dev-verify.sh 已起容器(或等价全栈在 BASE 可达)。
# 覆盖: caddy ReservedPaths 反代、锁定文 teaser 卡(不泄漏正文)、
#       私密文列表/首页缺席、private 详情匿名 404、UnLockCard
#       服务端渲染、写钩子缓存失效实时性、theme 切换全链路
#       (site.activeTheme → theme-host poll → 根路径渲染切换 + 前缀路由)。
# 浏览器面(解锁点击流)用 xd://browser 或手工走查,本脚本为 HTTP 断言面。
#
# 用法: bash scripts/test/e2e-journey.sh [BASE]
#   BASE 默认 http://localhost:8080
# 环境变量:
#   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD — 已初始化实例的管理员账号;
#   未初始化实例自动走 setup/complete 创建(密码随机,存 /tmp 凭据文件)。
# ═══════════════════════════════════════════════════════════════
set -uo pipefail
BASE="${1:-http://localhost:8080}"
E2E_ADMIN_EMAIL="${E2E_ADMIN_EMAIL:-e2e@vanblog.local}"
# Concurrent instances (separate containers/ports) share /tmp: tag credential
# and assertion artifacts with E2E_INSTANCE (dev-verify exports the container
# name) so runs cannot stomp each other's files.
E2E_INSTANCE="${E2E_INSTANCE:-}"
E2E_TAG="${E2E_INSTANCE:+-${E2E_INSTANCE}}"
PW_FILE="/tmp/vanblog-e2e-admin-${E2E_ADMIN_EMAIL}${E2E_TAG}.env"
ART_PNG="/tmp/vb-e2e${E2E_TAG}.png"
ART_DL="/tmp/vb-e2e-dl${E2E_TAG}.png"
ART_PATCH="/tmp/vb-e2e-patch${E2E_TAG}.json"
ART_CSS="/tmp/vb-e2e-palette${E2E_TAG}.css"
export E2E_ADMIN_PASSWORD PW_FILE
PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); echo "  ✓ $1"; }
bad()  { FAIL=$((FAIL+1)); echo "  ✗ $1"; }
check(){ local cond="$1" label="$2"; if eval "$cond"; then ok "$label"; else bad "$label"; fi; }

# ── 0. setup(未初始化走 setup/complete;已初始化取 env 密码或凭据文件) ──
STATUS=$(curl -s "$BASE/api/vanblog/setup/status")
if echo "$STATUS" | jq -e '.bootstrap == true' >/dev/null; then
  PASSWD="$(openssl rand -hex 16)"
  printf '%s' "$PASSWD" > "$PW_FILE"
  R=$(curl -s -X POST "$BASE/api/vanblog/setup/complete" -H 'Content-Type: application/json' \
    -d "{\"username\":\"e2e-admin\",\"email\":\"$E2E_ADMIN_EMAIL\",\"password\":\"$PASSWD\",\"passwordConfirm\":\"$PASSWD\"}")
  echo "$R" | jq -e '.ok == true' >/dev/null && echo "setup 完成" || { echo "setup 失败: $R"; exit 2; }
elif [ -n "${E2E_ADMIN_PASSWORD:-}" ]; then
  PASSWD="$E2E_ADMIN_PASSWORD"
elif [ -f "$PW_FILE" ]; then
  PASSWD="$(cat "$PW_FILE")"
else
  echo "实例已初始化但缺密码(设 E2E_ADMIN_PASSWORD 或提供 $PW_FILE)"; exit 2
fi

# delete_post <id>:先删子记录(revisions.target 是必需关系,先删文会被
# pb 关系约束 400 拒绝),再删文章本体。供预清理与最终清理共用。
delete_post() {
  local pid="$1" rid
  [ -n "$pid" ] && [ "$pid" != "null" ] || return 0
  for rid in $(curl -s -G "$BASE/api/collections/revisions/records" \
      --data-urlencode "filter=(target='$pid')" --data-urlencode 'perPage=50' \
      -H "Authorization: $TOKEN" | jq -r '.items[].id'); do
    [ -n "$rid" ] && curl -s -X DELETE "$BASE/api/collections/revisions/records/$rid" \
      -H "Authorization: $TOKEN" >/dev/null
  done
  curl -s -X DELETE "$BASE/api/collections/posts/records/$pid" -H "Authorization: $TOKEN" >/dev/null
}

# ── 1. 登录 + 种子(可重复执行:先清理上一轮,含历史残留) ──
TOKEN=$(curl -s -X POST "$BASE/api/collections/_superusers/auth-with-password" \
  -H 'Content-Type: application/json' -d "{\"identity\":\"$E2E_ADMIN_EMAIL\",\"password\":\"$PASSWD\"}" | jq -r '.token')
if [ -z "$TOKEN" ] || [ "$TOKEN" = "null" ]; then
  echo "登录失败(identity=$E2E_ADMIN_EMAIL)。若 \$PW_FILE 是旧实例遗留凭据,删除后重试,或改设 E2E_ADMIN_PASSWORD。"
  exit 2
fi
OLD=$(curl -s "$BASE/api/collections/posts/records?filter=(pathname~'/e2e-')&perPage=50" -H "Authorization: $TOKEN" | jq -r '.items[].id')
for id in $OLD; do delete_post "$id"; done
for cid in $(curl -s "$BASE/api/collections/categories/records?filter=(name='E2E-BASE-CAT')" -H "Authorization: $TOKEN" | jq -r '.items[].id'); do
  curl -s -X DELETE "$BASE/api/collections/categories/records/$cid" -H "Authorization: $TOKEN" >/dev/null
done
for tid in $(curl -s "$BASE/api/collections/tags/records?filter=(name='E2E-BASE-TAG')" -H "Authorization: $TOKEN" | jq -r '.items[].id'); do
  curl -s -X DELETE "$BASE/api/collections/tags/records/$tid" -H "Authorization: $TOKEN" >/dev/null
done

E2E_CAT_ID=$(curl -s -X POST "$BASE/api/collections/categories/records" \
  -H "Authorization: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"E2E-BASE-CAT","type":"category"}' | jq -r '.id // "null"')
E2E_BASE_TAG_ID=$(curl -s -X POST "$BASE/api/collections/tags/records" \
  -H "Authorization: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"E2E-BASE-TAG"}' | jq -r '.id // "null"')

seed() { curl -s -X POST "$BASE/api/collections/posts/records" \
  -H "Authorization: $TOKEN" -H 'Content-Type: application/json' -d "$1"; }
NORMAL_ID=$(seed "{\"title\":\"E2E-NORMAL-MARKER 普通文\",\"content\":\"普通正文\",\"status\":\"published\",\"private\":false,\"pathname\":\"/e2e-normal\",\"deleted\":false,\"category\":\"$E2E_CAT_ID\",\"tags\":[\"$E2E_BASE_TAG_ID\"]}" | jq -r '.id')
LOCKED_ID=$(seed '{"title":"E2E-LOCKED-MARKER 锁定文","content":"SECRET-E2E-LOCKED 锁定正文","status":"published","private":false,"password":"E2ELOCKPW1","pathname":"/e2e-locked","deleted":false}' | jq -r '.id')
PRIVATE_ID=$(seed '{"title":"E2E-PRIVATE-MARKER 私密文","content":"SECRET-E2E-PRIVATE","status":"published","private":true,"pathname":"/e2e-private","deleted":false}' | jq -r '.id')
for id in "$NORMAL_ID" "$LOCKED_ID" "$PRIVATE_ID" "$E2E_CAT_ID" "$E2E_BASE_TAG_ID"; do
  [ -n "$id" ] && [ "$id" != "null" ] || { echo "seed failed"; exit 2; }
done
echo "seeded: normal=$NORMAL_ID locked=$LOCKED_ID private=$PRIVATE_ID cat=$E2E_CAT_ID tag=$E2E_BASE_TAG_ID"

MEDIA_ID="null"
FRESH_ID="null"
SWITCH_ID="null"
E2E_TAG_ID="null"
E2E_TAG_USER="null"
INIT_ACTIVE_THEME=$(curl -s "$BASE/__theme_host_health" 2>/dev/null | jq -r '.activeTheme // ""')
cleanup() {
  # 主题切换段(T10-T12)若在中途被打断,站点 record 会停留在非基线主题,
  # 后续每轮断言连环假红——cleanup 一律还原进入时的主题。
  if [ -n "$INIT_ACTIVE_THEME" ] && [ "$(curl -s "$BASE/__theme_host_health" 2>/dev/null | jq -r '.activeTheme // ""')" != "$INIT_ACTIVE_THEME" ]; then
    local sid
    sid=$(curl -s "$BASE/api/collections/site/records?perPage=1" | jq -r '.items[0].id')
    [ -n "$sid" ] && [ "$sid" != "null" ] && \
      curl -s -X PATCH "$BASE/api/collections/site/records/$sid" \
        -H "Authorization: $(curl -s -X POST "$BASE/api/collections/_superusers/auth-with-password" -H 'Content-Type: application/json' -d "{\"identity\":\"$E2E_ADMIN_EMAIL\",\"password\":\"$PASSWD\"}" | jq -r '.token')" \
        -H 'Content-Type: application/json' -d "{\"activeTheme\":\"$INIT_ACTIVE_THEME\"}" >/dev/null
  fi
  for id in "$NORMAL_ID" "$LOCKED_ID" "$PRIVATE_ID" "$FRESH_ID" "$SWITCH_ID"; do
    delete_post "$id"
  done
  if [ -n "${E2E_CAT_ID:-}" ] && [ "$E2E_CAT_ID" != "null" ]; then
    curl -s -X DELETE "$BASE/api/collections/categories/records/$E2E_CAT_ID" -H "Authorization: $TOKEN" >/dev/null
  fi
  if [ -n "${E2E_BASE_TAG_ID:-}" ] && [ "$E2E_BASE_TAG_ID" != "null" ]; then
    curl -s -X DELETE "$BASE/api/collections/tags/records/$E2E_BASE_TAG_ID" -H "Authorization: $TOKEN" >/dev/null
  fi
  if [ -n "$MEDIA_ID" ] && [ "$MEDIA_ID" != "null" ]; then
    curl -s -X DELETE "$BASE/api/collections/media/records/$MEDIA_ID" -H "Authorization: $TOKEN" >/dev/null
  fi
  # R 断言副作用清理:专用 users admin + 其所建 tag
  if [ "$E2E_TAG_ID" != "null" ]; then
    curl -s -X DELETE "$BASE/api/collections/tags/records/$E2E_TAG_ID" -H "Authorization: $USERTOKEN" >/dev/null
  fi
  if [ "$E2E_TAG_USER" != "null" ]; then
    curl -s -X DELETE "$BASE/api/collections/users/records/$E2E_TAG_USER" -H "Authorization: $TOKEN" >/dev/null
  fi
}

if [ "${E2E_KEEP_SEED:-0}" = "1" ]; then
  # 浏览器套件以本脚本做种子时保留数据,由其结尾再跑一次本脚本完成清理
  echo "种子保留(E2E_KEEP_SEED=1),清理交由后续流程"
else
  trap cleanup EXIT
fi

# ── 2. caddy 路由面 ──
echo "== caddy 路由 =="
check "[ \"\$(curl -s -o /dev/null -w '%{http_code}' \"$BASE/feed.xml\")\" = 200 ]" "C1 caddy /feed.xml → pb → 200"
check "[ \"\$(curl -s -o /dev/null -w '%{http_code}' \"$BASE/atom.xml\")\" = 200 ]" "C1 caddy /atom.xml → 200"
check "[ \"\$(curl -s -o /dev/null -w '%{http_code}' \"$BASE/sitemap.xml\")\" = 200 ]" "C1 caddy /sitemap.xml → 200"
check "curl -s \"$BASE/feed.xml\" | grep -q 'E2E-NORMAL-MARKER' && ! curl -s \"$BASE/feed.xml\" | grep -qE 'LOCKED|PRIVATE'" "C2 feed 含正常文,排除锁定/私密"

# ── 3. 主题 SSR 面(theme-host 根路径挂载) ──
echo "== 主题 SSR =="
sleep 2
HOME_HTML=$(curl -s "$BASE/")
check "echo \"\$HOME_HTML\" | grep -q 'E2E-NORMAL-MARKER'" "T1 首页含正常文卡"
check "echo \"\$HOME_HTML\" | grep -q 'E2E-LOCKED-MARKER'" "T2 首页含锁定文 teaser 卡"
check "echo \"\$HOME_HTML\" | grep -q '该文章已加密'" "T2 锁定卡加密提示渲染"
check "! echo \"\$HOME_HTML\" | grep -q 'SECRET-E2E-LOCKED'" "T2 锁定卡不泄漏正文"
check "! echo \"\$HOME_HTML\" | grep -q 'E2E-PRIVATE-MARKER'" "T3 私密文首页缺席"
PRIV_STATUS=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/post/e2e-private")
PRIV_PAGE=$(curl -s "$BASE/post/e2e-private")
check "[ \"$PRIV_STATUS\" = 404 ] && echo \"\$PRIV_PAGE\" | grep -q '文章不存在'" "T4 私密文详情匿名访问 → 404 页(不存在/无权限对匿名不可区分,统一 404;2026-10-05 起,不再弹 /admin/)"
LOCKED_PAGE=$(curl -s "$BASE/post/e2e-locked")
check "echo \"\$LOCKED_PAGE\" | grep -q '请输入密码'" "T5 锁定文详情渲染 UnLockCard(上游文案)"
check "! echo \"\$LOCKED_PAGE\" | grep -q 'SECRET-E2E-LOCKED'" "T5 详情不泄漏正文"
NORMAL_PAGE=$(curl -s "$BASE/post/e2e-normal")
check "echo \"\$NORMAL_PAGE\" | grep -q '普通正文'" "T6 正常文详情渲染全文"

# ── 4. 写后实时性(钩子链修复的行为): 新建文必须及时出现在首页 ──
echo "== 写后实时性 =="
FRESH_ID=$(seed '{"title":"E2E-FRESH-MARKER 实时性探针","content":"fresh body","status":"published","pathname":"/e2e-fresh","deleted":false}' | jq -r '.id')
FRESH=0
for i in $(seq 1 10); do
  sleep 1
  if grep -q 'E2E-FRESH-MARKER' < <(curl -s "$BASE/"); then FRESH=1; break; fi
done
check "[ \"\$FRESH\" = 1 ]" "T7 新建文 ${i}s 内出现在首页(写钩子失效生效)"

# ── 5. theme 切换全链路(site.activeTheme → theme-host poll → 根路径渲染) ──
echo "== theme 切换 =="
HEALTH=$(curl -s "$BASE/__theme_host_health")
check "echo \"\$HEALTH\" | jq -e '.ok == true and (.activeTheme | length > 0)' >/dev/null" "T8 theme-host 健康端点暴露 activeTheme"
ACTIVE=$(echo "$HEALTH" | jq -r '.activeTheme')
if [ "$ACTIVE" = "vanblog" ]; then OTHER="base"; else OTHER="vanblog"; fi
check "[ \"\$(curl -s -o /dev/null -w '%{http_code}' \"$BASE/themes/$ACTIVE/\")\" = 200 ]" "T9 /themes/$ACTIVE/ 前缀路由经 caddy 反代可达(withBase 契约)"
SITE_ID=$(curl -s "$BASE/api/collections/site/records?perPage=1" | jq -r '.items[0].id')
patch_theme() {
  local code
  code=$(curl -s -o /tmp/vb-journey-patch.out -w '%{http_code}' \
    -X PATCH "$BASE/api/collections/site/records/$SITE_ID" \
    -H "Authorization: $TOKEN" -H 'Content-Type: application/json' \
    -d "{\"activeTheme\":\"$1\"}")
  if [ "$code" != "200" ]; then
    echo "  ⚠ PATCH activeTheme=$1 → HTTP $code: $(head -c 200 /tmp/vb-journey-patch.out)"
  fi
  rm -f /tmp/vb-journey-patch.out
}
wait_theme() { # wait_theme <期望主题> <轮数x2s>
  local want="$1" rounds="$2" i
  for i in $(seq 1 "$rounds"); do
    sleep 2
    [ "$(curl -s "$BASE/__theme_host_health" | jq -r '.activeTheme')" = "$want" ] && return 0
  done
  return 1
}
# 切走前让 $ACTIVE 缓存一篇文章的列表和详情——T13 要证明切回后它们不再被端出。
SWITCH_ID=$(seed '{"title":"E2E-SWITCH-MARKER 切换期间改私密","content":"SECRET-E2E-SWITCH","status":"published","private":false,"pathname":"/e2e-switch","deleted":false}' | jq -r '.id // "null"')
curl -s "$BASE/" >/dev/null
# T10a 轮询等待渲染落位(照 T7 形态):SSR 首访、钩子 revalidate 与主题缓存都是异步的,
# 单发断言曾把 browser 必需检查随机打红(48503040576 同代码重跑全过)。
SWITCH_OK=0
for i in $(seq 1 10); do
  sleep 1
  CODE=$(curl -s --max-time 10 -o /tmp/vb-switch-page.out -w '%{http_code}' "$BASE/post/e2e-switch")
  if [ "$CODE" = "200" ] && grep -q 'SECRET-E2E-SWITCH' /tmp/vb-switch-page.out; then SWITCH_OK=1; break; fi
done
rm -f /tmp/vb-switch-page.out
check "[ \"\$SWITCH_OK\" = 1 ]" "T10a 切走前文章公开可读(由 $ACTIVE 渲染并缓存,${i}s 内)"
patch_theme "$OTHER"
check "wait_theme '$OTHER' 15" "T10 site.activeTheme→$OTHER 经 poll 生效(≤30s)"
if [ "$OTHER" = "base" ]; then
  # base 是无样式主题:除了布局页脚，还实测 Pack 页、分类/标签详情页、加密文页，
  # 防止 base 主题作为脚手架模板出现静默退化（CORN-17 #21/#22/#23/#64）。
  check "curl -s \"$BASE/\" | grep -q 'Powered by Vanblog'" "T10 根路径由 base 主题渲染(布局页脚标记)"
  BASE_PACK_CODE=$(curl -s -o /tmp/vb-base-pack.out -w '%{http_code}' "$BASE/p/bookmarks")
  check "[ \"$BASE_PACK_CODE\" = 200 ] && grep -q 'bookmarks-title' /tmp/vb-base-pack.out" "T10b base 主题 /p/bookmarks 渲染 Pack 内容(#21)"
  rm -f /tmp/vb-base-pack.out
  BASE_CAT_HTML=$(curl -s "$BASE/categories/$E2E_CAT_ID")
  check "echo \"\$BASE_CAT_HTML\" | grep -q 'E2E-NORMAL-MARKER'" "T10c base 主题 /categories/<id> 按 ID 过滤文章(#22)"
  BASE_TAG_HTML=$(curl -s "$BASE/tags/$E2E_BASE_TAG_ID")
  check "echo \"\$BASE_TAG_HTML\" | grep -q 'E2E-NORMAL-MARKER'" "T10d base 主题 /tags/<id> 按 ID 过滤文章(#23)"
  BASE_LOCKED_HTML=$(curl -s "$BASE/posts/$LOCKED_ID")
  check "echo \"\$BASE_LOCKED_HTML\" | grep -q '该文章已加密'" "T10e base 主题 /posts/<id> 加密文显示锁定提示(#64)"
else
  check "curl -s \"$BASE/\" | grep -q \"/themes/$OTHER/_astro/\"" "T10 根路径资产前缀切到 $OTHER(withBase 生效)"
fi
# 改私密发生在 $OTHER 下:/api/revalidate 只打到当前主题,$ACTIVE 里缓存的首页
# 和详情页收不到失效。theme host 在主题重新激活前清它的页面缓存(2026-12-09),
# 否则切回后最长 5 分钟内会端出旧页面,连私密文全文一起。
curl -s -o /dev/null -X PATCH "$BASE/api/collections/posts/records/$SWITCH_ID" \
  -H "Authorization: $TOKEN" -H 'Content-Type: application/json' -d '{"private":true}'
patch_theme "no-such-theme"
sleep 12
check "[ \"\$(curl -s \"$BASE/__theme_host_health\" | jq -r '.activeTheme')\" = \"$OTHER\" ]" "T11 切换不存在的主题名:加载失败回退保持原主题"
patch_theme "$ACTIVE"
check "wait_theme '$ACTIVE' 15" "T12 切回 $ACTIVE 恢复基线"
SWITCH_HOME=$(curl -s "$BASE/")
SWITCH_PAGE=$(curl -s "$BASE/post/e2e-switch")
check "! echo \"\$SWITCH_HOME\" | grep -q 'E2E-SWITCH-MARKER'" "T13 切回后首页不端出切走前的缓存(切走期间改私密的文章已消失)"
check "! echo \"\$SWITCH_PAGE\" | grep -q 'SECRET-E2E-SWITCH'" "T13 切回后缓存的详情页不再发出私密文全文"

# ── 6. 媒体 / 编辑器保存管线 / 调色盘 ──
echo "== 媒体与编辑器 =="
# M1 图片上传(pb multipart;media.file 字段)
printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' | base64 -d > "$ART_PNG"
# 每轮注入唯一尾字节:IEND 之后的内容解码器忽略,但改变 MD5——否则 media
# 管理器的内容去重会把本轮上传判为重复并删除新记录,M2 必 404(多轮运行
# 或多实例下的确定性失败)。
printf 'e2e-run-%s' "$(date +%s%N)" >> "$ART_PNG"
BYTES=$(wc -c < "$ART_PNG" | tr -d ' ')
# 裸上传(不带 meta)钉住校验桥修复:零值 JSONRaw 曾被当作字节对象
# 喂给 zod 判 "Invalid input",validation.go recordValues 现归一为字段缺席。
MEDIA=$(curl -s -X POST "$BASE/api/collections/media/records" \
  -H "Authorization: $TOKEN" -F "file=@${ART_PNG};type=image/png")
check "echo \"\$MEDIA\" | jq -e '.id and .file' >/dev/null" "M1 图片上传 → media 记录含 id/file"
MCID=$(echo "$MEDIA" | jq -r '.collectionId'); MFID=$(echo "$MEDIA" | jq -r '.id'); MFILE=$(echo "$MEDIA" | jq -r '.file')
# M2 图片公开访问(经 caddy,字节级往返):状态 200 + content-type + 字节一致
MGET=$(curl -s -o "$ART_DL" -w '%{http_code} %{content_type}' "$BASE/api/files/$MCID/$MFID/$MFILE")
MEDIA_ID=$(echo "$MEDIA" | jq -r '.id')
check "echo \"\$MGET\" | grep -q '^200 image/png\$'" "M2 图片公开访问 → 200 image/png"
check "cmp -s \"$ART_PNG\" \"$ART_DL\"" "M2 字节级往返一致"
MHEAD=$(curl -s -D - -o /dev/null "$BASE/api/files/$MCID/$MFID/$MFILE")
check "echo \"\$MHEAD\" | grep -qi \"^Content-Security-Policy: default-src 'none'; sandbox\"" "M3 文件响应带 CSP sandbox(直开不执行脚本)"
check "echo \"\$MHEAD\" | grep -qi '^X-Content-Type-Options: nosniff'" "M3 文件响应带 nosniff"
# E1 编辑保存管线:PATCH 带 markdown 边界(代码块 + 内联脚本)
CODE_MD='普通正文

```js
console.log("e2e-code-marker");
```

<script>alert(1)</script>'
jq -n --arg c "$CODE_MD" '{content: $c}' > "$ART_PATCH"
EPATCH=$(curl -s -X PATCH "$BASE/api/collections/posts/records/$NORMAL_ID" \
  -H "Authorization: $TOKEN" -H 'Content-Type: application/json' -d @"$ART_PATCH")
check "echo \"\$EPATCH\" | jq -e '.id' >/dev/null" "E1 编辑保存管线:PATCH markdown 200"
sleep 2
EDETAIL=$(curl -s "$BASE/post/e2e-normal")
check "echo \"\$EDETAIL\" | grep -q 'e2e-code-marker'" "E2 代码块 SSR 渲染(remark 管线)"
check "echo \"\$EDETAIL\" | grep -q '<script>alert(1)</script>'" "E2 内联脚本直出(不消毒,作者可信前提,见 guide §6.5)"
# E3 修订快照(revisions 请求钩子链)
REV=$(curl -s -G "$BASE/api/collections/revisions/records" \
  --data-urlencode "filter=(target='$NORMAL_ID')" -H "Authorization: $TOKEN")
check "echo \"\$REV\" | jq -e '.items | length >= 1' >/dev/null" "E3 修订快照落库(revisions 请求钩子链)"
# P1/P2 调色盘
PALS=$(curl -s "$BASE/api/palettes")
check "echo \"\$PALS\" | jq -e '[.palettes[].name] | index(\"default\") and index(\"catppuccin\")' >/dev/null" "P1 /api/palettes 枚举(default+catppuccin)"
PCSS=$(curl -s -o "$ART_CSS" -w '%{http_code}' "$BASE/api/palette.css?name=catppuccin")
check "[ \"\$PCSS\" = 200 ] && grep -q -- '--color-' \"\$ART_CSS\"" "P2 /api/palette.css?name=catppuccin → 200 + --color-* 变量"

# ── 7. 写规则回归(R):admin 页经 pb REST 直写 tags/categories ──
# 1783700000 之前 tags/categories 写规则为 nil(仅 superuser),而管理端以
# users(role=admin)登录,直写必被拒。此断言用真实 users admin 令牌验证
# 写规则放行 role=admin,且匿名仍被拒。注意:种子段的 $TOKEN 是
# _superusers,会绕过规则,不能用来验证规则面。
echo "== 写规则回归 =="
# 预清理:KEEP_SEED 模式跳过 EXIT 清理,上轮 R 断言的用户/标签可能残留,
# 唯一索引会让 R0 撞 400。与种子预清理同思路,先删后建保证可重复执行。
for uid in $(curl -s "$BASE/api/collections/users/records?filter=(email='e2e-rules@vanblog.local')" -H "Authorization: $TOKEN" | jq -r '.items[].id'); do
  curl -s -X DELETE "$BASE/api/collections/users/records/$uid" -H "Authorization: $TOKEN" >/dev/null
done
for tid in $(curl -s "$BASE/api/collections/tags/records?filter=(name='E2E-RULES-TAG')" -H "Authorization: $TOKEN" | jq -r '.items[].id'); do
  curl -s -X DELETE "$BASE/api/collections/tags/records/$tid" -H "Authorization: $TOKEN" >/dev/null
done
E2E_TAG_USER=$(curl -s -X POST "$BASE/api/collections/users/records" \
  -H "Authorization: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"username":"e2e-rules-admin","email":"e2e-rules@vanblog.local","password":"E2ERULESPW1","passwordConfirm":"E2ERULESPW1","role":"admin"}' | jq -r '.id')
check "[ \"$E2E_TAG_USER\" != \"null\" ] && [ -n \"$E2E_TAG_USER\" ]" "R0 superuser 建 users role=admin 测试账号"
USERTOKEN=$(curl -s -X POST "$BASE/api/collections/users/auth-with-password" \
  -H 'Content-Type: application/json' \
  -d '{"identity":"e2e-rules@vanblog.local","password":"E2ERULESPW1"}' | jq -r '.token')
check "[ \"$USERTOKEN\" != \"null\" ] && [ -n \"$USERTOKEN\" ]" "R0b users admin 密码登录成功"
if [ "$USERTOKEN" != "null" ] && [ -n "$USERTOKEN" ]; then
  RTAG=$(curl -s -X POST "$BASE/api/collections/tags/records" \
    -H "Authorization: $USERTOKEN" -H 'Content-Type: application/json' \
    -d '{"name":"E2E-RULES-TAG"}')
  E2E_TAG_ID=$(echo "$RTAG" | jq -r '.id // "null"')
  check "[ \"$E2E_TAG_ID\" != \"null\" ]" "R1 users admin REST 建 tag(tags 写规则放行 role=admin)"
  ANON_CODE=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/collections/tags/records" \
    -H 'Content-Type: application/json' -d '{"name":"e2e-anon"}')
  check "[ \"$ANON_CODE\" != \"200\" ]" "R2 匿名建 tag 被拒(HTTP $ANON_CODE)"
fi
rm -f "$ART_PNG" "$ART_DL" "$ART_PATCH" "$ART_CSS"

echo "════ 容器旅程(HTTP 断言面): PASS=$PASS FAIL=$FAIL ════"
[ "$FAIL" -eq 0 ]
