# Tasks

## 1. SQLite foundation

- [x] 1.1 新增数据库模块：打开 `STORYBLOOM_DB_PATH`，设置 WAL、`synchronous=NORMAL`、`busy_timeout`、`foreign_keys=ON`
- [x] 1.2 编写幂等建表：`stories`、`story_assets`、`child_profiles`、`family_characters`、家庭声音 3 张、成长档案 5 张、`favorites`、`reading_progress`、`account_settings`、`kv`、`asset`
- [x] 1.3 `story_assets` 外键指向 `stories` 并带 `ON DELETE CASCADE`；其余 `user_id` 先以 TEXT 落地，到变更 ④ 建 `users` 表后再补外键（SQLite 无法后加外键，届时用 `PRAGMA foreign_key_check` 保证一致性）
- [x] 1.4 应用层写 `updated_at`，不建触发器
- [x] 1.5 首次访问幂等建表（容器 HEALTHCHECK 在 20 秒内触发），失败时 `/api/health` 返回 503 并给出原因

## 2. Redis replacement

- [x] 2.1 新增键值适配器：`get` / `set` / `del` / `incr` / `decr` / `expire`，过期清理惰性执行 + 定时清理
- [x] 2.2 替换 `storage.ts` 的客户端与故事快照读写
- [x] 2.3 替换 `request-rate-limit.ts`、`audio-rate-limit.ts`（改为进程内窗口；`email/subscription-rate-limit.ts` 已随邮件功能删除）
- [x] 2.4 删除 durable job 子系统（`generation-jobs`、`generation-job-payloads`、`generation-quota-reservations`、`generation-worker`、`generation-job-config`）与两条路由里的 durable 分支，只保留 after() 异步路径
- [x] 2.5 重写 `temporary-story-asset-store.ts` 为纯本地版本：字节与元数据都在 `<mediaRoot>/story-generation-assets/`，删除 Supabase 字节后端与 Redis 元数据/索引
- [x] 2.6 把两处 Lua 原子租约改成 `BEGIN IMMEDIATE` 事务（在 2.2 的 storage.ts 重写中完成）
- [x] 2.7 删除 `@upstash/redis`、`@upstash/ratelimit` 依赖与 `UPSTASH_*`、`KV_REST_API_*` 环境变量；同时删除只为 Redis/Supabase 配对检查存在的 `production-readiness` 与 `check:production`

## 3. Story persistence

- [x] 3.1 新增绘本仓储 `src/lib/stories/story-store.ts`：`saveStory` / `listStories` / `getStory` / `renameStory` / `removeStory`，`user_id` 来自会话
- [x] 3.2 所有页插图结束后由前端调用 `POST /api/stories` 写入 `stories` 与 `story_assets`；图片转 webp 落到 `story-archive/<userId>/<storyId>/`（改为"整本完成后存一次"，避免每页都上传整本数据）
- [x] 3.3 删除绘本时按"先删媒体目录、再删行"的顺序执行，失败可重试
- [x] 3.4 新增 `GET/POST /api/stories` 与 `GET/PATCH/DELETE /api/stories/[id]`（书架界面改用这些接口在第 4 组完成）
- [ ] 3.5 家庭角色、家庭声音、成长档案、阅读状态改为同一套仓储与本地媒体

## 3b. Browser media upload endpoint

- [ ] 3b.1 新增 `/api/media` 上传接口：校验会话与资源归属后写入 `./data/media/<bucket>/<path>`，单文件大小上限与类型白名单
- [ ] 3b.2 把 `cloud-story-repository`、`cloud-growth-repository`、`family-character-repository`、`family-character-voice-repository`、`growth-storage-capacity` 的浏览器直传改为调用该接口
- [ ] 3b.3 全库检索确认无 `supabase.storage.from(` 残留

## 4. Remove sync layer

- [ ] 4.1 删除 `src/lib/sync/`
- [ ] 4.2 删除 `src/lib/repositories/` 中的云/本地双仓储与 `private-image-storage.ts` 的 Supabase 客户端路径
- [ ] 4.3 删除 `src/lib/account/` 中云导出与云删号路径，保留本地导出
- [ ] 4.4 改写 `AccountSyncProvider`、`DeviceCloudStoryLibrary`、`UnifiedStoryLibrary`，改为调用 `/api/stories`
- [ ] 4.5 删除 `supabase/` 目录与 `@supabase/supabase-js` 依赖
- [ ] 4.6 删除失效的同步相关迁移与 RPC 引用

## 5. Backup and ops

- [ ] 5.1 文档写明备份方式：`VACUUM INTO` 快照 + 媒体目录同步，两者成对
- [ ] 5.2 提供一条备份命令示例（含时间戳命名）
- [ ] 5.3 `.gitignore` 忽略 `./data/`

## 6. Verify

- [ ] 6.1 生成一本绘本后直接查库，确认 `stories` 与 `story_assets` 有对应行
- [ ] 6.2 换浏览器登录，确认该书仍在且图片可读
- [ ] 6.3 清空所有外部服务相关环境变量后重启，确认生成与阅读仍可用
- [ ] 6.4 强杀进程后重启，确认数据库可打开且已完成绘本可读
- [ ] 6.5 删除一本绘本，确认数据库行与媒体文件同时消失
- [ ] 6.6 全库检索确认无 `getSupabaseAdmin(`、`@upstash/`、`storage.from(` 残留