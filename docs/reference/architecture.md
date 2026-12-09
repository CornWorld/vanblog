---
title: 架构
---

# 架构 — 事实 (SSOT)

> 部署相关事实见 [部署](deployment.md)。详细分层见 [architecture-layering.md](../internal/architecture-layering.md)（内部）。

## 三服务

| 服务 | 内部端口 | 职责 |
|---|---|---|
| PocketBase | `127.0.0.1:8090` | 数据 / API / 权限（Go + SQLite） |
| Theme Host (Astro SSR) | `127.0.0.1:4321` | 前台主题 SSR + admin SSR |
| Caddy | `:80/:443`（对外） | 路由、TLS、静态文件、反代 pb / theme host |

## 请求流

Caddy 按下面的顺序匹配，先命中先生效：

```
Request → Caddy (:80/:443)
           ├── /api/*（含 /feed.xml /atom.xml /sitemap.xml） → PocketBase (:8090)
           ├── /_/                                      → PocketBase Admin UI
           ├── /comments/*（启用 Artalk 时）             → Artalk（剥掉 /comments 前缀后转发）
           ├── /themes/*                                → Caddy file_server（主题静态：_astro immutable，稳定文件 must-revalidate）
           ├── /_astro/* + /emoji-data.json + /robots.txt → Caddy file_server（admin 静态）
           ├── /pack-static/*                           → PocketBase（Pack 前端资产，活目录直出 + ETag 重验）
           ├── site.routing 里的自定义规则
           └── /*                                       → Theme Host (:4321)
                                                           ├── /admin /login /setup → admin SSR（app/dist）
                                                           └── 其余 → 激活主题 SSR
```

- **所有外部流量必须经过 Caddy**：pb 只绑 `127.0.0.1`，SSRF 防护与自定义路由都在 Caddy 层。
- Caddy 路由由 `site.routing` 驱动，修改后**热重载**（pb 的 `BootstrapSyncFromDB` 调 Caddy admin API LoadConfig）。
- 管理端口 `:8080`：纯 HTTP 应急通道，默认不发布。`/api/*`、`/_/*`、`/pack-static/*` 和系统静态路由照常，其余转给 Theme Host——前台和后台都能从它访问，用完就关。

## 数据

- SQLite 于 `/pb_data`。核心集合：`tags, categories, users, posts, revisions, media, site, site_secrets, theme_settings, visits, audits`。
- 上传可落 S3（`site_secrets.s3Config` 同步到 pb settings；`site` 集合公开可读，凭据类配置全在 admin-only 的 `site_secrets`）。
- 软删除：`posts.deleted` + 回收站。

## 缓存 / 发布

- 前台为 Astro SSR + 缓存失效机制；文章发布/修改/恢复触发缓存失效。
- 增量渲染（ISR）与主题切换见 `docs/internal/theme-host-design.md`（内部）。

> 架构演进与分层决策（为什么 Go hooks vs JS hooks 等）见 [lessons-learned.md](../internal/lessons-learned.md) §5。
