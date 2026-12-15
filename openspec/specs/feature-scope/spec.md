# feature-scope Specification

## Purpose
定义本部署对外提供哪些功能，以及被移除的功能不得以路由、入口或仓库资源的形式残留。它同时约束仓库只携带被保留功能所需的静态资源，并要求移除功能后仍能通过类型检查与生产构建。

## Requirements

### Requirement: Supported feature surface

系统 SHALL 只对外提供以下功能：灵感、故事、草稿、绘本、家庭角色、家庭声音、朗读音频、绘本视频、浏览器端导出，以及 3 本示例绘本与 3 本礼物绘本。系统 SHALL NOT 提供定制书工作台、绘本分享链接、邮件订阅、每日灵感、真人验证与匿名/离线创作。

#### Scenario: Retained feature remains reachable

- **WHEN** 登录用户访问 `/me/books`
- **THEN** 已发布绘本列表正常渲染，两端常驻「创作 / 绘本 / 我的」，灵感从创作台的「管理灵感」入口进入，通过「我的」可访问五类个人内容

#### Scenario: Removed feature returns not found

- **WHEN** 请求 `/custom`、`/s/<任意 shareId>`、`/api/share` 或 `/api/newsletter/subscribe`
- **THEN** 响应为 404，且不返回任何该功能的界面或数据

### Requirement: No dangling entry points

首页、礼物页与页脚 SHALL NOT 包含指向已移除功能或已删除旧路由的链接。已删除旧路由 MUST 以重定向或 404 响应，不得继续渲染页面。

#### Scenario: Home page has no removed-feature links

- **WHEN** 渲染首页与 3 个礼物页
- **THEN** DOM 中不存在指向 `/custom`、`/s/` 或 `/inspiration` 的链接

#### Scenario: Legacy content routes do not render

- **WHEN** 请求 `/user/books`、`/user/characters` 或 `/user/settings`
- **THEN** 响应为重定向或 404，不渲染旧的账号内容页

### Requirement: Repository carries only retained assets

仓库 SHALL NOT 包含已移除的静态馆藏与内容草稿。仅保留示例绘本、礼物绘本、画风定义与画风所需的图片。

#### Scenario: Static asset budget

- **WHEN** 统计仓库工作区体积
- **THEN** `public/` 总量低于 150 MB，且不存在 `public/library/` 与 `content-drafts/` 目录

### Requirement: Build integrity after removal

移除功能后，类型检查与生产构建 MUST 通过。

#### Scenario: Type check passes

- **WHEN** 在装好依赖的工作区执行 `npx tsc --noEmit`
- **THEN** 退出码为 0，且不存在指向已删除模块的 import

#### Scenario: Production build passes

- **WHEN** 执行 `pnpm build`
- **THEN** 构建成功，且 `middleware`、首页、`en` 首页、`sitemap` 均无解析错误

### Requirement: 旧界面实现不得残留

仓库 MUST NOT 保留已被新外壳取代的页面组件、导航组件与浏览器端业务存储实现。样式表 MUST NOT 保留无引用的页面级规则。

#### Scenario: Legacy components are gone

- **WHEN** 在仓库中搜索 `AccountSidebar`、`AccountMenu`、`FamilyPlatformNav` 或 `StoryWorkspace`
- **THEN** 不存在对应组件文件与其引用

#### Scenario: No browser-side business storage

- **WHEN** 在仓库中搜索 IndexedDB 业务库的打开点
- **THEN** 除阅读缓存外，不存在用于灵感、故事、草稿的业务存储实现

#### Scenario: Stylesheet has no dead page rules

- **WHEN** 检查应用样式表
- **THEN** 不存在仅服务于已删除页面的选择器，且布局断点只有外壳切换一处
