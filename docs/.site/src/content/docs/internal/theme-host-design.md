---
title: Theme Host 设计文档
---

# Theme Host 设计文档

> **状态**：已实现（2026-08）。单进程 theme host（`app/src/theme-host/core.mjs` + `index.mjs`）动态 import 各主题的 `dist/server/entry.mjs`，按 `site.activeTheme` 分发请求；切换主题是热切换，不用重建镜像。admin / login / setup 是独立的 admin SSR app（`app/`），theme host 单独转发。
>
> **本文留什么**：落地时定下的契约（§0、§2、§3）、palette 与主题的关系（§6）、安装与生命周期（§8）、还没关闭的问题（§10），以及三份实验报告（§14–§16）。落地前的方案推演（原 §1、§4、§5、§7、§9、§11、§12、§13）2026-12-09 删除，章节编号不动，旧文看 git 历史。
>
> 面向用户的安装与切换写在 [`reference/themes.md`](../reference/themes.md)，主题作者该怎么做写在 [`theme-implementer-guide.md`](../developer/theme-implementer-guide.md)。

---

## 0. 一句话模型

> **一个 Node 进程**通过 ESM 动态 `import()` 加载多个 theme 的 `dist/server/entry.mjs`，按 `site.activeTheme` 把请求路由给对应 theme 的 `handler`。切换 theme = 动态 import 新 handler + 缓存。Palette 是 theme 的「推荐配置」而非强制约束。

---

## 2. 整体架构

```
Browser → Caddy
  /api/*、/feed.xml、/atom.xml、/sitemap.xml   → PocketBase :8090
  /_/*                                         → PocketBase :8090
  /themes/<name>/_astro/*                      → file_server（immutable，不到 theme host）
  /themes/<name>/*  其余                       → theme host :4321
  /*  其余页面                                  → theme host :4321
                                                  ├─ /__theme_host_health       健康检查
                                                  ├─ /admin、/login、/setup     admin SSR app（app/dist）
                                                  └─ 其余                       当前主题的 handler
```

theme host 是单个 Node 进程：

1. 启动时读 `/etc/vanblog/default-theme`，之后每 5 秒轮询一次 PB 的 `site.activeTheme`（`VANBLOG_THEME_POLL_MS`）。
2. 请求进来时查 registry，主题没加载就 `import()` 它的 `dist/server/entry.mjs`。
3. `/themes/<name>/` 开头的 URL 先剥掉前缀再交给 handler（§14.6）。
4. registry 最多留 3 个已加载主题，超了淘汰没有在途请求、加载最早的那个（§8.3）。

完整路由顺序见 [`reference/architecture.md`](../reference/architecture.md)。

---

## 3. Theme 契约

### 3.1 目录布局（运行时）

theme host 扫描两个目录，同名时用户主题优先：

```
/var/lib/vanblog/themes/            ← VANBLOG_THEMES_DIR（用户主题，持久卷）
├── my-theme/
│   ├── theme.json
│   └── dist/
│       ├── server/entry.mjs        ← theme host 动态 import 这个
│       └── client/                 ← 主题的静态资源
└── …

/build/themes/                      ← VANBLOG_THEMES_BUILTIN_DIR（镜像内置，只读）
└── base/、vanblog/（结构同上）
```

用户主题只需要 `theme.json` + `dist/`，CLI 安装的也就是这两样。内置主题则是整个 `themes/` 目录（连源码）随镜像走。

### 3.2 theme.json 里 theme host 会读的字段

| 字段 | 状态 | 说明 |
| --- | --- | --- |
| `name` | 已实现 | 唯一必填项 |
| `recommendedPalette` | 已实现 | 站点的 `site.palette` 为空时，`/api/palette.css` 回退到当前主题的这个值（`vault/internal/palette/routes.go`） |
| `vanblogCompatibility` | 已实现 | 形如 `"^1"`。加载时按主版本校验（`core.mjs` 的 `assertThemeCompatibility`，`THEME_COMPAT_VERSION` 目前是 1），不匹配或解析不了就拒绝加载、保持当前主题；缺省不限制 |
| `paletteMigrationMode` | 字段能写，逻辑没做 | 原设计的切主题时迁移调色盘（§6.2）没有落地 |
| `recommendedDarkMode`、`schemaVersion` | 没实现 | 提案里的字段，代码不读 |

