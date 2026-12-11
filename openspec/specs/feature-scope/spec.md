# feature-scope Specification

## Purpose
定义本部署对外提供哪些功能，以及被移除的功能不得以路由、入口或仓库资源的形式残留。它同时约束仓库只携带被保留功能所需的静态资源，并要求移除功能后仍能通过类型检查与生产构建。

## Requirements

### Requirement: Supported feature surface

系统 SHALL 只对外提供以下功能：绘本生成、我的绘本、家庭角色、家庭声音、朗读音频、成长档案、绘本视频、浏览器端导出，以及 3 本示例绘本与 3 本礼物绘本。系统 SHALL NOT 提供定制书工作台、绘本分享链接、邮件订阅、每日灵感与真人验证。

#### Scenario: Retained feature remains reachable

- **WHEN** 登录用户访问 `/me/books`
- **THEN** 页面正常渲染，且「绘本生成」「家庭角色」「成长档案」入口均可用

#### Scenario: Removed feature returns not found

- **WHEN** 请求 `/custom`、`/s/<任意 shareId>`、`/api/share` 或 `/api/newsletter/subscribe`
- **THEN** 响应为 404，且不返回任何该功能的界面或数据

### Requirement: No dangling entry points

首页、礼物页与页脚 SHALL NOT 包含指向已移除功能的链接。

#### Scenario: Home page has no removed-feature links

- **WHEN** 渲染首页与 3 个礼物页
- **THEN** DOM 中不存在指向 `/custom`、`/s/` 或 `/inspiration` 的链接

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
