# AGENTS.md

Vanblog dev 容器（`VANBLOG_MODE=dev`）。三服务：PocketBase `:8090`、Astro `:4321`、Caddy `:80/:443`。工作区 `/workspace`，容器内工具链 `pnpm node git caddy`（Go 后端二进制预编译进镜像；编译/测试 `vault/` 需宿主机 `go` 工具链）。

## 环境

`. /etc/vanblog/agent.env` 取 `PB_URL`、`ASTRO_URL`、`VANBLOG_DATA_DIR`；`VANBLOG_EMAIL` 在容器环境变量里。admin 密码**不由容器输出**——跑 `curl -s $PB_URL/api/vanblog/setup/status` 判断是否首次启动：返回未初始化就引导用户完成 setup，已初始化则向用户索取密码。

SDK：`createVanblogClient({ url: process.env.PB_URL })`，登录 `pb.collection('users').authWithPassword(email, password)`。

## 知识源

`docs/` 是权威。**动手前读相关 docs**——用 `grep -n '^## ' docs/**/*.md` 找章节（用户层 `guide/reference`、贡献者层 `developer`、内部设计 `internal`），不要盲改。本文件不抄录 docs 内容，只列规则。

## 构建与测试

```bash
pnpm --filter vanblog-app build      # admin SSR app
pnpm --filter vanblog-docs-site build # 文档站(docs/.site/,内容镜像自 docs/,产物 docs/.site/dist)
cd themes/<name> && pnpm dev         # 主题 HMR
cd themes/<name> && pnpm build       # 主题构建验证
cd themes/<name> && pnpm check       # astro check 类型
cd vault && go test ./...            # Go 后端
cd vault && go build -o bin/vanblog . # pb 二进制
node scripts/build/theme-init.mjs <name>   # 脚手架新主题
pnpm --filter vanblog-app test:markdown  # 平台 Markdown 管线单测
pnpm --filter @vanblog/theme-vanblog test # vanblog 主题单测
```

本机 `docker build`:本网络不可达 `proxy.golang.org` 时, 必须带
`--build-arg GOPROXY=https://goproxy.cn,direct --build-arg NPM_MIRROR=https://registry.npmmirror.com`
（Dockerfile 头注释的文档化入口,`build_dev_image` 会透传）。宿主机重启会丢 Docker 基础镜像缓存,首次构建需重拉。
npmmirror 偶发瞬时失败,重试即可。

改任何 `themes/*/astro.config.mjs` 或 `app/integrations/` 后，所有 theme 都要 rebuild。

## 禁区（不要改）

- `app/src/pages/admin/**` — 控制面板，锁定
- `app/src/pages/api/**` — API 端点
- `app/src/lib/**`、`app/src/loaders/**`、`app/src/live.config.*`、`app/src/middleware.*` — 平台基础设施
- `vault/pb_migrations/*.go` — 已锁定的 schema 迁移
- `sdk/src/` 公开 API 签名 —— 内部承重模块（admin / theme / loaders 直接消费），不是对外 semver 契约；调整签名前先查全部消费方
- `themes/<name>/src/base-overrides/{pages/admin,pages/api,lib,loaders}/**` — integration 对这些路径 fail-closed

## 主题规则

- 每个 theme 是独立 Astro 项目，通过 `@vanblog/base/*` alias 引用平台层
- 覆盖 base 组件时**保留所有现有 props**，可加 optional 新 props——详见 `docs/developer/theme-implementer-guide.md` 的 S0/S1/S2（base 稳定性契约）
- theme 必须自备：`src/middleware.ts`（可 re-export base）、`src/live.config.ts`（可空）、`src/layouts/PackPage.astro`
- CSS 永远用 `var(--color-*)`，不要硬编码颜色

## 后端规则

- Go managers 在 `vault/internal/<domain>/`，每个 `New(app)` 自挂 pb hook——见 `vault/main.go`
- 自定义路由挂 `/api/vanblog/*`，pb 原生 CRUD 走 `/api/collections/*`
- pb collection 的字段/权限规则定义在 `vault/pb_migrations/*.go`（文件名=变更说明）
- JSVM 钩子（用户扩展）在 `vault/pb_hooks/`，用 pb 原生 API（`$app`、`Record`、`cronAdd`），不做核心业务
- 破坏性操作（删数据、改 routing/schema）先 dry-run，向用户确认

## 迁移与升级

- 数据迁移走 Go 层 `POST /api/vanblog/migrate/import`（body=导出 ZIP，限 100MB，事务；原版备份 JSON 先用 `scripts/migrate/orig-backup-to-zip.mjs` 转换）——见 `vault/internal/migration/`
- 升级检查：对每个 `themes/<active>/src/base-overrides/<rel>` diff `app/src/<rel>`，按 S0/S1/S2 判断影响（S0 永远稳定、S1 可加不可减、S2 无保证）

## 内置 Agent

dev 容器预装 [pi coding agent](https://pi.dev)（`@earendil-works/pi-coding-agent`）。默认 LLM 走 **OpenCode Zen free 模型**（无需 API key，每次启动动态解析）。pi 启动时自动加载 `.agents/skills/vanblog/` 下的 dev skill。

```bash
# 在 dev 容器内直接使用:
pi                    # 进入交互模式
pi -p "帮我 review"   # 单次提问
```

模型解析脚本：`scripts/runtime/resolve-zen-free-models.mjs`。选型依据：`refs/agent-platform-selection.md`。

## Skill 作者

Skill（`SKILL.md`）只写流程编排和检查清单，**不要抄 docs 内容**——领域知识一律 `read docs/<file>` 现场取。参考 `.agents/skills/vanblog/SKILL.md` 作为标准模板。

## 协作约定（omp agent）

- 收尾扫描若只剩「自己立的未验证项」（性能探针、可选实测之类），向用户报为
  可选并给预估成本，由用户定优先级——不要当成欠账自行开磨。
- 验证/构建中途环境突变（缓存丢失、网络不通）导致成本暴涨时，停下来重新
  评估并向用户说明，不要链式等待硬磨。

