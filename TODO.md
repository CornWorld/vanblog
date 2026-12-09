# TODO

记两类事：本仓库自己查出来的问题，和对齐上游 [Mereithhh/vanblog](https://github.com/Mereithhh/vanblog) 时值得跟的改动。做完就删行。标 `⚠ 禁区` 的项落在 `AGENTS.md`「禁区（不要改）」列出的路径里，动手前先定流程。

上游评估的基线：vendor 钉在 `4b48850`，之后上游有 101 个提交（到 `81b868f4`，2026-10-24）。评估过、不用动的提交列在最后，不必重看。

## 1. 安全与数据

- [ ] **私有分类不生效。** 分类的 private / password 只存在于 schema 和后台勾选框。文章的可见性规则只看文章自己的 `private` 字段，`vault/internal/article/unlock.go`、`visibility.go` 里没有分类这一维，私有分类下的公开文章照常可见。实现形态（规则里关联分类，还是写入时传播到文章）要先定。涉及 `vault/pb_migrations/`。
- [ ] **`vanblog.sh uninstall` 连备份一起删。** `backup_vanblog` 把 `vanblog-backup-*.tar.gz` 写在 `$VANBLOG_BASE_PATH` 下，卸载时整个目录 `rm -rf`。上游同款修复：79e5da02。
- [ ] **`/api/*` 的 JSON 响应没有 `Cache-Control`。** admin 页面由 middleware 兜底了 `no-store`，Caddy 转给 PocketBase 的 `/api/*` 却没有任何缓存头，外层 CDN 开全缓存时会缓存已登录用户的响应。`vault/internal/caddy/cache.go` 里已有 `CacheNoStore` 常量，没人用。上游同款：8c54e657。
- [ ] **Markdown 里的页内锚点也在新标签页打开。** `app/src/lib/markdown/plugins/rehype-enhance.ts` 给所有 `<a>` 加 `target="_blank"`，不排除 `#` 开头的，点脚注会开新窗口。上游同款：a71d825f。`⚠ 禁区`
- [ ] **反向代理后的访客 IP 没有文档。** 审计日志用 `e.RealIP()`，PocketBase 只认 `settings.TrustedProxy.Headers` 里配置的头，默认是空表。套在 Cloudflare 或别的反代后面，记下来的是边缘 IP。在 `docs/guide/reverse-proxy.md` 补一段。上游同款：372a95be。
- [ ] **Markdown 消毒要过一遍对抗样例。** `themes/vanblog/src/lib/sanitizeHtml.ts` 是正则黑名单（比上游修后的更严），畸形属性的大小写、斜杠变体没系统测过。先写一组样例跑，再决定换不换成解析器白名单。

## 2. 发布与运维

- [ ] **CI 不发布 `prod-artalk`。** `release.yml` 和 `test-build.yml` 的矩阵都只有 `prod`、`dev`，要用 Artalk 只能自己 build。二选一：矩阵里加上，或者别再在文档里把它当正式镜像。另外这个 target 只下载 linux/amd64 的 Artalk，arm64 跑不了。
- [ ] **文档站构建有两类既有告警。** 每个页面都报一次 `Duplicate id`（`docs/.site/src/content.config.ts` 的 `docsLoader()` 和 Starlight 自带的那份各加载了一遍，后者覆盖前者）；`caddyfile` 代码块没有语法高亮。都不影响构建。
- [ ] **`prod-edge` 镜像停在 10-20。** 10-22 那次 Test Build 因 npmjs 503 失败，之后 main-go 又进了提交。重跑一次。
- [ ] **v1.0.0 之后有 14 个提交没发版**（截至 2026-12-09）。
- [ ] **文档站的自定义域名还没绑。** 站点在 `vanblog-docs.pages.dev`（Pages 项目 `vanblog-docs`，Direct Upload，没连 Git）。`docs.vanblog.corn.im` 的 CNAME 和项目上的自定义域名绑定都还没做。另外现在每次改文档要手动 `wrangler pages deploy`，想自动化就给 `docs.yml` 加一个带 `CLOUDFLARE_API_TOKEN` 的部署步骤。
- [ ] **文档站镜像目录要不要继续跟踪。** `docs/.site/src/content/docs/` 有 32 个文件在跟踪中，每次改文档都跟着一份副本进提交。`docs/.site/setup.sh` 和 `docs/.site/.gitignore` 说它是构建产物，但提交历史里是有意一并提交的。不想要就用 `git rm -r --cached docs/.site/src/content/docs` 解除跟踪。
- [ ] **`docs/reference/pb-jsvm-types.d.ts` 是从 PocketBase 0.39.5 导出的**，运行时已经是 v0.40.4。重新导出，或者删掉改成指向 PocketBase 官方类型。
- [ ] **ARM 镜像没在真机上验证过。**
- [ ] **`theme-init.mjs` 脚手架流程没验证过。** 它只改 `theme.json`，复制出来的 `package.json` 里 name 还是 `@vanblog/theme-base`，和 base 重名。`pnpm install` 会不会报错没测过（本机没有依赖）。作者手册 §1 的 Quick Start 依赖这条流程。
- [ ] **往镜像里加第三个主题的流程没验证过。** Dockerfile 的依赖层只预拷了 `themes/base`、`themes/vanblog` 两份 `package.json`。
- [ ] **本机只装了文档站的依赖**，app 和主题在这台机器上构建、跑 `astro check` 之前要先 `pnpm install`。`pnpm-lock.yaml` 上那处未提交的改动是 `themes/dreamcat` 的 importer（本地开发副本带的），不该进提交。
- [ ] **oci-sg-1 上的 `vanblog:dev` 镜像是旧的**（10-30 的记录：8 月 31 日的二进制）。先确认还在不在。

## 3. 对齐上游

动 vendor 之前先跑 `node scripts/dev/vendor-sync.mjs affected 4b48850..upstream/master`，它按同步策略把受影响的本地文件分组。vendor 文件头写了「上游 fix → 对本文件 apply patch」。

### 主题（`themes/vanblog/src/vendor/`）

- [ ] 3df99629 + 023f60f9：分页可输入页码直达，越界或非整数忽略。`PageNav.tsx` 整个没有这块。
- [ ] 7f53a481：分页到头时「‹」「›」不可点。`PageNav.tsx` 的 renderBtn 忽略 disable 参数。
- [ ] bd27b45c：亮色模式下当前页码没有区分度。`PageNav.tsx`。
- [ ] 39644137：导航当前项和分页当前页加 `aria-current`。`NavBar*.tsx`、`PageNav.tsx`。
- [ ] 72a9ff27：移动端站点名在整个 header 行居中。`NavBar.tsx`。
- [ ] c6959ea6：标题悬停出永久链接，目录项是可键盘操作的真链接。`rehype-enhance.ts`（`⚠ 禁区`）+ `MarkdownTocBar.tsx`，目录项现在是 div + onClick。
- [ ] 30dd8a58：目录跳转前先等上方的 lazy 图片加载完。`MarkdownTocBar.tsx`。
- [ ] 09fd3faa：目录里正确显示带公式的标题。`themes/vanblog/src/lib/toc.ts` + `MarkdownTocBar.tsx`。未复现。
- [ ] 34a53e92：全站字数按编辑器口径算（CJK 每字 1，英文按词）。`themes/vanblog/src/pages/timeline.astro` 现在用 `content.length`。
- [ ] 95ae35e0：公开页代码块显示行号。`rehype-code-block.ts`（`⚠ 禁区`）+ 主题 CSS。
- [ ] 42a5ea69 / d9709ccf / 0a467331：键盘无障碍——搜索弹窗、分页、header 按钮、复制代码。涉及 SearchCard、PageNav、NavBar、AdminButton、RssButton、ThemeButton；复制按钮现在是 span。
- [ ] c15efc25：iOS Safari 点搜索能聚焦输入框。`SearchCard.tsx`。
- [ ] 13ff92b2：搜索框加 `type=search` 和 Safari 属性，清除按钮去掉 scale 动画。`SearchCard.tsx`。
- [ ] d9087b3e：评论数没取到前不显示假 0。`PostCardTitle.tsx` 先渲染 0，再由 `CommentArtalk.tsx` 异步填。
- [ ] 20912592：加密文章的提示文案，「文章已解锁」改成「文章已加密」。`UnLockCard.tsx` 一行。
- [ ] 727034f8：文章底部标签前加图标。`PostCardBottom.tsx`。
- [ ] 2b08bd42：手机端目录抽屉（可选）。`PostCard.tsx` 里已有简化版 TocMobile。
- [ ] 3802b53f：GA 脚本推迟到 window load 之后（可选）。`themes/vanblog/src/layouts/BaseLayout.astro` 现在是 `async`。

### 后台与平台

- [ ] 52efe44f：每页文章数做成站点设置（上游钳 1–50）。现在 `themes/vanblog/src/lib/home.ts` 的 `perPage` 默认 5，写死。要加字段、后台表单（`⚠ 禁区`）、主题首页传参。
- [ ] 01d7344c：分类可排序。categories 加 order 字段，后台加上下移，导航和分类页按它排。涉及 `vault/pb_migrations/` 和 `app/src/pages/admin/categories.astro`（`⚠ 禁区`）。
- [ ] b35d023e：分类可隐藏。加 hidden 字段，导航、分类页、sitemap 过滤。涉及路径同上。
- [ ] 3a94e2a0：文章题头图。og:image 已经按 `posts.meta` 的 cover / image / ogImage 出了，缺后台编辑字段和文章页头部展示。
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

## 评估过、不用动的上游提交

- **已覆盖**（本仓已有等价实现或结构性规避）：2a748fd5 6aedc2e6 1031d29f 0138d30d 2aa91dc1 31dd250d aa4d5301 1f89b7e9 34bcbcbe 96df12e5 14c45c41 6b6d3b22 70a4636b ceff6d7c 81b868f4 d34ee41b 6f190091 5bc9a682 1cd8ca49 8728af40 fe9f8ace b423c432
- **不适用**（原版技术栈特有或功能不存在）：9e76a6d0 8743663c 5b5168fc 736311ad 6bbb7353 1e8e6b1a dee0cebc 43a13e73 d63aa163 41b44e32 adfa354c 235780ff f9e918f8 94fae32b bd5578b0 7230fe7b c1a3f9f4 f3df3699 1a327660 f38986eb 1fe039ca bb13bad2 6955dcf3 597b72bd b8414d9e e14e5413 80bb71cd 3143bac9 a6bd91d1
- **没展开**（原版仓库的文档或内部代码）：35be3d76 e4a73ff0 ccd708ce 27978cd0