`label`、`version` 这些元信息字段见作者手册 §2.1。

### 3.3 Theme 作者要做什么

和写普通主题一样：从 `themes/base` 起步，`astro.config.mjs` 交给 `sharedAstroConfig()`。见 [`theme-implementer-guide.md`](../developer/theme-implementer-guide.md) §2.3。

### 3.4 静态资源路径变化

| 资源        | 旧 URL                       | 新 URL                                       |
| ----------- | ---------------------------- | -------------------------------------------- |
| 页面 HTML   | `/posts/123`                 | `/posts/123`（**不变**）                     |
| CSS chunk   | `/_astro/BaseLayout.ABC.css` | `/themes/magazine/_astro/BaseLayout.ABC.css` |
| JS chunk    | `/_astro/Editor.DEF.js`      | `/themes/magazine/_astro/Editor.DEF.js`      |
| Public 资源 | `/favicon.ico`               | `/themes/magazine/favicon.ico`               |
| API         | `/api/posts`                 | `/api/posts`（**不变**）                     |

主题作者**无需关心**这些——`assetsPrefix`（非 `base`）处理所有资产 URL：
**Astro 5 的 `base` 只影响 `import.meta.env.BASE_URL`（链接生成），不改 SSR 路由
匹配**——构建出的路由 pattern 本就是根相对的（`^/timeline/?$`）。因此本仓裁定
（2026-10-04）：`base: '/'`，页面 URL 天然根相对；`assetsPrefix: '/themes/<name>/'`
让哈希资产落在 caddy 的 immutable file_server 层；`/themes/<name>/*` 的页面/主题
API 请求由 theme host 剥前缀后分发到同一套路由（`app/src/theme-host/core.mjs`；
dev server 等价逻辑在 themes 集成的 `astro:server:setup`）。主题自有 SSR 端点
（如 `/api/unlock`）在客户端经 `__VANBLOG_THEME_PREFIX__` 走前缀空间——裸
`/api/*` 在 Caddy 全量反代 PocketBase，到不了 Astro。

---

## 6. Palette 作为 Config 共识

### 6.1 核心思想

**Palette 不是 theme 的子集，也不是独立维度——它是 site 级 config item，theme 知道它的存在但只把它当推荐值。**

类比：macOS 的「强调色」是系统级设置，每个 App 知道它存在并尽量尊重它，但 App 可以选择忽略。

### 6.2 实现到了哪一步

落地的是回退，不是迁移：`site.palette` 有值就用它，为空才取当前主题的 `recommendedPalette`（`vault/internal/palette/routes.go`）。

原设计里切主题时的三种迁移策略（`keep` / `silent` / `prompt`）没有实现，`theme.json` 和 `site` 上的 `paletteMigrationMode` 字段目前只是存着。

### 6.4 Theme 作者如何尊重 palette

theme 在自己的样式中**永远用 CSS 变量**，不要硬编码颜色：

```css
/* ✅ 正确：theme 的 styles */
.card {
  background: var(--color-surface, #fff); /* fallback 给一个默认值 */
  color: var(--color-text, #000);
  border: 1px solid var(--color-border, #ccc);
}

/* ❌ 错误：硬编码 */
.card {
  background: #ffffff;
  color: #1e293b;
}
```

这样不管 palette 是什么，theme 都能渲染；palette 切换时颜色会跟着变（因为 `/api/palette.css` 端点重写了变量）。

---

## 8. Theme 安装与生命周期

### 8.1 安装方式（三选一）

| 方式 | 场景 | 流程 |
| --- | --- | --- |
| **内置** | 镜像自带 | 构建产物留在镜像 `/build/themes`（只读，`VANBLOG_THEMES_BUILTIN_DIR`） |
| **CLI 安装** | 用户有预构建 theme（dir/zip） | `vanblog.sh pack theme install <dir\|zip>` → 原子落盘到用户卷 `/var/lib/vanblog/themes`（持久）→ themeWatcher 自动发现 |
| **Marketplace**（远期） | 一键安装 | 未实现；依赖 CLI 安装 + 用户卷，当前无分发渠道 |

