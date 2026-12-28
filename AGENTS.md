# AGENTS.md

Vanblog 仓内开发指南（面向维护者与研发 Agent；dev 容器内终端用户 `pi` 代理专用规则见 `docker/agent-AGENTS.md`）。三服务：PocketBase `:8090`、Astro `:4321`、Caddy `:80/:443`。

## 知识源

`docs/` 是权威。**动手前读相关 docs**——用 `grep -n '^## ' docs/**/*.md` 找章节（用户层 `guide/reference`、贡献者层 `developer`、内部设计 `internal`），不要盲改。本文件只列边界与验证入口，不抄录 `docs/`。

## 构建与测试

```bash
pnpm --filter vanblog-app build            # admin SSR app
pnpm --filter vanblog-docs-site build      # 文档站(docs/.site/)
cd themes/<name> && pnpm dev               # 主题 HMR
cd themes/<name> && pnpm build             # 主题构建验证
cd themes/<name> && pnpm check             # astro check 类型
cd vault && go test -race ./...            # Go 后端（CI 同款 race 检测）
cd vault && go build -o bin/vanblog .      # pb 二进制
node scripts/build/theme-init.mjs <name>   # 脚手架新主题
pnpm build:models && pnpm test:models:types && pnpm test:models:fixtures
pnpm --filter vanblog-app test:markdown    # 平台 Markdown 管线单测
pnpm --filter vanblog-app test:editor      # 后台编辑器与站点配置单测
pnpm --filter @vanblog/theme-vanblog test  # vanblog 主题与 SDK 单测
node scripts/check/inline-script-guard.mjs # 后台 <script is:inline> 门禁
```

本机 `docker build`：若网络不可达 `proxy.golang.org`，带
`--build-arg GOPROXY=https://goproxy.cn,direct --build-arg NPM_MIRROR=https://registry.npmmirror.com`。
`pnpm install` 会自动配置 `core.hooksPath=.githooks`。

改任何 `themes/*/astro.config.mjs` 或 `app/integrations/` 后，所有 theme 都要 rebuild。

## 改动边界与高风险契约

**不可变边界（硬禁）**：
- `vault/pb_migrations/*.go` — 已发布的历史 schema 迁移只增不改
- `themes/<name>/src/base-overrides/{pages/admin,pages/api,lib,loaders}/**` — Vite integration fail-closed

**高风险区（可改，但必须满足对应护栏）**：
- `app/src/pages/admin/**` — 禁止新增 >20 行非 JSON `<script is:inline>`（用标准 `<script>` 让 `astro check`/`eslint` 覆盖）；改必跑 `pnpm --filter vanblog-app test:editor` 与 `node scripts/check/inline-script-guard.mjs`
- `app/src/pages/api/**`、`app/src/lib/**`、`app/src/loaders/**`、`app/src/live.config.*`、`app/src/middleware.*` — 平台承重层；改必跑 `pnpm --filter vanblog-app test:markdown && pnpm -r check`
- `sdk/src/**` — 调整公开签名或 schema 前先查全仓消费方；改必跑 `pnpm build:models && pnpm test:models:types && pnpm test:models:fixtures` 与 `cd vault && go test ./internal/validation`
- `vanblog.sh`、`docker/**`、`.github/workflows/**` — 改必跑 `shellcheck -S warning` 与 `bash scripts/test/vanblog-ops.test.sh`

**失败态测试底线**：凡涉及写库、删数据、外部 IO、状态机或 `--dry` 的改动，PR 至少附带 1 条**失败态或并发态**回归测试（不只测 happy path）。

## 主题规则

- 每个 theme 是独立 Astro 项目，通过 `@vanblog/base/*` alias 引用平台层
- 覆盖 base 组件时**保留所有现有 props**，可加 optional 新 props——详见 `docs/developer/theme-implementer-guide.md` 的 S0/S1/S2
- theme 必须自备：`src/middleware.ts`（可 re-export base）、`src/live.config.ts`（可空）、`src/layouts/PackPage.astro`
- CSS 永远用 `var(--color-*)`，不要硬编码颜色

## 后端规则

- Go managers 在 `vault/internal/<domain>/`，每个 `New(app)` 在 `vault/main.go` 仅调用一次自挂 pb hook（业务查询辅助函数不要重复调 `New(app)`）
- 自定义路由挂 `/api/vanblog/*`，pb 原生 CRUD 走 `/api/collections/*`；自定义写/删端点须补齐审计记录（`vault/internal/audit/`）
- JSVM 钩子（用户扩展）在 `vault/pb_hooks/`，用 pb 原生 API（`$app`、`Record`、`cronAdd`），不做核心业务
- 破坏性操作（删数据、改 routing/schema）先 dry-run，向用户确认

## 迁移与升级

- 数据迁移走 Go 层 `POST /api/vanblog/migrate/import`（body=导出 ZIP，限 100MB，单篇事务；原版备份 JSON 先用 `scripts/migrate/orig-backup-to-zip.mjs` 转换）——见 `vault/internal/migration/`
- 升级检查：对每个 `themes/<active>/src/base-overrides/<rel>` diff `app/src/<rel>`，按 S0/S1/S2 判断影响

## 内置 Agent 与 Skill

dev 容器预装 [pi coding agent](https://pi.dev)（容器内提示词见 `docker/agent-AGENTS.md`，模型解析：`scripts/runtime/resolve-zen-free-models.mjs`，选型：`refs/agent-platform-selection.md`）。

Skill（`SKILL.md`）只写流程编排和检查清单，不抄 `docs/`——领域知识现场读 `docs/<file>`。参考 `.agents/skills/vanblog/SKILL.md`。

## 协作约定

- 仅当必跑基线门禁（测试、lint、`astro check`、契约校验）全部通过后，额外自加的探索性探针若未跑，可标为可选由用户定优先级；基线门禁不得降级为可选。
- 环境突变（缓存丢失、网络不通）导致成本暴涨时，停下来向用户说明，不要链式等待硬磨。
