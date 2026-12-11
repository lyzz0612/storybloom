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
- [x] 3.2 所有页插图结束后由前端调用 `POST /api/stories` 写入 `stories` 与 `story_assets`；图片转 webp 落到 `story-archive/<userId>/<storyId>/`（见 design D8）
- [x] 3.3 删除绘本时按"先删媒体目录、再删行"的顺序执行，失败可重试
- [x] 3.4 新增 `GET/POST /api/stories` 与 `GET/PATCH/DELETE /api/stories/[id]`（书架界面改用这些接口在第 4 组完成）
- [x] 3.5 家庭角色与家庭声音改为 SQLite + 本地媒体（`family-store` / `family-voice-store`）；成长档案与阅读进度保留在浏览器 IndexedDB，不入服务端（见 design D7）

## 3b. Browser media upload endpoint

- [x] 3b.1 上传改为按资源的接口而非通用 `/api/media` 写入：家庭照片 `POST /api/family/characters/[id]?name=source`、录音 `POST /api/family/characters/[id]/voice/sample`、绘本图片随 `POST /api/stories` 入库；均校验会话、归属、大小与类型；`/api/media` 读取按用户目录校验归属
- [x] 3b.2 （改为删除这些模块：书架与家庭资料改走服务端接口）把 `cloud-story-repository`、`cloud-growth-repository`、`family-character-repository`、`family-character-voice-repository`、`growth-storage-capacity` 的浏览器直传改为调用该接口
- [x] 3b.3 全库检索确认无 `supabase.storage.from(` 残留（src 中 `storage.from(` 0 处）

## 4. Remove sync layer

- [x] 4.1 删除 `src/lib/sync/` 中的同步引擎（保留 `account-ownership`、`account-cache` 类型与 `open-account-story` 打开阅读器用的小工具）
- [x] 4.2 删除 `src/lib/repositories/` 中的云端仓储与 `private-image-storage.ts`；本机仓储保留给阅读器缓存与成长档案
- [x] 4.3 删除 `src/lib/account/` 中云导出与云删号路径；新增 `account-store`（服务端 ZIP 导出、删除自己的内容）
- [x] 4.4 `AccountSyncProvider`、`UnifiedStoryLibrary` 改为调用 `/api/stories`；`DeviceCloudStoryLibrary` 无引用，已删除
- [x] 4.5 删除 `supabase/` 目录与 `@supabase/supabase-js` 依赖
- [x] 4.6 删除失效的同步相关迁移与 RPC 引用（随 `supabase/` 目录一并删除）

## 5. Backup and ops

- [x] 5.1 文档写明备份方式：`VACUUM INTO` 快照 + 媒体目录同步，两者成对（`docs/self-host-deploy.md`）
- [x] 5.2 提供一条备份命令示例（含时间戳命名）；在服务运行中实测 `VACUUM INTO` 产出副本 integrity_check=ok
- [x] 5.3 `.gitignore` 忽略 `./data/`

## 6. Verify

- [x] 6.1 生成并保存后经 `/api/stories` 读回，`tests/story-store.test.ts` 直接断言 `stories`/`story_assets` 行
- [x] 6.2 用另一个会话（新 cookie）登录同一账号，`/api/stories` 读到同一本书且图片可读；跨用户读取为 404
- [x] 6.3 清空 Supabase/Upstash/模型相关环境变量后启动，生成（mock 文本）、保存、读图均可用
- [x] 6.4 强杀进程后重启：健康检查 200，残留锁被接管，绘本与 webp 页面图可读
- [x] 6.5 删除一本绘本，确认接口返回 404 且该书媒体目录被清空
- [x] 6.6 全库检索确认无 `getSupabaseAdmin(`、`@upstash/`、`storage.from(`、`@supabase/` 残留（src 均 0 处）