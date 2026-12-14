# Tasks

## 1. 导航单一配置源

- [x] 1.1 新增 `src/shell/nav.ts`：定义根导航项（`create` / `inspirations` / `me`），含标签、路径、图标，并导出两端共用的类型
- [x] 1.2 新增选中态计算纯函数：按 pathname 判断当前根导航项
- [x] 1.3 补单测：根导航项数量固定为三项、两端读取同一数组

## 2. 外壳判定

- [x] 2.1 在 `src/app/layout.tsx` 注入首帧内联脚本，写入 `document.documentElement.dataset.shell`
- [x] 2.2 新增 `src/shell/useShell.ts`：用 `useSyncExternalStore` 订阅 `matchMedia('(min-width:1024px)')`，服务端快照与首帧脚本保持一致
- [x] 2.3 新增 `src/shell/AppShell.tsx`：按判定渲染 `DesktopShell` 或 `MobileShell`，children 原样透传
- [x] 2.4 补测试：服务端快照与客户端首帧判定一致，不产生 hydration 警告

## 3. 桌面外壳

- [x] 3.1 新增 `src/shell/DesktopShell.tsx`：常驻分组侧栏 + 顶栏（标题/面包屑/页面操作位）+ 内容区
- [x] 3.2 新增 `src/shell/DesktopDrawer.tsx`：右侧抽屉容器，支持打开/关闭与焦点管理
- [x] 3.3 侧栏当前项高亮与键盘可达性

## 4. 手机外壳

- [x] 4.1 新增 `src/shell/MobileShell.tsx`：固定底部标签栏 + 内容区安全区处理
- [x] 4.2 新增 `src/shell/MobileStack.tsx`：列表→详情的整页推进与返回（含浏览器返回键）
- [x] 4.3 新增 `src/shell/MobileSheet.tsx`：底部 Sheet 容器
- [x] 4.4 底部标签栏与全局迷你播放器、安全区的避让

## 5. 路由组

- [x] 5.1 建立 `src/app/(bare)/` 并把 `/`、`/en`、`/gifts/*`、`/login`、`/install`、`/about`、`/privacy` 迁入
- [x] 5.2 建立 `src/app/(app)/` 与其 `layout.tsx`（渲染 `AppShell`）
- [x] 5.3 在 `(app)` 下先放一个占位落地页，验证外壳在两端的呈现
- [x] 5.4 确认 `/admin` 不受外壳影响

## 6. 设计令牌与基础组件

- [x] 6.1 新增 `src/ui/tokens.css`：颜色、间距、字号、圆角、阴影、动效时长、安全区变量
- [x] 6.2 新增基础组件：`Button`、`IconButton`、`Field`、`PageHeader`、`List`、`ListRow`、`EmptyState`、`Segmented`、`Tabs`、`Toast`
- [x] 6.3 约定并落地：页面样式只引用令牌，不写 `@media` 断点

## 7. 移除旧导航

- [x] 7.1 删除 `FamilyPlatformNav` 及其在根布局的挂载
- [x] 7.2 移除 `globals.css` 中 `family-platform-nav` 相关样式
- [x] 7.3 移除首页顶栏里硬编码的导航项，改为由外壳渲染
- [x] 7.4 移除 `AccountSidebar` 与 `AccountMenu` 中硬编码的导航数组（页面本身留到后续变更替换）

## 8. 验证

- [x] 8.1 执行 `npx tsc --noEmit`，退出码为 0
- [x] 8.2 执行 `pnpm build`，构建成功
- [x] 8.3 本地在 1280px 与 390px 两个宽度检查：两端根导航项一致、无重复导航、无闪烁
- [x] 8.4 确认已登录页面不出现「侧栏 pill 条 + 底部标签栏」并存
