---
title: 反代与安全
---

# 反代与安全（运维）

> 适用：已有 Traefik / Nginx Proxy Manager / Cloudflare Tunnel / K8s Ingress，想让外置反代终止 TLS。

## HTTP_ONLY 模式

容器内 Caddy 只监听 `:80`、不请求 Let's Encrypt 证书，由外置反代终止 TLS。启用方式（任一）：

- 一键脚本安装时选「启用 HTTP_ONLY」
- 或 `docker-compose.yml` 环境变量加 `VANBLOG_HTTP_ONLY=1`，且只发布 `:80`

**必须**：反代传递 `X-Forwarded-Proto: https`，否则 Astro 生成的 canonical URL 会是 `http://`（SEO 错误）。

## 外置反代 + HTTPS 双向示例（Caddy）

```caddyfile
example.com {
    reverse_proxy vanblog:80 {
        header_up X-Forwarded-Proto https
    }
}
```

## 安全清单（自托管必读）

| 项 | 说明 |
|---|---|
| `X-Forwarded-Proto` | 必须透传 `https`（HTTP_ONLY 时） |
| 8080 管理端口 | 明文 HTTP，**仅应急**，用完即关 |
| `site.allowedDomains` | setup 后为白名单；改错会把自己锁在门外 → `./vanblog.sh maintenance` |
| 访客 IP | 审计日志默认记的是直连对端；前面有 CDN / 反代时要配可信请求头，见下 |
| S3 secret | 明文存 SQLite，备份/卷需加密（如 LUKS），见 [SECURITY](../../SECURITY.md) |
| 保持最新版本 | 依赖安全修复只在最新版 |

## 访客 IP（审计日志）

审计日志的 IP 取自 PocketBase 的 `RealIP()`：先看 `settings.trustedProxy.headers` 里列出的请求头（**默认是空表**），取不到就退回直连对端的地址。

本仓的请求链是「访客 → 外置反代 / CDN → 容器内 Caddy → PocketBase」。容器内 Caddy 没有配 `trusted_proxies`，会把来访的 `X-Forwarded-For` 整个换成自己看到的对端地址，`X-Real-IP`、`CF-Connecting-IP` 这类头则原样透传。所以：

- **直连容器**：审计日志就是真实访客 IP，不用配。
- **前面有 Cloudflare 或别的反代**：默认记下的是 CDN 边缘 / 反代的 IP。让日志回到真实访客，分两步：
  1. 外层写入一个只由它设置的请求头。Cloudflare 自带 `CF-Connecting-IP`；Nginx 写 `proxy_set_header X-Real-IP $remote_addr;`；外层也是 Caddy 就写 `header_up X-Real-IP {remote_host}`。
  2. PocketBase 超级用户面板（`/_/`）→ Settings → Application → Trusted proxy headers，填这个请求头名。
- **这些头谁都能伪造**。只有容器确实只能经这层反代访问时（防火墙 / 安全组只放行反代出口）才配，否则日志 IP 可以随意伪造。

## CDN 缓存

- **页面 HTML**：源站发 `Cache-Control: no-cache, no-store, must-revalidate`，CDN 不缓存。
- **`/api/*` 的 JSON**：PocketBase 自己不带缓存头，容器内 Caddy 给补 `Cache-Control: no-store`。否则 CDN 开「缓存全部」时会把登录管理员的接口响应存下来发给匿名访客。
- **不受影响**：`/api/files/*` 保留 PocketBase 自己的缓存头（30 天），`/feed.xml`、`/api/palette.css` 不加缓存头。
- CDN 仍开了「缓存全部」的，给 `/admin*`、`/_/*`、`/login`、`/setup` 加一条绕过缓存，不依赖源站头。

## 常见错误排查

- **前台 canonical 是 http://** → 反代没传 `X-Forwarded-Proto: https`。
- **TLS 一直 403 / 证书不签发** → `allowedDomains` 没包含该域名，或 setup 后留空。
- **外置反代下证书警告** → 确认没有同时暴露容器的 `:443`。

> 部署事实（端口 / 卷 / HTTP_ONLY 行为）见 [参考: 部署](../reference/deployment.md)。
