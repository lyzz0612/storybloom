# Proposal

## Why

StoryBloom 的绘本目前只能导出为本地 ZIP，供另一个阅读器项目 `picture_book_reader` 使用时缺少稳定的发布包契约：旧包用 `story.txt` 承载分页文本，封面与封底混在图片里，阅读器必须下载整个包才能取得书目信息。需要让管理员可以把已发布绘本发布到 R2，并提供固定格式的 `book.json`、独立封面与逐张内页图片，同时把手动导出的 ZIP 调整为完整的结构化导出。

## What Changes

- 管理后台新增 R2 存储配置：S3 endpoint、bucket、Access Key ID、Secret Access Key、目录；凭证加密保存，目录不写死。
- 绘本所有者可以在绘本阅读页把自己的已发布绘本导出到 R2，上传到 `picture-book/books/pictures/<bookId>/`：`cover.webp`、逐张内页图片（`page-01.webp` 等）和 `book.json`，顺序固定为封面、内页图片、`book.json`（提交标记）。
- R2 阅读包的 `book.json` 只描述内页并包含书级信息，`format` 固定为 `"images"`，`pages[].image` 引用同目录图片文件名；封面独立为 `cover.webp`；内页图片不再打包成 `images.zip`，封底不进入该包。
- **BREAKING** 手动下载的完整 ZIP 改为包含 `book.json`、`characters.json` 和全部图片（封面、内页、封底），不再包含 `story.txt`。
- StoryBloom 不生成阅读器索引、不消费 R2 事件、不发送 Webhook；阅读器侧的 Worker 和索引由另一仓库负责。
- 管理员只负责配置 R2；绘本所有者可在阅读页发布自己的绘本，普通用户继续保留原有的本地 ZIP/PDF 导出。

## Capabilities

### New Capabilities
- `book-export`: 定义 StoryBloom 绘本导出的完整 ZIP 与 R2 阅读包内容契约，以及向 R2 发布的顺序和失败语义。

### Modified Capabilities
- `admin-console`: 增加管理员可编辑的 R2 存储配置、凭证加密、目录归一化，以及管理员触发绘本 R2 导出的入口。
- `feature-scope`: 对外提供的功能范围增加管理员 R2 绘本导出。

## Impact

- 后台：`src/lib/admin/app-settings.ts` 的配置定义与分组、后台 R2 配置页面/API。
- 导出：`src/lib/books/book-export.ts` 与 `/api/books/[id]/export`；新增 `book.json` 构建器、R2 包构建器、所有者发布接口与 S3 上传模块；绘本阅读页增加「发布到 R2」操作。
- 依赖：增加 S3 兼容客户端依赖；不改变本地媒体存储与发布快照模型。
- 运行时：需要新增 S3 endpoint 的外网访问；未配置 R2 或 R2 不可达时，阅读、发布、原有 ZIP/PDF 导出仍应可用。
