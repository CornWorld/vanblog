# 贡献指南

欢迎贡献！无论是修 bug、写文档、做主题还是提想法。

## 快速开始（本地开发）

推荐使用 dev 容器（含 Node/pnpm 主题与 Pack 开发工具链 + 内置 agent；改 Go 后端见下方本地开发），一条命令构建并启动：

```bash
./scripts/dev/dev-up.sh   # 自己构建 dev 镜像；会清掉旧的 dev 容器和数据卷；宿主端口默认 8080
```

也可以本地直接开发（`pnpm` + `go`）：

```bash
pnpm install                       # 自动配置 core.hooksPath=.githooks
pnpm --filter vanblog-app build    # admin SSR app
cd vault && go test -race ./...    # 后端测试（含 race 检测）
cd vault && go build -o bin/vanblog .   # pb 二进制
cd themes/<name> && pnpm dev       # 主题 HMR
```

> 详细环境见 `AGENTS.md`。

## 提交规范

使用 [Conventional Commits](https://www.conventionalcommits.org/)：

```
feat(theme): 增加暗色模式切换
fix(comments): 修复 Artalk 同源加载失败
docs(guide): 新增反代指南
test(migration): 补导入回环测试
```

类型：`feat` / `fix` / `docs` / `test` / `refactor` / `ci` / `chore` / `build`。

## 文档纪律

**这是本项目与其他项目最不同的地方，请务必遵守。**

- 文档分五处：`docs/reference/`（事实 SSOT）、`docs/guide/`（按 level 使用）、`docs/faq.md`（症状→ref）、README（门面）；贡献者文档在 `docs/developer/`，内部设计笔记在 `docs/internal/`（不进用户导航）。
- **事实只写一次**：端口/路径/变量/默认值/命令在 `reference/` 定义，使用文档引用（`ref`）而不是复制。
- 动手写文档前读 [docs/quality/doc-standard.md](docs/quality/doc-standard.md)。
- 文档变更后跑：`node scripts/check/doc-dup-check.mjs`，要求 **S0 冲突 = 0**。

## 改动边界与高风险契约

不可变边界、高风险区必跑门禁与「失败态测试底线」以 `AGENTS.md`「改动边界与高风险契约」为准，这里不重复抄一份。

## 主题 / Pack 开发

- 主题作者：[theme-implementer-guide.md](docs/developer/theme-implementer-guide.md)
- Pack：参考内置 `packs/*` 结构 + [docs/reference/packs.md](docs/reference/packs.md)

## PR 流程

1. 从 `main-go`（默认分支）切分支。
2. 提交信息遵循规范；一个 PR 聚焦一件事。
3. 跑测试：`cd vault && go test ./...` + `pnpm --filter vanblog-app build`。
4. 若涉及 docs，跑 `node scripts/check/doc-dup-check.mjs`。
5. 打开 PR 并描述改动动机与验证方式。

## 安全

发现安全漏洞请走 [SECURITY.md](SECURITY.md) 私有渠道，**不要**开公开 Issue。
