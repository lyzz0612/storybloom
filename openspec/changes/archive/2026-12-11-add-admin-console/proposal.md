# Proposal

## Why

账号建立后没有任何管理界面：新增用户只能手工改库，共用的模型 `api-url` / `api-key` 只能改环境变量再重启。使用者要求一个口令后台，用于建号、管号与设置共用模型配置；同时明确后台只自己一人使用，不要角色体系、不要审计、不要审批流。

## What Changes

- 新增管理员入口 `/admin`：只用一个由环境变量配置的口令登录，不建管理员账号、不在 `users` 表里存角色。
- 管理员会话为独立 cookie 命名空间，签名输入包含当前口令，因此改口令后旧会话立即失效。
- 新增用户管理：列表、新建（用户名 + 初始密码）、重置密码、停用/启用、删除（连带清理该用户的媒体目录与会话）。
- 新增模型配置管理：把共用 `api-url` / `api-key` / 模型名从环境变量迁到数据库配置表，后台可改、改完无需重启。
- 密钥以密文入库，主密钥来自容器环境变量；授权后的后台界面显示解密后的明文，便于复制。
- 管理员凭据不能用于调用用户侧生成接口：除 `/admin/*` 与 `/api/admin/*` 外，管理员请求按游客处理。

## Capabilities

### New Capabilities

- `admin-console`: 管理员口令认证、用户生命周期管理与共用模型配置的契约。

### Modified Capabilities

无。

## Impact

- 代码：新增 `/admin` 页面与 `/api/admin/*` 路由；新增口令校验与会话签名模块；新增 `app_settings` 读写模块并接入文本/图片 provider 解析点。
- 数据：新增 `app_settings` 表；`users` 表增加停用状态与每日额度字段的写入路径。
- 配置：新增 `ADMIN_PASSWORD`、`STORYBLOOM_MASTER_KEY`；`CPA_BASE_URL`、`CPA_API_KEY`、`STORY_TEXT_MODEL`、图片 provider key 由环境变量降级为可选兜底。
- 安全：后台是整个部署唯一的特权入口，口令强度与 cookie 属性（httpOnly、SameSite、Secure）为验收项。