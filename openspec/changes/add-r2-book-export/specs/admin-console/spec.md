# Spec Delta

## MODIFIED Requirements

### Requirement: Credentials are encrypted at rest and readable in console

模型密钥与 R2 凭证 MUST 以密文存入数据库，主密钥 MUST 来自容器环境变量；后台 MUST 能向已认证的管理员显示解密后的明文以便复制。

#### Scenario: Database alone does not expose secrets

- **WHEN** 只取走数据库文件而没有主密钥
- **THEN** 无法还原模型密钥或 R2 凭证明文

#### Scenario: Console shows plaintext to administrator

- **WHEN** 已认证管理员打开配置页
- **THEN** 可看到并复制完整的密钥或凭据值

#### Scenario: R2 credentials are encrypted at rest

- **WHEN** 管理员保存 R2 的 Access Key ID 与 Secret Access Key
- **THEN** 数据库中保存的这两项均不是明文

## ADDED Requirements

### Requirement: R2 storage configuration is editable at runtime

后台 MUST 允许管理员配置 R2 的 S3 endpoint、bucket、Access Key ID、Secret Access Key 和目录，修改后 MUST 无需重启对后续导出生效。目录 MUST 是 bucket 内的对象 key 路径，首尾斜杠归一化，拒绝 `..`、反斜杠和空路径段，允许为空表示 bucket 根目录；代码 SHALL NOT 写死目录。

#### Scenario: Saved configuration applies to the next export

- **WHEN** 管理员保存 R2 配置后发起一次 R2 导出
- **THEN** 该次导出使用刚保存的 endpoint、bucket、凭证与目录

#### Scenario: directory is normalized

- **WHEN** 管理员把目录填写为带首尾斜杠的 `picture-book/books/`
- **THEN** 保存后的目录为 `picture-book/books`
- **THEN** 上传对象 key 使用该目录

#### Scenario: invalid directory is rejected

- **WHEN** 管理员把目录填写为包含 `..`、反斜杠或空路径段的值
- **THEN** 配置保存被拒绝并返回错误

#### Scenario: incomplete configuration disables publishing

- **WHEN** R2 endpoint、bucket、凭证或目录配置不完整
- **THEN** R2 导出返回明确的未配置错误
- **THEN** 其他导出与阅读功能仍可正常使用

### Requirement: Administrator can publish published books to R2

后台 MUST 提供仅管理员可用的 R2 导出入口，用于查看已发布绘本并触发 R2 发布。服务端 MUST 校验管理员身份；普通用户会话 SHALL NOT 触发 R2 上传。

#### Scenario: administrator publishes a book

- **WHEN** 管理员在后台选择一本已发布绘本并触发 R2 导出
- **THEN** 系统按导出契约生成并上传阅读包
- **THEN** 后台显示该次发布成功或明确的失败原因

#### Scenario: non-administrator cannot publish

- **WHEN** 普通用户或未认证请求调用 R2 导出接口
- **THEN** 请求被拒绝，不产生任何 R2 上传

#### Scenario: admin session is sufficient for R2 export

- **WHEN** 仅携带管理员会话请求后台 R2 导出接口
- **THEN** 请求可被执行
- **THEN** 该管理员会话仍不能调用用户侧生成接口
