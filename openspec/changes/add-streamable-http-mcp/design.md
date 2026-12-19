# Design

## Decisions

### D1 单端点、无状态传输

每个请求创建 `McpServer` 与 `StreamableHTTPServerTransport({ sessionIdGenerator: undefined })`，在请求结束时关闭。Bearer token 经 SHA-256 查询 `mcp_credentials`，同时检查用户是否停用；管理员身份独立于普通用户表。响应一律 `no-store`。

### D2 领域工具与命令注册表

工具定义只负责稳定的 `{cmd,input}` 外层协议。服务端 registry 按角色和工具查找 cmd，再用该 cmd 的 Zod schema 解析 input 并调用 handler。`describe` 不依赖客户端额外调用工具，返回命令说明和 JSON Schema。未知工具或 cmd 返回 MCP 错误，不静默路由到其他角色。

### D3 密钥原文可重复查看但不进入 MCP

`mcp_credentials` 使用 `subject_type + subject_id` 唯一约束，保存 `token_hash`、`token_ciphertext`、提示和轮换时间。认证仅比较哈希，界面显式 `reveal=1` 才解密原文。重置使用事务替换哈希和密文。停用或删除用户时认证失败，删除用户同时删除凭据。

### D4 草稿写入复用统一存储

局部页面操作读取当前修订、修改页面数组，再调用 `updateDraft`，继续触发现有任务失效、媒体清理和修订逻辑。页面新增、移动、删除在服务端完成，不能依赖 MCP 客户端伪造整本页面状态。发布沿用绘本发布服务，危险删除、覆盖、发布等操作要求匹配的 confirmation。

### D5 管理与资源边界

管理员工具调用与后台相同的服务函数；敏感设置列表只返回掩码和配置来源。媒体 Resource URI 携带 bucket/path，读取时按当前 principal 校验资源归属与允许桶，返回二进制 blob，绝不信任 URI 中的 userId。

## Risks / Trade-offs

- 聚合工具需要客户端先 `describe`；用一致结构和详细命令说明换取稳定、有限的工具数量。
- 无状态模式没有服务端通知和断线续传；现有 AI 任务仍通过 taskId 查询，保持项目当前单容器模型。
