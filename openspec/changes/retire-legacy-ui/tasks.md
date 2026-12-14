# Tasks

## 1. 路由收口

- [x] 1.1 删除 `/user` 下除重定向外的全部页面
- [x] 1.2 `/user/books`、`/books` 重定向到 `/me/books`；`/family` 重定向到 `/me/characters`
- [x] 1.3 删除 `/stories` 旧混装页
- [x] 1.4 确认旧 `/drafts/[id]`、`/books/[id]` 实现已被重写版本取代

## 2. 组件清理

- [x] 2.1 搜索并处理 `MinimalStoryEntry`、`HomeExperience` 的复用关系（可复用部分先搬迁）
- [x] 2.2 删除 `AccountSidebar`、`AccountMenu`、`AccountShell`、`AccountHeader`
- [x] 2.3 删除 `FamilyPlatformNav`
- [x] 2.4 删除 `StoryWorkspace`、旧 `DraftEditor`、`PublishedBookShelf`、`UnifiedStoryLibrary`、`StoryCollection`、`DeviceCloudStoryLibrary`
- [x] 2.5 删除 `GrowthTimeline`、`GrowthJournal`、`UnifiedGrowthTimeline`、`GrowthArchiveControls` 等旧成长组件
- [x] 2.6 删除 `LibraryBook*`、`LibraryNarrationToolbar`、`LibraryPlaylist` 等馆藏残留
- [x] 2.7 每删一批后执行 `npx tsc --noEmit`

## 3. 客户端存储与同步清理

- [x] 3.1 删除 `src/lib/workspace-db.ts` 与相关 IndexedDB 业务库实现
- [x] 3.2 删除 `src/lib/sync/*` 与 `AccountSyncProvider`
- [x] 3.3 删除 `account-cache`、`account-ownership`、`local-*` 仓库中仅供旧路径使用的部分
- [x] 3.4 保留阅读缓存（Service Worker / 音频缓存）并在注释中说明其定位
- [x] 3.5 确认不存在生成双写残留

## 4. 样式清理

- [x] 4.1 统计 `globals.css` 中无引用的选择器清单
- [x] 4.2 分批删除旧页面级样式，每批后本地检查两端
- [x] 4.3 删除除 1024px 外壳切换与 `prefers-reduced-motion` 之外的 `@media`
- [x] 4.4 记录清理前后的行数变化

## 5. 规格更新

- [x] 5.1 归档本变更后，`feature-scope` 的功能面与入口要求与新路由一致
- [x] 5.2 检查其余 spec 中是否仍有 `/me/books` 之外的失效路径引用

## 6. 文档清理

- [x] 6.1 删除 `StoryBloom_PRD_v1.0.docx`
- [x] 6.2 删除 `docs/family-story-platform-plan.md`
- [x] 6.3 修正 `docs/webapp.md` 中的 `/library` 描述
- [x] 6.4 删除 `docs/feature-roadmap-tasks.md` 中已移除功能的条目
- [x] 6.5 删除 `ROADMAP.md` 中已移除功能与 Supabase 验收条目
- [x] 6.6 重写 `README.md` 的路由表与目录树
- [x] 6.7 在 `docs/growth-moments-v1.md` 顶部加历史说明
- [x] 6.8 新增 `docs/content-model.md`：四类内容、关系、存储归属与编辑语义

## 7. 验证

- [x] 7.1 执行 `npx tsc --noEmit`，退出码为 0
- [x] 7.2 执行 `pnpm build`，构建成功
- [x] 7.3 搜索旧组件名与业务 IndexedDB 打开点，确认无残留
- [x] 7.4 跑全量测试，确认不新增失败
- [x] 7.5 本地在 1280px 与 390px 检查全部新页面可正常访问
