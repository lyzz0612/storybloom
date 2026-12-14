# Proposal

## Why

当前界面没有真正的「一级导航」：`FamilyPlatformNav` 只在 ≤680px 才变成底部栏（>680px 直接 `display:none`），桌面仅首页顶栏有「精品绘本 / 成长记录 / 我的」，手机底栏是「创作 / 成长 / 我的」——两端标签集合不同。同时 `/user` 在 ≤980px 又会把侧栏变成横向滚动条，与底栏叠加成两条导航。导航逻辑分散在 `FamilyPlatformNav`、`HomeExperience` 顶栏、`AccountSidebar`、`AccountMenu` 四处。要重写界面，必须先有一个两端共用、单一配置源的外壳基座。

## What Changes

- 引入两个一等公民外壳：桌面后台式（常驻分组侧栏 + 顶栏面包屑 + 内容区 + 右侧抽屉），手机 App 式（底部固定标签栏 + 列表→详情 push + 全屏内容 + 底部操作条）。
- 根导航改为**单一配置源**：`创作 / 灵感 / 我的` 三项，桌面与手机使用同一组，仅渲染方式不同。
- 路由结构调整为 `(bare)` 与 `(app)` 两个路由组，外壳只在 `(app)` 生效；`/`、`/en`、`/gifts/*`、`/login`、`/admin` 不套壳。
- 首帧即确定外壳类型（html 上的 `data-shell`），避免 SSR 猜错方向再闪烁。
- 建立设计令牌与基础组件层（按钮、抽屉、Sheet、列表、空状态、输入），页面不得直接写颜色与断点。
- 移除以媒体查询切换布局的做法，断点收敛为「外壳切换」一个。

## Capabilities

### New Capabilities
- `app-shell`: 定义桌面后台式与手机 App 式两套外壳的结构、根导航一致性、外壳判定方式与页面不得自带导航的约束。

### Modified Capabilities
（无）

## Impact

- 路由：新增 `src/app/(bare)/`、`src/app/(app)/` 分组；现有 28 个页面分批迁入
- 组件：新增 `src/shell/`（`nav.ts`、`AppShell`、`DesktopShell`、`MobileShell`）与 `src/ui/` 基础件
- 样式：`globals.css` 现在按页面堆叠（10545 行、43 个 media query、8 种以上断点），改为令牌 + 组件样式；不再用媒体查询做布局分叉
- 删除：`FamilyPlatformNav`、`AccountSidebar`、`AccountMenu` 各自硬编码的导航列表
