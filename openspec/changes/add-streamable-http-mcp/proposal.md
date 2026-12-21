# Proposal

## Why

StoryBloom 的创作与管理能力目前只能通过页面和 REST API 使用。需要提供一个兼容 MCP 客户端的 Streamable HTTP 入口，让用户通过独立密钥创作和管理自己的内容，让管理员执行后台管理，同时避免暴露数十个细碎工具。

## What Changes

- 新增无状态 `POST /api/mcp`，使用官方 MCP SDK；Bearer 密钥决定用户或管理员身份，客户端不能切换身份。
- 普通用户仅注册 `account`、`creation`、`draft`、`book`、`character` 五个工具；管理员仅注册 `admin_user`、`admin_config`、`admin_design`、`admin_audit` 四个工具。
- 所有工具接收 `{ cmd, input }`，`cmd=describe` 返回该工具的命令、输入结构、危险操作确认要求；每个 cmd 在服务端独立进行 Zod 校验、权限检查与业务处理。
- 草稿命令覆盖查询、创建与设置、页面增删改移、分镜和插画任务、角色、修订、发布；复用现有业务存储、所有权、额度与任务规则。
- 新增每用户一把、管理员一把的可重置 MCP 密钥。数据库保存 SHA-256 哈希和主密钥加密后的原文，默认掩码显示，显式查看原文，轮换后旧钥立即失效。
- 用户设置页与 `/admin/mcp` 支持查看、重置密钥及复制示例配置；MCP 工具本身不能管理 MCP 密钥。
- 私有媒体通过 MCP Resources 按密钥身份再次鉴权读取，不提供公开绕过。

## Out of Scope

- 不通过 MCP 修改 MCP 密钥，不引入 OAuth、多把并行密钥或跨进程持久会话。
- 不把同步生成接口伪装成异步任务，不通过 loopback REST 复制业务逻辑。
- 管理员不能通过 MCP 回读第三方 AI/R2 明文密钥，只能覆盖或清空。
