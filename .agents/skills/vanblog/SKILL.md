---
name: vanblog
description: VanBlog 开发流程（给 agent 用）——主题开发与覆盖、版本升降级、从 mereithhh/vanblog 迁移数据、Pack 开发、站点与调色盘配置。只写流程和检查清单，领域知识用时现读 docs/。
---

# VanBlog Dev Skill

Use this skill when the user asks about:

- Developing or customizing VanBlog themes
- Upgrading or downgrading VanBlog versions
- Migrating data from mereithhh/vanblog or other forks
- Developing VanBlog Packs (extensions)
- Editing content, site settings, or palette configurations

## Knowledge Layer

**This file is orchestration only.** Domain knowledge lives in `docs/` and is read at use time. Never restate facts here (endpoints, limits, defaults, commands) — they drift.

| Task | Read first |
| --- | --- |
| Themes | `docs/developer/theme-implementer-guide.md`, `docs/internal/theme-host-design.md` |
| SDK | `docs/developer/sdk-design.md` |
| Packs | `docs/reference/packs.md` (facts), `docs/guide/packs.md` (usage) |
| Migration | `docs/guide/migration.md` (steps), `docs/reference/backup.md` (protocol) |
| Deployment | `docs/reference/deployment.md` |
| Layering | `docs/internal/architecture-layering.md` |

`AGENTS.md` holds the rules that apply to every task — restricted paths, build and test commands, the S0/S1/S2 rule of thumb, dry-run before destructive operations. Read it; it is not repeated here.

For the environment, source `. /etc/vanblog/agent.env`. Authentication follows `AGENTS.md` §环境 — `agent.env` carries no token and no password.

## Schema Verification

When creating or editing a core PB record payload (`site`, `posts`, `categories`, `tags`, `media`, etc., registered in `sdk/src/models/index.ts`):

1. Treat `sdk/src/models/` as the authority. Do not invent field names or enum values.
2. Before sending a payload to PB, preflight it through the agent validation endpoint (dev container only — prod does not register agent routes). It is admin-only: authenticate as `AGENTS.md` §环境 describes, then send a wrapped JSON body `{"schemaName": "<model>", "payload": { ... }}` (for example `{"schemaName": "site", "payload": { ... }}`) to `POST $PB_URL/api/vanblog/agent/validate`.
3. If the response contains `"valid":false`, fix every item in `issues` and validate again. Do not ignore an issue or save the invalid payload.
4. PB record saves still perform the final runtime validation. The endpoint is a preflight check, not a replacement for the runtime guard. Note: `pack.json` and theme settings are not registered in `CoreProgram` — validate them with `vanblog pack validate <dir>` and `PUT /api/vanblog/theme-settings/<theme>` instead.

Do not run this check for ordinary Markdown, CSS, or source-code edits unless the change contains a schema-shaped JSON object.

## Cross-Session Memory

Sessions start from zero — pi has no cross-session knowledge. VanBlog keeps agent memory as plain Markdown files on the data volume. **Read before acting, append after finishing.**

- **Session start** — read the memory files for the task's domain:

  ```bash
  . /etc/vanblog/agent.env
  MEM_DIR="${VANBLOG_DATA_DIR:-/pb_data}/agent-memory"
  ls "$MEM_DIR" 2>/dev/null && cat "$MEM_DIR"/*.md 2>/dev/null
  ```

  Apply `active` entries as prior context — decisions and lessons from earlier sessions, not speculative advice. Ignore `status: superseded` entries.
- **Task done** — append what a later session needs: decisions, lessons, user preferences, gotchas. Not transient facts. Never secrets.

Location, file-per-domain layout, entry format and the status lifecycle: `docs/developer/agent-memory.md` §2.

## Theme Development Workflow

1. Read `docs/developer/theme-implementer-guide.md` (concept model + S0/S1/S2).
2. Check every override path you plan to touch against the restricted paths in `AGENTS.md`「禁区」.
3. Validate with the build and type-check commands listed in `AGENTS.md`「构建与测试」.

## Version Upgrade / Downgrade

1. Read `docs/internal/theme-host-design.md` — understand theme loading mechanism.
2. List every theme's overrides:

   ```bash
   for theme in themes/*/; do
     name=$(basename "$theme")
     echo "=== $name overrides ==="
     find "$theme/src/base-overrides" -type f | sed "s|$theme/src/base-overrides/||"
   done
   ```

3. Diff each override against its base file and judge the impact by S0/S1/S2 (`AGENTS.md`「迁移与升级」). S0 violations fail at build time — do not attempt to work around them; adapt the override.

## Data Migration (mereithhh/vanblog)

1. Read `docs/guide/migration.md` (the steps) and `docs/reference/backup.md` §数据迁移 (the protocol: body format, size limit, what the transaction covers).
2. Read `vault/internal/migration/` before running an import.
3. Follow the guide as written. Do not improvise endpoints or limits from memory.

## Pack Development

1. Read `docs/reference/packs.md` — `pack.json` format, what takes effect when, hook API limits. `packs/bookmarks/` is the working example to copy from.
2. Scaffold a new pack with the command in `docs/reference/packs.md`「生命周期与安装位置」.
3. Pack hooks are loaded only when PocketBase starts. After adding or changing a hook, restart the service the way `docs/reference/packs.md`「前端生效边界」describes, then poll `$PB_URL/api/health` until it returns 200. Never call restart concurrently.
4. Test: hook routes respond, frontend scripts inject on the page.
