# TODO

记两类事：本仓库自己查出来的问题，和对齐上游 [Mereithhh/vanblog](https://github.com/Mereithhh/vanblog) 时值得跟的改动。做完就删行。标 `⚠ 禁区` 的项落在 `AGENTS.md`「禁区（不要改）」列出的路径里，动手前先定流程。

上游评估的基线：vendor 钉在 `4b48850`，之后上游有 101 个提交（到 `81b868f4`，2026-10-24），其中 47 个动了 `packages/website`。2026-12-10 处置完了主题面：27 个条目单独记 `sha` 跟进到 `81b868f4`，没搬的列在 §3。同一天把 Markdown 的结构性标记（标题、链接、代码块、行号）从主题层下沉进了平台管线，`base` 主题和后台编辑器预览跟着好了。评估过、不用动的提交列在最后。

## 1. 安全与数据

- [ ] **私有分类不生效（锁定）。** 分类的 private / password 只存在于 schema 和后台勾选框。文章的可见性规则只看文章自己的 `private` 字段，`vault/internal/article/unlock.go`、`visibility.go` 里没有分类这一维，私有分类下的公开文章照常可见。实现形态（规则里关联分类，还是写入时传播到文章）要先定。涉及 `vault/pb_migrations/`。2026-12-10 定向：继续锁定，只标状态。
- [ ] **devseed 种子数据的时间戳从未种入。** `vault/internal/devseed/seed.go:338-339` 的 `rec.Set("created"/"updated", now)` 对 autodate 字段是静默 no-op（pb autodate 的 FindSetter 返回 noopSetter），种子文章 created/updated 实际是入库时刻。2026-12-26 上游审计顺带发现；feed 的零值回退（PR #19）兜住了表现，修正要走 `SetRaw` 并复验种子产物。

## 2. 发布与运维


- [ ] **文档站部署没自动化。** 站点在 `docs.vanblog.corn.im`（Pages 项目 `vanblog-docs`，Direct Upload，没连 Git）。现在每次改文档要手动 `wrangler pages deploy`，想自动化就给 `docs.yml` 加一个带 `CLOUDFLARE_API_TOKEN` 的部署步骤。
- [ ] **pb 宕机窗口的空壳页会被主题 memoryCache 缓存 5 分钟。** routeRules 列表页缓存（`/`、`/archive`）的键只看 URL，pb fetch 软失败时主题仍渲染 200 空壳（`getSite failed, returning cached/default`），这些壳会被当正常响应入缓存；pb 恢复后匿名访客最长还要吃满 maxAge+swr（2026-12-26 本地 prod 实测；文章页 404 已由 PR #20 经 `Astro.cache.set(false)` 排除）。修法方向：列表页 pb 数据请求失败时 `Astro.cache.set(false)` 或让壳页带 no-store（需同步调整依赖无 pb 渲染缓存的 `app/test/cache-e2e.test.mjs`）。2026-12-26 记。
- [ ] **PocketBase 生成的 `types.d.ts` 自带 3 处类型错误。** `make -C vault pbtypes` 之后对这个文件跑 `tsc`（关掉 `skipLibCheck`）可以复现：第 1400 行缺 `declare`、`rootFS` 和 `fieldWithType` 两个接口继承不兼容。给 `pb_hooks` 配类型检查时要开 `skipLibCheck`。2026-12-11 复核仍是同样 3 处；生成器（`vault/cmd/pbtypes`）是逐字节拷贝 PB 内嵌文件，打补丁会与 PB 运行时自写版本分叉，暂不改生成器。
- [ ] **ARM 镜像只在 Docker Desktop（Apple Silicon）上验证过。** 构建、旅程、Artalk 链路都跑通了；别的 ARM 机器没试。
- [ ] **oci-sg-1 上的 `vanblog:dev` 镜像是旧的。** 2026-12-11 复核：镜像还在（`e11a8ececde0`），构建于 2026-08-30（无 revision 标签），同机 `prod-latest` 是 2026-10-14 的 v1.0.0。需要时在该机重建。
- [ ] **`@types/hast` 钉在 3.0.4**（`app/package.json` 精确版本）。2026-12-11 实测：松绑到 ^3.0.4（解析 3.0.5）后 app `astro check` 出现 3 个错误，收紧点在 hast `Properties`（`className`/`rel` 按数组类型），出错文件是 `app/src/lib/markdown/plugins/class-names.ts`、`rehype-enhance.ts`（⚠ 禁区）。松绑前先解禁区把那两处赋值改数组化。另注：@types/hast 没有 4.x，最新就是 3.0.5。
- [ ] **TypeScript 7 是工具链硬限制,天花板在 6。** 2026-12-11 已把 TS 5.9→`^6.0.3`（5 个 manifest,sdk 的 `test:models:types` 脚本加 `--ignoreConfig` 应付 TS5112；app/base/vanblog 的 `astro check`、sdk 两套测试、markdown 单测、eslint、文档站构建全过）。TS 7.0 被 `astro check` 明确拒绝（experimental 要等 7.1+ 的 `@astrojs/ts-content-mapper`),且 `typescript-eslint` peer 不支持 7.0,等上游版本落地后再评。pnpm 同日 10.28→12.29（`publicHoistPattern: ['*']` 写 workspace yaml、`minimumReleaseAge: 0`、`allowBuilds` 四项、Dockerfile 钉子同步）,冻结安装与全套 check 通过。

