# Design

## Context

- 灵感数据现在有两套来源：服务端 `growth_moments` 与浏览器 IndexedDB `storybloom-growth-records`（`src/lib/growth-records.ts`，1107 行）。
- 「我的」有两套菜单：`AccountSidebar`（桌面，`/user` 外壳）与 `AccountMenu`（`/user` 首页内容），列表不一致。
- 成品有两个页面：`/user/books`（`UnifiedStoryLibrary`，读 `saved_stories`）与 `/books`（`PublishedBookShelf`，读 `books`）。
- 角色有两个入口：`/family`（`FamilyLibrary`，动态导入）与 `/user/characters`（`CharactersGate`），渲染同一份数据。
- `/user/growth/[[...path]]` 只是重定向到 `/growth`。

## Goals / Non-Goals

**Goals:**

- 灵感有唯一入口与唯一列表，创建与详情都在灵感页内完成。
- 「我的」五项平级、两端一致、每项只列一类内容。
- 角色库收敛为一个。

**Non-Goals:**

- 不实现草稿编辑器与绘本阅读器（属 `add-draft-and-book`）。
- 不实现创作中心（属 `add-creation-flow`）。
- 不删除旧组件文件本体（属 `retire-legacy-ui`）。

## Decisions

### 1. 路由归属

```
/app/(app)/inspirations            灵感时间轴 + 创建入口
/app/(app)/inspirations/[id]       灵感详情
/app/(app)/me                      我的首页（五项 + 设置）
/app/(app)/me/inspirations         我的灵感（复用灵感列表数据）
/app/(app)/me/stories              我的故事
/app/(app)/me/drafts               我的草稿
/app/(app)/me/books                我的绘本
/app/(app)/me/characters           我的角色（唯一角色页）
/app/(app)/me/settings             设置
```

- 理由：五项在 `/me` 下平级，符合「普通用户菜单固定五项」的要求。
- 「我的灵感」与灵感根页复用同一个列表组件，只换上下文（是否显示创建入口、默认筛选）。

### 2. 「完成」数据只认一套

「我的绘本」只读 `books`；`saved_stories`（生成快照表）不再出现在列表里，其数据来源在 `add-content-model` 已并入草稿/绘本语义。

- 理由：现在两份成品列表是重复感的来源。
- 权衡：`saved_stories` 里若有历史数据会看不见 —— 当前无真实数据，接受。

### 3. 角色页合并到 `/me/characters`

`/family` 保留为重定向到 `/me/characters`，`/user/characters` 直接删除。

- 理由：`/family` 可能被用户收藏过，重定向成本低；两个页面并存会让「改了看不到」。
- 实现：复用 `FamilyLibrary` 的主体，换外壳与页头。

### 4. 灵感时间轴按发生日期分组，不按创建时间

- 理由：灵感是「真实发生的事」，按发生日期排才符合直觉。
- 筛选：孩子、月份；不提供全文搜索以外的复杂筛选，避免变成后台。

### 5. 灵感详情以「记录」为主体，不做生成入口堆叠

详情只放：记录字段、照片、编辑/删除、以及一个「从这条灵感创建故事」主操作。

- 理由：避免又变成「灵感的生成结果列表」，把绘本版本挂到灵感上会重新引入父子关系。

## Risks / Trade-offs

- **旧链接失效**：`/user/*` 删除后旧书签 404。缓解：`/books`、`/user/books` 保留重定向到 `/me/books`；`/user/growth/*` 继续重定向 `/growth`。
- **两处渲染同一列表**：灵感根页与「我的灵感」共用组件，容易被后续改动分叉。缓解：列表组件只接受数据与筛选参数，不内置导航。
- **角色页合并影响生成流程**：`MinimalStoryEntry` 等旧组件仍引用 `/family`。缓解：保留 `/family` 重定向，旧组件不改。
