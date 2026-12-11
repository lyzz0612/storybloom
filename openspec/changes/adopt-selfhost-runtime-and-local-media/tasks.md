# Tasks

## 1. Container runtime

- [x] 1.1 在 `next.config.js` 把 `better-sqlite3` 加入 `serverExternalPackages`（实测 pnpm 符号链接与 `output: "standalone"` 不兼容，改用 `next start`，见 design D0）
- [x] 1.2 编写 `Dockerfile`：`node:22-bookworm-slim` 多阶段构建，运行期以非 root 用户启动
- [x] 1.3 编写 `docker-compose.yaml`：单副本、`./data:/data` 绑定挂载、`STORYBLOOM_DB_PATH` 与 `STORYBLOOM_MEDIA_DIR` 指向 `/data` 子目录
- [x] 1.4 启动时创建并持有数据目录锁文件，冲突时打印单副本约束并以非 0 退出
- [x] 1.5 新增 `GET /api/health`：检查数据目录可写、数据库可打开、媒体目录可列举
- [x] 1.6 移除 `next.config.js` 中针对 `storybloom-gamma.vercel.app` 的重定向

## 2. Media storage adapter

- [x] 2.1 新增媒体适配层，实现 `upload` / `download` / `remove` / `list prefix` / `resolve url`
- [x] 2.2 路径规则固定为 `<mediaDir>/<bucket>/<path>`，写入前做前缀校验与 `..` 拒绝
- [x] 2.3 替换 `narration-audio-server.ts` 的音频缓存读、写与取址
- [x] 2.4 替换 `mimo-family-voice-server.ts` 与 `image-generator.ts` 的样本/参考图读取
- [x] 2.5 替换 `api/family/characters/[id]/{generate,voice}` 的存储调用
- [ ] 2.6 替换 `account-deletion.ts`、`account-data.ts`、`account-export.ts`、`cloud-growth-archive.ts` 的存储清点、导出与删除（这些路径在变更 ③ 里被整体重写，随 ③ 完成）
- [ ] 2.7 服务端检索确认无 `supabase.storage.from(` 残留；浏览器端模块（`cloud-story-repository`、`family-character-repository`、`family-character-voice-repository`、`cloud-growth-repository`、`growth-storage-capacity`）随变更 ③ 删除同步层时一并处理

## 3. Temporary assets on single instance

- [x] 3.1 修改 `getTemporaryStoryAssetCapabilities()`：本地文件后端返回就绪，并在注释写明"前提是单实例部署"
- [x] 3.2 修改 `getIllustrationAssetMode()`，使单实例下插图接口不再返回 503
- [x] 3.3 `STORYBLOOM_TEMP_ASSET_DIR` 指向 `./data/media/story-generation-assets`
- [x] 3.4 保留多实例分支不变，避免以后误用

## 4. Media read route

- [x] 4.1 新增媒体读取路由：校验会话与资源归属后流式返回，设置合适的内容类型与缓存头
- [x] 4.2 单文件大小上限与不存在时的 404 语义统一
- [x] 4.3 确认媒体目录不被任何静态目录暴露

## 5. Image publishing pipeline

- [x] 5.1 新增 `.github/workflows/docker-publish.yml`：在 tag 与默认分支 push 时构建并推送 `ghcr.io/lyzz0612/storybloom`
- [x] 5.2 标签规则与既有仓库一致：`<版本>` / `<主>.<次>` / `latest`（仅默认分支）/ `sha-<短哈希>`
- [x] 5.3 流水线内先跑 `npx tsc --noEmit` 与 `pnpm build`，构建失败不推镜像
- [x] 5.4 使用 `GITHUB_TOKEN` 登录 ghcr，不引入额外密钥；镜像名与仓库绑定避免 fork 误推

## 6. Deployment documentation

- [x] 6.1 新增 `docs/self-host-deploy.md`：前置条件、首次部署、数据目录权限、单副本约束
- [x] 6.2 文档给出完整 compose 片段与必改项（`NEXT_PUBLIC_APP_URL`、`./data` 属主 1001）
- [x] 6.3 文档写明备份（`VACUUM INTO` + 媒体目录成对）、恢复与升级步骤
- [x] 6.4 文档列出健康检查、常见故障（锁冲突、目录不可写、原生模块）与日志位置
- [x] 6.5 README 的快速启动与部署入口改为 Docker，并注明旧的 Vercel/Cloudflare 说明已不适用

## 7. Verify

- [ ] 7.1 `docker compose up` 后 `GET /api/health` 返回 200
- [ ] 7.2 生成一本绘本，确认 `./data/media/` 下出现页面图片
- [ ] 7.3 `docker compose restart` 后该绘本图片仍可读
- [ ] 7.4 删除该绘本，确认对应目录被清空
- [ ] 7.5 构造包含 `../` 的媒体引用，确认被拒绝
- [ ] 7.6 启动第二个实例，确认被单副本约束拒绝
- [ ] 7.7 打 tag 后确认 Actions 产出镜像并可 `docker pull`