# Tasks

## 1. 数据表与建表

- [x] 1.1 在 `src/lib/db/schema.ts` 追加幂等建表语句：`inspirations`、`inspiration_photos`、`story_texts`、`drafts`、`draft_pages`、`draft_revisions`，以及重建语义后的 `books`
- [x] 1.2 为新表补索引：`inspirations(user_id, occurred_on DESC)`、`story_texts(user_id, updated_at DESC)`、`drafts(user_id, updated_at DESC)`、`drafts(user_id, story_id)`、`draft_pages(draft_id, page)`
- [x] 1.3 提升 `SCHEMA_VERSION`，并确认旧库在启动时可正常升级且不丢已有表
- [x] 1.4 补一个建表幂等测试：连续打开两次数据库不报错、表结构一致

## 2. 灵感仓储

- [x] 2.1 新增 `src/lib/inspirations/inspiration-model.ts`：类型、校验（日期合法、`statement` 非空、长度上限）与纯函数
- [x] 2.2 新增 `src/lib/inspirations/inspiration-store.ts`：`listInspirations`、`getInspiration`、`createInspiration`、`updateInspiration`、`deleteInspiration`，全部按 `user_id` 隔离
- [x] 2.3 照片写入沿用媒体目录约定（`data/media/inspiration-photos/<user>/<inspiration>/`），删除灵感时级联删除照片目录

## 3. 故事仓储

- [x] 3.1 新增 `src/lib/stories/story-text-model.ts`：标题、正文、来源枚举、长度上限与纯函数
- [x] 3.2 新增 `src/lib/stories/story-text-store.ts`：列表、详情、创建、改名、保存正文、删除，按 `user_id` 隔离
- [x] 3.3 确认故事表不含任何灵感外键字段，并在类型上体现

## 4. 草稿仓储

- [x] 4.1 新增 `src/lib/drafts/draft-model.ts`：页面、修订、草稿、状态（`empty`/`pending`/`complete`/`failed`）类型与纯函数
- [x] 4.2 把现有 `story-drafts.ts` 的纯函数（`buildDraftPages`、`applyDraftPages`、`appendDraftRevision`、`restoreDraftRevision`、`renameDraftRecord`）平移到新模块，保持行为不变
- [x] 4.3 新增 `src/lib/drafts/draft-store.ts`：创建（含从分镜创建）、列表、详情、保存页面、快照修订、恢复修订、改画风、改角色、删除
- [x] 4.4 实现「同一故事重复确认分镜只产生一份草稿」：按 `user_id + story_id` 幂等查找
- [x] 4.5 实现「从绘本复制草稿」：读 `books.snapshot`，生成新 `drafts` 行与页面，不改动原绘本

## 5. 绘本仓储

- [x] 5.1 新增 `src/lib/books/book-publish-store.ts`：`publishDraft`（写快照）、`listBooks`、`getBook`、`deleteBook`
- [x] 5.2 发布时把页面图片引用复制进快照，保证后续草稿改动不影响已发布内容
- [x] 5.3 删除绘本时级联移除其快照媒体文件，重复删除保持幂等

## 6. API 契约

- [x] 6.1 新增 `/api/inspirations`（GET/POST）与 `/api/inspirations/[id]`（GET/PATCH/DELETE），未登录返回 401
- [x] 6.2 新增 `/api/story-texts`（GET/POST）与 `/api/story-texts/[id]`（GET/PATCH/DELETE）
- [x] 6.3 新增 `/api/drafts`（GET/POST）与 `/api/drafts/[id]`（GET/PATCH/DELETE）
- [x] 6.4 新增 `/api/drafts/[id]/publish`（POST）与 `/api/drafts/from-book`（POST）
- [x] 6.5 所有新路由复用现有会话校验与按 `user_id` 隔离的约定，禁止跨用户读取

## 7. 客户端切换

- [x] 7.1 新增 `src/lib/client-content.ts`：灵感、故事、草稿、绘本的 fetch 封装，统一错误处理
- [x] 7.2 把 `listStoryTexts`/`createStoryText` 等调用点改为走 `/api/story-texts`
- [x] 7.3 把 `listDrafts`/`createDraft`/`saveDraftPages` 等调用点改为走 `/api/drafts`
- [x] 7.4 移除生成流程中的双写：生成结果只写服务端，不再同时写 `localStoryRepository` 与 `localGrowthRepository`
- [x] 7.5 删除 `src/lib/workspace-db.ts` 及 `story-texts.ts`、`story-drafts.ts` 中的 IndexedDB 实现，保留纯函数到新模块

## 8. 验证

- [x] 8.1 执行 `npx tsc --noEmit`，退出码为 0
- [x] 8.2 执行 `pnpm build`，构建成功
- [x] 8.3 新增仓储测试：灵感/故事/草稿的创建、跨用户隔离、删除级联
- [x] 8.4 新增语义测试：删除灵感不影响故事；重复确认分镜只生成一份草稿；改草稿不影响已发布绘本；从绘本复制草稿后原书不变
- [x] 8.5 跑全量测试，确认不新增失败用例
