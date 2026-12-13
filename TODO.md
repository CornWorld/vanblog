# TODO

记两类事：本仓库自己查出来的问题，和对齐上游 [Mereithhh/vanblog](https://github.com/Mereithhh/vanblog) 时值得跟的改动。做完就删行。标 `⚠ 禁区` 的项落在 `AGENTS.md`「禁区（不要改）」列出的路径里，动手前先定流程。

上游评估的基线：vendor 钉在 `4b48850`，之后上游有 101 个提交（到 `81b868f4`，2026-10-24），其中 47 个动了 `packages/website`。2026-12-10 处置完了主题面：27 个条目单独记 `sha` 跟进到 `81b868f4`，没搬的列在 §3。同一天把 Markdown 的结构性标记（标题、链接、代码块、行号）从主题层下沉进了平台管线，`base` 主题和后台编辑器预览跟着好了。评估过、不用动的提交列在最后。

## 1. 安全与数据

- [ ] **私有分类不生效（锁定）。** 分类的 private / password 只存在于 schema 和后台勾选框。文章的可见性规则只看文章自己的 `private` 字段，`vault/internal/article/unlock.go`、`visibility.go` 里没有分类这一维，私有分类下的公开文章照常可见。实现形态（规则里关联分类，还是写入时传播到文章）要先定。涉及 `vault/pb_migrations/`。2026-12-10 定向：继续锁定，只标状态。

## 2. 发布与运维


- [ ] **文档站部署没自动化。** 站点在 `docs.vanblog.corn.im`（Pages 项目 `vanblog-docs`，Direct Upload，没连 Git）。现在每次改文档要手动 `wrangler pages deploy`，想自动化就给 `docs.yml` 加一个带 `CLOUDFLARE_API_TOKEN` 的部署步骤。
- [ ] **PocketBase 生成的 `types.d.ts` 自带 3 处类型错误。** `make -C vault pbtypes` 之后对这个文件跑 `tsc`（关掉 `skipLibCheck`）可以复现：第 1400 行缺 `declare`、`rootFS` 和 `fieldWithType` 两个接口继承不兼容。给 `pb_hooks` 配类型检查时要开 `skipLibCheck`。2026-12-11 复核仍是同样 3 处；生成器（`vault/cmd/pbtypes`）是逐字节拷贝 PB 内嵌文件，打补丁会与 PB 运行时自写版本分叉，暂不改生成器。
- [ ] **ARM 镜像只在 Docker Desktop（Apple Silicon）上验证过。** 构建、旅程、Artalk 链路都跑通了；别的 ARM 机器没试。
- [ ] **oci-sg-1 上的 `vanblog:dev` 镜像是旧的。** 2026-12-11 复核：镜像还在（`e11a8ececde0`），构建于 2026-08-30（无 revision 标签），同机 `prod-latest` 是 2026-10-14 的 v1.0.0。需要时在该机重建。
- [ ] **`@types/hast` 钉在 3.0.4**（`app/package.json` 精确版本）。2026-12-11 实测：松绑到 ^3.0.4（解析 3.0.5）后 app `astro check` 出现 3 个错误，收紧点在 hast `Properties`（`className`/`rel` 按数组类型），出错文件是 `app/src/lib/markdown/plugins/class-names.ts`、`rehype-enhance.ts`（⚠ 禁区）。松绑前先解禁区把那两处赋值改数组化。另注：@types/hast 没有 4.x，最新就是 3.0.5。
- [ ] **TypeScript 7 是工具链硬限制,天花板在 6。** 2026-12-11 已把 TS 5.9→`^6.0.3`（5 个 manifest,sdk 的 `test:models:types` 脚本加 `--ignoreConfig` 应付 TS5112；app/base/vanblog 的 `astro check`、sdk 两套测试、markdown 单测、eslint、文档站构建全过）。TS 7.0 被 `astro check` 明确拒绝（experimental 要等 7.1+ 的 `@astrojs/ts-content-mapper`),且 `typescript-eslint` peer 不支持 7.0,等上游版本落地后再评。pnpm 同日 10.28→12.29（`publicHoistPattern: ['*']` 写 workspace yaml、`minimumReleaseAge: 0`、`allowBuilds` 四项、Dockerfile 钉子同步）,冻结安装与全套 check 通过。

