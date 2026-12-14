# Design

## Context

前五个变更完成后，新路由与新外壳已可用，但旧实现仍在仓库里：

- `src/components`：65 个组件约 1.78 万行，其中 `MinimalStoryEntry`、`HomeExperience`、`BookPreview`、`FamilyLibrary`、`GrowthTimeline`、`LibraryBook*` 等已无新入口。
- `src/app`：`/user/*`、`/family`、`/stories`、`/drafts/[id]`（旧）、`/books`（旧）等旧页面。
- `src/lib`：`workspace-db`、`story-texts`/`story-drafts` 的 IndexedDB 实现、`account-cache`、`account-ownership`、同步层。
- `globals.css`：约 1 万行按页面堆叠的样式与十余种断点。
- 文档：`StoryBloom_PRD_v1.0.docx` 是 2026-04 的 MVP 稿（Claude/Flux/R2/Stripe），`docs/family-story-platform-plan.md` 描述已删除的馆藏架构；`README.md` 仍写 `/me/books`、`me/` 目录。

## Goals / Non-Goals

**Goals:**

- 仓库只保留新界面的实现，`tsc`、构建、全量测试反映真实状态。
- `feature-scope` 与新功能面一致。
- 文档口径与代码一致。

**Non-Goals:**

- 不改生成管线、媒体层、鉴权、管理后台。
- 不做视觉再设计。
- 不保留任何兼容层（除 `/family`、`/user/*` 的重定向，见下）。

## Decisions

### 1. 删除顺序：先删引用，再删文件

对每个待删模块：先全局搜索其 import，替换或移除引用，再删除文件；每一步后跑 `npx tsc --noEmit`。

- 理由：一次性 `git rm` 会留下上百个编译错误，无法定位。
- 替代方案：先删文件再逐个修 —— 错误噪声太大。

### 2. 重定向只保留三条

`/family` → `/me/characters`、`/user/books` → `/me/books`、`/books` → `/me/books`。其余旧路由直接 404。

- 理由：这三条是用户可能收藏过的入口，且成本极低。

### 3. 样式按选择器引用度清理

用「选择器 → 类名 → 源码引用」的方式找出无引用规则，分批删除；不重排、不重写仍有引用的规则。

- 理由：一次性重写样式表风险高，且会与后续视觉迭代冲突。
- 断点：删除除外壳切换（1024px）与 `prefers-reduced-motion` 之外的全部 `@media`。

### 4. 文档清理按「过期即删、缺口径补写」

| 文件 | 处理 |
|---|---|
| `StoryBloom_PRD_v1.0.docx` | 删除 |
| `docs/family-story-platform-plan.md` | 删除 |
| `docs/webapp.md` | 修正 `/library` 描述 |
| `docs/feature-roadmap-tasks.md` | 删除已移除功能条目 |
| `ROADMAP.md` | 删除已移除功能与 Supabase 验收条目 |
| `README.md` | 重写路由表与目录树 |
| `docs/growth-moments-v1.md` | 顶部加历史说明 |
| `docs/content-model.md` | 新增，记录四类内容与存储归属 |

### 5. 验收以「搜索不到」为准

删除完成的判据不是「新页面能跑」，而是：搜不到旧组件名、搜不到业务 IndexedDB 打开点、样式表无死选择器。

## Risks / Trade-offs

- **误删仍被引用模块**：`MinimalStoryEntry` 里含生成表单与角色识别，可能仍被故事工作区复用。缓解：先确认复用关系，能复用则搬迁而非删除。
- **文档删除不可逆**：`.docx` 删掉后不可恢复。缓解：内容已完全过期（付费 PDF/Stripe/Clerk），且 openspec 归档保留决策记录。
- **样式误删导致布局塌陷**：缓解：按模块分批删并在每批后本地目视检查两端。
