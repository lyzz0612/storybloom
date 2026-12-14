# Proposal

## Why

草稿与绘本是当前最重、也最混乱的两块：草稿只存在浏览器 IndexedDB，编辑器把分镜、页面、角色、画风、发布全挤在一个 731 行的组件里；成品又分成 `/user/books`（生成快照）与 `/books`（发布绘本）两套列表与两套阅读器。需要一块独立的草稿制作工作台，以及一套只认已发布绘本的阅读与发布面。

## What Changes

- 新增草稿编辑工作区，按页签组织：分镜、页面、角色、预览。
- 页面编辑支持逐页文字与画面描述、单页插画生成与单独重试，并清晰显示每页插画状态（待生成/生成中/已完成/失败）。
- 草稿预览、发布为绘本；发布后草稿仍可继续修改，但已发布绘本不变。
- 新增绘本阅读面：绘本架（已发布清单 + 最近阅读）、阅读器（翻页、朗读、续读进度）、导出。
- 从绘本发起编辑时复制为新草稿并进入草稿编辑，原绘本不变。
- 移除旧的 `DraftEditor`、`PublishedBookShelf`、`UnifiedStoryLibrary` 的既有职责划分。

## Capabilities

### New Capabilities
- `draft-editor`: 定义草稿编辑工作区的页签结构、逐页编辑与插画状态、修订与发布行为。
- `book-reading`: 定义已发布绘本的列表、阅读、朗读、续读与从绘本派生草稿的行为。

### Modified Capabilities
（无）

## Impact

- 路由：新增 `/drafts/[id]`（重写）、`/books`（重写为 `/me/books` 之外的阅读面，最终与 `add-content-workspaces` 对齐）、`/books/[id]`
- 组件：草稿页签容器、页面画布、逐页插画状态、属性面板、发布确认、绘本架、阅读器
- 数据：读写 `/api/drafts/*`、`/api/drafts/[id]/publish`、`/api/drafts/from-book`、`/api/books/*`、`/api/reading-progress`
- 生成：复用现有插图生成与朗读接口，仅调整调用与状态展示
