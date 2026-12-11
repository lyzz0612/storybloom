# 自托管部署（单个 Docker 容器）

StoryBloom 的自托管形态是**一个容器 + 一个数据目录**：SQLite 存业务数据，媒体文件落在同一目录下的 `media/`，没有 Redis、没有外部对象存储。

## 前置条件

| 项 | 要求 |
|---|---|
| Docker | 20.10+，带 compose v2 |
| 数据目录 | 一个可写目录（示例放在仓库外，如 `/opt/storybloom/data`） |
| 内存 | 建议 ≥ 1 GB（构建镜像时需要更多） |
| 网络出站 | 需要访问你配置的文本/图片 provider；Edge TTS 走 `wss://` |

容器以 **uid 1001** 运行，数据目录必须先交给它：

```bash
mkdir -p /opt/storybloom/data
sudo chown -R 1001:1001 /opt/storybloom/data
```

## 首次部署

### 1. 用现成镜像（推荐）

```yaml
services:
  storybloom:
    image: ghcr.io/lyzz0612/storybloom:latest
    restart: unless-stopped
    deploy:
      replicas: 1
    ports:
      - "3000:3000"
    environment:
      STORYBLOOM_DATA_DIR: /data
      STORYBLOOM_DB_PATH: /data/db/storybloom.sqlite
      STORYBLOOM_MEDIA_DIR: /data/media
      NEXT_PUBLIC_APP_URL: https://books.example.com   # 必改
    volumes:
      - /opt/storybloom/data:/data
```

### 2. 或本地构建

```bash
git clone https://github.com/lyzz0612/storybloom.git
cd storybloom
mkdir -p data && sudo chown -R 1001:1001 data
docker compose up -d --build
```

仓库自带的 `docker-compose.yaml` 使用 `./data:/data` 绑定挂载（不使用 named volume），便于直接查看与备份。

### 3. 必改项

| 变量 | 说明 |
|---|---|
| `NEXT_PUBLIC_APP_URL` | 正式域名，影响 canonical、sitemap 与登录回跳 |
| `./data` 属主 | 必须是 `1001:1001`，否则启动即报目录不可写 |

模型 provider 的密钥仍按 `.env.example` 配置（当前阶段通过环境变量注入；后续变更会迁到后台配置）。最小可用集合：`CPA_BASE_URL`、`CPA_API_KEY`、`STORY_TEXT_MODEL`，以及 `IMAGE_PROVIDER_ORDER` 里至少一个可用 provider 的 key。

## 单副本约束

SQLite 的 WAL 与媒体目录都假定**只有一个写者**。容器启动时会取 `data/db/instance.lock`：

```
[runtime] 另一个 StoryBloom 实例（pid 123，启动于 ...）正在使用同一数据目录 ...
本部署只支持单副本：请先停止已有实例，或为本实例配置独立的 STORYBLOOM_DATA_DIR。
```

- 不要 `deploy.replicas > 1`
- 不要在两个 compose 项目里挂同一个 `data` 目录
- 进程被强杀后残留的锁会在下次启动时接管，不需要手工删除

## 健康检查

```
GET /api/health
```

返回 200 表示三项都通过：

```json
{ "ok": true, "checks": {
    "dataDirectoryWritable": { "ok": true },
    "databaseOpenable": { "ok": true },
    "mediaDirectoryListable": { "ok": true } } }
```

返回 503 时 `checks` 会指出具体失败项。镜像自带 `HEALTHCHECK`，`docker ps` 的 STATUS 列可直接看。

## 备份

数据库与媒体必须**成对**备份，缺一个都不可用。

```bash
# 1) 一致性快照，无需停服务
docker compose exec storybloom sh -c \
  'sqlite3 /data/db/storybloom.sqlite "VACUUM INTO '\''/data/db/backup-$(date +%F).db'\''"'

# 2) 取走数据库与媒体
rsync -a /opt/storybloom/data/db/backup-*.db ./backup/
rsync -a /opt/storybloom/data/media/ ./backup/media/
```

不要直接 `cp` 正在写入的 SQLite 文件——WAL 未合并时副本可能损坏。

## 恢复

```bash
docker compose down
rsync -a ./backup/media/ /opt/storybloom/data/media/
cp ./backup/backup-2026-12-11.db /opt/storybloom/data/db/storybloom.sqlite
rm -f /opt/storybloom/data/db/storybloom.sqlite-wal /opt/storybloom/data/db/storybloom.sqlite-shm
docker compose up -d
```

## 升级

```bash
docker compose pull
docker compose up -d
```

镜像由 GitHub Actions 在打 tag 时发布：

| 触发 | 产出标签 |
|---|---|
| 打 tag（如 `0.2.0`） | `0.2.0`、`0.2`、`latest`、`sha-<短哈希>` |
| 默认分支 push | `latest`、`sha-<短哈希>` |

流水线先跑 `tsc --noEmit` 与 `pnpm build`，失败不推镜像。

## 常见故障

| 现象 | 原因与处置 |
|---|---|
| `/api/health` 报 `data directory is not writable` | `data` 属主不是 1001，或 SELinux 未放行；`chown -R 1001:1001 data` |
| 启动即退出并打印“另一个实例正在使用同一数据目录” | 单副本约束；停掉旧容器，或改 `STORYBLOOM_DATA_DIR` |
| 启动报原生模块加载失败 | 镜像被换成 alpine 基础时会出现；请用仓库 Dockerfile（bookworm-slim） |
| 图片 404 但数据库有记录 | `data/media` 与数据库不是同一次备份恢复的；两者必须成对 |
| 页面能开但生成 500 | 检查 provider 环境变量；容器日志：`docker compose logs -f storybloom` |

## 与旧部署说明的关系

仓库里 `Production Readiness v1` 一节描述的是旧的 Vercel + Supabase + Upstash 多实例部署（含 `vercel.json`、worker/reclaim）。那条路径已移除，相关内容仅作历史参考；自托管的就绪判断以本文与 `/api/health` 为准。