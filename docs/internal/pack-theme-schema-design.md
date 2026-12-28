# Pack 自建 collection：`migrations/*.js` 契约

> **状态**：已落地（2026-10）。Pack 在自己的 `migrations/` 目录里放 PocketBase 的 JS 迁移来建表、改表，启动时自动执行，不用改 `vault/pb_migrations/*.go`，也不用重建二进制。实现在 `vault/internal/pack/migrations.go`、`backup.go`，端到端测试是 `pack_migrations_e2e_test.go`、`pack_migrations_upgrade_test.go`。
>
> **前置阅读**：`docs/internal/pocketbase-extension-contract.md`（PB 扩展机制的边界）。仓库里的例子看 `packs/live2d-companion/migrations/`。

---

## 1. 三种文件各管什么

| 文件 | 职责 | 执行时机 |
| --- | --- | --- |
| `migrations/*.js` | DDL：建 collection、改字段、数据回填 | 安装或升级后启动时执行一次，PB 记录已应用 |
| `schema.ts` → `schema.js` | record 校验（Zod） | 每次写入时 `OnRecordValidate` |
| `hooks/*.pb.js` | 行为：事件钩子、自定义路由 | 每次请求或事件 |

三者回答的是不同问题（数据怎么存、这条记录合法吗、事件发生时做什么），不合并成一个文件。校验是可选的：`live2d_config`、`site_visits` 就没有 `schema.ts`。

## 2. 迁移文件怎么写

### 2.1 目录

```
packs/<name>/
├── pack.json
├── schema.ts            # 可选：Zod 校验
├── hooks/*.pb.js        # 可选：事件钩子、路由
├── pages/               # 可选：Astro 页面
└── migrations/          # 可选：PB JS 迁移
    └── 0001_init.js
```

目录叫 `migrations/` 或 `migration/` 都行。文件内容是 PocketBase 官方的 JS 迁移格式：

```js
migrate(
  (app) => {
    // findCollectionByNameOrId 找不到时抛异常,不返回 null,所以用 try/catch 判断
    try {
      app.findCollectionByNameOrId("moments");
      return; // 已存在
    } catch (_e) {
      // 未找到,继续创建
    }

    const collection = new Collection({
      /* type/name/fields/rules */
    });
    return app.save(collection);
  },
  (app) => {
    try {
      return app.delete(app.findCollectionByNameOrId("moments"));
    } catch (_e) {
      return; // 已删除
    }
  }
);
```

`findCollectionByNameOrId` 找不到时抛 `sql: no rows in result set`；`findCollectionsByFilter` 没有暴露给迁移 VM。这两点由 `vault/internal/pack/js_migration_test.go` 锁定。

### 2.2 文件名必须带数字 ID

文件名里要有至少 3 位数字的 ID，比如 `0001_init.js`、`1783000000_create_moments.js`，对应 `vault/internal/pack/plan.go` 的 `migrationIDPattern`。

## 3. 启动时怎么执行

1. **Stage**：`pack.StageMigrations` 把核心 JS 迁移和所有可加载 Pack 的 `migrations/*.js` 放进同一个目录，文件名改写成 `pack--<name>--<原文件名>`，撞名直接报错。这一步在 `jsvm.MustRegister` 之前完成。
2. **Run**：`jsvm` 插件从这个目录加载迁移并注册，`apis.Serve()` 里 `RunAllMigrations()` 执行没跑过的。跑过没有记在 `_migrations` 表里，按文件名。

两个容易混的地方：

- 迁移由 `jsvm.Config.MigrationsDir` 加载，和 `migratecmd` 无关。`migratecmd.Config.Automigrate` 只负责「后台改了 collection 时生成迁移快照」。
- 不需要自研执行器。PocketBase 的 runner 是事务性的，单个迁移失败会回滚。

## 4. 备份先行

有还没执行的迁移时，`BackupBeforePendingMigrations` 先调 `app.CreateBackup` 做一份备份（名字形如 `pre-migrate-20261004T081500Z`），失败只记 warning，不中断启动。`CreateBackup` 备份的是整个 `pb_data`，不能指定范围。

## 5. 定下来的事

- **命名空间**：迁移 ID 在 stage 时加 `pack--<name>--` 前缀。两个 Pack 都可以有 `0001_init.js`，也不会撞核心迁移。
- **顺序**：单个 Pack 内按文件名**字典序（词法序）**升序执行——请使用固定宽度左补零编号（如 `0001_init.js`、`0002_add_col.js`，避免混用 `999_` 与 `1000_`），且已发布迁移不要改名。Pack 之间不保证顺序，也不支持跨 Pack 依赖。
- **卸载不删表**：没有任何路径会执行 `down`，卸载 Pack 不会动它的 collection。
- **老库兼容**：`up` 自己用 try/catch 做「已存在就返回」。现有库里的 Pack collection 最早由 Go 迁移建，那 4 个 Go 迁移后来删掉，换成了 Pack 自带的 JS 迁移。
- **校验和 DDL 不合并**：`schema.ts` 只做 record 校验。它和 collection 定义可能漂移，这属于低严重度的类型漂移，由 PB 的字段校验兜底，不做 codegen。

## 6. 没做的

- Theme 复用这套机制（把 stage 的输入从 Pack 扩到 Theme）。
- 从 collection 反推 Zod 类型（`/api/vanblog/schema`）。
- 手动触发单个 Pack 的迁移（`pack up <name>`）和连表一起删的卸载（`--purge`）。

选型时否掉的两条：声明式 `collections.json`（要自造字段 DSL 和 diff/apply 引擎，表达不了改名和回填），以及把 DDL 并进 `schema.ts`（校验面被 Astro 消费，不该和 DDL 耦合）。