### 8.2 生命周期

```
   installed          loaded              evicted
      │                  │                   │
      ▼                  ▼                   ▼
┌──────────┐  load()  ┌──────────┐ LRU 淘汰 ┌──────────┐
│ on disk  │ ───────► │ in memory│ ──────► │ on disk  │
│ (theme   │          │ (handler │         │ (handler │
│  .json + │          │  cached) │         │  GC'd)   │
│  dist/)  │          │          │         │          │
└──────────┘          └──────────┘         └──────────┘
      ▲                                        │
      └──────────── user re-activates ─────────┘
```

- **installed**：theme 在磁盘上，但 theme host 没加载它的 handler
- **loaded**：theme host 通过 `import()` 把 handler 载入内存
- **evicted**：registry 超过上限时，移除 `refCount = 0` 且 `loadedAt` 最早的 theme（切走不等于卸载，超出上限才淘汰），之后由 GC 回收内存

### 8.3 LRU 限制（防内存膨胀）

```ts
// 最多同时保持 3 个 theme loaded（active + 2 缓存）
const MAX_LOADED_THEMES = 3;

// 当 registry.size > MAX_LOADED_THEMES 时，evict refCount=0 + loadedAt 最早的
```

对个人博客场景足够（active + 预览 1-2 个备选）。

---

## 10. 风险与开放问题

### 10.1 已识别风险

| 风险                              | 缓解                                                                |
| --------------------------------- | ------------------------------------------------------------------- |
| 多 theme 共存内存膨胀             | LRU 上限 3 个；evict 后 GC                                          |
| `import()` 失败（dist 损坏）      | 拒绝切换，保持当前 theme，admin 显示警告                            |
| 资源路径前缀变化破坏 SEO          | 页面 HTML 路径不变（只有静态资源加前缀）；sitemap 仍正常            |
| 老 bookmark 指向 `/_astro/foo.js` | 404，但用户切 theme 本就会换页面；可加 redirect 规则                |
| theme 间状态共享（cookies 等）    | theme host 不持久化任何请求级状态；theme handler 内部用 locals 即可 |

### 10.2 开放问题

关闭的写明依据，没关的留着。

1. **怎么感知 `site.activeTheme` 变化**：关闭。用的是 5 秒轮询（`VANBLOG_THEME_POLL_MS`），没有接 PB Realtime。
2. **Theme 在 build 时怎么拿到自己的 name**：关闭。Dockerfile 循环构建时注入 `VANBLOG_THEME_NAME`，没设时读 `theme.json` 的 `name`（`themes/shared-config.mjs`）。
3. **Dev 模式下 theme host 怎么工作**：

   - **已解决（2026-08-12）**：dev 是 prod 平替 —— dev 镜像同样构建 theme dist（`/build/themes`），dev 容器挂同款数据卷并跑 theme host，热切换与 prod 一致（不再跳过 theme host 跑 `astro dev`）。
