# Design

## Context

- 数据分散在四处：Supabase Postgres（23 张表、15 个函数、23 个触发器、81 条 RLS）、Supabase Storage、Upstash Redis、浏览器 IndexedDB。
- 同步层规模：`src/lib/sync/` 1468 行、`src/lib/repositories/` 2316 行、`src/lib/account/` 4023 行，合计约 7800 行；其中三个组件在浏览器里直接持有 Supabase 客户端（`AccountSyncProvider`、`DeviceCloudStoryLibrary`、`UnifiedStoryLibrary`）。
- Redis 的实际命令面很窄：`set` 50 次、`get` 44 次、`del` 4 次、`incr`/`decr` 3 次、`expire` 1 次、Lua `eval` 2 次（都在 `temporary-story-asset-store.ts`）。没有 `KEYS`、没有哈希、没有有序集合。
- 关键事实：`/api/generate` 目前不写 Postgres，只写 Redis 与 Storage；`saved_stories` 是浏览器端同步时才写入的。

## Goals / Non-Goals

**Goals:**

- 一个 SQLite 文件承载全部业务数据，进程内可读写，无网络往返。
- 生成结束即入库，去掉"浏览器写、后台补"的对账逻辑。
- 让运行期不再需要 Redis，但保留现有模块形状，避免重写 4700 行。

**Non-Goals:**

- 不做多用户/多副本并发优化（单容器单进程）。
- 不做历史数据迁移（没有存量）。
- 不保留离线可用性。

## Decisions

### D1 单文件 SQLite + WAL + busy_timeout

`data/db/storybloom.sqlite`，`journal_mode=WAL`、`synchronous=NORMAL`、`busy_timeout=5000`、`foreign_keys=ON`。WAL 让读写不互相阻塞，`foreign_keys=ON` 让删除级联由数据库保证而不是应用逻辑。

### D2 表结构沿用现有形状，删掉平台层

保留 17 张表，`user_id` 从 `auth.users` 改为本地 `users`。删掉：81 条 RLS、`auth.uid()`、所有 `storage.*`、`updated_at` 触发器（改由应用写时间戳）、`gen_random_uuid()` 依赖（改为应用生成 UUID）。

保留仍需事务的函数语义：`custom_book_*` 已在上一变更删除；`create_family_profile_for_user`、`create_account_settings_for_user` 改为建表后由应用插入默认行。

### D3 durable job 子系统整体删除（原计划为"保留但不启用"）

单容器随机杀进程只丢失进行中的生成，用户在库里重试即可；而 lease / claim / reclaim / 幂等键 / attempt fence 这套机制是为"多实例 + 平台随时杀进程"设计的。移植它要在 SQLite 上重建 ZSET 队列与多段 Lua 语义，成本高且这套路径在本部署中永远不会打开。

因此删除 `generation-jobs`、`generation-job-payloads`、`generation-quota-reservations`、`generation-worker`、`generation-job-config`，两条路由只保留 `after()` 异步路径；额度回到 `rateLimiter.reserve`。

### D3b Redis 退化为 kv 表

```
kv     (key TEXT PRIMARY KEY, value TEXT, expires_at INTEGER)
asset  (asset_id TEXT PRIMARY KEY, story_id, page, principal, rel_path, expires_at)
```

适配器提供与当前用到的命令等价的方法（`get`/`set`/`del`/`incr`/`decr`/`expire`）。两处 Lua 原子租约改为 `BEGIN IMMEDIATE` 事务——比 Lua 更容易验证正确性。

这样 `storage.ts`、`generation-jobs.ts`、`generation-quota-reservations.ts` 的结构保持不变，只换底层客户端。**注意**：`generation-jobs.ts` 的 durable worker 机制在本部署中始终关闭（`STORYBLOOM_PRODUCTION_JOBS_ENABLED=0`），保留代码但不启用。

### D4 删掉同步层，改为服务端单一路径

- 删除 `src/lib/sync/`、云/本地双仓储、`src/lib/account/` 中的云导出与云删号路径。
- 三个浏览器直连 Supabase 的组件改为调用 `/api/stories` 系列接口。
- 浏览器不再保存绘本副本；IndexedDB 仅保留与账号无关的本地偏好（若还有）。

这是本次改动里删除量最大、也最能降低后续维护成本的一项。代价是失去离线阅读能力。

### D5 生成即入库的位置选在 `after()` 内部

文本生成完成后立即写入 `stories`（含 `story_snapshot`），每页插图完成后更新 `story_assets` 与页面状态。这样即使进程在生成中途退出，已完成的部分仍可恢复展示，用户只需重试失败的页。

### D6 备份用 `VACUUM INTO`

`sqlite3 storybloom.sqlite "VACUUM INTO '/data/db/backup-YYYYMMDD.db'"` 得到一致性快照，不需要停服务。媒体目录用 `rsync` 或 `cp -a` 增量同步，两者必须成对备份。

## Risks / Trade-offs

- **数据只剩一份**：容器磁盘损坏即全部丢失。缓解：定时 `VACUUM INTO` + 媒体目录异地副本，写进运维任务。
- **`better-sqlite3` 是同步 API**：单条查询很快，但一次读上千行会阻塞事件循环。缓解：列表接口分页；故事快照按需读取，不做全表扫描。
- **迁移期两套并存**：SQLite 与 Supabase 同时存在会让"数据到底在哪"变模糊。缓解：同一变更内删除 Supabase 路径，不保留双写开关。
- **同步层删除后前端行为变化**：`/me/books` 从"读 IndexedDB 再补云"变成"直接读接口"，首屏会依赖网络。这是可接受的取舍，但要在任务里核对加载态与空态。