## 3. 对齐上游

动 vendor 之前先跑 `node scripts/dev/vendor-sync.mjs affected 4b48850..origin/master`，它按同步策略把受影响的本地文件分组。两个 ref 要在 `refs/mereithhh-original` 这个克隆里存在：先 `git -C refs/mereithhh-original fetch`，区间写 `origin/master`（克隆的 `HEAD` 不会跟着动，主仓的 `upstream/master` 在克隆里看不见）。vendor 文件头写了「上游 fix → 对本文件 apply patch」。

### 主题（`themes/vanblog/src/vendor/`）

（主题面整体对齐至上游 `81b868f4`；上游 v2.1+ 的结构性改版不整套跟，只挑行为修复，评估结论见文末「已评估」节）
- [ ] 4bb71dc1：图片加载失败分场景兜底（上游 ResilientImage：头像→站点图标/姓名首字、封面→主题插图）。本仓 `ImageBox` 只有统一 errorImg 占位（`themes/vanblog/src/vendor/ImageBox.tsx` 的 onError），无按场景兜底。

### 后台与平台

- [ ] 52efe44f：每页文章数做成站点设置（上游钳 1–50，**锁定**）。现在 `themes/vanblog/src/lib/home.ts` 的 `perPage` 默认 5，写死。要加字段、后台表单（`⚠ 禁区`）、主题首页传参。
- [ ] 01d7344c：分类可排序（**锁定**）。categories 加 order 字段，后台加上下移，导航和分类页按它排。涉及 `vault/pb_migrations/` 和 `app/src/pages/admin/categories.astro`（`⚠ 禁区`）。
- [ ] b35d023e：分类可隐藏（**锁定**）。加 hidden 字段，导航、分类页、sitemap 过滤。涉及路径同上。
- [ ] bdf10c19：后台加 GA ID 字段，粘贴时自动规范化。schema 有 `gaAnalysisId`，主题会消费，后台 `site.astro` 没有入口（`⚠ 禁区`）。
- [ ] b7f4c8bc：标签输入一次粘贴多个，逗号、分号、换行分隔。`app/src/pages/admin/edit/[id].astro`（`⚠ 禁区`）。
- [ ] 3cb46f66：社交链接支持自定义类型（自选 label 和图标）。`SocialItemSchema` 放宽，后台行编辑器，主题 `SocialIcon` 兜底。
- [ ] a61134fe：换域名后一键改写文章里的旧图链。现在只有导入时改写。`vault/internal/` 加管理端点，再加后台入口（`⚠ 禁区`）。
- [ ] 39a46e99：编辑器加固——`<!-- more -->` 后回车卡死。`app/src/components/ByteMdEditor.astro`。未复现。

### 要先做产品判断

