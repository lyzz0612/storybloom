# Proposal

## Why

草稿版本现在有两类问题：**记不全**，以及**没人敢用**。

**记不全。** `draft_revisions` 只快照 `pages`（文字、画面描述、角色选择、图片指针），而标题、画风、版式主题、封面简介、ISBN、封面/封底样式都存在 `drafts` 行上。于是「回到这个版本」回滚不了任何样式，用户看到的版本历史与他的直觉不一致。

**没人敢用。** 自动保存是 350ms 防抖的原地更新，20 版窗口按「最近 20 次落盘」计。一次 30 秒的编辑就能把窗口滚掉一轮；「保存为新版本」是唯一能留住的锚点，但它没有名字、也不能免于裁剪。

同时有三笔浪费：

- **每次自动保存都下发整本历史。** `PATCH /api/drafts/:id` 返回完整 `StoryDraftView`（含全部修订的页面快照），而客户端根本不接返回值。实测 20 版 / 14 页：223 KB 原始、117 KB gzip、约 200 次落盘的编辑会话约 23 MB 纯下行。
- **MCP 更贵。** 工具结果是 `JSON.stringify(value, null, 2)`，`draft.get` / `draft.snapshot` / `draft.list_revisions` 在同一份草稿上返回约 143 KB 文本、约 8.3 万 token，足以吃掉一次会话的上下文。
- **插画从不回收。** 文件名是 `<pageId>-<taskId>.webp`，每重画一次就多一个文件，修剪修订不会删除任何媒体。14 页重画 5 次约 17.5 MB，而 20 版历史只有 0.26 MB——差两个数量级。

## What Changes

- 修订快照从「只有页面」扩展为 **meta + pages**：meta 收拢标题、画风、版式主题、简介、ISBN、封面/封底样式；pages 保留文字、画面描述、角色选择，**不再包含图片字段**。
- 当前页面与版本拆开：`draft_pages` 成为唯一的工作副本（含插画）；版本是只在操作节点写入的冻结快照，一经写入不再改写。
- 建版时机改为**操作节点**：切换页面、失焦、开始生图、发布、重建分镜、恢复。打字期间的自动保存只更新当前页面，不产生版本，也不改写任何历史版本。
- 新增**内容指纹去重**：与上一版内容相同的建版请求不产生新版本，返回既有版本。
- 修订支持**命名与钉住**：自动版保留 20 个，钉住版限额 50 且**不占自动版名额**；裁剪规则改为两条独立窗口。
- 恢复语义收紧：页面文字与全部样式回滚，**插画不回滚**（按 `page.id` 从当前页面继承），角色选择按当前角色表过滤。
- 响应体拆分：`PATCH /api/drafts/:id` 只回保存结果；建版/恢复/命名/删除改用 `POST /api/drafts/:id/revisions`。新增修订摘要视图，HTTP 与 MCP 共用。
- MCP 侧：`list_revisions` 默认返回摘要，`snapshot` 支持 `label`/`pin` 且返回摘要，新增 `get_revision`、`update_revision`、`delete_revision`，`get` 默认不带修订全文。
- 新增媒体孤儿回收：服务启动及每日扫一次 `drafts` bucket，删除超过保留期且无任何 `draft_pages.image_url` 引用的文件；保留天数在后台可配（默认 2 天）。

## Capabilities

### New Capabilities

- `draft-revisions`: 定义修订快照的内容边界、自动建版时机、内容去重、命名与钉住、保留策略，以及「恢复」对页面文字/样式/插画/角色的确切语义。

### Modified Capabilities

- `media-storage`: 新增废弃媒体回收要求——按引用集合与年龄删除 `drafts` bucket 中的孤儿文件，且不得触碰其他 bucket 与被引用的文件。
- `admin-console`: 新增媒体保留天数配置项（1~90 天，默认 2），保存后于下次扫描生效。

## Impact

- 数据：`draft_revisions` 新增 `meta_snapshot`、`label`、`pinned`、`content_hash` 四列，`draft_pages` 新增 `character_ids`；`SCHEMA_VERSION` 18 → 19；`pages_snapshot` 中不再写入图片字段（历史行的图片字段由启动迁移清除）
- 接口：`PATCH /api/drafts/:id` 响应瘦身；新增 `POST /api/drafts/:id/revisions`；`GET /api/drafts/:id` 的修订列表改为摘要，全文按需取
- 服务端：`draft-model.ts`（快照/恢复/裁剪/去重）、`draft-store.ts`（写入与事务）、`draft-present.ts`（新增摘要视图）、新增 `src/lib/drafts/media-sweep.ts`
- 客户端：`Studio.tsx` 的保存与版本操作改走新端点；历史面板展示命名/钉住/摘要，并提示「插画不随版本恢复」
- MCP：`tools/draft.ts` 的 `snapshot`/`list_revisions`/`get` 调整，新增三个命令
- 后台：`app-settings.ts` 增加一项配置，`AdminSystem` 增加「存储维护」卡片
- 不做：增量/差异存储（在 20+50 版窗口下省下的绝对量不足 0.3 MB/草稿）；多副本；版本分享与外链；已发布绘本的媒体回收
