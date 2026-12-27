# Changelog

> 完整逐版本记录见 [GitHub Releases](https://github.com/CornWorld/vanblog/releases)（release.yml 自动生成）。
> 本文件记录重构以来（`v0.54.0-corn` fork 分支）的主要变化，按 Keep a Changelog 格式。

本 fork 承袭 [mereithhh/vanblog](https://github.com/Mereithhh/vanblog)（GPL-3.0），用 **PocketBase + Astro + Caddy** 整体重构，替换 Next.js + MongoDB 基础组件。

## [Unreleased]

- CI：`test-build.yml` 接入 `pull_request`（`main-go`）触发与并发取消，显式绑定 `github.sha` 标签且限定 `*-edge` 仅在 `push main-go` 更新（PR #26）。
- `devseed`：`vault/internal/devseed/seed.go` 改用 `SetRaw + types.ParseDateTime` 写入历史 `created`/`updated` 时间戳，解决 PB autodate `noopSetter` 静默丢弃并补 `seed_test.go`（PR #23）。
- feed 时间语义（`vault/internal/rss`，对齐上游 `rss.provider.ts` 的 `updatedAt || createdAt`）：RSS `pubDate` 与 Atom entry `updated` 暴露文章 `updated` 时间（零值回退 `created`，编辑过的文章在订阅端可见更新信号），feed 级 `updated` 取各条最大值（全零回退当前时刻）；sitemap 不变（本就 lastmod=updated）。
- 主题 `vanblog`：
  - 跟进上游 `4bb71dc1` 与 `bd28bd98`：新增 `ResilientImage`/`ProfileImage` 分场景图片兜底（封面裂图收起、头像/友链降级为语义 token 首字圆徽）；新增 `useStickySidebar` 修复 `AuthorCard` 重复绑监听与 `TocCard` 卸载未清理，`NavBar` 销毁补 `try/catch`（PR #22）。
  - 跟进上游 `444429a9`：站点自定义 CSS 注入转义（`inlineStyle` helper），堵 `</style><script>` 逃逸成存储型 XSS 的面（dreamcat 独立主题仓同步 `52eb28c`）。
  - 跟进上游 `a9e9c8ba`：阅读计数与评论数宽度预留（4ch/3ch + nowrap + `tabular-nums`），消除计数异步回填时标题行被挤换行的布局抖动。
  - routeRules 文章页缓存键按主题区分（`themes/shared-config.mjs` 新增 `postCacheRoute` 参数，默认 `/posts/[id]` 兼容 `base`/`dreamcat`/`theme-init`，`vanblog` 传规范路由 `/post/[id]` 避开 `/posts/[id]` 301 桩）；文章页对锁定、非公开、登录态与 404 响应、列表页（`/`、`/archive`）对 PB 软失败空壳与登录态均显式 `Astro.cache.set(false)`（dreamcat 独立主题仓同步 `65b2bb4`/`a7a92a8`），`app/test/cache-e2e.test.mjs` 升级为内置 mock PB 的 10/10 回归套件。
  - 站内搜索体验升级：Go 后端 `/api/vanblog/search` 新增标题优先排序与去 Markdown 符文级命中摘录（`summary`）；主题搜索卡片支持 `/` 快捷键聚焦、250ms 防抖、`AbortController` 过期请求取消、结果计数与安全 `<mark>` 关键词高亮。
  - 新增相关文章推荐区（`RelatedPosts.astro`）：基于共享标签与同分类打分推荐最多 4 篇公开文章，锁定态自动隐藏，由 `theme.json` `showRelatedPosts` 控制开关。
  - 阅读交互与打印样式打磨：`BackToTop` 升级为语义化 `<button>` 并带 SVG 环形阅读进度；代码块工具栏新增自动换行开关与长代码块（>28 行）自动折叠/展开（文章解锁后同步重挂）；点击标题永久链接自动复制带锚点 URL 并展示内联 `✓` 反馈；新增 `@media print` 干净打印样式。
  - 锁定文章解锁体验升级：`/api/unlock` 经 `upstreamDom` 对齐 DOM 并提取 `tocItems` 与阅读统计，`PostCard` 原位即时渲染解锁后的正文与目录（保留「解锁成功！」toast、无整页闪烁，刷新后凭解锁 cookie 走 SSR），`UnLockCard` 支持回车提交；解锁后自动重挂 `medium-zoom`、Mermaid 渲染与访问计数。
  - 修复文章页阅读计数与卡片细节：修正 `post/[id].astro` 访问统计（移除无效 `<article>` 选择器、传真实 PocketBase 记录 ID、补传 `views` 并尊重 `noViewer`），首页文章卡按登录态门控编辑按钮，编辑链接指向真实 `/admin/edit/<id>` 与 `/admin/site`，`ImageBox` 拦截空 `src` 避免 SSR 警告与冗余请求。
  - 跟进上游 `2b08bd42`（#451/#585）：新增手机端右侧悬浮目录抽屉（`TocDrawer`），悬浮于回到顶部按钮上方、桌面隐藏、打开时锁滚且支持 Esc/遮罩/选标题关闭与焦点回退，样式改走语义 CSS 变量兼容全调色盘。
  - 新增阅读体验能力与主题设置开关（`theme.json`）：顶部 GPU 合成阅读进度条（`ReadingProgress.astro`、`showReadingProgress`）、文章字数与预计阅读时间（`readingTime.ts`、`showReadingTime`）、全局浏览量显示开关（`showViews`，覆盖首页卡/文章页/关于页/页脚）。
  - 调色盘选择器（`PalettePicker`）升级：`GET /api/palettes` 现从各调色盘 `tokens.css` 解析安全色板预览（`bg`/`surface`/`text`/`accent`）及 `description`，前端展示三色圆点预览、中文名称、亮/暗徽标、勾选态、描述提示及 Esc 关闭焦点回退。
  - 跟进上游 `3a94e2a0`（#595）：文章详情页新增题头图展示（`ArticleCover`），读取 `posts.meta` 的 `cover`/`image`/`ogImage`，锁定态自动隐藏。
  - 跟进上游 `4b4c28ad`（#410）：首页概览改用 `articleOverviewMarkdown` 切分，无 `<!-- more -->` 时按 50 字符预算截断并补全跨界行内链接/图片。
  - 跟进上游行为修复（`bd28bd98`、`5a518473`）：首页摘要的 `<!-- more -->` 切分改为围栏/行内代码感知，代码示例里写下标记不再截断文章；截断边界不留半个代理对字符；阅读量组件 guard 键控化，换文章时计数不残留旧值；scroll 工具补 `duration=0` 守卫与 `AbortSignal` 支持。
  - 跟进上游 `14d38643`（#583）：通过 `theme.json` settings 开放友链页导语（`friendLinkIntro`）、申请友链说明（`friendLinkApplyContent`，支持 `{{siteName}}`/`{{description}}`/`{{url}}`/`{{logo}}` 占位符）与关于页标题（`aboutTitle`），留空保持原默认文案。
  - 补齐 `external` 评论提供方渲染：新增 `ExternalComments.astro` 并在文章页、关于页、友链页通过 Astro SSR 直出管理员配置的嵌入脚本/HTML（支持 Giscus / Utterances / Twikoo 等），同时在 `getPostCardLayoutProps` 中隔离 `artalk` 与 `external` 配置避免串扰。
- 后台编辑器（`ByteMdEditor.astro`）：
  - 跟进上游 `36d00398`/`627890da`/`83e76931`（#477/#424/#391）：Mermaid 预览改为非破坏性兄弟挂载、串行渲染队列、语法错误优雅回退与残留 `body` 测量节点自动清理。
  - 跟进上游 `42234777`（#504/#588）：编辑器改为 `mode: 'auto'` 并在窄屏（`<800px`）tab 模式挂载常用格式工具行（H1–H3/粗体/斜体/引用/链接/图片上传/无序列表/代码）。
  - 跟进上游 `d82d947c`（#311/#593）：新增工具栏软换行补齐开关（默认关闭，按浏览器持久化，开启后回车与多行粘贴自动补行尾双空格，自动跳过代码围栏/标题/容器/注释）。
- 主题切换调色盘迁移：`vault/internal/theme/migration.go` 落地 `OnRecordUpdate("site")` 钩子，切 `site.activeTheme` 且未显式改 `palette` 时按 `paletteMigrationMode`（优先站点值，回退目标 `theme.json`）在 `silent` 模式下自动采纳目标主题 `recommendedPalette`（经合法性校验）。
- SDK：`stripMarkdown` 剥离 Markdown 符号前先将 `[text](url)` / `![alt](url)` 还原为纯文本；`PaletteMeta` 新增可选 `description` 与 `preview` 色板字段；`SearchResult` 新增可选 `summary` 与 `createdAt` 字段。
- MCP（dev-only，admin-only）：补齐 `POST /api/vanblog/mcp/build`（带互斥锁防并发、可选 `check`、输出 100KB 截断）与 `POST /api/vanblog/mcp/preview`（复用 `ASTRO_URL` 拉取 `/themes/<name><path>` 实时 SSR 预览，防路径穿越/SSRF），并在 SDK 新增 `pb.vanblog.mcp.build` / `pb.vanblog.mcp.preview`。
- CI：升级 `.github/workflows/` 至 Node 24 兼容版本（`actions/checkout@v7`、`actions/setup-node@v7`、`docker/setup-buildx-action@v4`、`docker/setup-qemu-action@v4`、`golangci/golangci-lint-action@v9`、`softprops/action-gh-release@v3`）。

## [1.2.0] — 2026-12-13

### GEO 与订阅

- Go 后端新增 `/llms.txt`、`/llms-full.txt`、`/feed.json`（JSON Feed v1.1）以及单篇原始 Markdown 端点 `/post/{slug}.md`（含 `/posts/{slug}.md`、`/api/posts/{slug}.md`，带 `X-Robots-Tag: noindex` 与 `Link: rel="canonical"`）；全部复用 `article.FindPublicPosts`，严格排除加密/私有/草稿/已删文章，并纳入 Caddy `feedRootPaths` 路由。
- Caddy `themes_watch` 修复 `watcher.Errors` 通道关闭与错误处理（消除 Go 1.27 + `golangci-lint` v2 `errcheck` 告警）。

### 依赖升级（2026-12-11 复测后升）

- TypeScript `^5.9.3` → `^6.0.3`（根/app/sdk/lab/docs 五个 manifest）：隔离实测 app/base/vanblog 的 `astro check` 均 0 错误；sdk 的 `test:models:types` 加 `--ignoreConfig`（TS 6 新增 TS5112)。此前「TS 6 破锁定区」的说法是与 pnpm 12 混测的误判（当时 222 个错误全是 hoist 丢失），1.1.0 节里那句归因更正于此。TS 7 仍被 `astro check` 拒绝。
- pnpm `10.28.0` → `12.29.0`：pnpm 12 删除 `shamefully-hoist`，改走 `pnpm-workspace.yaml` 的 `publicHoistPattern: ['*']`（写 `.npmrc` 的 `public-hoist-pattern` 实测不生效）；`minimumReleaseAge: 0` 关掉默认的「拒绝 1 天内发布的包」策略（lockfile 冻结评审，防发布窗口卡 CI）；构建脚本许可迁到 `allowBuilds`（esbuild、sharp、@google/genai、protobufjs）；Dockerfile 两处 pnpm 钉子同步为 12.29.0。

## [1.1.0] — 2026-12-11

- 文档与生态治理：质量审查 agent（`#agent_doc-reviewer`）、重复内容标准（`docs/quality/doc-standard.md`）、检测脚本（`scripts/check/doc-dup-check.mjs`）、去 AI 味写作 skill（`.agents/skills/de-ai-write`）、用户文档分层（reference / guide / faq）、README 门面、LICENSE、SECURITY、Issue 模板、CONTRIBUTING。
- Demo 站：`vanblog.corn.im` 线上演示（后台 demo/demo1234），部署指南 `docs/guide/demo.md` + 初始化脚本 `scripts/ops/demo-setup.sh`。

### 依赖升级（2026-12）

- Node 下限提到 `>=22.23.4`。
- Astro `6` → `7.4`（app、lab、两个内置主题），Vite `7` → `8`，`@astrojs/node` `10` → `11`、`@astrojs/mdx` `5` → `8`、`@astrojs/react` `5` → `7`；文档站 Astro `5` → `7.4`、Starlight `0.36` → `0.43`。
- React / React DOM `18.3` → `19.3`（`@types/react` 19.3）。对 vendor 组件的影响记在 `docs/developer/vendor-islands-design.md`。
- PocketBase `v0.40.4` → `v0.40.6`。
- mermaid `11` → `12`：文章页按需动态加载，没有图表的页面不下载它；钉回 `look: 'classic'` + `layout: 'dagre'`，外观与 11 一致。
- `@types/hast` 钉在 `3.0.4`（树里其余依赖都还在 3.x）。文档站的 Markdown 管线显式选回 unified：Astro 7 默认换成 Sätteri，`rehype-md-links` 是 hast 插件。
- **主题契约主版本 1 → 2。** `theme.json` 里写了 `vanblogCompatibility: "^1"` 的主题会被 theme host 拒绝加载。预构建主题必须和镜像用同一代 Astro：**旧镜像构建的用户主题（含 DreamCat）要先用 Astro 7 重新构建再安装**。见 `docs/reference/themes.md`。
- app 的 `experimental.cache` 转成 `cache`；`compressHTML: true` 保持 Astro 6 的输出；SSR 产物把 `zod`、`pocketbase` 和 SDK 一起内联（树里 zod 3、4 并存，裸导入会解析到被提升的那份）。

### 内置主题 `vanblog`：主题面对齐上游至 `81b868f4`

- 分页：页码直达、到头禁用、亮色当前页、`aria-current`、左右键。
- 顶栏与搜索：当前项 `aria-current`、移动端站点名居中、header 按钮键盘可达、iOS 点搜索聚焦、`type=search`、弹窗内 Tab 循环。
- Markdown 与目录：目录项是真链接，跳转前等上方的 lazy 图片，公式标题显示 KaTeX 结果；代码块有行号；标题手型改由主题 CSS 出。标题永久链接、页内锚点、复制按钮这些标记现在来自平台管线（见「平台 Markdown 管线」）。
- 评论数取到之前显示 `...`，列表页也实填；加密提示改成「文章已加密」；文章底部标签前加价签图标；时间轴字数按编辑器口径；GA 脚本推迟到 `load` 之后。
- 沿途修掉的既有问题：文章页从 018ee6c2 起没渲染评论组件（`commentsServer` 漏传）；目录跳转少滚 72px（`.post-card` 是定位祖先，`offsetTop` 不是文档坐标）；脚注标题可见且进了目录；评论数请求的 `/api/v2/stats` 在 Artalk v2.10 里不存在，从来没填上。
- 新增主题单测 `pnpm --filter @vanblog/theme-vanblog test`（76 条，6 条 todo）。血缘与偏离以 `themes/vanblog/src/vendor/upstream.manifest.json` 为准。
- 删掉没人引用的 `components/PageNav.astro`、`lib/pagination.ts`（分页走 vendor 的 `PageNav.tsx`）。

### 平台 Markdown 管线

`app/src/lib/markdown/` 的输出所有主题同一份，`vanblog` 主题、`base` 主题、后台编辑器预览都吃它。此前这些只在 `vanblog` 主题层用正则在渲染后的 HTML 上补：

- 页内锚点（脚注引用、回跳、手工目录）不再带 `target="_blank"`；外链和站内路径照旧。
- 标题带 `data-id`（与锚点 `id` 相同）、`markdown-heading` 类和末尾的永久链接（上游 c6959ea6）。脚注列表的隐藏标题跳过。
- 代码块：复制按钮是真 `<button>`；语言标签取自 shiki 写在 `pre` 上的 `data-language`（此前一直是空的）；每行多一层 `.code-line[data-line]`。mermaid 块不动。
- 行号不进文本：数字由主题 CSS 的 `.code-line::before { content: attr(data-line) }` 画，行与行之间的换行原样保留。没写这段样式的主题、RSS 阅读器看到的还是原来的代码，选中复制也不带行号。上游 95ae35e0 把行号写成了文本，这里没有照搬。
- 代码块外壳保持 `pre.code-block-wrapper > (div.code-header + code)`。第三方的 DreamCat 用正则按这个形态认代码块，改了它的代码块样式和复制就断。`<div>` 进 `<pre>` 不合内容模型，各浏览器解析一致；想要外壳合规的主题在渲染后自己挪，`vanblog` 主题就是这么做的。
- 容器标题带类型类，行内代码带 `code-inline`。
- 取码与复制的客户端行为收在 `lib/markdown/code-copy.ts`，取的就是 `code.textContent`。
- 只有名字的行内指令和叶子指令按原文输出。`remark-directive` 升到 4 之后，指令名只要求不是空白和标点，正文里 `注意:这是正文`、`时间 12:30 出发` 的冒号和后面的词会被当成指令吞掉（3.x 只认 ASCII 字母开头的名字，`abc:def` 同样会丢）。新增 `remarkBareDirective` 把这类指令还原成文字，服务端渲染和后台编辑器预览都过这一步；带 `[内容]` 或 `{属性}` 的指令不变。
- `pnpm --filter vanblog-app test:markdown`：34 条，钉住管线输出，其中一条照 DreamCat 认代码块的正则核对一遍，6 条钉住「冒号后面的词不被吃掉」。

顺带修掉的三处：`base` 主题的自定义别名路由不认带前导斜杠的 pathname（一直 404）；后台编辑器预览暗色下代码块深底配深字；`vanblog` 主题的友链页没走主题对齐层。`scripts/test/e2e-browser.mjs` 改按可访问名（`button[aria-label="切换主题"]`）定位明暗切换按钮，不再依赖 svg 上的 `aria-label`。

### 内置 Artalk（`prod-artalk`）

此前在 `/setup` 里启用内置 Artalk 之后，容器重启就起不来；修好之后评论也发不出。五处一起修，`scripts/test/e2e-artalk.sh` 从 `/setup` 走到评论数出数（20 项）：

- 就绪探测打的是 `/`，Artalk 2.10 返回相对地址 `./sidebar/` 的 302，BusyBox wget 跟不了，30 秒后整个容器 `exit 1`。改打 `/api/v2/conf`。
- Artalk 2.9 起，没给工作目录会迁到 `~/.local/share/artalk`，评论库落在容器内的用户目录，不在 `artalk_data` 卷里。entrypoint 和向导调用 `artalk` 时都带 `-w /data/artalk`。
- 向导把配置写到 `/data/artalk/artalk/artalk.yml`，entrypoint 读的是 `/data/artalk/artalk.yml`，重启后又生成一份。统一成后者。
- 向导只建了 Artalk 管理员，没建主题点名的站点（Site not found）。entrypoint 把后台填的站点名作为 `ATK_SITE_DEFAULT` 传入，Artalk 启动时补建。
- Dockerfile 按构建平台的架构下载 Artalk（此前只有 amd64），版本 `v2.10.1`。
- CI 发布 `prod-artalk`（`prod-artalk-latest`、`<版本>-prod-artalk`、`prod-artalk-edge`），Test Build 每次拿当次构建的镜像跑 `scripts/test/e2e-artalk.sh`。
- `dev-artalk` 镜像启动不了 Artalk：启动段抽成 `docker/artalk-sidecar.sh`，`entrypoint.prod.sh`、`entrypoint.dev.sh` 共用。

### 修复

- 切回旧主题时端出过期页面：theme host 在主题重新激活时清它的页面缓存。
- 不再做 HTML 消毒：删 `base`/`vanblog` 两主题的正则黑名单 `sanitizeHtml` 及其单测与全部调用点，渲染结果直出。定性为作者可信前提（正文由管理员/作者撰写）；将来开放多作者或导入不可信内容须重新立项，落点在平台管线入口。前置结论：唯一 raw HTML 入口是正文 markdown 里的手写原生 HTML（管线 `allowDangerousHtml` + rehypeRaw），`rendered.html` 本就未消毒。
- `base` 主题：取不到、未发布、私密的文章页返回真 404。
- `vanblog.sh uninstall` 不再连备份一起删（v1.2.1），带单测 `scripts/test/vanblog-uninstall.test.sh`。
- Caddy 给 `/api/*` 的 JSON 响应加 `Cache-Control: no-store`，外层 CDN 不会缓存已登录用户的响应。
- Caddy 给 `/api/files/*` 加 `Content-Security-Policy: default-src 'none'; sandbox` 与 `nosniff`：带脚本的 SVG 被低权限作者（`article:` 权限即可上传 media）传上来、再有人直开文件 URL 时，脚本不再以本站源执行；`<img>` 嵌入不受影响。与「正文不消毒」无关——那是作者可信，这是上传面。
- `vendor-sync sync-headers` 对没有 `UPSTREAM:` 行的文件头会写出重复的 `/*`；`metrics` 的漂移敞口连克隆里的远端分支一起数（克隆的 `HEAD` 停在 pinned 时不再恒为 0）；`check` 不再把点开头的本地文件（`.metadata_never_index` 这类）算成孤儿。
- eslint 配置给 theme host 补上 `AbortSignal` 全局。

### 开发

- `make -C vault pbtypes`：不起服务也能生成 PocketBase 的 JSVM 类型声明（`vault/pb_data/types.d.ts`）。`vault/pb_hooks/lib/vanblog.d.ts` 的引用路径改到 0.40 的位置。
- `theme-init.mjs` 给新主题的 `package.json` 改名（`@vanblog/theme-<name>`）。
- Dockerfile 新增 `workspace-manifests` 阶段，依赖层预拷 `themes/` 下所有 `package.json`：往镜像里加第三个主题不用再改 Dockerfile。
- `pnpm-workspace.yaml` 改显式枚举 `themes/base`、`themes/vanblog`：被 `.gitignore` 排除的 `themes/dreamcat/` 本地副本（规范源独立仓）不再被根 `pnpm install` 扫进根 lockfile；`theme-init` 自动把新主题登记进显式列表，新增 `scripts/dev/sync-dreamcat.sh` 同步独立仓副本并独立安装。
- `.dockerignore` 排除 `vault/pb_data`、`vault/bin`、`.env`、`.mcp.json`、`refs/` 和 OCR 配置。
- CI 增加主题单测、管线单测和 `vanblog.sh` 卸载的单测。
- shellcheck 0.12 的 SC2337（`pipefail` 下 `cmd | grep -q` 的退出码有竞态）四处改成 `grep -q … < <(cmd)`：`vanblog.sh`、`scripts/test/e2e-journey.sh` 各一处，`scripts/test/install-test.sh` 两处。
- KaTeX `0.16` → `0.19`（app 与 base/vanblog 主题；管线单测 38/38 通过）。依赖评估结论：TypeScript 停 5.9（7 被 `astro check` 拒绝，6 让 app check 在 `app/src/lib/**` 大面积报错）、pnpm 停 10.28（12 移除 `shamefully-hoist`，锁定区代码靠提升模块解析）、`@types/hast` 仍钉 3.0.4（3.0.5 收紧 `Properties` 类型，修复点在锁定区）。根 `package.json` 显式加 `typescript` 与 eslint astro 插件，不再靠 hoist 与自动装 peer（后者会选到 TS 7 导致 eslint 直接失败）。

### 文档

- `docs/guide/reverse-proxy.md`：套在反代后面要配置 `TrustedProxy.Headers`，否则审计日志记的是边缘 IP。
- `docs/guide/comments-artalk.md`：启用后要重启容器、数据在卷里的位置、手动建管理员要带 `-w`。
- `docs/reference/themes.md`、`docs/developer/theme-implementer-guide.md`：Astro 7 与主题契约 2；新增 §6.5「Markdown 渲染结果里有什么」（主题要出哪些样式、复制怎么绑）。`docs/developer/vendor-islands-design.md`：本轮的偏离对照与审计指标，Markdown 几行改成管线口径，并更正了「div 入 pre 被解析器强制闭合」的误记。`TODO.md` 按处置结果重写。
- `docs/guide/comments-artalk.md`、`docs/guide/demo.md`、`README.md`、`docker-compose.yml`：`prod-artalk` 的镜像 tag。
- 文档站构建告警清零：i18n 集合种空 `zh.json` 占位（Starlight 恒查该集合）、404 改走本站 `src/pages/404.astro` 并关内置路由（docs 条目 `404` 与 `[...slug]` 冲突且不生成根 `404.html`）、`` ```caddyfile `` 注册最小 TextMate 语法恢复高亮（shiki 无此语法）。

## [0.54.0-corn.x] — 2026-06 起（重构主线）

### 架构

- 三服务重构：Caddy（路由/TLS）+ PocketBase（数据/API）+ Astro Theme Host（前台/后台 SSR）。
- 单容器 All-in-One；pb 只绑内网，所有外部流量经 Caddy。
- 迁移：ZIP 导入/导出（`POST /api/vanblog/migrate/import`），读取上游 MongoDB 集合并归档不兼容数据。

### 主题系统

- 三层模型（L0 后端 / L1 平台层 / L2 主题），`@vanblog/base/*` 引用。
- 旗舰主题 `vanblog`（原版前端迁移）+ 兜底主题 `base`；`site.activeTheme` 运行时切换。
- 主题/调色盘选择器（后台实时预览）；用户主题持久卷 + 内置只读合并，fsnotify 自动重扫。

### Pack 生态

- Pack 可插拔扩展：`pack.json` + `pages/` + `hooks/` + `migrations/*.js` 自声明集合。
- 内置 Pack：bookmarks / moments / online / live2d-companion。
- CLI：`vanblog.sh pack list|status|plan|inspect|add`、`pack theme install|remove|list`。

### 评论

- Artalk 集成：内置 sidecar（在 `/setup` 向导里启用，由 `site.commentsProvider` 驱动，需 `prod-artalk` 镜像）或外部容器（`VANBLOG_ARTALK_UPSTREAM`）。
- 评论 provider 收敛为 Artalk（移除 waline/giscus）。

### 媒体 / 图床

- S3 兼容对象存储（`site.s3Config` 同步 pb settings，上传自动切后端）。
- 图片归一化：BMP/TIFF/AVIF → WebP/AVIF（`site.mediaConfig`），SVG 直传。

### 内容

- 文章：草稿、分类、标签、自定义 pathname、回收站（软删除 + 恢复）、RSS、搜索、归档、时间线。
- 版本/修订：revisions 集合 + 自动捕获。

### 安全

- On-Demand TLS + `allowedDomains` 白名单（Setup 后空=拒绝）；`:8080` 纯 HTTP 应急管理端口。
- HTTP_ONLY 外置反代模式（`VANBLOG_HTTP_ONLY=1`）。

### 开发者体验

- dev 镜像：Go/Node 运行时 + 源码 + MCP（admin-only）+ Skill + 内置 pi agent。
- Go SDK + JSVM 扩展边界文档；`@vanblog/sdk` TypeScript SDK。
- CI：golangci-lint（11 linter）、`go test ./...`、test-build、release（ghcr prod+dev 双架构）。

### 早期（2026-06 之前，从原版继承的历史版本）

`v0.10.0` ~ `v0.54.0` 为原版 mereithhh/vanblog 的历史版本，记录见原仓库与 [GitHub Releases](https://github.com/CornWorld/vanblog/releases)。