- [ ] c8ab8ef4：auto 模式下跟随系统深浅色。本仓现在是「夜间规则或系统偏好」，晚上用浅色的用户会被判成 dark。首帧前应用已存主题这点本仓已有。要不要按上游改，和调色盘「最后点击者生效」怎么统一，需要先定。
- [ ] 2d3282ea：自定义页面的目录索引和查询串规则。等自定义页面功能做了再对照。

## 4. 功能缺口

相对原版的功能清单，还没做的：

- [ ] 标签批量操作、合并
- [ ] 定时发布
- [ ] 多语言（i18n）
- [ ] 自定义页面
- [ ] theme host：按主题统计的请求量、加载时间、内存（可观测性）；跨主题 session 没实测
- [ ] 主题 Marketplace（没有分发渠道）
- [ ] 锁定文详情页有水合竞态：`scripts/test/e2e-browser.mjs` 的 H1 能复现（React #418/#423），现在登记为已知缺陷、不门禁。SSR 输出是对的，失败只在客户端水合

## 评估过、不用动的上游提交

- **已覆盖**（本仓已有等价实现或结构性规避）：2a748fd5 6aedc2e6 1031d29f 0138d30d 2aa91dc1 31dd250d aa4d5301 1f89b7e9 34bcbcbe 96df12e5 14c45c41 6b6d3b22 70a4636b ceff6d7c 81b868f4 d34ee41b 6f190091 5bc9a682 1cd8ca49 8728af40 fe9f8ace b423c432 89446841（2026-12-14 实测 Shiki 内置 `asm`/`mipsasm`/`riscv` 双主题高亮，`armasm` 优雅降级 `plaintext`，已补 `app/test/markdown.test.mjs` 回归测试）
- **已跟进**（2026-12-10，主题面跟进到 `81b868f4`）：3df99629 023f60f9 7f53a481 bd27b45c 39644137 72a9ff27 c6959ea6 30dd8a58 09fd3faa 34a53e92 42a5ea69 d9709ccf 0a467331 c15efc25 13ff92b2 d9087b3e 20912592 727034f8 3802b53f；2026-12-13/14 跟进 `3a94e2a0`（文章题头图 `ArticleCover`）、`4b4c28ad`（首页摘要 `articleOverviewMarkdown` 补全跨界行内链接）、`14d38643`（友链/关于页文案经 `theme.json` settings 可配置）、`2b08bd42`（手机端右侧悬浮目录抽屉 `TocDrawer`）、`36d00398`/`627890da`/`83e76931`（编辑器 Mermaid 预览隔离与残留测量节点清理）、`42234777`（窄屏编辑器常用格式工具行）、`d82d947c`（回车/粘贴自动补行尾双空格开关）
- **已跟进**（2026-12-15，上游 `93782cfb..39bad44c` 中挑的行为修复）：`bd28bd98`（Viewer 计数 guard 由 hasInit 一次性改为 id+shouldAddViewer+initial 键控，在本仓 SSR initial 语义下适配）、`5a518473`（`articleExcerpt` 围栏/行内代码内的 `<!-- more -->` 不再误切、截断边界代理对守卫，`findExcerptDivider` 无依赖重写；`scroll.ts` duration=0 守卫 + AbortSignal）
- **已跟进**（2026-12-26，上游 `39bad44c..05b546f8`，v2.6.2–v2.11.1 共 72 提交，PR #19/#20）：feed 时间语义（审计 `88c03e6a` 时核对上游 `rss.provider.ts` 既有的 `updatedAt || createdAt`：RSS pubDate 与 Atom entry updated=updated||created、零值回退 created；feed 级 updated 本仓自选「各条最大值，全零回退当前时刻」——上游实际取生成时刻，更贴合「最后内容更新」语义；改动落 `vault/internal/rss/rss.go` 的 `effectiveUpdated`/`latestUpdated`）；customCss `</style` 逃逸防护（照抄上游 `444429a9` 的 inlineStyle，`themes/vanblog/src/lib/inlineStyle.ts` + 7 例单测；dreamcat 同款注入点在独立主题仓 `vanblog-theme-dreamcat@52eb28c` 落地）；阅读计数/评论数宽度预留防 CLS（上游 `a9e9c8ba` 纯 CSS 落法 4ch/3ch + nowrap + tabular-nums，本仓无 `data-post-type` 钩子改用结构选择器，Viewer 状态逻辑不动）；routeRules 文章页缓存键按主题区分（本仓自查：`themes/shared-config.mjs` 原统一写 `/posts/[id]`，对应 `base`/`dreamcat`/`theme-init` 的正文路由，但在 `vanblog` 主题指到了 301 兼容桩、规范路由 `/post/[id]` 从未命中 SWR；改为 `sharedAstroConfig` 支持 `postCacheRoute` 参数，默认 `/posts/[id]`、`vanblog` 传 `/post/[id]`，Astro 7 `matchCacheRoute` 三主题实证；文章页进入缓存后同时补齐锁定文、非公开、登录态与 404 的 `Astro.cache.set(false)` 排除，堵双向缓存投毒与 404 刷爆 LRU/阻塞管理员预览，`vanblog`/`base` 随 PR #20 落地，dreamcat 独立主题仓同步 `65b2bb4`，`app/test/cache-e2e.test.mjs` 补 404 不入缓存回归用例）
- **已评估（2026-12-13，上游 `81b868f4..93782cfb`，含 v1.0.0–v2.0.1）**：
  - 安全与缓存边界本仓已结构性覆盖：`#611/#613`（`article/unlock.go` 拒绝空密码与 private、`enrich.go` 匿名脱敏、`feed/visibility_test.go`）、`1be646aa`（`caddy` `/api/files/*` 已配 `CSP sandbox` + `nosniff`）、`v2.0.1` 缓存策略（`caddy/static_routes.go` 对 `/_astro/*` 走 `file_server` + `immutable` 缺文件直接 404，稳定静态走 `must-revalidate`）。
  - GEO & JSON Feed 已在 Go 侧落地：`vault/internal/feed/geo.go` 新增 `/llms.txt`、`/llms-full.txt`、`/feed.json`（JSON Feed v1.1）与 `/post/{slug}.md`（统一走 `article.FindPublicPosts` 防泄露）并纳入 Caddy `feedRootPaths` 与 `ReservedPaths`。
  - 其余上游 v1/v2 大改（SQLite/Drizzle、Vite+React 19 后台重写、Next.js 改动、11 套主题/12 款插件市场、WebMCP）与本仓 Go+PocketBase+Astro 架构分叉，按本仓路线图评估，不直接照搬。