## 3. 对齐上游

动 vendor 之前先跑 `node scripts/dev/vendor-sync.mjs affected 4b48850..origin/master`，它按同步策略把受影响的本地文件分组。两个 ref 要在 `refs/mereithhh-original` 这个克隆里存在：先 `git -C refs/mereithhh-original fetch`，区间写 `origin/master`（克隆的 `HEAD` 不会跟着动，主仓的 `upstream/master` 在克隆里看不见）。vendor 文件头写了「上游 fix → 对本文件 apply patch」。

### 主题（`themes/vanblog/src/vendor/`）

- [ ] 2b08bd42：手机端目录抽屉（可选）。`PostCard.tsx` 里已有简化版 TocMobile。
- [ ] 4b4c28ad：没有 `<!-- more -->` 时摘要按 50 字硬切（上游 #410 是切在链接中间）。本仓走 SDK 的 `stripMarkdown(md, 50)`：去掉方括号后链接文字和 URL 连在一起留在摘要里，再硬切。上游的 `articleOverviewMarkdown`（把被切开的行内链接补完整）可以照搬，但 `stripMarkdown` 在 `sdk/src/` 里，改之前先看实际观感。

### 后台与平台

- [ ] 52efe44f：每页文章数做成站点设置（上游钳 1–50，**锁定**）。现在 `themes/vanblog/src/lib/home.ts` 的 `perPage` 默认 5，写死。要加字段、后台表单（`⚠ 禁区`）、主题首页传参。
- [ ] 01d7344c：分类可排序（**锁定**）。categories 加 order 字段，后台加上下移，导航和分类页按它排。涉及 `vault/pb_migrations/` 和 `app/src/pages/admin/categories.astro`（`⚠ 禁区`）。
- [ ] b35d023e：分类可隐藏（**锁定**）。加 hidden 字段，导航、分类页、sitemap 过滤。涉及路径同上。
- [ ] 3a94e2a0：文章题头图。og:image 已经按 `posts.meta` 的 cover / image / ogImage 出了，后台编辑页也有 cover 字段（`app/src/pages/admin/edit/[id].astro`），缺文章页头部展示（上游 `PostCard` 的 `ArticleCover`，主题侧没搬）。
- [ ] bdf10c19：后台加 GA ID 字段，粘贴时自动规范化。schema 有 `gaAnalysisId`，主题会消费，后台 `site.astro` 没有入口（`⚠ 禁区`）。
- [ ] b7f4c8bc：标签输入一次粘贴多个，逗号、分号、换行分隔。`app/src/pages/admin/edit/[id].astro`（`⚠ 禁区`）。
- [ ] 14d38643：友链页导语、申请友链说明、关于页标题可配置。走主题的 theme settings，现在写死在 `link.astro`、`about.astro`。
- [ ] 3cb46f66：社交链接支持自定义类型（自选 label 和图标）。`SocialItemSchema` 放宽，后台行编辑器，主题 `SocialIcon` 兜底。
- [ ] a61134fe：换域名后一键改写文章里的旧图链。现在只有导入时改写。`vault/internal/` 加管理端点，再加后台入口（`⚠ 禁区`）。
- [ ] 36d00398 / 627890da / 83e76931 / 39a46e99：编辑器加固——mermaid 残留节点、输入时报错、改样式卡死、`<!-- more -->` 后回车卡死。`app/src/components/ByteMdEditor.astro`。未复现。
- [ ] 42234777：窄屏编辑器保留常用格式按钮（可选，先复现）。`ByteMdEditor.astro`。
- [ ] d82d947c：回车和多行粘贴自动补行尾双空格（可选，默认关）。`ByteMdEditor.astro`。

### 要先做产品判断

