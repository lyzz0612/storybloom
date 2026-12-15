# Tasks

## 1. R2 配置与后台设置

- [x] 1.1 在 `package.json` 增加 `@aws-sdk/client-s3` 直接依赖并更新锁文件；验证 `pnpm install --frozen-lockfile` 或仓库现有安装命令可完成，`npx tsc --noEmit` 能解析新依赖
- [x] 1.2 在 `src/lib/admin/app-settings.ts` 增加 `storage` 分组及 `R2_ENDPOINT`、`R2_BUCKET`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`、`R2_DIRECTORY` 定义；验证设置页能读取这五项，Access Key ID 与 Secret Access Key 按 secret 保存
- [x] 1.3 为 `R2_DIRECTORY` 增加保存前归一化与校验（去首尾斜杠、拒绝 `..`、反斜杠和空路径段、允许空值），读取配置时再做一次防御性归一化；用单元测试覆盖空值、合法目录、带斜杠目录和非法目录
- [x] 1.4 新增 R2 配置读取模块，从现有环境变量 overlay 中读取并校验完整配置；未配置必需项时返回可区分的“未配置”错误；用单元测试覆盖完整配置、缺项和空目录
- [x] 1.5 在管理后台增加 R2 配置入口（新导航项/页面或现有后台区块），表单包含 endpoint、bucket、Access Key ID、Secret Access Key、目录，沿用现有凭证显示与保存方式；验证管理员可保存后重新读到值，非管理员无法访问配置接口

## 2. 导出产物格式

- [x] 2.1 新增 `book.json` 序列化逻辑，从 `PublishedBook` 生成书级字段与页面字段，并基于实际存在的本地媒体决定页面是否有图；验证图片缺失时 `image` 为 `null`，封面缺失时 R2 导出能识别为不完整
- [x] 2.2 实现 R2 阅读包构建器：内页版 `book.json`、独立 `cover.webp`、只含内页图片的 `images.zip`；用测试断言 `book.json` 不含 cover/back，`images.zip` 不含封面、封底和 JSON
- [x] 2.3 实现完整 ZIP 构建器：全量页的 `book.json`、`characters.json`、封面、内页和封底图片；用测试断言包含全部 JSON 与图片且不包含 `story.txt`
- [x] 2.4 更新 `/api/books/[id]/export` 使用完整 ZIP 构建器并保留原有所有者鉴权；验证导出 ZIP 内容正确、非所有者仍被拒绝

## 3. R2 上传与管理员发布

- [x] 3.1 为后台增加跨用户的已发布绘本查询，返回标题、所有者、页数量、发布时间等列表字段，以及按 bookId 读取已发布绘本的能力；用测试验证只返回已发布绘本且不改变原有用户侧查询
- [x] 3.2 新增 R2 上传模块，使用可注入的 S3 客户端，按 `cover.webp` → `images.zip` → `book.json` 顺序串行上传；前两个失败时不得上传 `book.json`，重复发布覆盖同名 key；用假客户端测试成功顺序、失败顺序和重复发布
- [x] 3.3 新增管理员 R2 API：已发布绘本列表与按 bookId 导出接口；接口全部经过 `requireAdmin`，发布时使用配置目录作为对象 key 前缀；测试管理员可调用、普通用户与未登录请求被拒绝
- [x] 3.4 在后台 R2 页面增加已发布绘本列表与“导出到 R2”操作，展示成功或失败结果；验证页面只对管理员可用，且未配置 R2 时给出提示并禁止触发上传
- [x] 3.5 确认 R2 发布只上传三个阅读包对象，不写 `index.json`、不发 Webhook、不消费 R2 事件；用上传模块测试和代码检查验证写入集合与路径

## 4. 集成与回归

- [x] 4.1 验证 R2 未配置和 R2 上传失败时，阅读、绘本发布、手动 ZIP 导出与 PDF 导出仍正常；补充覆盖未配置错误和失败隔离的测试
- [x] 4.2 验证管理员会话可执行 R2 导出但仍不能调用用户侧生成接口；补充或更新鉴权测试
- [x] 4.3 运行 `npx tsc --noEmit` 与仓库相关测试，确认现有手动导出、PDF 与 book 相关测试通过；不默认运行生产构建
