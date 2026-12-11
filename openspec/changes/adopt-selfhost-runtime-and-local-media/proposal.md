# Proposal

## Why

当前部署目标是 Vercel + Supabase Storage + Upstash，多实例与托管平台限制带来的复杂度（签名 URL、asset principal、backend capability 判断）远大于业务本身需要。使用者已决定改为自建单容器部署，媒体文件直接落本地磁盘。本变更先把运行环境与媒体存储换掉，让后续数据层迁移有一个能独立验收的基座。

## What Changes

- 新增 Docker 单容器运行形态：Next.js `standalone` 输出、非 root 用户、`/api/health` 健康检查、原生模块（`better-sqlite3`、`sharp`）使用 `node:22-bookworm-slim` 基础镜像。
- 容器数据落在编排目录下的子目录（`./data/db`、`./data/media`），不使用 Docker named volume。
- 新增统一的媒体存储适配层，覆盖 `upload` / `download` / `remove` / `list` / `url` / `list prefix` 六个原语，替换 22 处 `supabase.storage.from(...)` 调用点；原有 7 个 bucket 映射为本地子目录。
- **BREAKING** 本地磁盘成为媒体持久层的正式形态：把 `temporary-story-asset-store` 中"本地文件后端一律 fail-closed"的判断翻转为就绪，并明确记录其前提是单实例部署。
- 媒体读取通过应用路由鉴权后流式返回，暂不引入 nginx 直出与公开读。
- 移除 Vercel 专属配置残留（`vercel.json` 已在上一变更移除，这里处理 `next.config.js` 中针对 `storybloom-gamma.vercel.app` 的重定向与 Vercel 相关的路径默认值）。

## Capabilities

### New Capabilities

- `self-host-runtime`: 单容器运行形态、数据目录布局、健康检查、单副本约束与持久化保证。
- `media-storage`: 媒体字节的本地存储契约，包括路径组织、鉴权读取、删除级联与路径穿越防护。

### Modified Capabilities

无。

## Impact

- 代码：新增存储适配层与 Docker 构建文件；修改 `temporary-story-asset-store.ts`、`temporary-story-asset-config.ts`、`illustration-generation-executor.ts`，以及全部 22 处存储调用点。
- 依赖：新增 `better-sqlite3`（本变更仅建立运行时与目录，实际使用在下一变更）。
- 配置：新增 `STORYBLOOM_DB_PATH`、`STORYBLOOM_MEDIA_DIR`；移除 `STORYBLOOM_TEMP_ASSET_BACKEND` 的 `supabase` 取值语义。
- 部署：从 Vercel 改为 Docker Compose；`maxDuration` 约束与 `after()` 的平台限制不再适用。
- 数据：迁移后不再向 Supabase Storage 读写；既有远端对象不自动搬迁（本部署无生产数据）。