- [ ] c8ab8ef4：auto 模式下跟随系统深浅色。本仓现在是「夜间规则或系统偏好」，晚上用浅色的用户会被判成 dark。首帧前应用已存主题这点本仓已有。要不要按上游改，和调色盘「最后点击者生效」怎么统一，需要先定。
- [ ] 2d3282ea：自定义页面的目录索引和查询串规则。等自定义页面功能做了再对照。
- [ ] 89446841：汇编语法高亮。本仓用 shiki，是否自带 asm / armasm 没验证。

## 4. 功能缺口

相对原版的功能清单，还没做的：

- [ ] 标签批量操作、合并
- [ ] 浏览数显示开关
- [ ] 定时发布
- [ ] 多语言（i18n）
- [ ] 自定义页面
- [ ] `external` 评论提供方：配置能写，主题里没有渲染
- [ ] MCP 的 `preview`、`build` 两个端点
- [ ] theme host：按主题统计的请求量、加载时间、内存（可观测性）；跨主题 session 没实测；调色盘迁移策略只有 `paletteMigrationMode` 字段，逻辑没做
- [ ] 主题 Marketplace（没有分发渠道）
- [ ] 锁定文详情页有水合竞态：`scripts/test/e2e-browser.mjs` 的 H1 能复现（React #418/#423），现在登记为已知缺陷、不门禁。SSR 输出是对的，失败只在客户端水合

## 评估过、不用动的上游提交

- **已覆盖**（本仓已有等价实现或结构性规避）：2a748fd5 6aedc2e6 1031d29f 0138d30d 2aa91dc1 31dd250d aa4d5301 1f89b7e9 34bcbcbe 96df12e5 14c45c41 6b6d3b22 70a4636b ceff6d7c 81b868f4 d34ee41b 6f190091 5bc9a682 1cd8ca49 8728af40 fe9f8ace b423c432
- **已跟进**（2026-12-10，主题面跟进到 `81b868f4`）：3df99629 023f60f9 7f53a481 bd27b45c 39644137 72a9ff27 c6959ea6 30dd8a58 09fd3faa 34a53e92 42a5ea69 d9709ccf 0a467331 c15efc25 13ff92b2 d9087b3e 20912592 727034f8 3802b53f
- **已评估（2026-12-13，上游 `81b868f4..93782cfb`，含 v1.0.0–v2.0.1）**：
  - 安全与缓存边界本仓已结构性覆盖：`#611/#613`（`article/unlock.go` 拒绝空密码与 private、`enrich.go` 匿名脱敏、`feed/visibility_test.go`）、`1be646aa`（`caddy` `/api/files/*` 已配 `CSP sandbox` + `nosniff`）、`v2.0.1` 缓存策略（`caddy/static_routes.go` 对 `/_astro/*` 走 `file_server` + `immutable` 缺文件直接 404，稳定静态走 `must-revalidate`）。
  - GEO & JSON Feed 已在 Go 侧落地：`vault/internal/feed/geo.go` 新增 `/llms.txt`、`/llms-full.txt`、`/feed.json`（JSON Feed v1.1）与 `/post/{slug}.md`（统一走 `article.FindPublicPosts` 防泄露）并纳入 Caddy `feedRootPaths` 与 `ReservedPaths`。
  - 其余上游 v1/v2 大改（SQLite/Drizzle、Vite+React 19 后台重写、Next.js 改动、11 套主题/12 款插件市场、WebMCP）与本仓 Go+PocketBase+Astro 架构分叉，按本仓路线图评估，不直接照搬。
- **不适用**（原版技术栈特有或功能不存在）：9e76a6d0 8743663c 5b5168fc 736311ad 6bbb7353 1e8e6b1a dee0cebc 43a13e73 d63aa163 41b44e32 adfa354c 235780ff f9e918f8 94fae32b bd5578b0 7230fe7b c1a3f9f4 f3df3699 1a327660 f38986eb 1fe039ca bb13bad2 6955dcf3 597b72bd b8414d9e e14e5413 80bb71cd 3143bac9 a6bd91d1
- **没展开**（原版仓库的文档或内部代码）：35be3d76 e4a73ff0 ccd708ce 27978cd0
