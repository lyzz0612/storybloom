# Spec Delta

## MODIFIED Requirements

### Requirement: Supported feature surface

系统 SHALL 只对外提供以下功能：灵感、故事、草稿、绘本、家庭角色、家庭声音、朗读音频、绘本视频、浏览器端导出，以及 3 本示例绘本与 3 本礼物绘本。系统 SHALL NOT 提供定制书工作台、绘本分享链接、邮件订阅、每日灵感、真人验证与匿名/离线创作。

#### Scenario: Retained feature remains reachable

- **WHEN** 登录用户访问 `/me/books`
- **THEN** 已发布绘本列表正常渲染，两端常驻「创作 / 灵感 / 我的」，通过「我的」可访问五类个人内容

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

## ADDED Requirements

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
