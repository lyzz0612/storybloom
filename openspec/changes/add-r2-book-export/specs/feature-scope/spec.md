# Spec Delta

## MODIFIED Requirements

### Requirement: Supported feature surface

系统 SHALL 只对外提供以下功能：灵感、故事、草稿、绘本、家庭角色、家庭声音、朗读音频、绘本视频、浏览器端导出、绘本所有者端 R2 绘本导出，以及 3 本示例绘本与 3 本礼物绘本。系统 SHALL NOT 提供定制书工作台、绘本分享链接、邮件订阅、每日灵感、真人验证与匿名/离线创作。

#### Scenario: Retained feature remains reachable

- **WHEN** 登录用户访问 `/me/books`
- **THEN** 已发布绘本列表正常渲染，两端常驻「创作 / 灵感 / 我的」，通过「我的」可访问五类个人内容

#### Scenario: Removed feature returns not found

- **WHEN** 请求 `/custom`、`/s/<任意 shareId>`、`/api/share` 或 `/api/newsletter/subscribe`
- **THEN** 响应为 404，且不返回任何该功能的界面或数据

#### Scenario: Owner R2 export is part of the retained surface

- **WHEN** 绘本所有者在阅读页打开一本已发布绘本
- **THEN** 可以点击「发布到 R2」把自己的绘本发布到 R2
