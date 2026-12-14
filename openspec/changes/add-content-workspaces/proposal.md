# Proposal

## Why

灵感当前没有独立的浏览与管理界面：它只以「成长记录」的形态出现在 `/growth`，而故事与草稿的列表又被塞在 `/stories` 一页里；「我的」在桌面走 `AccountSidebar`、在手机走 `AccountMenu`，两份菜单内容还不一致，并且 `/books` 与 `/user/books` 都列成品、`/family` 与 `/user/characters` 渲染同一个角色库。界面重写需要把「灵感」与「我的」两块内容浏览面各自收敛成一个明确归属。

## What Changes

- 新增「灵感」根页：灵感时间轴（按日期/孩子分组）、创建灵感入口、灵感详情（含记录、照片、事实确认与允许的想象）。
- 灵感详情内提供「从这条灵感创建故事」，跳入故事工作区并带上会话上下文。
- 新增「我的」根页，普通用户菜单固定为五项：我的灵感、我的故事、我的草稿、我的绘本、我的角色，另加设置与账号。
- 这五项各自有平级列表页，不再有「混装列表」。
- 角色库合并：`/family` 与 `/user/characters` 收敛为同一个角色页，只保留一个入口。
- 移除 `/user/growth/*` 的兼容重定向与 `AccountMenu` / `AccountSidebar` 两套菜单。

## Capabilities

### New Capabilities
- `content-workspaces`: 定义灵感页与「我的」内容区的浏览、创建、详情与跨入口一致性规则。

### Modified Capabilities
（无）

## Impact

- 路由：新增 `/inspirations`、`/inspirations/[id]`、`/me`、`/me/inspirations`、`/me/stories`、`/me/drafts`、`/me/books`、`/me/characters`、`/me/settings`
- 组件：灵感时间轴与卡片、灵感详情、五项列表页、角色库统一页
- 删除：`AccountSidebar`、`AccountMenu`、`/user/*` 路由、`/family` 独立入口、`/user/growth/*` 重定向
- 数据：读 `/api/inspirations`、`/api/story-texts`、`/api/drafts`、`/api/books`、角色接口；不再读写 IndexedDB 成长档案作为主数据
