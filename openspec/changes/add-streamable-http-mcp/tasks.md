# Tasks

## 1. 密钥与界面

- [x] 1.1 新增凭据表、加密存储、Bearer 认证和轮换逻辑
- [x] 1.2 新增用户与管理员密钥 API
- [x] 1.3 用户设置与 `/admin/mcp` 提供查看、重置、复制配置

## 2. MCP 协议

- [x] 2.1 接入官方 SDK 无状态 `/api/mcp`
- [x] 2.2 实现按角色的领域工具与 cmd registry、describe、危险确认
- [x] 2.3 实现鉴权后的私有媒体 Resources

## 3. 用户能力

- [x] 3.1 account、creation、book、character 命令
- [x] 3.2 draft 查询、设置、页面、角色、修订、AI 任务与发布命令

## 4. 管理能力

- [x] 4.1 用户管理命令
- [x] 4.2 AI/提示词/R2 配置命令，敏感值不可回读
- [x] 4.3 style/layout/font/label 与审计命令

## 5. 验证

- [x] 5.1 密钥、角色隔离、命令校验和草稿操作单测
- [x] 5.2 `npx tsc --noEmit` 与 Vitest
