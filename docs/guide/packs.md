---
title: Pack 使用
---

# Pack 使用（进阶）

> 概念与格式见 [参考: Pack](../reference/packs.md)。

## 查看已安装的 Pack

```bash
./vanblog.sh pack list          # 内置 + 用户 Pack 一览
./vanblog.sh pack status        # 生命周期状态
./vanblog.sh pack inspect <name> # 单个 Pack 详情
```

## 启用 / 安装一个 Pack

内置 Pack（bookmarks / moments / online / live2d-companion）随镜像提供，**后台或前端路由即用**（如收藏页 `/p/bookmarks`）。

- **复制内置 Pack 做本地覆盖**：
```bash
./vanblog.sh pack add <builtin-name>   # 从内置源复制到本地覆盖目录
./vanblog.sh pack plan
```
- **部署自定义第三方 Pack**：将包含 `pack.json` 的 Pack 目录直接放到 `VANBLOG_PACKS_DIR` 挂载卷中，按需用 `vanblog pack build <dir>` 构建 `schema.ts` 后执行 `./vanblog.sh pack plan` 预检；若包含 `hooks/` 或 `migrations/`，重启容器生效。

> 主题类 Pack（`themes/*`）用 `./vanblog.sh pack theme install <dir|zip>` 安装到持久卷。见 [主题](../reference/themes.md)。

## 常见问题

- **装了但没生效** → `./vanblog.sh pack status` 看生命周期；确认 `VANBLOG_PACKS_DIR` 卷挂载正确。
- **想自己写 Pack** → `node scripts/build/pack-init.mjs my-pack` 生成骨架（pack.json + 页面/前端/钩子/迁移模板），参考 [developer/README.md](../developer/README.md)。
- **superuser 直写 moments/bookmarks 报 400**(`validation_missing_rel_records`)→ 这两个 pack 的 `author`/`owner` 回填钩子假设 users 身份登录(产品内 admin 后台即此路径);`_superusers` 身份不在 users 关系表里,绕过后台直接调 API 建记录会被关系校验拒绝。用 users 管理员身份操作即可。