4. **prerender 静态页面归属**：关闭，见 §15（cache 按主题天然隔离）。
5. **单进程崩溃半径**：部分缓解。一个 theme handler 抛出的异常会落在共用的 Node 事件循环上，`index.mjs` 挂了 `unhandledRejection` / `uncaughtException` 全局兜底（记日志、不退出，靠 entrypoint monitor 重启容器）；进程内隔离（`worker_threads`）没做。
6. **Pack 路由 + theme `base` 的冲突**：关闭，见 §14。另一件事仍然成立：pack metadata 在 theme build 期注入（`packVirtualPlugin`），新装带页面的 Pack 后主题要重新 build。
7. **跨 theme session 共享**：未实测。cookie 按 domain 存，跨 theme 不丢；但每个 theme 的 `middleware.ts` 是独立 module instance，认证状态能否跨 theme 正确传递没有验证过。
8. **Theme 上传安全模型**：关闭。不做 HTTP 上传，主题只能经 CLI 落盘，等于拥有服务器文件系统权限的管理员；见 [`security-invariants.md`](../security-invariants.md)。
9. **多租户场景**：没做。当前假设单 site。
10. **【P0】Astro 版本升级**：~~theme host 加载时检查 `themeJson.vanblogCompatibility` semver~~ **已实现（2026-10-03）**：`app/src/theme-host/core.mjs` 的 `assertThemeCompatibility` 按 major 校验（`^N`/`N`/`*`/缺省），不匹配或无法解析即拒绝加载、保持当前主题（fail-closed；lifecycle.test.mjs 有行为钉子）。`THEME_COMPAT_VERSION` 随主题契约的破坏性变更递增。
11. **可观测性**：没做。没有按 theme 统计的请求量、加载时间、内存占用。
12. **Astro experimental.cache 与 theme host 的交互**：关闭，见 §15。

---

## 13. Astro experimental.cache 与 Theme Host 的交互

原先这里是 13.1–13.7 七小节推演：多个 theme handler 是否经同一个 `astro:config` 模块共享 cache，以及为此设计的「方案 F」（cache tag 自带 theme name）。§15 用源码和实测推翻了「共享」这个前提，方案 F 不需要，七小节随之删除（2026-12-09）。结论看 §15.6。

---

## 14. Spike 报告：Pack 路由 + theme `base` 冲突（已验证）

> **结论**：**没有冲突**。`base` 不影响路由 pattern，Pack 路由 `/p/<name>` 保持不变。这个 P1 风险点**已解除**。

### 14.1 验证方法

1. 备份 `themes/vanblog/astro.config.mjs`
2. 在 `defineConfig({})` 里加 `base: '/themes/vanblog/'`
3. `pnpm build`，对比 manifest 里的路由 pattern
4. 查 Astro 源码确认机制
5. 恢复原配置

### 14.2 实测结果

加 `base: '/themes/vanblog/'` 前后对比 manifest（`themes/vanblog/dist/server/chunks/server_*.mjs` 里的 `_manifest`）：

| 路由        | 加 base 前 pattern    | 加 base 后 pattern    | 变化        |
| ----------- | --------------------- | --------------------- | ----------- |
| 首页        | `/`                   | `/`                   | ✅ 不变     |
| 文章页      | `/posts/[id]`         | `/posts/[id]`         | ✅ 不变     |
| **Pack 页** | `/p/bookmarks`        | `/p/bookmarks`        | ✅ **不变** |
| Pack 页     | `/p/live2d-companion` | `/p/live2d-companion` | ✅ 不变     |
| Pack 页     | `/p/moments`          | `/p/moments`          | ✅ 不变     |
| Admin       | `/admin/audits`       | `/admin/audits`       | ✅ 不变     |

manifest 里多了一个字段：`base: "/themes/vanblog/"`——这是 Astro 运行时用来**剥前缀**和**生成资源 URL** 的依据。

### 14.3 机制解释（Astro 源码实证）

**路由匹配层**（`node_modules/.../astro/dist/core/app/base.js:107-113`）：

```js
removeBase(pathname) {
  pathname = collapseDuplicateLeadingSlashes(pathname);
  if (pathname.startsWith(this.manifest.base)) {
    return pathname.slice(this.baseWithoutTrailingSlash.length + 1);
  }
  return pathname;
}
```

- 请求 `/themes/vanblog/posts/123` → removeBase → `/posts/123` → match `/posts/[id]` ✅
- 请求 `/themes/vanblog/p/bookmarks` → removeBase → `/p/bookmarks` → match Pack 路由 ✅
- 请求 `/posts/123`（无前缀）→ removeBase 不剥（因为 `pathname.startsWith(base)` false）→ 仍然 match `/posts/[id]` ✅（向后兼容）

**资源 URL 生成层**（`node_modules/.../astro/dist/core/app/pipeline.js:24`）：

