# Vanblog Theme 作者手册

> **目标读者**：想写自己 theme 的人（或写 theme 的 AI agent）。
> **概念模型**：平台层 / base 主题 / vanblog 主题 的区分见 §0。
>
> **一句话模型**：每个 theme 是一个**独立的 Astro 项目**，页面在自己的 frontmatter 里取数、自己渲染；通过 `@vanblog/base/*` alias 引用主仓库的 base 文件，要改写哪个 base 文件，就在 `src/base-overrides/<rel>` 放同路径文件。

---

## 0. 概念模型

- **平台层**（`app/`）：数据访问与渲染基础设施，不属于任何主题。
- **base 主题**（`themes/base/`）：纯布局 + 简单颜色的 minimal 主题——验证后端能力、提供最基本的可读站点、兜底降级。
- **vanblog 主题**（`themes/vanblog/`）：从 mereithhh 的 vanblog 项目迁移而来的完整视觉主题，**独立于 base 主题**，两个概念。

旧文档里的 `@vanblog/builtin/*`、`src/builtin-overrides/` 是改名前的写法，对应现在的 `@vanblog/base/*`、`src/base-overrides/`。「平台层」「base 源头」都指 `app/src/`。

**心智模型（一句话记住）**：base 是地基，vanblog 是房子。地基验证能不能盖楼、提供最基本的结构；房子是从另一个项目整体搬来的成品——它们共享的只有"地块"（平台层）。

## 目录

