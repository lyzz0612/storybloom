# account-access Specification

## Purpose
账号只能由管理员创建，用户凭用户名与密码登录；会话保存在服务端可随时撤销；生成绘本与全部个人数据都要求登录，游客只能访问首页与静态页面。

## Requirements

### Requirement: Accounts are created only by the administrator

系统 SHALL NOT 提供自助注册入口。所有账号 MUST 由管理员创建，登录标识为用户名与密码。

#### Scenario: No registration path exists

- **WHEN** 匿名访客访问登录页
- **THEN** 页面只提供登录表单，不存在注册、邀请或第三方登录入口

#### Scenario: Unknown username cannot sign in

- **WHEN** 使用数据库中不存在的用户名尝试登录
- **THEN** 登录失败且不创建账号

### Requirement: Session-based login

登录 MUST 建立服务端可撤销的会话，并以 httpOnly cookie 承载；登出 MUST 立即使该会话失效。

#### Scenario: Login then logout

- **WHEN** 用户登录后登出，再用同一 cookie 请求需要登录的接口
- **THEN** 登出后的请求被拒绝

#### Scenario: Session can be revoked by deletion

- **WHEN** 会话记录被删除
- **THEN** 持有该 cookie 的后续请求不再被识别为登录状态

### Requirement: Generation requires authentication

所有生成相关接口（生成、插图、音频、角色识别）MUST 在未登录时拒绝请求，并 MUST NOT 产生任何模型调用或额度消耗。

#### Scenario: Anonymous generation is rejected

- **WHEN** 未登录请求 `POST /api/generate`
- **THEN** 响应为 401，且不创建任务、不写入任何数据

#### Scenario: Logged-in generation is allowed

- **WHEN** 已登录用户请求 `POST /api/generate`
- **THEN** 请求被接受并进入正常生成流程

### Requirement: Guest visibility is limited

匿名访客 SHALL 只能访问首页、关于、隐私、安装与登录页。其余页面 MUST 在服务端重定向到登录页，而不是先渲染再提示。

#### Scenario: Protected page redirects

- **WHEN** 匿名访客请求 `/me/books`
- **THEN** 服务端返回重定向到登录页，不返回该页内容

#### Scenario: Public page stays accessible

- **WHEN** 匿名访客请求首页
- **THEN** 首页正常渲染

### Requirement: Disabled account loses access immediately

被停用的账号 MUST 立即失去访问能力，其已有会话 MUST 同时失效；其绘本数据保留且不对外可见。

#### Scenario: Disabled user is rejected

- **WHEN** 账号被停用后，该用户用仍有效的 cookie 请求生成接口
- **THEN** 响应为 401

### Requirement: Quota belongs to the user

每日生成配额 SHALL 按用户计数并落库，不再按 IP 或浏览器指纹计数。

#### Scenario: Quota is per user

- **WHEN** 用户 A 用完当日配额后，用户 B 从同一网络登入
- **THEN** 用户 B 仍有自己的完整配额
