# Design

## Context

- 现有媒体读写分散在 22 处 `supabase.storage.from(...)`，涉及 7 个 bucket：`story-archive`、`story-archive` 之外还有 `story-generation-assets`、`family-photos`、`family-voice-samples`、`story-audio`、`story-shares`、`custom-books`（后两个已在上一变更删除）。
- `temporary-story-asset-store.ts` 在本地文件后端下硬编码 `configurationReady: false`，并因此让插图接口返回 503；这个 fail-closed 是为多实例平台准备的。
- 本地路径默认值已存在：`STORYBLOOM_TEMP_ASSET_DIR`，未配置时在 Vercel 上退化为 `os.tmpdir()`，否则是 `<cwd>/.storybloom-cache`。
- `next.config.js` 里有 `serverExternalPackages: ["puppeteer", "ws"]`，说明项目已接受原生/二进制依赖。

## Goals / Non-Goals

**Goals:**

- 单容器可跑，数据落在 `./data` 下的固定子目录。
- 用一个适配层吸收全部媒体访问，使后续功能迁移只改 import。
- 让"本地磁盘是正式持久层"这件事在代码里显式成立，而不是靠注释。

**Non-Goals:**

- 不做对象存储后端（S3/WebDAV）的备份路径。
- 不做 nginx 直出、`auth_request` 或 CDN 缓存。
- 不做多副本或水平扩容支持。

## Decisions

### D0 不用 `output: "standalone"`，容器内以 `next start` 启动

实测：pnpm 默认的 isolated 链接布局下，Next 的 standalone 产物把 `node_modules` 里的符号链接原样拷进 `.next/standalone/node_modules`，指向镜像里不存在的 pnpm store 路径；本地启动直接 `EPERM stat .../styled-jsx`。改用 `node-linker=hoisted` 需要整体更换仓库的安装布局，影响面过大。

因此容器里保留完整生产依赖，用 `docker/boot.cjs` 先取数据目录锁、再 `spawn(next start)`。代价是镜像比 standalone 大，换来的是与 pnpm 解耦的可复现启动。

### D1 基础镜像用 `node:22-bookworm-slim`，不用 alpine

`better-sqlite3` 与 `sharp` 都是原生模块，musl 下要么重新编译、要么运行期出现难以复现的崩溃。镜像大 100 MB 换确定性，值得。

### D2 存储适配层只做六个原语

`upload`、`download`、`remove`、`list prefix`、`list page`、`resolve url`。路径规则固定为 `<mediaDir>/<bucket>/<path>`，其中 `path` 沿用现有 `{userId}/{storyId}/page-01.webp` 形状，迁移时不需重写既有清单。

替代方案：直接在各调用点写 `fs.promises`。否决理由是 22 处会各自处理路径归一化与穿越防护，必然写出不一致。

### D3 临时资产后端翻转为 ready，并把前提写进代码

`getTemporaryStoryAssetCapabilities()` 中本地分支改为 `configurationReady: true`、`shared: true`（语义从"是否跨实例共享"改为"是否可作为持久层"），并在注释中明确：该判定成立的前提是单实例部署。同时保留"多实例"分支不变，避免以后误用。

这是本变更唯一修改安全默认值的地方，需要在代码注释与任务里都留下理由。

### D4 媒体读取先走应用路由

`/api/story-assets/<id>` 与新增的媒体路由在 Node 运行时校验会话与归属后流式返回。一本书 9 张图，自用规模下 Node 开销可忽略；省掉 nginx 配置与两套访问路径。

后续若要优化，再引入 `public/` 直出或 `auth_request`，不影响当前契约。

### D5 单副本用数据目录锁表达

启动时在 `data/db` 下创建并持有锁文件（含 PID 与启动时间），失败则退出并打印约束说明。这比"写在 README 里"更可靠，也避免 WAL 被两个进程同时打开。

### D6 健康检查同时反映存储与数据库就绪

`/api/health` 检查：数据目录可写、数据库可打开、媒体目录可列举。任一项失败返回非 200，并输出失败的项名（不输出路径以外的敏感信息）。

### D7 镜像发布用 GitHub Actions 推 ghcr，标签规则沿用既有仓库

依赖一律在镜像构建阶段由 `pnpm install` 装进镜像层，仓库本身不带 `node_modules`（`.gitignore` 与 `.dockerignore` 都排除）。运行时不安装任何依赖：容器启动只做取锁与 `next start`。

发布沿用本机既有习惯（deploy-center 的 `docker-publish.yml`）：打 tag 触发，产出 `<版本>`、`<主>.<次>`、`latest`（仅默认分支）与 `sha-<短哈希>`；认证用 `GITHUB_TOKEN`，不额外配密钥。流水线先跑类型检查与生产构建，失败不推镜像。

### D8 部署说明单独成文

`docs/self-host-deploy.md` 承载首次部署、数据目录属主、备份/恢复/升级与常见故障；README 只留入口与最小步骤，避免两处描述漂移。

## Risks / Trade-offs

- **路径穿越**：媒体引用来自数据库与 URL，必须做 `path.resolve` 后的前缀校验，且拒绝绝对路径与 `..`。
- **大文件与内存**：`download` 接口若把整个文件读进内存，在并发下会抬高峰值。处置：用流式返回，并为单文件设置上限。
- **备份一致性**：直接 `cp` 正在写入的 SQLite 会得到损坏副本。处置：文档与任务里固定使用 `VACUUM INTO`，并说明媒体目录与数据库必须一起备份。
- **挂载网络目录的诱因**：使用者曾考虑把 WebDAV 目录映射进容器。当前实现按本地磁盘设计，若以后改为网络挂载，需要重新评估写入延迟与最终一致性——这一点写进风险，不写进目标。