```js
const resolve = async (specifier) => {
  const bundlePath = manifest.entryModules[specifier];
  return createAssetLink(bundlePath, manifest.base, manifest.assetsPrefix);
};
```

`createAssetLink` 会自动拼上 `base`：

- bundlePath = `_astro/foo.ABC.js`
- base = `/themes/vanblog/`
- 结果 = `/themes/vanblog/_astro/foo.ABC.js` ✅

**headElements**（pipeline.js:46-67）也用 `base` + `assetsPrefix` 生成 `<link>` / `<script>` 标签的 href。

### 14.4 结论

| 关心的点                                                          | 答案                                                                                                                                |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `base` 会改路由 pattern 吗？                                      | ❌ 不会。pattern 在 `injectRoute` 时固定。                                                                                          |
| `base` 会改资源 URL 吗？                                          | ✅ 会。HTML 里的 `<script src>`、`<link href>` 都自动带 `/themes/<name>/_astro/` 前缀。                                             |
| Pack URL `/p/bookmarks` 会变成 `/themes/vanblog/p/bookmarks` 吗？ | ❌ 不会。**Pattern 不变**，但请求时 Astro 会从 URL 里剥掉 base 前缀后再 match。                                                     |
| 老 bookmark `/p/bookmarks`（无前缀）还能用吗？                    | ✅ 能。removeBase 对无前缀的 pathname 是 no-op。                                                                                    |
| Caddy 需要特殊配置吗？                                            | 🟡 需要。Caddy 必须把 `/themes/<name>/*` 路由到 theme host，且 theme host 要把 base 前缀保留传给 Astro handler（不能 rewrite 掉）。 |

### 14.5 修正 §3.4 的资源 URL 表

之前文档说「Public 资源 `/favicon.ico` → `/themes/magazine/favicon.ico`」——这个**不完全对**。实测：

| 资源类型                            | URL 形式                                   | 说明                                         |
| ----------------------------------- | ------------------------------------------ | -------------------------------------------- |
| 页面 HTML                           | `/posts/123` 或 `/themes/<name>/posts/123` | 两种都 work（removeBase 兼容）               |
| **建议统一**：所有页面 URL 不带前缀 | `/posts/123`                               | theme host 不给 HTML 加前缀，避免 SEO 双地址 |
| JS/CSS chunks                       | `/themes/<name>/_astro/foo.ABC.js`         | 自动带前缀，caddy file_server 直供           |
| Public 静态资源                     | `/themes/<name>/favicon.ico`               | 自动带前缀                                   |
| API                                 | `/api/posts`                               | **永远不带前缀**（admin/api 禁区）           |
| Pack 页面 URL                       | `/p/bookmarks`                             | 不带前缀（路由 pattern 决定）                |

### 14.6 theme host 的 URL 处理契约（2026-10-04 修订）

历史契约（base=/themes/<name>/ 时代）是「host 不重写 URL，Astro removeBase 自己
剥前缀」。base 改为 '/' 后 Astro 无 base 可剥，前缀空间的归一移入 host——
`app/src/theme-host/core.mjs` handleRequest 在分发前做一次剥除：

```ts
// /themes/<name>/ 前缀空间(caddy SSR 路由透传 + dev 多主题挂载)归一到
// 根相对路径再交给 theme handler;query 保留;根空间请求原样透传。
if (pathname.startsWith('/themes/')) {
  req.url = pathname.slice('/themes/'.length).replace(/^[^/]+/, '') + query;
}
```

| URL 空间 | 例 | 处理 |
| --- | --- | --- |
| 根空间（**规范形态**） | `/timeline`、`/post/x` | 直接命中 Astro 根相对路由 |
| 前缀空间（兼容/dev 多主题） | `/themes/vanblog/timeline`、`/themes/vanblog/api/unlock` | host 剥 `/themes/<name>` → 同一路由 |
| 主题构建资产 | `/themes/<name>/_astro/*` | caddy file_server immutable 层，不到 host |
| 主题自有 SSR 端点 | `/api/unlock` | 客户端必须用 `__VANBLOG_THEME_PREFIX__` 走前缀空间（裸 `/api/*` 在 caddy 归 pb） |

