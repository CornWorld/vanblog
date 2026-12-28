---
title: FAQ
---

# FAQ

> 每条 FAQ = 症状 → 原因 → 解决。结论都 ref 到参考/使用文档，不重复抄写步骤。

## 部署

### 拉不到镜像 / 很慢

- 中国网络访问 `ghcr.io` 慢或失败。一键脚本会自动切国内镜像 `registry.cn-beijing.aliyuncs.com/cornworld/vanblog`；手动部署只能直接改 compose 里的 `image:`（`VANBLOG_CN_IMAGE` 是一键脚本的变量，compose 不读）。

### 访问 https://IP 打不开 / 证书错误

- TLS 按**域名**签发，IP 直连不通。用域名解析后访问；本地测试临时改 hosts。
- 若 `allowedDomains` 配错被锁在门外：`./vanblog.sh maintenance` 走 8080 修复。见 [反代与安全](guide/reverse-proxy.md)。

### 外置反代后 canonical URL 是 http://

- 反代没传 `X-Forwarded-Proto: https`。见 [反代与安全](guide/reverse-proxy.md)。

### 管理端口 8080 怎么开 / 关

- 一键脚本：`./vanblog.sh maintenance`（开）→ `./vanblog.sh restart`（关）。见 [备份·升级·回滚](guide/backup-upgrade.md)。

## 升级 / 备份

### 升级后出问题怎么回滚

- `./vanblog.sh restore`（恢复升级前备份）或改 image tag 后 restart。升级前**必备份**。见 [备份·升级·回滚](guide/backup-upgrade.md)。

### 备份会不会影响在线

- `vanblog.sh backup` 会短暂停服（down → tar → up），保证冷备一致性。要不停服备份请走后台「备份管理」（PocketBase 在线备份 API，支持定时与保留裁剪），不要直接对写入中的 SQLite 执行 `docker cp`。见 [备份·升级·回滚](guide/backup-upgrade.md)。

## 数据

### S3 secret 是明文存的吗

- 是。`site_secrets.s3Config` 存 `/pb_data` SQLite，明文。`site_secrets` 是 admin-only 集合，匿名 API 读不到；生产仍建议加密卷。见 [SECURITY](../SECURITY.md)。

### 从原版 vanblog 迁移数据

- 原版「数据备份」JSON 先用 `scripts/migrate/orig-backup-to-zip.mjs` 转成导入包，再走后台「数据迁移」页导入；全流程见[从原版迁移](guide/migration.md)。

## 功能

### 评论不显示

默认未启用 Artalk。启用有两条路：内置 sidecar（需要 `prod-artalk` 镜像，在 `/setup` 向导里开启），或用 `VANBLOG_ARTALK_UPSTREAM` 接外部实例。步骤见 [Artalk 评论集成](guide/comments-artalk.md)。

### 图片上传不支持某些格式缩略图

- BMP/TIFF/AVIF/SVG 不会生成缩略图（pb 原生限制）。`site.mediaConfig` 可让前端把 BMP/TIFF/AVIF 转成 WebP/AVIF；SVG 始终直传。见 [配置参考](reference/configuration.md)。

## 其他

### 在哪里提问 / 反馈

- GitHub [Issues](https://github.com/CornWorld/vanblog/issues)（Bug/功能）。安全漏洞走 [SECURITY](../SECURITY.md) 私有渠道。想先看看效果？[Demo](https://vanblog.corn.im)（后台 demo / demo1234）。
