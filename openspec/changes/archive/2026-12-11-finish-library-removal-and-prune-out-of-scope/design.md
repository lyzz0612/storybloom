# Design

## Context

- 工作区已有 95 处未提交删除（整个静态馆藏相关的 `src/lib/library/`、`src/app/library/`、大部分 `components/library/` 与 17 个测试），但引用面没清：`src/middleware.ts`、`src/app/page.tsx`、`src/app/en/page.tsx`、`src/app/sitemap.ts`、`HomeExperience`、`HomeIntroduction`、`BookPreview`、`SharedStoryReader` 仍在 import 已删模块。
- `src/app/api/generate/route.ts` 已单独改过（摘掉了 `sourceLibraryBookId` 相关校验），是本轮唯一改对的删除点。
- 本地 `node_modules` 只有 `.pnpm`，没有顶层链接，`npx tsc` 会去装一个错误的 `tsc@2.0.4` 包，验收前必须先 `pnpm install`。
- 使用决定不再跟随上游仓库，因此可以整块删除功能，不需要保留兼容面。

## Goals / Non-Goals

**Goals:**

- 让工作区恢复到能通过 `tsc --noEmit` 与 `next build` 的状态。
- 把代码面收敛到保留功能，使后续三个变更只需面对保留部分。
- 一次性抹掉范围外功能留下的路由、入口、依赖、迁移与资源。

**Non-Goals:**

- 不改任何保留功能的业务行为（生成质量、提示词、页面布局均不动）。
- 不做数据迁移或兼容垫片，因为相关表从未在生产环境使用。
- 不重构保留功能的内部结构。

## Decisions

### D1 直接删除，不保留废弃标记或恢复路径

使用者明确要求自用功能直接删除，不做归档、不做开关。因此不引入 feature flag，不保留"暂时隐藏"的路由。

替代方案：用环境变量关掉入口。否决理由是它会留下两套代码路径，且后续迁移仍要面对这些文件。

### D2 不为被删的表写 REMOVED 迁移

`custom_book_*`、`shared_stories`、`newsletter_*`、`daily_story_inspirations` 都没有生产数据，因此直接删除对应迁移文件，不新增 down 迁移。这与"没有存量数据就不需要迁移框架"的既有取舍一致。

替代方案：保留迁移并补 down 脚本。否决理由是这些脚本永远不会被执行。

### D3 悬空入口只改文案，不删页面

`Footer`、`HomeGiftShowcase`、`IllustratedGift`、`GraduationGift` 里指向 `/custom` 的是链接，页面本身属于保留内容。改为不带链接的说明文案，避免删出 404。

### D4 分三个阶段做，每阶段单独可验证

1. 修补引用面 → 记录 `tsc` 与 `build` 从红到绿。
2. 删除范围外功能 → 再跑一次构建。
3. 资源瘦身 → 核对体积与路由表。

这样任何一步引入的回归都能立刻定位到具体阶段。

### D5 依赖与配置同步清理

`resend`、`svix` 只服务于邮件链路，随之移除。环境变量按功能成组删除（`RESEND_*`、`NEWSLETTER_*`、`CRON_SECRET`、`TURNSTILE_*`、`CUSTOM_BOOK_*`），避免留下"文档里有、代码里没有"的项。

## Risks / Trade-offs

- **删过头伤到保留功能**：`family` 相关页面可能复用了 `components/library/*` 里的展示组件。处置：删除前对每个待删文件做一次引用检索，只删除引用计数为零的。
- **礼物页复制定制书的样式**：`GraduationGift` 等可能引用 workbench 的 CSS。处置：只删 TSX/TS，不下手 CSS，直到确认样式未被复用。
- **`miniprogram/` 与 `scripts/` 有交叉引用**：删小程序前要确认 `scripts/` 里没有 Web 端构建依赖它。
- **验收前必须先装依赖**：`node_modules` 不完整会让"构建失败"误判成删除引入的问题。第一个任务就固定为 `pnpm install`。