- **已评估（2026-12-15，上游 `93782cfb..39bad44c`，含 v2.1.0–v2.6.1 共 30 提交）**：
  - 不适用（架构分叉）：OTA 签名热更新（`b0d27cd0`、`fce83d1b`）——上游原地换 dist 自重启，本仓镜像 tag 分发与回滚；内置 Agent/MCP/AI 连接（`c609f481`、`bb50f546`、`380931fe`、`0c836f6b`、`032e8388`、`fe916c10`）——上游后台 harness + 50 个 MCP 工具，本仓开发环境 pi bridge（`scripts/dev/agent-rpc-bridge.sh`）且后台在锁定区；Theme Engine v2 六套壳、Research Folio、hexo-bridge（`8a3a1837`、`a07ed7c9`）与主题/Studio 视觉整套改版（`05f2846a`、`153be7be`、`448d7fc3`、`119c2095`）——本仓主题契约与 theme host 路线不同，vendor-sync 的 replay/manual 组大面积结构性漂移，只挑行为修复不做整套对齐。
  - 已覆盖：静态备份守卫（`c609f481` 的 `guardUploadStatic` 拦 `/static/backups`）——本仓备份走 admin API（`vault/internal/admin/backups.go` 的 `/api/vanblog/backups/*`），不在 Caddy 静态根下；SEO（`e0b8bd60`）——`/sitemap.xml` 与 llms 端点已有（`vault/internal/feed/`），SoftwareApplication JSON-LD 是上游营销站；深色代码块（`4d815dd9`）针对 tokyo-night/atom-one-dark 两套主题代码，本仓用 github-light/dark（`app/src/lib/markdown/config.ts`，锁定区）；媒体分页与 img 关键词搜索（`3e85a5ff`）是上游 admin 的参数名 bug，本仓无 keyword 参数面且后台在锁定区。
  - 未跟的小项：`bd28bd98` 的 sticky sidebar cleanup（try/catch 包 destroy、`no-submenu` 类随复跑切换）——本仓 `NavBar.tsx` 的 destroy 无 try/catch、`AuthorCard`/`MarkdownTocBar` 未 destroy，低优先；`4bb71dc1` 其余（Markdown 面底色统一为纯视觉、站点时区日期本仓无 `siteDateFormatter` 对应物、移动端 Sakana 挂件避让本仓无此挂件）。
  - 代码 review 发现（2026-12-15，逐 hunk 审）：做得好的——OTA 清单 Ed25519 验签 + sha256 双检（`ota.crypto.ts`/`ota.provider.ts:356,588`）、Agent 写操作审批 TTL 15 分钟且只读工具白名单 fail-closed（`agent.harness.ts`/`mcp.provider.ts` 的 `MCP_READ_ONLY_TOOLS`）、AI 密钥响应掩码 + 按 baseUrl 隔离凭据（`ai.provider.ts:212,231`）、密码比较走 `timingSafeEqual`、JSON-LD 的 `<` 转义（本仓 `BaseLayout.astro:89` 的 `safeJsonLd` 已有同款）。上游残余问题：`guardUploadStatic` 的私目录正则只匹配规范化后的路径，对 `//`、`/./` 等变体与下游 send 归一化不一致的绕过面没测（`staticServe.spec.ts` 只覆盖规范路径，[INFERENCE] 未复现）；OTA 的 `validateTarEntries` 只查条目名不拒符号链接条目（靠签名门兜底）；`wrapUntrustedToolOutput` 未中和正文里的 `</tool_output>`；公开 CMS 导出端点不看 `headlessCmsMode` 开关、靠 private/hide 过滤（与上游 protected 定义对齐，本仓对应面是 `feed/geo.go` 且多一层 `password = ''` delta，无此问题）；外部 MCP 客户端无 SSRF 私网拦截（仅 admin 配置可达，低危）。
  - 代码 review 续审（2026-12-15）：演示站写保护可经直连 MCP 绕过——REST 控制器逐个查 `config.demo`，但 MCP 的 `executeTool`（`mcp.provider.ts` 的 create/update/delete/publish 等写工具）直调 provider、无 demo 检查，harness 层有拦（`agent.harness.ts:526,551`）而直连 `/api/mcp` 没有；演示账号 token 可达时可写。中危，仅影响上游演示部署。其余：`autoApprove` 是前端「修改时不再询问」开关、服务端按请求信任（设计如此，提示注入防护以开关关闭为前提）；DeepSeek 域名重试在 DNS lookup 层做（尾点 FQDN，不重发请求）且有 spec，`modelBase` 拒 URL 内嵌凭据，这是做对的；主题导入支持 admin 填 URL 拉包、无大小/私网限制（admin 边界内低危），builtin 主题不可覆盖的守卫在；admin 的 Agent Markdown 走 DOMPurify 默认配置 + target/rel，合格。
