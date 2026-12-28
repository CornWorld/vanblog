# AGENTS.md (Dev Container)

Vanblog dev 容器（`VANBLOG_MODE=dev`）。三服务：PocketBase `:8090`、Astro `:4321`、Caddy `:80/:443`。工作区 `/workspace`，容器内工具链 `pnpm node git caddy`（Go 后端二进制预编译进镜像，源码开发 Go 后端请在宿主机进行）。

## 容器环境

`. /etc/vanblog/agent.env` 取 `PB_URL`、`ASTRO_URL`、`VANBLOG_DATA_DIR`；`VANBLOG_EMAIL` 在容器环境变量里。admin 密码**不由容器输出**——跑 `curl -s $PB_URL/api/vanblog/setup/status` 判断是否首次启动：返回未初始化就引导用户完成 setup，已初始化则向用户索取密码。

SDK：`createVanblogClient({ url: process.env.PB_URL })`，登录 `pb.collection('users').authWithPassword(email, password)`。

## 知识源

`docs/` 是权威。**动手前读相关 docs**——用 `grep -n '^## ' docs/**/*.md` 找章节（用户层 `guide/reference`、贡献者层 `developer`），不要盲改。

## 允许定制与平台边界

容器内面向主题、调色盘、Pack 与数据迁移定制。**不要修改平台控制面与内核文件**（升级镜像时会被覆盖，且部分路径由 Vite integration / MCP 白名单 fail-closed 拦截）：
- `app/src/pages/admin/**`、`app/src/pages/api/**`
- `app/src/lib/**`、`app/src/loaders/**`、`app/src/live.config.*`、`app/src/middleware.*`
- `themes/<name>/src/base-overrides/{pages/admin,pages/api,lib,loaders}/**`

## 主题与 Pack 规则

- 脚手架新主题：`node scripts/build/theme-init.mjs <name>`；验证：`cd themes/<name> && pnpm check && pnpm build`
- 每个 theme 通过 `@vanblog/base/*` 引用平台层；覆盖 base 组件时保留所有现有 props（详见 `docs/developer/theme-implementer-guide.md` 的 S0/S1/S2）
- theme 必须自备：`src/middleware.ts`、`src/live.config.ts`、`src/layouts/PackPage.astro`；CSS 使用 `var(--color-*)`
- 破坏性操作（删数据、改 routing）先 dry-run 并向用户确认

## 数据迁移与升级检查

- 迁移导入走 `POST /api/vanblog/migrate/import`（body=导出 ZIP，限 100MB；原版备份 JSON 先用 `scripts/migrate/orig-backup-to-zip.mjs` 转换）
- 升级检查：对 `themes/<active>/src/base-overrides/<rel>` diff `app/src/<rel>`，按 S0/S1/S2 评估影响
