# Design

## Context

动机见 `proposal.md`。当前实现约束：

- 已发布绘本是 SQLite 中的不可变快照，页面含 `kind` / `page` / `text` / `imageUrl`，图片在本地媒体目录。
- 现有手动导出从本地媒体按白名单列举文件后打包，包含 `story.txt` 与 `characters.json`，没有 `book.json`。
- 后台配置由 `src/lib/admin/app-settings.ts` 统一存储：普通值明文、`secret: true` 的值用 AES-256-GCM 加密，保存后覆盖到 `process.env`。配置分组目前只有 `text`、`image`、`audio`。
- 管理员会话独立于用户会话；`/api/admin/*` 之外的请求即使带管理员会话也按游客处理。后台没有已发布绘本列表。
- 应用为单容器、Node.js runtime，没有队列或后台 worker。
- 阅读器仓库负责 R2 事件消费和 `index.json`，不在本仓库实现。

## Goals / Non-Goals

**Goals:**
- 管理员可在后台配置 R2；绘本所有者可在阅读页把自己的已发布绘本发布到 R2。
- 手动 ZIP 与 R2 阅读包都使用稳定、可测试的 `book.json` 页面契约。
- R2 上传失败不会错误地产生一个可被阅读器索引的包。
- R2 是可选发布通道，不改变阅读、发布、本地媒体与 PDF 导出。

**Non-Goals:**
- 不生成阅读器的 `index.json`，不实现 Cloudflare Worker、R2 事件或 Webhook。
- 不把 R2 作为运行时媒体存储，不迁移现有 `data/media`。
- 不修改发布快照模型，不做 R2 导出状态持久化、任务队列或自动发布。
- 不从本地发布目录删除既有 `story.txt`。

## Decisions

### 1. 从已发布快照构建 JSON，从实际可用媒体构建图片对象

`book.json` 从 `PublishedBook` 构建，不解析 `story.txt`。图片按媒体目录中实际存在的文件确认：

- 页面有图但文件不存在时，`image` 写 `null`，该页图片不上传，避免生成指向不存在文件的元数据。
- 封面缺失时 R2 发布返回错误，避免产生没有封面的阅读包。
- `characters` 不存在于 R2 阅读包；完整 ZIP 的 `characters.json` 从 `PublishedBook.characters` 构建。

完整 ZIP 的 `book.json` 包含 cover、inner、back 全部页；R2 阅读包的 `book.json` 只包含 inner 页。两者共用同一个页面序列化函数，只由调用方决定页集合。

### 2. R2 配置复用 `app_settings`，新增 `storage` 分组

新增以下键：

