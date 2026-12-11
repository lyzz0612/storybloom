# admin-console Specification

## Purpose
单口令管理后台：管理员通过环境变量口令进入，手动新建、停用、重置密码与删除用户，并在后台修改模型接口与密钥（密钥加密入库、后台明文可复制）。

## Requirements

### Requirement: Password-only administrator access

管理员入口 MUST 只使用一个由环境变量配置的口令登录，SHALL NOT 依赖账号体系。管理员会话 MUST 独立于用户会话，且口令变更后已有管理员会话 MUST 立即失效。

#### Scenario: Correct password grants access

- **WHEN** 在 `/admin` 提交与环境变量一致的口令
- **THEN** 进入后台并可访问用户管理界面

#### Scenario: Wrong password is rejected

- **WHEN** 提交错误口令
- **THEN** 返回未授权，且不设置管理员会话

#### Scenario: Changing password invalidates old session

- **WHEN** 修改环境变量中的口令并重启后，使用旧会话请求后台
- **THEN** 请求被拒绝并要求重新登录

### Requirement: User lifecycle management

后台 MUST 支持列出用户、新建用户（用户名与初始密码）、重置密码、停用与启用、以及删除用户。

#### Scenario: Created user can sign in

- **WHEN** 管理员新建一个用户并提供初始密码
- **THEN** 该用户可用该凭据登录并被要求输入生成内容

#### Scenario: Deleted user is gone

- **WHEN** 管理员删除一个用户
- **THEN** 该用户无法登录，其会话失效，且其绘本不再出现在任何列表中

#### Scenario: Deleting a user cleans media

- **WHEN** 管理员删除一个拥有绘本的用户
- **THEN** 该用户的媒体目录被清空，不残留文件

### Requirement: Shared model configuration is editable at runtime

共用模型配置（接口地址、密钥、模型名）MUST 可在后台修改，且修改后 MUST 在无需重启的情况下对后续生成生效。

#### Scenario: New endpoint applies to next generation

- **WHEN** 管理员修改文本模型接口地址后，用户发起新的生成
- **THEN** 新的生成使用修改后的地址

#### Scenario: Config change is immediately visible

- **WHEN** 管理员保存配置后在后台重新打开配置页
- **THEN** 页面显示刚保存的值

### Requirement: Credentials are encrypted at rest and readable in console

模型密钥 MUST 以密文存入数据库，主密钥 MUST 来自容器环境变量；后台 MUST 能向已认证的管理员显示解密后的明文以便复制。

#### Scenario: Database alone does not expose secrets

- **WHEN** 只取走数据库文件而没有主密钥
- **THEN** 无法还原模型密钥明文

#### Scenario: Console shows plaintext to administrator

- **WHEN** 已认证管理员打开配置页
- **THEN** 可看到并复制完整的密钥值

### Requirement: Administrator credential is not a user credential

管理员会话 MUST NOT 具备用户侧能力：除 `/admin/*` 与 `/api/admin/*` 外，携带管理员会话的请求 MUST 按游客处理。

#### Scenario: Admin session cannot generate

- **WHEN** 仅携带管理员会话请求 `POST /api/generate`
- **THEN** 响应为 401