**规范 URL 是根空间**：站内链接、canonical、sitemap 全部根相对；前缀空间仅为
资产隔离（assetsPrefix）与 dev 多主题挂载保留。回归测试：
`app/test/lifecycle.test.mjs`「strips the /themes/<name>/ mount prefix」。

### 14.7 对方案 7/8 的影响

这个 spike **同时解除了方案 7 和方案 8 的 P1 风险**：

| 方案                        | 之前担忧                | 实测结论              |
| --------------------------- | ----------------------- | --------------------- |
| 方案 7（单进程 theme host） | Pack 路由会被 base 破坏 | ✅ 不会，pattern 不变 |
| 方案 8（多进程 supervisor） | 同上                    | ✅ 同上               |

**两个方案在「Pack + base」这点上没有差异**，都可以放心推进。

---

## 15. Spike 报告：单进程多 handler 的 cache 共享性（已验证）

> **结论**：**天然隔离**。单进程同时 import 两个 theme 的 `entry.mjs` 时，两个 theme handler 拥有**完全独立的 LRUMap**——无需方案 F、无需任何手动 invalidate。

### 15.1 之前的疑问

§13.6 推测：「`astro/config` 是同一个 module URL → Node ESM cache 返回同一 instance → 共享 LRUMap」。**这个推测是错的**。

### 15.2 源码实证：build 产物里**根本没有 `astro/config`**

```bash
$ grep -rn "from ['\"]astro/config['\"]" themes/vanblog/dist/server/
# (空输出)
```

**Astro 在 build 时已经把 `memoryCache()` inline 编译掉了**，替换成一个独立的虚拟 module：

```
themes/vanblog/dist/server/chunks/_virtual_astro_cache-provider_Nr7WGImU.mjs
                                                                       ^^^^^^^^^^
                                                                       build hash
```

每个 theme build 出来的 `_virtual_astro_cache-provider_<hash>.mjs`：

- 文件名带 build hash → **不同 theme 的 URL 不同**
- 内部 `const cache = new LRUMap(max)` 是**闭包私有**
- 通过 `mod.default` 导出一个 factory

### 15.3 manifest 里的 cacheProvider 是**箭头函数**

```js
// themes/vanblog/dist/server/chunks/server_8bSZCGiz.mjs (manifest)
cacheProvider: () => import("./_virtual_astro_cache-provider_Nr7WGImU.mjs");
```

**每次调用 `pipeline.getCacheProvider()` 都执行这个 `import()`**，Node ESM loader 按 module URL 查 cache。

### 15.4 调用链验证（每 theme 一条独立路径）

读 `server_8bSZCGiz.mjs`：

```
Theme A handler
  └─ appA.pipeline.cacheProvider = () => import('themes/A/dist/.../cache-provider_<hashA>.mjs')
       └─ pipeline.getCacheProvider() (line 3157)
            └─ resolvedCacheProvider = factory(options)   // per-pipeline 私有
                 └─ { onRequest, invalidate } 闭包了 LRUMap #A

Theme B handler
  └─ appB.pipeline.cacheProvider = () => import('themes/B/dist/.../cache-provider_<hashB>.mjs')
       └─ pipeline.getCacheProvider()
            └─ resolvedCacheProvider = factory(options)   // 不同 pipeline
                 └─ { onRequest, invalidate } 闭包了 LRUMap #B  (与 #A 无任何关联)
```

关键点：

- 每个 theme 有独立的 `app` 实例（manifest 不同）
- 每个 `app` 有独立的 `pipeline`（构造时 `cacheProvider = manifest.cacheProvider`）
- 每个 `pipeline.getCacheProvider()` 调用**自己的**箭头函数，import**自己的**虚拟 module
- 两个虚拟 module URL 不同（hash 或路径不同）→ ESM loader 给独立 instance → 独立 LRUMap 闭包

### 15.5 实证 spike：Node ESM 行为

写最小测试 `/tmp/spike-cache-isolation.mjs`：在两个不同临时目录创建**内容完全相同**的 module（模拟「不同 theme dist 里的相同 cache-provider 代码」），同时 import：