- **已评估（2026-12-26，上游 `39bad44c..05b546f8`，v2.6.2–v2.11.1）**：
  - 不适用（架构分叉/锁定区）：Waline Core 嵌入与 legacy 评论导入（`3bad5655`、`aa1411f3`）——本仓 Artalk 外挂（`docs/internal/comments-system.md`），adapter 锁死 `@waline/core 0.1.0` 的脆弱耦合与 IP/验证码旁路对本仓不存在；moderated replies 只投递一次 / thread visibility（`9235804a`）——通知投递在 Artalk 内、本仓无站内通知，「pending flag + `findOneAndUpdate` 原子认领」模式留作将来做站内通知的参考；INLINE_CSS 首屏（`fd85ddb9`、`444429a9` 的样式内联半边）——本仓 head 阻塞外链 + Caddy immutable（`caddy/static_routes.go`）+ palette 版本化 URL 等价获得，不付 CSP inline 代价；ReadingDesign 阅读主题编辑器（`5f1b64ad`）——palette typography tokens 已有（`vault/internal/palette/routes.go` 的 tokens/typography/components 组装），后台编辑 UI 在锁定区；v2.9 新手引导与社区 AI 签名请求（`fb424b25`、`99c7d0b1` 等）——本仓无出站站点间调用场景（commentssso 是 60s TTL 不透明令牌，`vault/internal/commentssso/manager.go`），上游「签原始字节 + nonce trace 回显 + `redirect:'error'` + host 进签名 payload」的协议骨架留作将来出站调用的模板；v2.10/2.11 官网营销站与交互主题（docs 面，不审）。
  - 未跟的可选项：feed HTML/XSL 浏览预览（`88c03e6a`、`5bf79bb5`）——XSL 半套在浏览器弃用轨道上，长命的是「预渲染 HTML + Sec-Fetch 内容协商 + `?raw=1` 逃生门」，要跟只跟后半套；freshness 保鲜窗口 `expirationDays`（`2c55e4f2` 的窗口半边，默认 30 天、60s 去抖、UTC 瞬时毫秒）——本仓仅 admin displayOptions 有 `showExpirationReminder` 开关（`pb_migrations/1782200000_init_vanblog_collections.go:387`）无窗口概念；portable markdown 导出、GitHub Notes 同步、per-article `editors[]` 协作者——能力项，本仓 JSON 迁移链在 created/updated 维度已优于上游 ZIP 导入路径（上游导出写时间戳、导入 `archive.ts:82-93` 不映射，仅 GitHub notes 路径 `importMetadata.ts` 修了）。
  - 代码 review 发现（2026-12-26，逐 hunk 审）：做得好的——v2.8.3 OTA 解包改流式单解析器校验并拒绝符号链接/硬链接/fifo/设备条目（修复了旧 `validateTarEntries` 用 `posix.normalize` 归一后判 `../` 而 `server/../admin` 漏判、tar 按字面路径解出的校验/使用不一致），静态删除统一 `staticDeletePath.ts`（NUL/win 盘符/空段/`..`/逐级 lstat 拒符号链接）；moderated-replies-once 的 DB flag + 原子认领 + approved→waiting 反向清 flag；webhook 聊天机器人适配按平台官方 HMAC 加签、纯文本化+截断、错误不回显 URL/响应体、重定向只放行同源 307/308；社区 AI 签名覆盖原始字节、`trace===nonce` 响应绑定、`communityHost()` 拒 IP/端口/userinfo、demo 双层 fail-closed 有 spec；最近评论 widget 按 `publicDiscussionPaths` 只暴露公开可讨论文章且 alias 归一 canonical；GitHub Notes repo 正则白名单、不跟重定向、拒绝正文内 URL。上游残余问题——Atom `updated` 仍是 createdAt 与 #616 意图相悖（`rss.provider.ts:113-114`，RSS pubDate 倒修了）；`exportAllMarkdownZip` 不按 editors 收窄（scoped collaborator 可整站导出他人文章）；generic webhook 无 HMAC/防重放/幂等、fire-and-forget、payload 含评论者邮箱出网、地址仅 `^https?://` 无私网拦截；`serializeCommentWrite` 单进程假设、`visibleParent`/`deleteThreads`/`getRecentComments` O(n) 全表拉取；社区 AI 网关验签/timestamp 容差/nonce 缓存在闭源侧不可审、`consent:true` 前端硬编码是 UX 门非授权控制、TOFU 公钥无轮换且响应长度不设限；XSLT 在 Chrome 弃用轨道（预览靠 HTML fallback 兜底）。
- **不适用**（原版技术栈特有或功能不存在）：9e76a6d0 8743663c 5b5168fc 736311ad 6bbb7353 1e8e6b1a dee0cebc 43a13e73 d63aa163 41b44e32 adfa354c 235780ff f9e918f8 94fae32b bd5578b0 7230fe7b c1a3f9f4 f3df3699 1a327660 f38986eb 1fe039ca bb13bad2 6955dcf3 597b72bd b8414d9e e14e5413 80bb71cd 3143bac9 a6bd91d1
- **没展开**（原版仓库的文档或内部代码）：35be3d76 e4a73ff0 ccd708ce 27978cd0