1. [Quick Start](#1-quick-start)
2. [Theme 项目结构](#2-theme-项目结构)
3. [`@vanblog/base/*` alias 引用方式](#3-vanblogbase-alias-引用方式)
4. [覆盖 base（base-overrides）](#4-覆盖-basebase-overrides)
5. [S0/S1/S2 三层 API Surface](#5-s0s1s2-三层-api-surface)
6. [页面与数据](#6-页面与数据)
7. [禁区列表](#7-禁区列表)
8. [升级流程](#8-升级流程)
9. [完整最小 theme 示例](#9-完整最小-theme-示例)
10. [Dockerfile build](#10-dockerfile-build)
11. [MCP tools](#11-mcp-tools)

---

## 1. Quick Start

```bash
# 1. 从模板初始化（脚本把 themes/base 原样复制成 themes/my-theme/）
node scripts/build/theme-init.mjs my-theme

# 2. 进入 theme 项目
cd themes/my-theme

# 3. 安装依赖（@vanblog/sdk 经 pnpm workspace 链接）
pnpm install

# 4. 启动 dev server（默认 http://localhost:4321）
pnpm dev
```

打开浏览器看到首页 = theme 已经跑起来了。`themes/base` 是官方最小模板，克隆后自带一套极简 public 页面（首页/文章/归档/时间轴/搜索/分类/标签/关于/404），每个页面在自己的 frontmatter 里通过 `Astro.locals.pb` 取数，外层用平台层（`app/src/`）的布局和 lib。

**下一步**：改首页布局 → 编辑 `themes/my-theme/src/pages/index.astro`；覆盖 base BaseLayout → 新建 `themes/my-theme/src/base-overrides/layouts/BaseLayout.astro`。

## 2. Theme 项目结构

一个 theme 就是一个标准 Astro 项目。`themes/base/` 的目录树：

```
themes/base/
├── astro.config.mjs                 ← 10 行，把路径交给 sharedAstroConfig()
├── package.json
├── theme.json                       ← 主题元数据
├── tsconfig.json
└── src/
    ├── pages/                       ← Astro 标准文件路由，页面自己取数
    │   ├── index.astro              ← 首页
    │   ├── posts/[id].astro         ← 文章页
    │   ├── post/[pathname].astro    ← 按自定义别名 301 跳到 /posts/<id>
    │   ├── archive.astro            ← 归档
    │   ├── timeline.astro           ← 时间轴
    │   ├── search.astro             ← 搜索
    │   ├── categories/{index,[id]}.astro
    │   ├── tags/{index,[id]}.astro
    │   ├── about.astro              ← 关于
    │   ├── api/revalidate.ts        ← 缓存失效入口，别删（§7.1）
    │   └── 404.astro
    ├── layouts/
    │   └── PackPage.astro           ← REQUIRED: Pack 页面的 host
    ├── middleware.ts                ← REQUIRED: 注入 Astro.locals.pb
    ├── live.config.ts               ← REQUIRED: 可空 collections
    ├── env.d.ts                     ← 虚拟模块的类型声明
    └── base-overrides/              ← 覆盖 @vanblog/base/<rel>（base 自己只覆盖了 layouts/BaseLayout.astro）
```

### 2.1 theme.json

`name` 是唯一必填项：构建时 `themes/shared-config.mjs` 的 `resolveThemeName()` 读它。主题按目录名登记（`site.activeTheme` 填的是目录名），所以 `name` 要和目录名一致。

其余字段都是可选的，`themes/base/theme.json` 可以直接照抄。代码里会读到的只有这几个：

| 字段                                               | 用途                                                                   |
| -------------------------------------------------- | ---------------------------------------------------------------------- |
| `label`                                            | 后台「站点配置 → 外观」里显示的名字                                   |
| `version` / `author` / `description` / `screenshot` | 主题卡片上的元信息                                                     |
| `recommendedPalette`                               | 站点没选调色盘时，这个主题默认用哪个                                 |
| `vanblogCompatibility`                             | 兼容性声明，如 `"^2"`。theme host 加载时校验主版本，不匹配就拒绝加载；缺省不限制 |
| `paletteMigrationMode`                             | 切主题时的默认迁移策略（`silent` 自动切到 `recommendedPalette`，其余保持原值；站点自有设置优先，见 [theme-host-design.md](../internal/theme-host-design.md) §6.2） |
| `settings`                                         | 主题可配置项，见下                                                     |

#### settings（可选）——主题可配置项

声明主题的外观参数,管理员经后台/CLI 改值,不必 fork 主题源码。四种类型:

```jsonc
"settings": {
  "footerText": { "type": "text",    "label": "页脚附言", "default": "" },
  "bannerUrl":  { "type": "string",  "label": "横幅图 URL", "placeholder": "https://..." },
  "showToc":    { "type": "boolean", "label": "显示目录", "default": true },
  "cardStyle":  { "type": "select",  "label": "卡片样式", "values": ["flat", "bordered"], "default": "flat" }
}
```

消费（任意 `.astro`,通常是 BaseLayout）:

```astro
---
const themeSettings = await Astro.locals.getThemeSettings();
const footerText = typeof themeSettings.footerText === 'string' ? themeSettings.footerText.trim() : '';
---
{footerText && <p>{footerText}</p>}
```

规则:key 即存储 key;值是 JSON 原始类型;服务端按声明校验写入(select 必须 in values)。**设置值公开可读——禁止用来存任何凭据**。存储/接口细节见 [reference/themes.md](../reference/themes.md)。

#### 消费 post.meta（每篇文章的自定义字段）

`posts.meta` 是扁平 JSON 自定义字段（写入走 admin 编辑器/pb Admin UI/REST，单篇 ≤64KB），主题用它做 per-post 变体。SDK 提供 `postMetaString(meta, ...keys)` 按 key 顺序取第一个非空字符串。平台已有约定：**`cover` / `image` / `ogImage` → og:image + twitter 大卡片**（平台 BaseLayout 与 vanblog 主题均已接线），其余 key 由主题自定义：

```astro
---
import { postMetaString } from '@vanblog/sdk';
const subtitle = postMetaString(post?.meta, 'subtitle');
---
{subtitle && <p class="post-subtitle">{subtitle}</p>}
```

注意：密码锁定文章对匿名读者的 `meta` 与 `content` 一同遮蔽（`internal/article/enrich.go`）——不要把解锁前的关键信息放进去。

### 2.2 package.json

脚手架复制过来的就是 `themes/base/package.json`，一般不用改。脚本只把 `name` 改成 `@vanblog/theme-<目录名>`——留着 base 的名字不报错，但 `pnpm --filter @vanblog/theme-base …` 会同时命中两个包。`@vanblog/sdk` 经 pnpm workspace 链接；`@vanblog/base/*` alias 不用写进 dependencies，由 `themes()` integration 在 Vite plugin 层解析。

### 2.3 astro.config.mjs

`themes/base/astro.config.mjs` 全文 10 行：算出 `themeName`、`themeSrcDir`、`mainAppSrcDir`、`themePackPage` 四个参数，交给 `themes/shared-config.mjs` 的 `sharedAstroConfig()`。`output`、adapter、缓存规则、Vite 选项和 `themes()` / `packs()` 两个 integration 都写在 `sharedAstroConfig` 里，所有主题共用，不用在自己的配置里重复。需要额外 integration（vanblog 主题的 `react()`）时传 `extraIntegrations` 参数。

### 2.4 必须存在的文件

| 文件 | 为什么必须 | base 里长什么样 |
| --- | --- | --- |
| `src/middleware.ts` | 给每个请求注入 `Astro.locals.pb` 等字段 | 三行：`import { createVanblogMiddleware } from '@vanblog/sdk/server'` 加 `export const onRequest = createVanblogMiddleware()` |
| `src/live.config.ts` | Astro Live Collections 注册 | `export const collections = {};`（可空） |
| `src/layouts/PackPage.astro` | Pack 页面（`/p/<pack>`）必须有 host | 见 [§9.4](#94-packpageastro-必须提供) |
| `src/pages/api/revalidate.ts` | 缓存失效入口，Go 层直连 Astro 调用 | 一行：`export * from '@vanblog/base/pages/api/revalidate.ts'` |
| `src/env.d.ts` | `@vanblog/base/*` 与 `vanblog:theme` 的类型声明，外加 `Astro.locals` 的类型 | 原样保留 |

---

## 3. `@vanblog/base/*` alias 引用方式

theme 永远用 `@vanblog/base/<rel>` 引用 base，**不要相对路径跨进 `app/src/`**。integration 的 Vite plugin 会把 alias 解析为：

1. **优先**：`themes/<active>/src/base-overrides/<rel>`（如果存在）
2. **fallback**：`app/src/<rel>`（base 源头）

### 3.1 引用 base 组件

```astro
---
// themes/base/src/pages/index.astro（节选）
import BaseLayout from '@vanblog/base/layouts/BaseLayout.astro';
import { getPage } from '@vanblog/sdk';

const pb = Astro.locals.pb;
const page = getPage(Astro.url.searchParams);
const result = await pb.vanblog.posts.listPublished(page, 10).catch(() => null);
const posts = result?.items ?? [];
---
<BaseLayout title="首页" path="/">
  <ul>
    {posts.map((p) => (
      <li><a href={`/posts/${p.id}`}>{p.title}</a></li>
    ))}
  </ul>
</BaseLayout>
```

base 里给主题用的布局只有三个：`layouts/BaseLayout.astro`、`layouts/PackPage.astro`、`layouts/partials/Head.astro`。`app/src/components/` 下是 admin 和编辑器用的组件，主题一般用不到。

### 3.2 引用 base 样式

平台样式入口是 `app/src/styles/global.css`（Tailwind 入口，调色盘变量也定义在这里）；base 主题另有一份不走 Tailwind 的纯样式 `themes/base/src/styles/markdown.css`（base 布局直接 import，含行号列等 Markdown 配套样式），两份分开：

```astro
---
import '@vanblog/base/styles/global.css';
---
```

变量有两套：`--color-bg`、`--color-text`、`--color-accent`、`--color-border` 是基础值；`--bg`、`--text`、`--accent`、`--border` 跟着明暗切换。写样式用 `var(--color-*)`，不要硬编码颜色。

### 3.3 引用 SDK 函数

```ts
import { fmtDate, stripMarkdown, getPage, safe } from '@vanblog/sdk'; // 公开 API 都从 SDK 出
```

`@vanblog/base/lib/*` 是 S2 内部层，**无稳定性保证**。base 主题的文章页从 `@vanblog/base/lib/markdown/renderer` 取 `renderMarkdown` 就是一处 S2 依赖——`override_check` 只看 `src/base-overrides/`，这类 import 不在报告里，升级后要自己 grep 一遍。

### 3.4 alias 解析规则（重要）

| 情况                                                                                                   | 解析结果                                      |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `import '@vanblog/base/layouts/BaseLayout.astro'` + 无 override                                        | `app/src/layouts/BaseLayout.astro`            |
| `import '@vanblog/base/layouts/BaseLayout.astro'` + `src/base-overrides/layouts/BaseLayout.astro` 存在 | `src/base-overrides/layouts/BaseLayout.astro` |
| `import '@vanblog/base/pages/api/revalidate'`                                                          | **永远解析到 `app/src/`，禁止覆盖**（见 §7）  |
| `import '@vanblog/base/lib/markdown/renderer'`                                                         | **永远解析到 `app/src/`，禁止覆盖**           |

---

## 4. 覆盖 base（base-overrides）

要让某个 base 文件用 theme 自己的版本，在 `src/base-overrides/<rel>` 放同路径文件——**所有** `import '@vanblog/base/<rel>'` 自动指向覆盖版本。

### 4.1 覆盖规则

| 项                    | 说明                                                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **路径必须精确匹配**  | 覆盖 `app/src/layouts/BaseLayout.astro` → 放 `src/base-overrides/layouts/BaseLayout.astro`（相对路径不带 `app/src/` 前缀） |
| **覆盖是全局的**      | 一旦放 override，所有引用该 alias 的位置都拿到 override（包括 base 自己内部 import）                                       |
| **覆盖是 opt-in**     | 只覆盖你想改的；其余 import 自动落到 base                                                                                  |
| **覆盖会被 HMR 监听** | 改 override 文件 → 即时热更                                                                                                |

### 4.2 例子：覆盖 BaseLayout

`app/src/layouts/BaseLayout.astro` 接收 5 个 props：`title`、`description`、`site`、`post`、`path`（后四个可选）。覆盖它时：

- 5 个 props 原样保留（S1 契约）。
- `<head>` 交给平台层的 `@vanblog/base/layouts/partials/Head.astro`。FOUC 防护脚本、palette.css、OG/canonical、pack 注入的 CSS/JS 都在这个组件里，自己重写 `<head>` 会漏。
- 只改 `<body>`。

`themes/base/src/base-overrides/layouts/BaseLayout.astro` 就是这么写的，从它复制开始改最省事。比如给所有页面顶部加一条 banner：

```astro
<!-- themes/my-theme/src/base-overrides/layouts/BaseLayout.astro（节选，<Head /> 那段不动） -->
<header class="theme-banner">我的主题</header>
<header>
  <a href="/">{siteName}</a>
  <!-- nav 照旧 -->
</header>

<style>
.theme-banner {
  padding: 0.5rem 1rem;
  background: var(--color-accent);
  color: white;
  text-align: center;
}
</style>
```

保存后所有页面顶部都出现 banner——base 的页面都 `import BaseLayout from '@vanblog/base/layouts/BaseLayout.astro'`，alias 解析到这份 override。admin、login、setup 不受影响，它们在独立的 admin SSR app 里（§6.4）。

### 4.3 例子：改调色盘变量

`app/src/styles/global.css` 定义了调色盘变量。想改其中几个，两条路：

**不覆盖文件**：`global.css` 照常引用，在主题自己的布局里再引一份只写覆盖值的 css，后引的赢。

```css
/* themes/my-theme/src/styles/overrides.css */
:root {
  --color-accent: #ff6b6b;
}
```

**覆盖文件**：在 `src/base-overrides/styles/global.css` 放一份完整的 css。这时不能在里面 `@import "@vanblog/base/styles/global.css"`——alias 会解析到它自己，形成递归；要把 base 那份整份复制过来再改。

---

## 5. S0/S1/S2 三层 API Surface

base 升级时哪些改动安全、哪些会破坏 theme？按"距 theme 作者远近"分三层：

> **命名约定**：S0/S1/S2 是**稳定性轴**（base 对外承诺的强弱）。架构层另用 L0 后端 / L1 平台层 / L2 主题（见 `reference/themes.md`），两套编号不互通——看到 L 指位置，看到 S 指承诺。

### 5.1 S0 契约层（永远稳定）

| 类型                     | 示例                                                                                                              | 稳定性保证                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| **`Astro.locals` 字段**  | `pb`、`pbUrl`、`getSite()`、`getThemeSettings()`                                                                  | 永远不删、不改语义；新增字段允许                  |
| **SDK 导出**             | `pb.vanblog.posts.listPublished(page, perPage)`、`stripMarkdown(md, max)`、`getPage(searchParams)`、`safe(fn, key)` | 参数名/顺序/返回类型不变；新增参数必须 optional   |
| **PB collection 字段名** | `posts.title`、`posts.content`、`posts.created`、`posts.tags`、`posts.category`                                   | 与 `vault/pb_migrations/*.go` 锁定，破坏需 major + 迁移 |

**theme 该怎么用 S0**：放心依赖，base 升级不会炸。

```astro
---
// ✅ 安全：依赖 S0 的 Astro.locals 与 SDK
import { getPage } from '@vanblog/sdk';

const pb = Astro.locals.pb;
const posts = await pb.vanblog.posts.listPublished(getPage(Astro.url.searchParams), 10);
---
```

### 5.2 S1 组件 API 层（语义稳定，可加不可减）

| 类型                 | 示例                                                         | 稳定性保证                                                                                             |
| -------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| **base 组件 props 名** | `BaseLayout.title / description / site / post / path`        | 可加新 props（必须 optional + 合理默认）；**不可删旧 props**；不可改 prop 类型语义（`string` 不能变 `string \| undefined`） |
| **组件 import 路径** | `@vanblog/base/layouts/BaseLayout.astro`                     | alias 路径不变；文件位置可在 `app/src/` 内部移动                                                       |

**theme 该怎么用 S1**：覆盖组件时保留所有现有 props 的名字和类型；可以加新 props 但要给默认值。

```astro
---
// ✅ 保留 S1 props：title, description, site, post, path
// ✅ 加新 props：banner（optional + 有默认值）
const { title, description, site, post, path, banner = '' } = Astro.props;
---
```

### 5.3 S2 内部实现层（无保证，theme 自负）

| 类型             | 示例                                                         | 稳定性保证                   |
| ---------------- | ------------------------------------------------------------ | ---------------------------- |
| **组件内部 DOM** | 平台 BaseLayout 的 `<header>` 里有哪些链接                    | 无保证，theme 不应依赖       |
| **CSS class 名** | 平台布局上的 `container-page` 这类 class                      | 无保证，升级可能改名         |
| **内部模块**     | `app/src/lib/` 下的所有文件（`markdown/`、`pack-frontend` 等） | 无保证                       |

**theme 该怎么用 S2**：**尽量别依赖**。如果你的 override 复制了 base 组件源码然后改 class 名，base 升级时你需要跑轻量 `override_check`（admin 的 MCP 端点 `GET /api/vanblog/mcp/override_check?theme=<name>`，或直接 `node scripts/check/override-check.mjs themes/<name>`，见 [§11](#11-mcp-tools)）看报告，手动适配。

```css
/* ❌ 危险：依赖 S2 内部 class 名 */
.container-page { max-width: 960px; } /* 平台布局的 class，升级可能改名 */
```

### 5.4 升级时的破坏性判断

| 你的 override 依赖的层                         | base 升级时                                   | 你需要做什么                                              |
| ---------------------------------------------- | --------------------------------------------- | --------------------------------------------------------- |
| 只依赖 S0                                      | 不会炸                                        | 无需做事                                                  |
| 依赖 S1（覆盖 base 组件，保留 props）          | 极少炸（除非 base 删了 prop，这违反 S1 契约） | 跑 `override_check` 看一眼（见 [§11](#11-mcp-tools)）     |
| 依赖 S2（复制源码改 class、依赖内部 DOM 结构） | 可能炸                                        | 必须跑 `override_check` + 手动适配（见 [§11](#11-mcp-tools)） |

> `override_check` 报告里的「S0 contract drift」指的是丢了 base 的 prop，也就是本节的 S1。脚本把这个契约面叫 S0，和这里的编号不一致，看报告时对上即可。

---

## 6. 页面与数据

base 页面没有「注入好的 frontmatter 变量」这回事：每个页面在自己的 frontmatter 里通过 `Astro.locals.pb` 取数，然后渲染。theme 的页面是 theme 自己的文件，想改哪个页面，就从 `themes/base/src/pages/` 复制过来改。

### 6.1 `Astro.locals`

四个字段都由 `src/middleware.ts`（`createVanblogMiddleware()`，实现在 `sdk/src/server.ts`）在每个请求上注入，类型声明在 `themes/base/src/env.d.ts`：

| 字段                 | 类型                                    | 用途                                                                                   |
| -------------------- | --------------------------------------- | -------------------------------------------------------------------------------------- |
| `pb`                 | `VanblogClient`                         | SDK client。`pb.vanblog.*` 是业务接口，`pb.collection('<name>')` 是 pb 原生 CRUD      |
| `pbUrl`              | `string`                                | PocketBase 地址                                                                        |
| `getSite()`          | `Promise<Partial<Site> \| null>`        | 站点配置（`site` 表那一行）                                                            |
| `getThemeSettings()` | `Promise<Record<string, unknown>>`      | 当前主题的设置值，也就是 `theme.json` 里 `settings` 声明的那些项                       |

### 6.2 base 页面各取什么

| 页面                                     | 取数                                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------ |
| `index.astro`                            | `pb.vanblog.posts.listPublished(page, 10)`，每页 10 篇                               |
| `posts/[id].astro`                       | `pb.collection('posts').getOne(id)`，再用 `renderMarkdown` 渲染正文；取不到、未发布或私密返回 404 |
| `post/[pathname].astro`                  | 按自定义别名查 `posts`，301 到 `/posts/<id>`；未发布或私有返回 404                     |
| `archive.astro`                          | `pb.vanblog.posts.listPublished(1, 500, { sort: '-created' })`                        |
| `timeline.astro`                         | `pb.vanblog.timeline.list()`                                                         |
| `search.astro`                           | `pb.vanblog.search.query(q, { limit: 30 })`                                          |
| `categories/index.astro`、`tags/index.astro` | `pb.collection('categories')` / `pb.collection('tags')` 的 `getFullList()`        |
| `categories/[id].astro`、`tags/[id].astro` | 先取分类/标签本身，再 `listPublished(1, 100, { category 或 tag, sort: '-created' })` |
| `about.astro`                            | `Astro.locals.getSite()`                                                             |
| `404.astro`                              | 不取数                                                                               |

取数都做了容错（`.catch(() => …)` 或 try/catch）：PocketBase 不通时页面渲染成空列表，不是 500。

### 6.3 Pack 页面（`packs/*/pages/index.astro`，不是 theme 的页面）

Pack 页面（如 `/p/bookmarks`）必须用 theme 提供的 PackPage host 包裹：

```astro
---
// packs/bookmarks/pages/index.astro
import { Page } from 'vanblog:theme';       // ← 这是 packs integration 注入的虚拟模块
const { items } = Astro.props;
---
<Page title="书签">
  <ul>{items.map(b => <li>{b.title}</li>)}</ul>
</Page>
```

theme 必须提供 `src/layouts/PackPage.astro`（或 `src/base-overrides/layouts/PackPage.astro`），详见 [§9.4](#94-packpageastro-必须提供)。

### 6.4 Admin 页面（独立 admin SSR app，**不随主题编译**）

admin / login / setup 是 control plane，由**独立的 admin SSR app**（`app/`，构建产物 `app/dist`）服务，theme host 在 `/admin`、`/login`、`/setup` 特判转发到该 app。**theme 不提供、也不覆盖 admin 页面**——它们甚至不存在于主题构建产物里，因此主题构建更轻。主题作者无需关心 admin 的实现与契约。

### 6.5 Markdown 渲染结果里有什么

`renderMarkdown` 的输出每个主题都一样，下面这些标记已经带好，主题只管出样式（S2：属于 `@vanblog/base/lib/markdown`，升级可能变）：

| 标记 | 出现在哪 | 主题通常要做的 |
| --- | --- | --- |
| `.markdown-heading`、`data-id`（与 `id` 相同）、`a.heading-permalink` | 每个正文标题，末尾带一个 `#` 链接 | 给 `#` 链接弱化色；想让标题可点就在布局里委托 `.markdown-heading[data-id]` |
| `a[target="_blank"]` | 外链和站内路径链接；`#` 开头的页内锚点不带 | 无 |
| `pre.code-block-wrapper > (div.code-header + code)` | 代码块。`.code-header` 里是 `span.code-lang` 和 `button.code-copy-btn`（带 `aria-label`，可见文字是「复制」） | 给外壳和工具条出样式。图标按钮的主题把按钮文字清掉即可，`aria-label` 留着。工具条在 `<pre>` 里面（不合内容模型，各浏览器解析一致）；想挪到外面，渲染后自己挪，参照 `themes/vanblog/src/lib/upstreamMarkdown.ts` |
| `span.code-line[data-line] > span.code-line-content`，行与行之间是换行文本 | 代码块的每一行。行号在 `data-line` 里，不是文本 | 要显示行号就写 `.code-line::before { content: attr(data-line) }`，行设成 flex 容器；不想让读屏念行号，写成 `content: attr(data-line) / ""`。不写也没有副作用：代码照常成行，只是没有行号 |
| `p.custom-container-title.<type>` | `:::tip` 这类容器的标题 | 按类型配图标、配色 |
| `code.code-inline` | 行内代码 | 可选，给行内代码单独出样式 |

复制按钮的点击要主题自己绑。代码就是外壳里 `<code>` 的 `textContent`，行号不在文本里。平台有现成的取码和 ✓ 反馈，它在与按钮最近的 `.code-block-wrapper` 里找 `<code>`：

```astro
<script>
  import { copyWithFeedback } from '@vanblog/base/lib/markdown/code-copy';

  document.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest?.('.code-copy-btn');
    if (btn) copyWithFeedback(btn, '复制'); // 第二个参数是 ✓ 之后恢复成的文字;图标按钮传 ''
  });
</script>
```

最少的配套样式（含行号列）见 `themes/base/src/styles/markdown.css`。渲染结果含文章里的原生 HTML（`<iframe>` 等），主题**不另行消毒**直接 `set:html`：消毒前提是作者可信——正文由站点管理员/作者在后台撰写，风险面按受信内容处理（2026-12-10 定，删掉此前两主题的正则黑名单实现）。注意 `app/src/loaders/posts.ts` 的 `rendered.html` 同样是未消毒的渲染结果，第三方主题消费时按同一前提对待；将来开放多作者投稿或导入不可信内容时，消毒须重新立项（落点应在平台管线入口而非各主题，别把正则黑名单搬回来）。

---

## 7. 禁区列表

`themes/{name}/src/base-overrides/` 内**不允许**覆盖以下路径。integration 在 Vite plugin `resolveId` 钩子里校验，命中即 `throw new Error('FORBIDDEN override: ...')`，dev server 与 prod build 都会 fail closed。

| 禁区路径                                     | 为什么锁定                                                        |
| -------------------------------------------- | ----------------------------------------------------------------- |
| `src/base-overrides/pages/admin/**`          | admin 是 control plane，锁定                                      |
| `src/base-overrides/pages/api/**`            | API 端点是数据层一部分                                            |
| `src/base-overrides/lib/**`                  | Markdown 渲染、图片处理、内部 helper                              |
| `src/base-overrides/loaders/**`              | Live Collection loaders 喂 base 页面                              |
| `src/base-overrides/live.config.{ts,js,mjs}` | Live Collection 注册（theme 必须自己写一份，但**不是 override**） |
| `src/base-overrides/middleware.{ts,js}`      | 认证 / pb client 注入（同上）                                     |

### 7.1 theme 必须自己提供（但不是 override）

下面这些文件 theme 必须在 `src/` 里有一份。放进 `src/base-overrides/` 会被上面的规则拒绝。

| 文件                         | 内容                                                                 | 说明                                                           |
| ---------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------- |
| `src/middleware.ts`          | 见 [§2.4](#24-必须存在的文件)                                        | 注入 `Astro.locals.*`                                          |
| `src/live.config.ts`         | `export const collections = {};`                                     | 可空；theme 想加自己的 Live Collection 在这里加                |
| `src/pages/api/revalidate.ts` | `export * from '@vanblog/base/pages/api/revalidate.ts';`             | 缓存失效入口。内容变更后 Go 层直连 Astro 进程调它，删了缓存就不刷新 |

### 7.2 主仓库里不能动的目录

见根目录 `AGENTS.md` 的「禁区（不要改）」。

---

## 8. 升级流程

theme 作者 pull 主仓库后，base 自动更新（alias 解析到新的 `app/src/`）。**绝大多数升级不会炸 theme**，因为：

- 你的 `src/pages/*.astro` 只依赖 S0（`Astro.locals`、SDK、collection 字段），这部分永远稳定
- 你的 `src/base-overrides/` 如果只覆盖 S1（保留 props），base 加新 props 也不影响你
- 只有当你的 override 依赖 S2（复制源码改 class 名、依赖内部 DOM 结构）时，才可能炸

### 8.1 标准升级流程

```bash
# 1. 拉主仓库
cd /path/to/vanblog
git pull origin main-go

# 2. 在主仓库根目录跑轻量 override_check（静态对比，不依赖 git 历史）
node scripts/check/override-check.mjs themes/my-theme app/src
# 或通过 admin 的 MCP 端点（admin-only）：
#   GET /api/vanblog/mcp/override_check?theme=my-theme
# 输出：ORPHANED / REVIEW / OK 分组报告；REVIEW 的 .astro/.ts/.tsx 若
#       丢了 base 的 prop，会额外标注 S0 contract drift（即 §5 的 S1）

# 3. 根据报告修复（通常只需要改几个 class 名）
# 4. 切回目标主题目录做 dev 预览 + build 验证（仓库根 pnpm dev/build 只跑管理后台）
cd themes/my-theme
pnpm dev
pnpm build
```

### 8.2 手动 diff（不想跑脚本时）

`node scripts/check/override-check.mjs` 已经是标准的本地方法；下面的 `find` + `diff` 仅在需要逐文件细看时兜底：

```bash
# 列出 theme 的所有 override 文件
find themes/my-theme/src/base-overrides -type f

# 对每个 override，与 base 源头 diff
diff themes/my-theme/src/base-overrides/layouts/BaseLayout.astro \
     app/src/layouts/BaseLayout.astro
```

重点看：

- **S0 破坏**：`Astro.locals` 字段名变了？SDK 函数签名变了？（极少见，会写在 CHANGELOG）
- **S1 破坏**：base 删了某个 prop？改了 prop 类型？（违反契约，应该报 bug）
- **S2 差异**：DOM 结构、class 名变了？（你自己适配）

### 8.3 升级检查清单

| 检查项                     | 怎么做                                                               |
| -------------------------- | -------------------------------------------------------------------- |
| theme 还能 build           | `pnpm build` 不报错                                                  |
| 首页/文章页/归档正常渲染   | dev 模式逐个点一遍                                                   |
| Pack 页面（`/p/<pack>`）还能用 | 访问 `/p/bookmarks` 看 PackPage host 正常                        |
| Palette 切换不影响 theme   | admin 改 `site.palette`，theme 的 CSS 变量应该跟着变                |

---

## 9. 完整最小 theme 示例

从 `themes/base` 起步，改首页、加自定义组件、覆盖 BaseLayout，走一遍完整流程。

### 9.1 初始化

```bash
node scripts/build/theme-init.mjs my-theme
cd themes/my-theme
pnpm install
pnpm dev   # 此时和 themes/base 一模一样，所有页面已经能跑
```

### 9.2 项目结构（初始化后）

就是 `themes/base/` 的原样拷贝。脚本只动了 `theme.json`（改 `name` 和 `label`）和 `package.json` 的 `name`（改成 `@vanblog/theme-my-theme`）。`src/pages/` 下是 12 个完整页面加一个 `api/revalidate.ts`，不存在「空壳」——每个页面都自己取数，想改哪个就改哪个。

### 9.3 改首页

`src/pages/index.astro` 的 frontmatter 已经取好了 `posts`、`totalPages`、`page`，模板部分现在是一个 `<ul>` 列表。把它换成网格，再插入一个自定义组件：

```astro
---
// themes/my-theme/src/pages/index.astro
import BaseLayout from '@vanblog/base/layouts/BaseLayout.astro';
import { getPage, stripMarkdown } from '@vanblog/sdk';
import HeroBanner from '../components/HeroBanner.astro';

const pb = Astro.locals.pb;
const page = getPage(Astro.url.searchParams);
const result = await pb.vanblog.posts.listPublished(page, 10).catch(() => null);
const posts = result?.items ?? [];
const totalPages = result?.totalPages ?? 1;
---
<BaseLayout title="首页" path="/">
  <HeroBanner />
  <main class="post-grid">
    {posts.map((p) => (
      <article class="post-item">
        <h2><a href={`/posts/${p.id}`}>{p.title}</a></h2>
        <p>{stripMarkdown(p.content, 80)}</p>
      </article>
    ))}
  </main>

  {totalPages > 1 && (
    <nav class="pagination">
      {page > 1 && <a href={`/?page=${page - 1}`}>← 上一页</a>}
      <span>{page} / {totalPages}</span>
      {page < totalPages && <a href={`/?page=${page + 1}`}>下一页 →</a>}
    </nav>
  )}
</BaseLayout>

<style>
.post-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 1.5rem;
  margin: 2rem 0;
}
.post-item {
  border: 1px solid var(--color-border);
  border-radius: 8px;
  padding: 1.5rem;
}
.pagination {
  display: flex;
  justify-content: center;
  gap: 1rem;
  margin: 2rem 0;
}
</style>
```

### 9.4 PackPage.astro（必须提供）

base 已经带了一份 `src/layouts/PackPage.astro`：把 `title`、`description` 原样转给平台的 `@vanblog/base/layouts/PackPage.astro`。想换 shell 就改这个文件，props 保持 `title: string` 和 `description?: string`。

`packs` integration 注入的虚拟模块 `vanblog:theme` 会 resolve 到这个文件，Pack 页面 `import { Page } from 'vanblog:theme'` 拿到的就是它。

### 9.5 加自定义组件

```astro
---
// themes/my-theme/src/components/HeroBanner.astro
const site = (await Astro.locals.getSite()) ?? {};
---
<section class="hero">
  <h1>{site.siteName}</h1>
  {site.siteDesc && <p>{site.siteDesc}</p>}
</section>

<style>
.hero {
  text-align: center;
  padding: 4rem 1rem;
  background: var(--color-accent);
  color: white;
}
.hero h1 { font-size: 3rem; margin: 0; }
.hero p { font-size: 1.25rem; opacity: 0.9; }
</style>
```

### 9.6 覆盖 BaseLayout 让全站加 banner

按 [§4.2](#42-例子覆盖-baselayout)，把 `themes/base/src/base-overrides/layouts/BaseLayout.astro` 复制成自己的版本，在 `<header>` 前加一行 banner。保存后所有页面（包括 Pack 页）顶部都有 banner。

### 9.7 验证

```bash
pnpm dev
# 访问 http://localhost:4321
#   - 首页：grid 布局 + HeroBanner
#   - 文章/归档/etc：顶部有 banner
#   - /p/bookmarks：Pack 页正常
pnpm check   # astro check
pnpm build   # 确保能构建出 dist/
```

---

## 10. Dockerfile build

主仓库的 `Dockerfile` 会把 `themes/` 下每个带 `astro.config.mjs` 的主题都 build 一遍，内置主题随镜像发布。theme 作者需要知道的：

### 10.1 构建命令

```bash
# 在主仓库根目录执行；--target prod 不能省——Dockerfile 最后一个 stage 是 dev-artalk
docker build \
  --target prod \
  --build-arg VANBLOG_ACTIVE_THEME=my-theme \
  -t vanblog:my-theme \
  .
```

`VANBLOG_ACTIVE_THEME` 只决定首次启动用哪个主题（写进镜像的 `/etc/vanblog/default-theme`），不影响哪些主题被 build。运行时在后台切换主题，不用重建镜像（§10.3）。

依赖层只预拷了 `themes/base` 和 `themes/vanblog` 两份 `package.json`，往镜像里加第三个主题的流程目前没有验证过。

### 10.2 镜像里的主题目录

内置主题留在镜像的 `/build/themes`（只读，`VANBLOG_THEMES_BUILTIN_DIR`），用户安装的主题落在持久卷 `/var/lib/vanblog/themes`（compose 里是 `themes_data`）。同名时用户主题优先。

### 10.3 切换主题

| 模式     | 操作                               | 生效方式                                                            |
| -------- | ---------------------------------- | ------------------------------------------------------------------- |
| **dev**  | admin 改 `site.activeTheme` → 保存 | dev 也跑 theme host（prod 布局 + 同款数据卷），热切换同 prod（<5s） |
| **prod** | admin 改 `site.activeTheme` → 保存 | theme host 每 5s 轮询 PB，检测到变化后热切换（<5s），无需重建镜像   |

运行时切换已由 **theme host** 实现（`app/src/theme-host/index.mjs`）：每 5s 轮询 PB `site.activeTheme`，变化后 `switchTheme()` 动态 import 新主题 handler。`/etc/vanblog/default-theme` 只作为启动 fallback，不阻塞运行时切换。

**新增/删除主题**后，Caddy 的 `/themes/<name>/` file_server 静态路由在 config-build 时枚举——**prod 下 fsnotify 自动检测 themes 目录变化并触发重扫**（无需手动）。后台「站点配置 → 外观」的「重新加载主题」按钮（等价于 `POST /api/vanblog/themes/reload`）保留为手动兜底。

### 10.4 安装主题到站点（CLI）

已运行站点（容器）里安装/管理主题走 **`vanblog.sh pack theme`**（并入 pack CLI，写持久卷）：

```bash
./vanblog.sh pack theme list                          # 内置[builtin] + 用户[user] 合并视图
# 先把含 theme.json + dist/ 的打包目录或 zip 复制/挂载进容器，再传容器内绝对路径：
docker cp ./my-theme-bundle vanblog:/tmp/my-theme-bundle
./vanblog.sh pack theme install /tmp/my-theme-bundle  # 安装预构建 theme（目录）
./vanblog.sh pack theme install /tmp/my-theme.zip     # 或 zip（支持外层包装文件夹）
./vanblog.sh pack theme remove my-theme               # 删除用户主题（拒绝删内置/活动主题）
```

- **输入必须是预构建 dist**（含 `theme.json` + `dist/server/entry.mjs` + `dist/client/`）——`pnpm build` 后即满足；不做容器内 build。
- 安装原子落盘到 `/var/lib/vanblog/themes`（持久卷），**Caddy themeWatcher 自动发现**，admin「外观」下拉随即出现新主题；在后台「站点配置 → 外观」把 `site.activeTheme` 切过去即热切换（<5s）。
- 同名用户主题可覆盖内置主题（用户优先）。
- 在主仓之外构建的 `dist` 还要带上依赖的解析链，否则一选中就是全站 500，见 [reference/themes.md](../reference/themes.md)「安装 / 切换」。

### 10.5 CI

主题离不开主仓库：`@vanblog/base/*` 指向 `app/src/`，`@vanblog/sdk` 靠 pnpm workspace 链接。CI 里先检出主仓库、把主题放进 `themes/<name>/`，再跑：

```bash
pnpm install --frozen-lockfile
cd themes/my-theme
pnpm check    # astro check
pnpm build    # 必须成功，产物在 dist/
```

把同级 `theme.json` 与 `dist/` 一起打包后，即可交给 §10.4 的 `pack theme install`。

---

## 11. MCP tools

一组 **admin-only** 的 MCP 风格 HTTP 端点（全部挂在 `/api/vanblog/mcp/*`，非 admin 一律 403），给 agent 和主题作者的工具链用。**仅 dev 容器注册**（`VANBLOG_MODE=dev`），prod 镜像不暴露这些端点。前端 SDK 封装在 `pb.vanblog.mcp.*`（`sdk/src/services.ts`）。路径锚点为仓库根（`VANBLOG_MCP_ROOT` 环境变量，空则取进程 cwd——dev 容器 cwd=仓库根）。Go 实现在 `vault/internal/mcp/`（`paths.go` 是纯函数白名单，`mcp.go` 是路由）。

| 端点             | 方法 | 用途                                     | 请求                                  | 响应                                                              |
| ---------------- | ---- | ---------------------------------------- | ------------------------------------- | ----------------------------------------------------------------- |
| `read_file`      | POST | 读文件                                   | `{"path": "themes/vanblog/src/..."}`  | `{ok, content, truncated?}`                                       |
| `list_dir`       | POST | 列目录（按名字排序）                     | `{"path": "themes/vanblog/src/..."}`  | `{ok, entries:[{name,isDir}]}`                                    |
| `write_file`     | POST | 写文件（自动建父目录）                   | `{"path": "...", "content": "..."}`   | `{ok}`                                                            |
| `pb_schema`      | GET  | 取 PB collection schema（仅 GET）        | `?collection=<name>`                  | `{ok, collection:{name,type,fields,...}}`                         |
| `pb_query`       | GET  | 只读查询 PB records（仅 GET，不写操作）  | `?collection=&filter=&page=&perPage=` | `{ok, items, totalItems, totalPages, page, perPage}`              |
| `override_check` | GET  | 跑轻量 override-check 报告（text/plain） | `?theme=<name>`                       | `node scripts/check/override-check.mjs themes/<name> app/src` 的 stdout |
| `build`          | POST | 在 dev 容器内构建指定主题                | `{"theme": "<name>", "check"?: bool}` | `{ok, theme, durationMs, output, truncated?, error?}`             |
| `preview`        | POST | 拉取主题在 theme-host 的实时 SSR 预览    | `{"theme": "<name>", "path"?: "/"}`   | `{ok, theme, path, previewPath, status, contentType, body, truncated?}` |

### 11.1 行为要点

- **read_file**：文件不存在 404；路径非法/越界 403；文件 >100KB 截断并置 `truncated:true`。
- **write_file**：越界/写禁区 403；自动创建父目录；单次 content 上限 1MB。
- **pb_schema / pb_query 仅 GET**：其它方法返回 405。`pb_query` 严格只读，**不做任何写操作**；`filter` 缺省 `1=1`，`page` 缺省 1，`perPage` 缺省 30、上限 100。
- **override_check**：`theme` 名必须匹配 `^[A-Za-z0-9_-]+$`（否则 400）；`node` 执行失败返回 500。脚本本身**始终 exit 0**（报告工具，不是门禁）。
- **build**：`theme` 名必须匹配 `^[A-Za-z0-9_-]+$` 且 `themes/<name>/package.json` 存在（否则 400/404）；全局互斥，同时只跑一个构建（并发返回 409）；`check: true` 先跑 `pnpm check` 再 `pnpm build`；超时 3 分钟，输出上限 100KB。
- **preview**：校验 `theme` 与相对 `path`（必须以单 `/` 开头、拒绝 `..` 与 scheme/host，防止 SSRF），向本地 `ASTRO_URL`（默认 `http://127.0.0.1:4321`）请求 `/themes/<name><path>`（不跟随重定向，超时 10s，响应体上限 100KB），不可达返回 502。

### 11.2 路径白名单（安全关键）

`read_file` / `list_dir` / `write_file` 的 `path` 必须是相对路径，并落在以下白名单子树内（纯函数 `resolveAllowed(root, rel, write)`，见 `vault/internal/mcp/paths_test.go`）：

| 允许根                   | 说明                             |
| ------------------------ | -------------------------------- |
| `themes/<name>/src/`     | `<name>` 匹配 `^[A-Za-z0-9_-]+$` |
| `hooks/palettes/<name>/` | 同上                             |

**一律拒绝**（读和写都拒绝）：`app/`、`sdk/`、`vault/`、`docs/`、`scripts/`、`themes/*/app/`，以及根外、绝对路径、含 `..`/`\`/NUL/空段的路径。

**写禁区**（`write_file` 拒绝；`read_file` 允许）：`themes/*/src/base-overrides/pages/admin/`、`.../pages/api/`、`.../lib/`、`.../loaders/`——与 [§7](#7-禁区列表) 的 FORBIDDEN override 禁区一致，MCP 不会绕过 integration 的 fail-closed 校验。

### 11.3 admin-only

所有端点都要求 admin（`e.Auth.GetString("role") == "admin"`），非 admin 返回 403。MCP 端点**绝不**公开暴露；用途是给 admin UI / agent 工具做 theme 与 palette 的检查与微调，不改变 `vault/`、`sdk/`、`docs/`、`scripts/` 等 control plane 内容。

### 11.4 端到端链路

主题作者或 agent 的闭环：先用 `write_file` 改主题文件 → `override_check` 检查覆盖契约 → `build` 触发构建 → `preview` 获取 `/themes/<name><path>` 实时 SSR 状态与 HTML 快照。

---

## 附录：常见问题

### Q: theme 能加自己的 API 端点吗？

- **根路径 `/api/*` 不能**：Caddy 把根 `/api/*`（含 `/feed.xml`、`/atom.xml`、`/sitemap.xml`）全部转给 PocketBase，主题 `src/pages/api/` 不会挂到站点根 `/api/*`（`/api/revalidate` 仅由 Go 层在容器内直连 Astro 进程调用，照 base 保留 `src/pages/api/revalidate.ts` 即可）。
- **主题挂载前缀 `/themes/<name>/api/*` 可以**：Caddy 与 theme-host 会把该前缀转发给对应主题的 Astro SSR（例如 `themes/vanblog/src/pages/api/unlock.ts` 经 `/themes/vanblog/api/unlock` 供客户端调用，详见 [theme-host-design.md](../internal/theme-host-design.md)）。需要全站公共 API 仍建议写在主仓库 Go 层或 Pack 的 PocketBase hook 中。

### Q: theme 能改 admin 页面吗？

**不能**。admin 是 control plane，锁定。`src/base-overrides/pages/admin/**` 会被 integration 拒绝。

### Q: theme 能依赖某个具体的 Pack 吗？

可以，但不推荐硬依赖。theme 提供的 `PackPage.astro` 应该是通用的 host（接受任意 Pack 的 `title` 和 children）；如果 theme 想为特定 Pack 定制样式，可以根据 `Astro.url.pathname` 判断：

```astro
---
// themes/my-theme/src/layouts/PackPage.astro
import BaseLayout from '@vanblog/base/layouts/BaseLayout.astro';
const { title, description } = Astro.props;
const packName = Astro.url.pathname.split('/')[2];  // '/p/bookmarks' -> 'bookmarks'
---
<BaseLayout title={title} description={description}>
  <div class={`pack pack--${packName}`}>
    <slot />
  </div>
</BaseLayout>
```

### Q: 多个 theme 能共存吗？

能。镜像构建时 `themes/` 下每个主题都会 build；运行时在后台「站点配置 → 外观」切换，不用重建镜像。

### Q: theme 能覆盖另一个 theme 吗？

**不能**。没有 child theme 继承。每个 theme 独立覆盖 base，theme 之间互不可见。

### Q: 平台层加了新页面（比如新的 admin/api 端点），我的 theme 会自动有吗？

**API 端点**跟主题无关：对外的 `/api/*` 由 PocketBase 提供，平台层加了端点，主题什么都不用做。**admin / login / setup** 也不会随主题更新——它们是独立的 admin SSR app（`app/`），由 theme host 单独服务。

**public 页面（首页/文章/归档/...）是主题自有的**，平台层新增页面不会自动出现在主题里。要给站点加一个页面（比如 `photos`），在自己的 theme 里写 `src/pages/photos.astro`，照 `themes/base/src/pages/archive.astro` 的写法取数：

```astro
---
// themes/my-theme/src/pages/photos.astro
import BaseLayout from '@vanblog/base/layouts/BaseLayout.astro';

const pb = Astro.locals.pb;
// 取数方式按需选：pb.vanblog.* 或 pb.collection('<name>')
---
<BaseLayout title="照片" path="/photos">
  ...
</BaseLayout>
```

`override_check` 报告（`node scripts/check/override-check.mjs` 或 admin MCP 端点，见 [§11](#11-mcp-tools)）会把 base 已删除的文件标为 ORPHANED，把内容有差异的标为 REVIEW。

---

## 参考

- `themes/base/` — 官方最小模板（纯布局 + 简单颜色，脚手架起点）
- `themes/vanblog/` — 官方旗舰主题（mereithhh 的 vanblog 前端迁移而来，独立视觉）
- [reference/themes.md](../reference/themes.md) — 主题安装、切换、settings 的用户侧说明
- `app/integrations/themes/index.mjs` — alias 解析与 FORBIDDEN 校验的实现
- `app/integrations/packs/index.mjs` — Pack 路由注入与 `vanblog:theme` 虚拟模块
- [theme-host-design.md](../internal/theme-host-design.md) — theme host 的运行模型
