# Design

## Context

- 现有 `DraftEditor.tsx` 731 行，单组件承担页面编辑、角色、画风、发布、修订恢复。
- 现有阅读相关：`BookPreview.tsx` 1222 行、`LibraryBookReader.tsx` 543 行、`series-audio-player.ts` 1865 行、`GlobalMiniAudioPlayer.tsx` 512 行。
- 现有成品列表：`UnifiedStoryLibrary`（读 `saved_stories`）与 `PublishedBookShelf`（读 `books`），两套卡片与两套阅读入口。
- `add-content-model` 已定义 `drafts` / `draft_pages` / `draft_revisions` / `books` 与 `/api/drafts*`、`/api/drafts/[id]/publish`、`/api/drafts/from-book`。

## Goals / Non-Goals

**Goals:**

- 草稿编辑是有明确页签结构的独立工作台，逐页状态可见可重试。
- 成品只有一种：已发布绘本。
- 阅读器可用、可续读、可朗读。
- 从绘本派生草稿语义清晰。

**Non-Goals:**

- 不实现创作中心与故事工作区（属 `add-creation-flow`）。
- 不实现灵感页与「我的」五项（属 `add-content-workspaces`）。
- 不重写插画与朗读生成管线。

## Decisions

### 1. 路由

```
/app/(app)/drafts/[id]      草稿编辑工作区
/app/(app)/books            绘本架（由 /me/books 与根绘本入口共用列表组件）
/app/(app)/books/[id]       阅读器
```

### 2. 页签与两端呈现

同一份草稿，桌面渲染为「左侧页面缩略图 + 中间画布 + 右侧属性」的三栏工作台，页签在顶部；手机渲染为单页预览 + 底部操作条 + 页签在顶部横向滚动。

- 理由：页签是内容语义，三栏是桌面呈现；手机不复制三栏。
- 外壳提供容器，页面只声明页签与内容。

### 3. 插画状态是页面字段，不是全局任务

每页独立状态：`empty` / `pending` / `complete` / `failed`。生成请求按页发起，服务端按页记录；页面上的重试只针对该页。

- 理由：现有实现把整本生成当成一个任务，单页失败必须整本重来。
- 权衡：并发控制要放在客户端（限制同时生成的页数）。

### 4. 自动保存走草稿级 debounce

文字修改在停止输入后自动 `PATCH /api/drafts/[id]`；修订快照只在用户显式「保存为新版本」或发布前生成。

- 理由：现有语义是「自动保存改最新修订，恢复历史追加新修订」，保持一致。
- 替代方案：每次输入都建修订 —— 修订表会爆炸。

### 5. 发布前置校验在客户端与服务端各一次

客户端禁用发布按钮并列出未完成页；服务端再次校验，防止绕过。

### 6. 阅读器与朗读复用现有能力

朗读复用现有 TTS 路由与音频播放器，但阅读器本身重写：只认 `books` 快照，不再处理 `GenerateResponse` 与 `saved_stories` 两种形态。

### 7. 阅读进度写服务端

`reading_progress` 表已存在，阅读器按 `book_id` 记录页码与时间。

## Risks / Trade-offs

- **重写阅读器影响朗读体验**：现有音频播放链路复杂（1865 行）。缓解：朗读保持「按页请求 + 顺序播放」的最小实现，复杂播放器能力（连续播放、预取）在后续迭代补。
- **自动保存与修订冲突**：debounce 保存会频繁写库。缓解：只写最新修订，且限制最小间隔。
- **导出能力下沉**：现有导出支持 ZIP/PDF，重写时先保 ZIP，PDF 视需要再补。
