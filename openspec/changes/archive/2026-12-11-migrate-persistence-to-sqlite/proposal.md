# Proposal

## Why

业务数据目前分散在四处：Supabase Postgres（23 张表）、Supabase Storage、Upstash Redis（生成中的临时态）、浏览器 IndexedDB，并靠一层约 7800 行的"本地优先 + 云同步"把前两者与浏览器对账。这套东西是为多实例托管平台设计的；单容器部署下它只剩成本。本变更把持久化收敛为一个 SQLite 文件，并把生成结果直接入库。

## What Changes

- 新增 SQLite 持久层：保留功能的表结构落库（`stories`、`story_assets`、`family_characters`、家庭声音 3 张、成长档案 5 张、`child_profiles`、`favorites`、`reading_progress`、`account_settings`），使用 WAL 与幂等建表。
- **BREAKING** 生成完成即入库：绘本正文与资产清单写入 `stories` / `story_assets`，不再依赖"浏览器写入、后台同步"的链路。
- **BREAKING** 删除本地优先与云同步层：`src/lib/sync/`、`src/lib/repositories/` 中的云/本地双仓储、`src/lib/account/` 中的云导出与云删号路径，改为服务端单一路径。
- **BREAKING** 移除 Redis：`@upstash/redis`、`@upstash/ratelimit` 以及 9 个文件中的 Redis 客户端，改为 SQLite 上的键值表与资产表；两处 Lua 原子操作改为 SQLite 事务。
- 删除 Supabase 数据层依赖：`getSupabaseAdmin()` 的 73 处调用点、RLS（81 条策略）、`auth.uid()`（104 处）与 `storage.*`（129 处）不再被使用。
- 删除失效的同步相关迁移与 RPC（`story_snapshot_completeness`、`protect_saved_story_import_merge` 等）。

## Capabilities

### New Capabilities

- `story-persistence`: 绘本与资产的持久化契约，包括单一数据源、生成即入库、删除级联、重启一致性与额度计数落库。

### Modified Capabilities

无。

## Impact

- 代码：新增 SQLite 数据访问层与键值/资产表；删除约 7800 行同步层；改动 `storage.ts`、`generation-jobs.ts`、`generation-quota-reservations.ts`、`temporary-story-asset-store.ts` 等 9 个 Redis 相关文件。
- 数据：从 Postgres 迁到 SQLite 单文件；无存量数据需要转换。
- 依赖：移除 `@upstash/redis`、`@upstash/ratelimit`、`@supabase/supabase-js`；启用 `better-sqlite3`。
- 运行形态：固定单副本；备份方式改为一致性快照（`VACUUM INTO`）。
- 风险：删除同步层后不再有本地离线副本，断网时无法阅读自己的绘本。