# Tasks

> 顺序即依赖：先让响应体瘦下来，再改版本内容，再加建版时机，再接 MCP，最后动媒体回收。前三步不触碰图片删除逻辑，任何一步出问题都可以单独回滚。

## 1. 响应体瘦身（HTTP 与 MCP 共用摘要视图）

- [x] 1.1 `draft-present.ts` 新增 `presentRevisionSummary`（落地为 `summarizeRevision` + `presentRevision`）：`revision / createdAt / pageCount / label / pinned / preview`，不含页面数组
- [x] 1.2 `presentDraft` 改为草稿本体 + 当前页面 + 修订摘要，不再透传整份历史
- [x] 1.3 `PATCH /api/drafts/:id` 改为返回 `{ ok: true }`；`Studio` 的自动保存路径不再依赖返回值
- [x] 1.4 新增 `POST /api/drafts/:id/revisions`，承载 `snapshot / restore / rename / delete`，返回完整草稿视图
- [x] 1.5 新增 `GET /api/drafts/:id/revisions/:revision`，返回单版 `meta` + `pages`
- [x] 1.6 `GET /api/drafts/:id` 返回摘要视图
- [x] 1.7 `Studio.commit()` 与 `editRevision()` 改走新端点；发布前置的建版同样切过去
- [x] 1.8 MCP `get` 返回摘要视图并新增 `includeRevisions`（默认 false）；`list_revisions` 改为摘要

## 2. 版本数据模型

- [x] 2.1 `schema.ts`：`draft_revisions` 增加 `meta_snapshot`、`label`、`pinned`、`content_hash`；`SCHEMA_VERSION` 18 → 19；列登记进 `ADDED_COLUMNS`
- [x] 2.2 `draft-model.ts`：`DraftRevision` 增加 `meta` / `label` / `pinned` / `contentHash`；新增 `RevisionMeta`、`revisionNumber`、`revisionContentHash`（稳定序列化 + 双 32 位 FNV-1a）
- [x] 2.3 `draft-model.ts`：`stripPageImages` 与 `mergePageImages`（按 `page.id` 继承图片）
- [x] 2.4 当前页面与版本拆开：`StoryDraft.pages` 为工作副本，`revisions` 为冻结快照；`applyDraftPages` 只改页面，`appendDraftRevision` 只追加版本
- [x] 2.5 `restoreDraftRevision` 按 D2 语义——meta 覆盖、页面按 id 继承图片、`characterIds` 按当前角色表过滤、新版本不继承 `label` / `pinned`
- [x] 2.6 `draft-store.ts`：`hydrate` 从 `draft_pages` 读取当前页面（NULL 归一回 `undefined`）、从快照读取历史并剥离图片字段
- [x] 2.7 `draft_pages` 增加 `character_ids` 列，`writePages` 写入、`hydrate` 读取（历史行回落到快照里的角色选择）
- [x] 2.8 `trimRevisions` 改为两段窗口（自动 20 / 钉住 50），常量拆为 `DRAFT_AUTO_REVISION_LIMIT` 与 `DRAFT_PINNED_REVISION_LIMIT`
- [x] 2.9 `writeRevisions` 的清理改为集合删除（`revision NOT IN (...)`），钉住版本不会被误删
- [x] 2.10 单测：meta 随建版写入并随恢复回滚；恢复后图片按 id 保留；`characterIds` 过滤；钉住版本不被裁剪；冻结版本不被自动保存改写

## 3. 建版时机与去重

- [x] 3.1 `appendDraftRevision` 比对内容指纹，相同则复用最新版本并标记未新建
- [x] 3.2 `applyDraftRevisionPatch` 返回 `{ draft, revision, created }`，接口与 MCP 透出 `duplicateOf`
- [x] 3.3 `Studio`：切换页面、窗口隐藏、开始生图、发布、重建分镜、恢复处建版；打字路径保持不变
- [x] 3.4 建版请求排在 `queue.flush()` 之后；只有「期间没有新编辑」时才用服务端结果替换本地状态
- [x] 3.5 单测：切换页面但未改内容不产生新版本；同一内容连续两次建版只留一个；生图完成不触发建版

## 4. 版本操作与 MCP 命令

- [x] 4.1 服务端：`rename` 支持 `label` / `pinned`，校验长度与钉住上限
- [x] 4.2 服务端：`delete` 支持删除历史版本（含钉住版本），当前版本拒绝删除
- [x] 4.3 钉住达上限时返回点名版本号的可操作错误
- [x] 4.4 MCP `snapshot` 增加 `label` / `pin`，返回 `{ revision, created, label, pinned, duplicateOf }`
- [x] 4.5 MCP 新增 `get_revision`、`update_revision`、`delete_revision`（后者带 `confirmation` 常量）
- [x] 4.6 MCP `restore` / `snapshot` 的工具描述写明「样式随版本回滚、插画不回滚」
- [x] 4.7 `Studio` 历史面板：钉住与自动两段、命名、钉住/取消、恢复、删除，并提示插画不回滚
- [x] 4.8 单测：摘要不含页面数组；`snapshot` 幂等；`delete_revision` 拒绝删除当前版本

## 5. 媒体孤儿回收

- [x] 5.1 `media-store.ts`：`listMediaObjects` 返回值补 `mtime`
- [x] 5.2 新增 `src/lib/drafts/media-sweep.ts`：引用集合 + mtime 判龄，只扫 `drafts` bucket，单个失败不中断
- [x] 5.3 `app-settings.ts`：新增 `MEDIA_ORPHAN_GRACE_DAYS`（storage 组，1~90，默认 2）并校验范围
- [x] 5.4 `instrumentation.ts`：启动跑一次 + 每 24 小时一次（`unref()`），异常不阻塞启动
- [x] 5.5 新增 `/api/admin/media`（GET 状态 / POST 立即清理），`AdminSystem` 增加「存储维护」卡片
- [x] 5.6 单测：被引用文件永不删除；保留期内不删除；超期未引用删除；其他 bucket 不受影响；刚写入未提交的文件受保护

## 6. 验证

- [x] 6.1 `npx tsc --noEmit` 通过
- [x] 6.2 页面改 5 次（14 页草稿）：自动版本留在 20 个以内
- [x] 6.3 自动保存的 `PATCH` 响应体为 `{ ok: true }`；`GET` 打开草稿不含页面数组
- [x] 6.4 MCP `draft.get` 与 `list_revisions` 只返回摘要
- [x] 6.5 恢复旧版：文字与样式回滚、插画保持当前、角色选择被过滤
- [x] 6.6 重画一页 5 次：保留期内峰值受 grace days 限制，超期回落到一套
- [x] 6.7 启动扫描任务运行，删除数量与后台展示一致（`meta` 记录，后台卡片展示）
