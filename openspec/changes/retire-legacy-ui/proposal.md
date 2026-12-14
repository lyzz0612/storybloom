# Proposal

## Why

新界面分批落地后，旧页面、旧组件与浏览器端存储会与新壳并存：`src/components` 仍有约 1.8 万行旧实现，`globals.css` 约 1 万行按页面堆叠的样式，IndexedDB 业务库还在被部分路径引用；`feature-scope` 里的 `/me/books`、`/inspiration` 等描述也已与现状不符。不清理就会长期存在两套入口，并让类型检查与构建无法反映真实状态。

## What Changes

- 删除旧页面与组件（首页生成器、`StoryWorkspace`、`DraftEditor`、`PublishedBookShelf`、`UnifiedStoryLibrary`、`AccountSidebar`、`AccountMenu`、`FamilyPlatformNav`、`GrowthTimeline`、`LibraryBook*` 等）。
- 删除浏览器端业务存储实现（`workspace-db`、`growth-records` 的 IndexedDB 路径、`AccountSyncProvider` 与同步层）及生成双写残留。
- 删除 `globals.css` 中已无引用的页面级样式，断点收敛为外壳切换一个。
- 更新 `feature-scope` 的功能面与入口要求，使其反映灵感、故事、草稿、绘本四类内容与新路由。
- 文档清理：删除过期的 `StoryBloom_PRD_v1.0.docx` 与 `docs/family-story-platform-plan.md`，修正 `README.md`、`docs/webapp.md`、`docs/feature-roadmap-tasks.md`、`ROADMAP.md` 中的失效路由与已移除功能。
- **BREAKING**：旧路由与旧入口不再存在。

## Capabilities

### New Capabilities
（无）

### Modified Capabilities
- `feature-scope`: 功能面改为灵感/故事/草稿/绘本四类内容，入口与不得残留的旧路由需要重新定义。

## Impact

- 代码：`src/app` 旧页面、`src/components` 旧组件、`src/lib` 客户端存储与本机同步模块
- 样式：`globals.css` 大幅缩减
- 规格：`openspec/specs/feature-scope/spec.md` 经 delta 更新
- 文档：`README.md`、`ROADMAP.md`、`docs/*`、`StoryBloom_PRD_v1.0.docx`
- 验证：`npx tsc --noEmit`、`pnpm build`、全量测试不得新增失败
