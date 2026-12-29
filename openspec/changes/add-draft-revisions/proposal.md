# Proposal

## Why

草稿版本需要做到「记全」且「敢用」：文字或样式一变就留版本，但不能让版本变成存储负担。

现状有三个问题：

- **记不全**：`draft_revisions` 只快照 `pages`，标题/画风/版式主题/封面简介/ISBN/封面封底样式存在 `drafts` 行上，「回到这个版本」回滚不了样式。
- **不敢用**：自动保存原地改写最新修订，20 版窗口按「最近 20 次落盘」滚动，一次连续编辑就能把历史滚掉；手动「保存为新版本」没有名字、也不能免于裁剪。
- **三笔浪费**：自动保存的 `PATCH` 返回整本历史（客户端丢弃）；MCP 工具结果把全部版本 pretty-print 成 JSON，20 版草稿约 8 万 token；插画文件每次重画新增一个、从不回收。

## What Changes

- 修订快照扩展为 **meta + pages**：meta 收拢标题/画风/版式主题/简介/ISBN/封面封底样式；pages 保留文字/画面描述/角色选择，**不含图片字段**。
- 当前页面与版本拆开：`draft_pages` 成为唯一工作副本（含插画），版本是只在操作节点写入的冻结快照，一经写入不再改写。
- 建版时机改为**操作节点**：切换页面、失焦、开始生图、发布、重建分镜、恢复。打字只更新当前页面，不产生版本。
- 新增**内容指纹去重**：与最新版本内容相同的建版请求复用而非新增。
- 修订支持**命名与钉住**：自动版保留 20 个，钉住版限额 50 且不占自动版名额。
- 恢复语义收紧：页面文字与全部样式回滚，**插画不回滚**（按 `page.id` 从当前页面继承），角色选择按当前角色表过滤。
- 响应体拆分：`PATCH` 只回保存结果；建版/恢复/命名/删除改用 `POST /api/drafts/:id/revisions`；新增修订摘要视图，HTTP 与 MCP 共用。
- MCP：`list_revisions` 默认摘要，`snapshot` 支持 `label`/`pin`，新增 `get_revision`/`update_revision`/`delete_revision`，`get` 默认不带修订全文。
- 新增媒体孤儿回收：启动及每日扫一次 `drafts` bucket，删除超过保留期且无任何 `draft_pages.image_url` 引用的文件；保留天数后台可配（默认 2 天）。

## Capabilities

### New Capabilities

- `draft-revisions`: 修订快照的内容边界、自动建版时机、内容去重、命名与钉住、保留策略，以及「恢复」对文字/样式/插画/角色的确切语义。

### Modified Capabilities

- `media-storage`: 新增废弃媒体回收——按引用集合与年龄删除 `drafts` bucket 孤儿文件，不碰其他 bucket 与被引用文件。
- `admin-console`: 新增媒体保留天数配置（1~90 天，默认 2），保存后下轮扫描生效。

## Impact

- 数据：`draft_revisions` 新增 `meta_snapshot`、`label`、`pinned`、`content_hash`；`draft_pages` 新增 `character_ids`；`SCHEMA_VERSION` 18 → 19；`pages_snapshot` 不再写入图片字段（历史行由启动迁移清除）。
- 接口：`PATCH /api/drafts/:id` 响应瘦身；新增 `POST /api/drafts/:id/revisions`；`GET /api/drafts/:id` 修订列表改摘要，`GET /api/drafts/:id/revisions/:revision` 取单版全文。
- 服务端：`draft-model.ts`、`draft-store.ts`、`draft-present.ts`（摘要视图）、新增 `src/lib/drafts/media-sweep.ts`。
- 客户端：`Studio.tsx` 保存与版本操作改走新端点，历史面板展示命名/钉住/摘要并提示插画不回滚。
- MCP：`tools/draft.ts` 调整 `snapshot`/`list_revisions`/`get`，新增三个命令。
- 后台：`app-settings.ts` 增加一项配置，`AdminSystem` 增加「存储维护」卡片，`/api/admin/media` 提供状态与立即清理。
- 不做：增量/差异存储；多副本；版本分享与外链；已发布绘本的媒体回收。
