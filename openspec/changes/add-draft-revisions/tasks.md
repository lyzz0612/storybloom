# Tasks

## 1. 数据模型与迁移

- [x] 1.1 将 live pages 与冻结修订分离，`draft_pages` 增加 `character_ids`，`draft_revisions` 增加 meta、label、pinned、content_hash，schema 升级到 19。
- [x] 1.2 修订快照收拢文字、描述、页面角色和整本样式，读写与启动迁移均剥离图片及任务字段。
- [x] 1.3 实现双 FNV-1a 内容指纹、相同内容去重、20 个自动版与 50 个钉住版的独立保留窗口及数据库集合删除。

## 2. 版本操作与接口

- [x] 2.1 实现建版、恢复、命名/钉住、删除和单版读取的 store 操作；恢复追加新修订，文字与样式回滚，插画按 page id 继承。
- [x] 2.2 将自动保存 `PATCH` 响应瘦身为 `{ok:true}`，新增 `POST /api/drafts/:id/revisions` 与 `GET .../revisions/:revision`。
- [x] 2.3 提供 HTTP/MCP 共用的修订摘要视图，草稿响应携带 live pages 与修订摘要。

## 3. 工作区与 MCP

- [x] 3.1 在切页、失焦、开始生图、重建分镜和发布时建版；生图、分镜和发布在服务端兜底，MCP 路径具有相同语义。
- [x] 3.2 历史面板支持手动命名、钉住、查看单版全文、恢复和删除旧版，并提示插画不回滚与旧版缺少 meta 的半恢复行为。
- [x] 3.3 MCP `snapshot` 支持 label/pin，`list_revisions` 默认摘要，新增 `get_revision`、`update_revision`、`delete_revision`，`get` 默认不含修订全文。

## 4. 媒体回收与后台

- [x] 4.1 按 `draft_pages.image_url` 引用集合和文件 mtime 回收 `drafts` bucket 超龄孤儿，保护引用文件、新文件和其他 bucket。
- [x] 4.2 增加 1～90 天保留配置（默认 2 天）、启动及每日扫描、meta 状态记录、管理员状态/立即清理接口和存储维护卡片。

## 5. 验证

- [x] 5.1 更新旧模型、store、迁移与 MCP 测试，新增去重、钉住、恢复、摘要、确认删除和媒体回收测试。
- [x] 5.2 运行 `npx tsc --noEmit` 与全量 `npx vitest run`，修复所有回归。
- [x] 5.3 启动隔离 dev server，浏览器验证改文字 → 切页建版 → 命名/钉住 → 单版读取 → 恢复链路，并检查后台媒体维护入口。