- `R2_ENDPOINT`
- `R2_BUCKET`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_DIRECTORY`

Access Key ID 与 Secret Access Key 都按 `secret: true` 保存。目录保存前做归一化与校验：去掉首尾斜杠，拒绝 `..`、反斜杠和空路径段，允许空值表示 bucket 根目录。读取 R2 配置时再归一化一次作为防御。

没有单独的 `R2_PREFIX`，也没有公开访问域名配置。Worker 的 `PUBLIC_BASE_URL` 与 `DIRECTORY` 由阅读器仓库维护；StoryBloom 只用 S3 API 上传。

配置读取放在独立的 R2 配置模块中，经由现有的环境变量 overlay 读取。未配置必需项时导出返回“未配置”错误，不把所有字段拼成空字符串。

### 3. R2 配置在后台，发布入口在绘本阅读页

- 后台只负责 R2 存储配置，继续使用现有设置保存通道，并复用其密钥加密与明文回显行为。
- 绘本阅读页在 ZIP/PDF 导出旁增加「发布到 R2」操作；新增 `/api/books/[id]/r2-export`，使用 `requireAuthenticatedUser`，并按 `user.id + bookId` 读取绘本，天然只允许所有者发布自己的书。
- 不新增跨用户的已发布绘本列表，也不让管理员会话调用用户侧发布接口；管理员会话仍只用于 `/admin/*` 配置。
- 未配置 R2 时由发布接口返回明确错误；页面保留原有 ZIP/PDF 本地导出。

此前考虑过把发布入口放在管理后台并新增跨用户列表，但发布动作属于绘本所有者，管理员只应配置存储连接；因此改为用户侧按所有权发布。

### 4. 使用 S3 兼容客户端顺序上传

新增 `@aws-sdk/client-s3` 直接依赖，使用 Node.js runtime 调用 R2 S3 endpoint；region 固定 `auto`。上传模块接收可注入的 S3 客户端，便于测试上传顺序与失败分支。

发布按固定顺序串行：

1. `cover.webp`
2. 各内页图片（`page-01.webp`…，按阅读顺序）
3. `book.json`

`book.json` 是提交标记。前面任一对象失败即中止后续上传；失败后已上传的对象留在 R2，这是可接受的孤儿对象，重试会覆盖同名 key。R2 没有多对象事务，因此不尝试回滚。

对象 key 为 `<directory>/pictures/<bookId>/<name>`；绘本统一放在 `pictures` 子目录，便于阅读器 Worker 只监听一个前缀。目录为空时为 `pictures/<bookId>/<name>`。key 不带 `userId`。重复发布会覆盖同名对象，与已发布绘本不可变的语义一致。

内页图片逐张上传，不再生成 `images.zip`：阅读器可以直接按 `pages[].image` 拉取单页图片，也避免整包下载。`book.json` 的 `format` 固定为 `"images"`。

### 5. 手动 ZIP 与 R2 共享构建器，但保留独立入口

现有 `/api/books/[id]/export` 继续由绘本所有者调用，返回完整 ZIP：`book.json`、`characters.json`、封面、全部内页和封底；白名单移除 `story.txt`。R2 发布不经过该 HTTP 接口，而是直接构建阅读包并上传，避免把文件先落盘再上传。

`story.txt` 仍可能在本地发布目录中被旧流程写出，本次不删除也不迁移；导出不读取它。

## Risks / Trade-offs

- **手动导出格式变化**：依赖 `story.txt` 的外部消费者会失效 → 与阅读器仓库的新格式一起发布，并在变更中明确这是完整导出的契约变化。
- **部分上传留下孤儿对象**：`cover.webp` 或某张内页图片成功而 `book.json` 失败 → 不产生持久失败状态，重试覆盖同名 key；阅读器只监听 `book.json`，不会索引半成品。
- **同步上传可能较慢**：书籍图片多时后台请求可能变长 → 目前以内页数量和 WebP 体积可控为前提；后续需要异步任务时再引入队列，不在本次引入。
- **目录与阅读器 Worker 配置不一致**：两边分别配置 → 在后台配置提示与文档中写明目录、事件前缀（`<directory>/pictures/`）和 `PUBLIC_BASE_URL` 必须匹配；StoryBloom 无法替 Worker 校验。本次改为 `pictures` 子目录后，阅读器仓库需同步调整 `DIRECTORY`、`BOOKS_INDEX_URL` 与 R2 事件前缀。
- **用户把自己绘本发布到公开 R2**：这是用户主动触发的发布动作 → 发布接口只允许绘本所有者调用，R2 连接仍由管理员配置；本地导出不受影响。
- **凭证在后台明文回显**：沿用现有后台约定 → 数据库加密保存、主密钥来自容器环境变量；仍只有已认证管理员能看到明文。

## Migration Plan

- 数据库无需结构迁移；R2 配置作为 `app_settings` 新键按需写入。
- 部署后未配置 R2 时，原阅读、发布、手动 ZIP/PDF 导出行为保持；只有在后台配置 R2 并由绘本所有者主动触发后才产生 R2 对象。
- 先配置 R2，再在阅读器仓库部署 Worker 与事件规则；StoryBloom 与 Worker 使用相同目录。回滚时撤销本次代码即可，已上传的 R2 对象不会自动删除，也不会影响 StoryBloom 本地数据。
