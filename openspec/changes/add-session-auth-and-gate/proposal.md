# Proposal

## Why

生成器目前对匿名访客开放：`/api/generate` 主路径不校验身份，只靠 Turnstile（已在第一个变更移除）与按 IP/浏览器指纹的每日额度拦一下。使用者要求改为"只有登录用户才能使用生成器，游客只能看首页与静态页"。同时身份体系不再使用 Supabase Auth。

## What Changes

- 新增本地账号体系：`users` 与 `sessions` 两张表，密码以慢哈希存储，登录态为 httpOnly cookie + 服务端可撤销会话。
- **BREAKING** 关闭自助注册：不存在注册入口，账号只能由管理员创建。
- **BREAKING** 生成能力必须登录：`/api/generate` 与插图、音频、角色识别等生成相关接口在未登录时返回 401。
- 服务端鉴权入口统一为一个模块，保持现有 `getAuthenticatedUser` / `requireAuthenticatedUser` 的函数签名与返回契约，43 处调用点只需改 import。
- **BREAKING** 游客可见面收窄：仅首页、关于、隐私、安装页与登录页可匿名访问；`/me/*`、`/family`、`/growth/*` 在服务端重定向到登录页。
- 删除匿名资产主体：`story-asset-principal.ts` 中的匿名 cookie 与 HMAC 派生逻辑不再需要。
- 每日生成额度改为按用户计数并落库，不再按 IP + 浏览器指纹。

## Capabilities

### New Capabilities

- `account-access`: 账号、登录态与访问控制的契约，包括"谁可以做什么"、会话撤销、游客可见面与生成配额归属。

### Modified Capabilities

无。

## Impact

- 代码：新增账号与会话模块；修改 43 处鉴权调用点的 import；`/api/generate` 主路径新增登录校验；页面层新增服务端门；删除 132 行的 `story-asset-principal.ts`。
- 数据：新增 `users`、`sessions`、`generations` 三张表；用户创建与删除需连带清理其媒体目录。
- 配置：无新增外部服务；不引入邮件验证码、找回密码邮件或第三方登录。
- 兼容：`/api/account/*`、`/api/family/*` 等已要求 Bearer token 的路由改为同一套 cookie 会话，前端不再持有 Supabase access token。