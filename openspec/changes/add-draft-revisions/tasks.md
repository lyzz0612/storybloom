# Tasks

> 顺序即依赖：先让响应体瘦下来，再改版本内容，再加建版时机，再接 MCP，最后动媒体回收。前三步不触碰图片删除逻辑，任何一步出问题都可以单独回滚。

## 1. 响应体瘦身（HTTP 与 MCP 共用摘要视图）

- [ ] 1.1 `draft-present.ts` 新增 `presentRevisionSummary(revision)`：`revision / createdAt / pageCount / preview`（封面与前三页文字截断），不含页面数组
- [ ] 1.2 新增 `presentDraftShell(draft)`：草稿本体 + `revisions: 摘要[]`，替换现有 `presentDraft()` 中直接透传 `revisions` 的部分
- [ ] 1.3 `PATCH /api/drafts/:id` 改为返回 `{ ok: true }`；`Studio` 的自动保存路径不再依赖返回值
- [ ] 1.4 新增 `POST /api/drafts/:id/revisions`，承载 `snapshot / restore / update / delete` 四个动作，返回完整草稿视图
- [ ] 1.5 新增 `GET /api/drafts/:id/revisions/:revision`，返回单版 `meta` + `pages`
- [ ] 1.6 `GET /api/drafts/:id` 改为返回 `presentDraftShell`
- [ ] 1.7 `Studio.commit()` 改走新端点；`publish` 前置的建版同样切过去
- [ ] 1.8 `src/lib/mcp/tools/draft.ts` 的 `get` 改为 `presentDraftShell` + `includeRevisions`（默认 false）；`list_revisions` 改为摘要

## 2. 版本数据模型

- [ ] 2.1 `schema.ts`：`draft_revisions` 增加 `meta_snapshot`、`label`、`pinned`、`content_hash`；`SCHEMA_VERSION` 18 → 19；四列登记进 `ADDED_COLUMNS`
- [ ] 2.2 `draft-model.ts`：`DraftRevision` 增加 `meta` / `label` / `pinned` / `contentHash`；新增 `RevisionMeta` 类型与 `revisionContentHash(meta, pages)`（稳定序列化 + sha256 取前 16 字节）
- [ ] 2.3 `draft-model.ts`：`stripPageImages(pages)` 与 `mergePageImages(snapshotPages, currentPages)`（按 `page.id` 继承图片字段）
- [ ] 2.4 `draft-model.ts`：`applyDraftPages` 与 `appendDraftRevision` 改为写入 `meta`；`createDraftRecord` 的初始修订补齐 meta 与 hash
- [ ] 2.5 `draft-model.ts`：`restoreDraftRevision` 按 D2 语义——meta 覆盖、页面按 id 继承图片、`characterIds` 按当前角色表过滤、新修订不继承 `label` / `pinned`
- [ ] 2.6 `draft-store.ts`：`writePages` 写 `pages_snapshot` 前剥离图片字段，写入 `meta_snapshot` / `content_hash`；`hydrate` 对历史行忽略图片字段并回填 `meta: undefined`
- [ ] 2.7 `draft-store.ts`：`updateDraft` 应用 meta（标题/画风/主题/简介/ISBN/封面封底样式）时写入当前修订的 `meta`
- [ ] 2.8 `draft-model.ts`：`trimRevisions` 改为两段窗口（自动 20 / 钉住 50），`DRAFT_REVISION_LIMIT` 拆成 `DRAFT_AUTO_REVISION_LIMIT` 与 `DRAFT_PINNED_REVISION_LIMIT`
- [ ] 2.9 `draft-store.ts`：`writePages` 的区间删除改为集合删除（`WHERE revision NOT IN (...)`），否则会误删被钉住的旧版
- [ ] 2.10 单测：meta 随建版写入并随恢复回滚；恢复后图片按 id 保留；`characterIds` 指向已删除角色时被过滤；钉住版本不被裁剪；窗口外行为不变

## 3. 建版时机与去重

- [ ] 3.1 `draft-model.ts`：`appendDraftRevision` 先比对 `content_hash`，相同时返回既有修订并标记 `created: false`
- [ ] 3.2 `updateDraft` 的 `revision` 分支返回 `{ created, revision }` 供接口与 MCP 透出 `duplicateOf`
- [ ] 3.3 `Studio`：在切换页面、失焦（`pagehide` / `visibilitychange` 已有钩子）、开始生图、发布、重建分镜处调用建版；打字路径保持不变
- [ ] 3.4 `Studio`：建版请求串行排在 `queue.flush()` 之后，避免与自动保存交错
- [ ] 3.5 单测：切换页面但未改内容不产生新版本；同一内容连续两次建版只留一个；生图完成不触发建版

## 4. 版本操作与 MCP 命令

- [ ] 4.1 服务端：`revision` 动作支持 `label` / `pinned` 更新，校验长度（≤20 字）与钉住上限 50
- [ ] 4.2 服务端：删除修订（不得删除当前最新修订），删除钉住版本需显式确认
- [ ] 4.3 钉住达上限时返回点名版本号的可操作错误
- [ ] 4.4 `tools/draft.ts`：`snapshot` 增加 `label` / `pin`，返回 `{ revision, label, created, duplicateOf? }`
- [ ] 4.5 `tools/draft.ts`：新增 `get_revision`、`update_revision`、`delete_revision`（后者带 `confirmation` 常量）
- [ ] 4.6 `tools/draft.ts`：更新 `restore` 与 `snapshot` 的工具描述，写明「样式随版本回滚、插画不回滚」
- [ ] 4.7 `Studio` 历史面板：分「钉住」与「自动」两段展示，支持命名、钉住/取消、恢复、删除；恢复确认处提示插画不回滚
- [ ] 4.8 单测：MCP 摘要返回不含页面数组；`snapshot` 幂等；`delete_revision` 拒绝删除最新修订

## 5. 媒体孤儿回收

- [ ] 5.1 `media-store.ts`：`listMediaObjects` 返回值补 `mtime`
- [ ] 5.2 新增 `src/lib/drafts/media-sweep.ts`：按「引用集合 + mtime 判龄」收集并删除 `drafts` bucket 的孤儿，只扫该 bucket，失败逐条跳过并记日志
- [ ] 5.3 `app-settings.ts`：新增 `MEDIA_ORPHAN_GRACE_DAYS`（storage 组，1~90，默认 2），保存时校验范围
- [ ] 5.4 `instrumentation.ts`：启动后跑一次 + 每 24 小时一次（定时器 `unref()`），异常不阻塞启动
- [ ] 5.5 `AdminSystem` 增加「存储维护」卡片：保留天数输入、上次扫描时间、上次删除数量
- [ ] 5.6 单测：被引用文件永不删除；保留期内不删除；超期未引用删除；其他 bucket 不受影响；刚写入未提交的文件因 mtime 受保护

## 6. 验证

- [ ] 6.1 `npx tsc --noEmit` 通过
- [ ] 6.2 页面改 5 次（14 页草稿）：`draft_revisions` 行数与总体积符合预期（自动 20 版以内，约 0.25 MB）
- [ ] 6.3 自动保存的 `PATCH` 响应体小于 1 KB；`GET` 打开草稿不含页面数组
- [ ] 6.4 MCP `draft.get` 与 `list_revisions` 在同一草稿上的返回文本量下降到千 token 量级
- [ ] 6.5 恢复旧版：文字与样式回滚、插画保持当前、角色选择被过滤
- [ ] 6.6 重画一页 5 次：保留期内峰值约为 2 套图，超过保留期后回落到 1 套
- [ ] 6.7 重启容器后扫描任务正常运行，删除数量与后台展示一致
