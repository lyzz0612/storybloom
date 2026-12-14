# Design

## Context

当前持久化是两层拼起来的：

- 服务端 SQLite 已有 22 张表，其中 `stories`（生成绘本快照）、`books`（发布绘本）、`growth_moments` / `storybook_versions`（成长记录与版本）、`family_characters`、`users`、`sessions` 等已经可用。
- 故事与草稿**不在服务端**：`story-texts` 与 `drafts` 只写在浏览器 IndexedDB（`src/lib/workspace-db.ts`），`src/lib/story-texts.ts`、`src/lib/story-drafts.ts` 都是围绕它写的。
- 同一次生成会双写：`localStoryRepository.save`（进「我的绘本」）与 `localGrowthRepository.save`（进成长记录）。
- 因此同一个成品有三种表示：`saved_stories`、`storybook_versions`、`books`。

本变更只负责实体与存储，不改变任何页面渲染。

## Goals / Non-Goals

**Goals:**

- 灵感、故事、草稿、绘本四类内容各有一张权威表与一套仓储，全部在服务端。
- 故事不持有灵感外键；灵感只在一次生成会话中作为上下文。
- 分镜归草稿，确认分镜即创建草稿。
- 绘本是草稿的发布快照；从绘本编辑产生新草稿。
- 客户端不再承担业务持久化。

**Non-Goals:**

- 不重写任何界面，不改导航，不改外壳。
- 不删除旧表与旧页面（统一留给 `retire-legacy-ui`），以保证本变更落地后 `tsc` 与构建仍然通过。
- 不引入数据迁移框架；当前无真实存量数据。

## Decisions

### 1. 用新表承载新模型，旧表暂时并存

新增 `inspirations`、`inspiration_photos`、`story_texts`、`drafts`、`draft_pages`、`draft_revisions`、`books`（重建语义）几张表，全部幂等 `CREATE TABLE IF NOT EXISTS`。旧的 `stories`、`story_assets`、`growth_*`、`storybook_versions` 在本变更内保持不动。

- 理由：每步都要能 `npx tsc --noEmit` 与 `pnpm build` 通过。删表会立刻打挂仍在引用旧仓储的页面。
- 替代方案：一次性建新删旧 —— 会要求界面与 API 同时切换，无法分批验证，放弃。

### 2. `inspirations` 取代 `growth_moments` 的语义

新表字段：`id`、`user_id`、`child_name`、`child_key`、`occurred_on`、`statement`（一句话）、`note`（家长补充）、`facts`（确认的事实）、`allowed_imaginations`、`reading_stage`、时间戳。照片单独一张 `inspiration_photos`，指向媒体目录。

- 理由：成长记录即灵感，用「灵感」命名后，代码与界面词表一致，不再出现「成长记录 / 灵感」两名一物。
- 旧 `growth_moments` 在 `retire-legacy-ui` 中随旧页面一起删除。

### 3. 故事不存灵感外键，灵感上下文只在会话内

生成请求接受一个可选的 `inspirationContext`（日期、事实、允许的想象、照片引用），只用于本次生成的 prompt 组装与安全边界；生成结果落库时只写故事自身字段。

- 理由：用户明确要求故事生成后就是独立故事。
- 后果：删除灵感不影响故事；故事详情不显示来源。
- 替代方案：保存 `source_inspiration_id` 便于回溯 —— 会重新引入父子假设，放弃。

### 4. 分镜只存在于草稿

故事工作区的「生成分镜」结果在确认前只存在于当前会话（服务端生成任务响应中），确认时一次性写入 `drafts` + `draft_pages`，此后所有分镜调整都发生在草稿上。

- 理由：用户要求「大纲/分镜是草稿的一个阶段」，草稿要能独立反复调整。
- 权衡：确认前刷新页面会丢掉未确认的分镜。可接受，因为分镜生成是短时操作；若后续觉得需要，可再加「未确认分镜草稿」状态。
- 幂等：同一故事重复确认时按 `story_id + user_id` 复用已有草稿，不新建。

### 5. 草稿的修订历史沿用现有语义

`draft_revisions` 保存 `revision`、`created_at`、`page_count` 与页面快照；自动保存只改最新修订，恢复历史版本追加新修订而不改写历史。这与现有 `story-drafts.ts` 的 `applyDraftPages` / `appendDraftRevision` 语义一致，只是搬到服务端。

### 6. 绘本 = 发布快照，编辑 = 复制

`books` 行保存 `draft_id`（来源）、`title`、`style`、`page_count`、`snapshot`（页面与图片引用的冻结副本）、`published_at`。从绘本编辑时不修改该行，而是新建 `drafts` 行并复制 snapshot 内容。

- 理由：已发布作品必须稳定可读。
- 替代方案：绘本直接引用草稿修订 —— 会让「改草稿脏化已发布书」，放弃。

### 7. 客户端不再有业务存储

删除 `workspace-db`、`story-texts`、`story-drafts` 的 IndexedDB 实现，改为调用新的 `/api/*`；删除 `AccountSyncProvider` 与本地/云端双写。生成结果只写服务端。

- 理由：无匿名、无离线创作；双存储与同步层是当前最重的维护负担。
- 风险：生成过程中断网会丢失本次生成。可接受，生成本身就需要网络。

## Risks / Trade-offs

- **新旧表并存期**：`/api/stories` 与新 `/api/story-texts`、`/api/drafts` 语义相近，容易误用。缓解：新路由命名明确（`/api/inspirations`、`/api/story-texts`、`/api/drafts`），旧路由在 `retire-legacy-ui` 中删除，期间在代码注释里标注归属。
- **分镜丢失**：确认前分镜仅在会话内，刷新即丢。缓解：界面在确认前提示「确认后才会保存为草稿」。
- **双写期的数据分裂**：本变更落地后旧页面仍会双写 `saved_stories` 与 `growth`。缓解：本变更不改旧页面，接受并存期分裂；`retire-legacy-ui` 统一收口。
- **命名迁移成本**：`growth_*` → `inspirations` 需要把所有仍在用的调用点标注为待迁移。缓解：先加新仓储，旧调用点不动，逐页替换。
