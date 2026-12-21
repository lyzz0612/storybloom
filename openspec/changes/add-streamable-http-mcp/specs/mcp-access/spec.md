# MCP Access

## Requirements

### Requirement: Bearer 身份隔离

系统 SHALL 仅通过有效 MCP Bearer 密钥确定普通用户或管理员身份，并 MUST 在每次请求检查密钥轮换与用户停用状态。普通用户请求 MUST NOT 注册管理员工具，管理员请求 MUST NOT 注册普通用户工具。

#### Scenario: 普通用户连接

- **WHEN** 使用普通用户密钥初始化 MCP
- **THEN** 只返回 account、creation、draft、book、character 五个工具

#### Scenario: 密钥轮换

- **WHEN** 用户或管理员重置密钥
- **THEN** 旧密钥立即认证失败，新密钥获得相同角色权限

### Requirement: 聚合命令

每个领域工具 SHALL 接收 `{cmd,input}` 并支持 `describe`。服务端 SHALL 对每个 cmd 独立校验输入与权限，危险命令 MUST 校验 confirmation。

### Requirement: 密钥后台

用户与管理员 SHALL 能在各自登录后的后台查看掩码、显式查看原文、重置密钥并复制 Streamable HTTP 配置。密钥管理 MUST NOT 由 MCP 工具提供。

### Requirement: 草稿完整性

draft 工具 SHALL 覆盖查询、创建、设置、页面编辑与排序、角色、修订、AI 分镜和插画任务、发布，并复用现有所有权、额度和异步任务规则。

### Requirement: 私有资源

媒体 Resource SHALL 按当前 principal 重新校验归属，禁止通过构造 URI 读取其他用户或管理员的私有内容。
