---
title: 部署
---

# 部署指南

## Quick Start

### 路径一:一键脚本(推荐新手)

```bash
curl -L https://raw.githubusercontent.com/cornworld/vanblog/main-go/vanblog.sh -o vanblog.sh
chmod +x vanblog.sh
./vanblog.sh
```

脚本会引导你输入邮箱、端口,自动生成 `docker-compose.yml` 并启动。后续管理(重启、备份、更新)都通过同一个脚本。完整命令列表见 `./vanblog.sh help`。

> **交互依赖 gum**：交互模式依赖 [Charm gum](https://github.com/charmbracelet/gum)，脚本未检测到时会自动下载安装（离线环境或下载失败会退出，请提前预装；非交互管道输入才会走内置 `read`）。手动安装：
>
> - macOS: `brew install gum`
> - Linux: 参考 [gum README](https://github.com/charmbracelet/gum#installation)

## S3 / 对象存储配置

容器启动后,通过 pb Admin UI (`/_/`) 编辑 **`site_secrets`** 集合（admin-only）的 `s3Config` JSON 字段即可启用 S3 上传。`site` 集合公开可读,密钥一律不放那里;对 `site` 行误写入的密钥字段会被平台钩子自动剥离并移入 `site_secrets`:

```json
{
  "enabled": true,
  "bucket": "your-bucket",
  "region": "us-east-1",
  "endpoint": "https://s3.amazonaws.com",
  "accessKey": "...",
  "secret": "...",
  "forcePathStyle": false
}
```

- 修改 `site_secrets` 后需触发一次 `site` 记录更新（例如在后台「站点配置」点一次保存）或重启容器，使 Go 层将最新 S3 配置同步到 PB settings；同步完成后后续上传即走 S3。
- 兼容 S3 协议的任何后端:AWS S3、Cloudflare R2、阿里云 OSS、腾讯 COS、MinIO 等(MinIO/OSS/COS 请设 `forcePathStyle: true`)。
- **安全提示**:`secret` 在 pb_data SQLite 中明文存储。生产环境建议对存放 `/pb_data` 的磁盘做块设备加密（如 LUKS）。

### 路径二:手动编辑 docker-compose.yml

```bash
# Build prod image
docker build --target prod -t vanblog:prod .

# Run
docker run -d \
  -p 80:80 -p 443:443 \
  -v $(pwd)/pb_data:/pb_data \
  -v $(pwd)/caddy_data:/data/caddy \
  -e VANBLOG_EMAIL=you@example.com \
  vanblog:prod
```

或者直接用仓库自带的 `docker-compose.yml`:

```bash
VANBLOG_EMAIL=you@example.com docker compose up -d
```

### Volumes

| Mount point   | Purpose                                       | Required    |
| ------------- | --------------------------------------------- | ----------- |
| `/pb_data`    | PocketBase database (SQLite) + uploaded files | **Yes**     |
| `/data/caddy` | Caddy TLS certificates + ACME state           | Recommended |

### Ports

| Port   | Protocol | Purpose                                                       | Expose by default |
| ------ | -------- | ------------------------------------------------------------- | ----------------- |
| `443`  | HTTPS    | Main site (on-demand TLS)                                     | Yes               |
| `80`   | HTTP     | Redirect to HTTPS                                             | Yes               |
| `8080` | HTTP     | **Management fallback** (emergency access when TLS is broken) | No                |

**Management port (8080)**: 暴露 `/api/*`、`/_/*`（pb Admin UI）、`/pack-static/*` 和系统静态路由，其余请求转给 Astro——`/admin/` 管理后台和前台都经它可达。纯 HTTP、明文，只在 TLS 配错被锁在外面时临时开:

```bash
# Restart with management port mapped
docker run -d -p 80:80 -p 443:443 -p 8080:8080 \
  -v $(pwd)/pb_data:/pb_data \
  -v $(pwd)/caddy_data:/data/caddy \
  vanblog:prod

# Access admin via HTTP (bypasses TLS)
# http://YOUR_IP:8080/admin/    (Astro admin page)
# http://YOUR_IP:8080/_/        (pb Admin UI)
```

或者直接:`./vanblog.sh maintenance`(脚本会自动添加 8080 映射并重启容器)。


## 进程权限（非 root 运行）

容器内三个服务（Caddy / PocketBase / theme host，含可选 Artalk）全部以专用用户 **`vanblog`（uid/gid 1000）** 运行：

- 容器仍以 root **启动**（docker 默认），但 entrypoint 只用 root 做一件事：把运行时可写目录（`/pb_data`、`/data/caddy`、`/data/artalk`、`/var/lib/vanblog`、`/var/log`）`chown` 给 `vanblog`，随后经 `su-exec` 降权**重新执行自身**——之后任何服务都不再以 root 运行。这是老版本（root 时代）数据卷的无感升级路径。
- Caddy 绑定特权端口 `:80/:443` 依赖镜像内 `setcap cap_net_bind_service=+ep`（文件能力），**无需** `--cap-add=NET_BIND_SERVICE`。
- 升级首次启动时，bind mount 的宿主目录属主会被改为 `1000:1000`（`vanblog.sh` 生成的部署即此形态）；宿主 root 仍可正常读写与备份。
- 可直接 `--user 1000:1000` 启动（跳过 root 阶段），前提是卷属主已是 1000。
- `docker exec` 默认用户仍是镜像默认（root）；`vanblog.sh pack ...` 走该路径，落盘文件为 root 属主，对只读消费方（PB/hooks）无影响。

## HTTP_ONLY 模式(外置反代用户)

已有 Traefik / Nginx Proxy Manager / Cloudflare Tunnel / K8s Ingress 的用户,可以让外置反代终止 TLS,容器内只跑 HTTP:

```bash
docker run -d \
  -p 80:80 \
  -v $(pwd)/pb_data:/pb_data \
  -e VANBLOG_EMAIL=you@example.com \
  -e VANBLOG_HTTP_ONLY=1 \
  vanblog:prod
```

设 `VANBLOG_HTTP_ONLY=1` 后:

- 容器内 Caddy 只监听 `:80`,完全不配 TLS app,不再请求 Let's Encrypt 证书。
- 外置反代必须传递 `X-Forwarded-Proto: https`(否则 Astro 生成的 canonical URL 会错为 `http://`)。
- `/api/vanblog/tls/status` 自动降级返回 `onDemandTLS: false`。

最小外置 Caddy 反代示例:

```caddyfile
example.com {
    reverse_proxy vanblog:80
}
```

## Development

```bash
./scripts/dev/dev-up.sh
```

脚本自己构建 dev 镜像（`--target dev`）、清掉旧的 dev 容器和数据卷，再以 `VANBLOG_HTTP_ONLY=1` 启动，宿主端口默认 `8080`，并创建 superuser（默认 `admin@test.com` / `password123`）。dev 容器挂的数据卷与 prod compose 同名，会被一并清掉——别在存着真实数据的机器上跑。设置 `GOPROXY` / `NPM_MIRROR` 环境变量会给构建换国内源（见 `AGENTS.md`）。

## Architecture

请求路由、三服务与缓存见 [架构](architecture.md)；运行时新增主题见 [主题](themes.md)。