```
URL A: file:///.../spike-cache-a-xAfEb3/cache-provider.mjs
URL B: file:///.../spike-cache-b-eTTzKP/cache-provider.mjs
URLs equal? false

cacheA === cacheB? false
cacheA.set('foo', 'FROM_A')
cacheA.get('foo') = FROM_A
cacheB.get('foo') = undefined  (独立 ✅)

cacheA.size = 1
cacheB.size = 0

factoryA === factoryB? false  (不同 module instance)

切到 cacheB 后请求 foo，cacheB 应该 MISS（返回 undefined）
cacheB.get('foo') = undefined  ✅ 天然隔离
```

**Node ESM loader 对「不同 URL 但内容相同」的 module 给完全独立的 instance**——闭包变量互不干扰。

### 15.6 结论：方案 F 是多余的

§13.5 设计的「theme name as tag」方案 **完全不需要**。theme host 切换 theme 时：

```ts
async function switchTheme(newName: string) {
  activeThemeName = newName; // 就这一行
  // 新 theme handler 有自己的 LRUMap，老的 LRUMap 随旧 handler evict 自然 GC
}
```

**theme host 不需要调任何 invalidate API，不需要改 theme.json schema 加 recommendedPalette 之外的 tag，不需要改 theme build 流程注入 tag。**

### 15.7 更新方案 7/8 评判

| 问题                   | 之前的判断                 | 实测后                                                                |
| ---------------------- | -------------------------- | --------------------------------------------------------------------- |
| cache 隔离             | 🟡 方案 F 可解（可能需要） | ✅ **天然隔离**（无需任何代码）                                       |
| ESM module 无法 unload | 🟡 切换 N 次累积           | 🟡 仍存在，但每 theme ~30MB，LRU evict 引用即可让 GC 回收闭包外的对象 |
| 单进程崩溃半径         | 🔴 高                      | 🔴 仍存在，是方案 7 唯一比方案 8 差的地方                             |
| Pack + base 冲突       | 🔴 高                      | ✅ 不存在（§14 已证）                                                 |

**天平倾斜**：方案 7（单进程 theme host）的 4 个主要担忧里，**3 个已解除**。剩下「单进程崩溃半径」是唯一明显劣势——但可以通过 `process.on('unhandledRejection')` + 健康探活 + 自动重启缓解（生产级 Node 服务标准操作）。

**新判断**：方案 7 vs 方案 8 的选择倾向**回到均势**，甚至方案 7 略胜（代码量更少、内存更省、切换更快）。

---

## 16. 软导航（Astro ClientRouter / pjax）调研结论（2026-10-04，未启用）

用户问「Astro 有没有 pjax 支持」——有：`astro:transitions` 的 `<ClientRouter />`。
评估后**本轮不启用**，明暗图标/⌘ 闪烁已用更窄的根因修复解决（FOUC 脚本 +
`data-theme-mode`/`platform-mac` CSS 驱动，见 vendor ThemeButton/KeyCard 偏离登记）。
启用软导航前必须先解决三个真实 blocker：

1. **Pack 前端契约缺失**：pack 前端脚本（如 live2d-companion 的 autoload.js）是
   一次性 IIFE，DOM 挂在 body 上。软导航换 body 后 widget 消失且脚本不会重跑
   （module 语义每个 URL 只执行一次）。需要 pack.json 约定 `softNav: re-init`
   之类的生命周期声明 + 注入器包一层 `astro:after-swap` 重放。
2. **页面级 module 脚本不重跑**：post 页的 mermaid 渲染脚本在 post→post 软导航
   间不重新执行，需改成 `astro:after-swap` 重扫（幂等）。
3. **客户端态同步**：FOUC 脚本需挂 `astro:after-swap` 重放（swap 会重置 html
   的 dark/data-theme-mode/platform-mac）；headroom/ToastProvider 等 island 随
   重水合自恢复，无需处理。

三项都做完 + e2e 补软导航回归（现有套件全是整页导航，测不出这类回归）才值得开。
估算：1-2 天含回归。
