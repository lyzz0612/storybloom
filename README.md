# StoryBloom — 家庭绘本创作室

> **让每个家庭都有一本会说话的专属故事书。**

StoryBloom 是一个可自托管的家庭绘本应用。电脑和手机都使用「创作 / 灵感 / 我的」三个根标签；电脑用常驻侧栏，手机用固定底栏。

- **家庭创作**：可以先记录灵感，也可以直接写故事、继续制作草稿或从一本成品复制新草稿。发布后支持翻页、朗读、续读和导出。
- **内置示例**：首页提供 3 本完整双语示例绘本和中文朗读，不用登录就能翻开看效果。
- **礼物绘本**：3 本可直接阅读的精品礼物绘本（毕业纪念、六一、生日）。

> 个人创作需要登录并联网。内容归属当前账号，服务端 SQLite 是唯一业务数据源；请同时备份数据库和本地媒体，不要把浏览器缓存当作备份。

<p align="center">
  <a href="docs/assets/readme/story-video-demo.mp4">
    <img src="docs/assets/readme/story-video-preview.gif" alt="StoryBloom 绘本视频动态预览" width="320" />
  </a>
  <br />
  <a href="docs/assets/readme/story-video-demo.mp4">观看完整 MP4</a>
</p>

## 文档导航

- [开始创作](#开始创作) · [内容模型](docs/content-model.md) · [内置示例与礼物绘本](#内置示例与礼物绘本)
- [使用入口与实现边界](#使用入口与实现边界) · [模型调用说明](#模型调用说明) · [快速启动](#快速启动)
- [项目结构](#项目结构) · [核心生成流程](#核心生成流程)
- [贡献指南](CONTRIBUTING.md) · [安全报告](SECURITY.md) · [路线图](ROADMAP.md)
- [自托管部署](docs/self-host-deploy.md) · [手机 Web App](docs/webapp.md)

## 开始创作

创作中心 `/create` 只提供两个创建动作，另有「进行中的工作」方便继续编辑或恢复生成任务。

| 入口 | 选择 |
|---|---|
| 创建故事 | 选择一条灵感作为本次生成的参考，或直接写作、粘贴正文 |
| 创建草稿 | 选择故事生成分镜，或继续已有草稿，或从已发布绘本复制新草稿 |

如果只是想记下孩子今天的小事，直接在「灵感」页记录即可。故事保存后不保留灵感关联。分镜确认后自动创建草稿，草稿里可以反复调整页面、画风与角色，单页插画失败可单独重试。发布生成私有快照，再改草稿不会影响已发布的绘本。画风、版式主题与封面标签的预设由管理员在后台「样式」中维护。详细规则见 [内容模型](docs/content-model.md)。

## 内置示例与礼物绘本

不配置任何模型也能先看完整成品。示例与礼物都是静态资源，不需要数据库。

**首页示例（3 本）**

《小云朵勇敢飞》《月亮灯晚安》《花园里的小邮差》：每本 8 页完整中英双语，带静态中文朗读音频，以及 `gpt-image-2` / `nano-banana` 两套插图变体，用于对比插画风格。

- 正文与元数据：`src/lib/sample-books.ts`
- 插图：`public/sample-books/<model>/<bookId>/<page>.webp`
- 朗读：`public/sample-books/audio/<bookId>/zh.mp3`

**礼物绘本（3 本）**

《把夏天装进口袋》（毕业纪念）、《今天，快乐最大》（六一）、《你是今天的小星星》（生日）：可在 `/gifts` 打开，支持翻页阅读与礼品文案。

- 页面：`src/app/(bare)/gifts/*`
- 素材：`public/gift-books/<slug>/`

两者都不依赖模型服务，游客无需登录即可阅读。

## 使用入口与实现边界

以下描述仓库当前实现，不代表所有能力均已部署或完成真机验收。路径可在本地启动后访问。

| 入口 | 用途与边界 |
|------|------------|
| `/`、`/en` | 中文与英文首页，提供示例阅读、礼物绘本和进入创作中心的入口 |
| `/gifts` | 3 本礼物绘本展示与阅读入口 |
| `/gifts/summer-pocket`、`/gifts/joy-day`、`/gifts/birthday-star` | 礼物绘本阅读页 |
| `/create`、`/create/select/[kind]` | 创作中心（含「管理灵感」入口）、来源选择；可选灵感、故事、草稿或绘本 |
| `/create/story/new`、`/create/story/[id]` | 新建、编辑故事和生成分镜 |
| `/inspirations`、`/inspirations/new`、`/inspirations/[id]` | 灵感时间轴、新建和详情，从创作台「管理灵感」进入；桌面可在列表旁打开抽屉 |
| `/me` | 个人中心：五个平级内容入口，另有设置 |
| `/me/inspirations`、`/me/stories`、`/me/drafts`、`/me/books`、`/me/characters` | 我的灵感、我的故事、我的草稿、我的绘本、我的角色 |
| `/drafts/[id]` | 分镜、页面、角色、预览，支持修订恢复与发布 |
| `/books/[id]` | 阅读发布快照、朗读、续读、导出与复制编辑 |
| `/me/settings` | 账号、密码、数据统计、导出、删除和退出登录 |
| `/login` | 用户名 + 密码登录；账号由管理员在 `/admin` 创建，没有自助注册 |
| `/admin` | 管理后台：建号、重置密码、停用、删除用户，模型接口与密钥配置，画风/版式预设与封面标签管理 |
| `/install` | 手机添加到主屏幕指引；Service Worker 仅生产模式注册，完整离线阅读尚未实现，见 [Web App 说明](docs/webapp.md) |

两端导航常驻「创作 / 绘本 / 我的」。`/me/books` 是「绘本」主标签，因此已发布绘本列表与续读也在这里，同时仍是「我的」的五个内容入口之一。

## 开源说明

StoryBloom 以 MIT 许可证开放应用代码。仓库只保留公开的 AI 生成样例，不应提交真实儿童照片、家庭声音录音、客户绘本、私聊二维码或生产密钥。部署者需要使用自己的域名、API 端点和图片服务凭据。

线上演示站的免费额度是当前托管服务策略，不代表第三方模型、存储、邮件或带宽永久免费；自托管者需要自行承担所启用服务的费用。

本项目依赖 Remotion；其许可不包含在 StoryBloom 的 MIT 许可证中。启用视频功能前，请阅读 [Remotion License](https://www.remotion.dev/docs/license) 并确认当前用途符合条款；不需要视频时可设置 `NEXT_PUBLIC_STORY_VIDEO_ENABLED=0`。

安全问题请按 [SECURITY.md](SECURITY.md) 私下报告，参与开发请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。公开仓库不应包含真实儿童照片、家庭声音录音、客户绘本、联系人二维码、生产密钥或本地生成缓存。

## 模型调用说明

当前代码主要有三类生成模型调用：

- 文本模型：`src/lib/story-generator.ts`。通过部署者配置的 OpenAI 兼容端点调用文本模型；默认读取 `CPA_BASE_URL`、`CPA_API_KEY` 和 `STORY_TEXT_MODEL`。将 `STORY_TEXT_PROVIDER` 设为 `agnes` 时，故事文本和角色识别两个文本调用方统一改用 Agnes 官方端点 `https://apihub.agnes-ai.com/v1`；设为 `bailian` 时改用 Token Plan 百炼兼容端点 `https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`，密钥优先取 `BAILIAN_TOKEN_KEY`，也兼容已有的 `DASHSCOPE_TOKEN_KEY`，可用 `BAILIAN_TEXT_BASE_URL` 覆盖，默认模型为 `qwen3.6-flash`。Agnes 密钥取 `AGNES_API_KEY` 的第一把，模型仍由 `STORY_TEXT_MODEL`（或各调用方的专用变量如 `CHARACTER_VISION_MODEL`）指定，未设置时默认 `agnes-2.5-flash`。未配置或服务不可用时使用与用户主题一致的本地兜底故事。
- 图片模型：`src/lib/image-generator.ts`。普通角色按 `IMAGE_PROVIDER_ORDER` 使用 AGNES、OpenAI 官方（`openai`）、Orbitix 中转（`orbitix`）、DashScope、Hugging Face，或配置为 GPT Image 时使用 CPA；Pollinations 和 Cloudflare 已退出提供商分配与回退。上传参考图、家庭角色卡通形象、故事统一设定稿及包含照片角色的正文页面均使用 `IMAGE_TO_IMAGE_PROVIDER_ORDER`。设定稿按配置顺序尝试可用提供商；正文页面按权重分配，失败时仅在配置的参考图提供商之间回退，不再固定走 CPA。CPA 的 Gemini 图片模型继续使用 `chat/completions`；`gpt-image-*` 带参考图时自动使用支持多图的 `images/edits`，无参考图时使用 `images/generations`。可通过 `CPA_IMAGE_SIZE` 设置 GPT Image 输出尺寸，默认 `1024x1024`。参考图提供商可选择 `agnes`、`cpa`、`openai`、`orbitix`。`AGNES_API_KEY` 可配置多个逗号分隔的 key：绘本页面按页号稳定轮转到各 key（第 1 页用第 1 把、第 2 页用第 2 把），且每把 key 独立限流，从而并行提速并让同一页重试保持同一条生成路径。图片请求按 provider 做限流等待，未配置且允许 demo 时使用本地 SVG 演示图。
- 音频：示例绘本直接使用静态 MP3；阅读器按页朗读和带旁白视频按需调用 `/api/audio`。配置 `BAILIAN_TOKEN_KEY` 时优先使用 Token Plan 百炼 TTS，失败后直接回退 Edge；未配置 Token Plan 时保留 Gemini 2.5 → Gemini 3.1 → Edge 路由。家庭真人声音默认关闭。

`openai` 与 `orbitix` 使用独立配置，不共用 CPA 密钥；未配置密钥时自动跳过：

| 提供商 | API Key | Base URL（可用同前缀的 `BASE_URL` 覆盖） |
|--------|---------|-------------------------------------|
| OpenAI 官方（`openai`） | `OPENAI_API_KEY` | `https://api.openai.com/v1` |
| Orbitix 中转（`orbitix`） | `ORBITIX_API_KEY` | `https://new.orbitix.site/v1` |

两者默认 `*_IMAGE_MODEL=gpt-image-2.5-flare`、`*_IMAGE_SIZE=1024x1024`，支持独立的 `*_IMAGE_REQUEST_DELAY_MS`、`*_IMAGE_RETRY_DELAY_MS`、`*_IMAGE_MAX_ATTEMPTS`、`*_IMAGE_TIMEOUT_MS`。无参考图时使用 `images/generations`，带参考图时使用 `images/edits`（官方使用 JSON `images`，中转使用多图表单 `image[]`）。完整示例见 [`.env.example`](.env.example)。上游冷却要求超过 30 秒时会结束当前提供商尝试并按配置回退。

## 技术栈

| 层级 | 技术 |
|------|------|
| 框架 | Next.js 15 App Router + TypeScript |
| 故事生成 | 部署者配置的 OpenAI 兼容端点，未配置或失败时使用本地 fallback |
| 插图生成 | AGNES、OpenAI、Orbitix、DashScope、Hugging Face、CPA；照片角色及设定稿按 `IMAGE_TO_IMAGE_PROVIDER_ORDER` 配置 |
| 网页朗读 | 示例绘本使用静态 MP3；已发布绘本按页请求 `/api/audio` |
| 视频旁白音频 | Token Plan 百炼 TTS（失败直达 Edge）；未配置时 Gemini 2.5 → Gemini 3.1 → Edge；家庭真人声音默认关闭，启用后使用小米 MiMo |
| 导出 | 绘本 ZIP、PDF、账号数据 ZIP |
| 存储 | SQLite + 服务端本地媒体目录 |
| 绘本视频 | Remotion Web Renderer + WebCodecs，浏览器本地输出 MP4 |
| 限流 | 进程内窗口（单副本） |

## 项目结构

```text
storybloom/
├── src/
│   ├── app/
│   │   ├── (bare)/                          # 公共首页、礼物、登录、安装、隐私说明
│   │   ├── (app)/                           # 登录后的工作区，路由组名不进入 URL
│   │   │   ├── create/                      # 创作中心、来源选择、故事工作区
│   │   │   ├── inspirations/                # 灵感时间轴与详情
│   │   │   ├── me/                          # 五个个人内容列表和设置
│   │   │   ├── drafts/[id]/                 # 草稿制作
│   │   │   └── books/[id]/                  # 阅读器
│   │   ├── admin/                           # 独立的管理后台
│   │   └── api/                             # 账号、内容、生成、阅读与媒体接口
│   ├── shell/                               # 根导航与桌面、手机外壳
│   ├── ui/                                  # 设计令牌和通用控件
│   ├── features/                            # 创作、灵感、个人列表、草稿与阅读器
│   ├── components/                          # 首页、登录、角色、礼物、视频等组件
│   ├── lib/
│   │   ├── db/                              # SQLite 初始化、表结构与键值存储
│   │   ├── media/                           # 私有媒体读写
│   │   ├── inspirations/                    # 灵感记录与照片
│   │   ├── stories/                         # 故事正文
│   │   ├── drafts/                          # 分镜、修订、页面和角色
│   │   ├── books/                           # 发布快照与导出
│   │   ├── story-generator.ts               # 年龄规则、8 页结构与 Character Bible
│   │   ├── image-generator.ts               # 多 Provider 插图与参考图生成
│   │   ├── story-visual-bible.ts            # 视觉圣经（画风锁定取自画风预设）
│   │   ├── sample-books.ts                  # 3 本示例绘本（正文、插图、音频）
│   │   ├── storage.ts                       # 故事缓存、临时参考图与生成配额
│   │   ├── narration-audio-server.ts        # 百炼/Gemini/Edge TTS 路由与私有音频缓存
│   │   └── render-story-video.tsx           # 浏览器视频渲染与编码回退
│   └── types/index.ts
├── docs/                                     # 部署、Web App 与内容说明
├── public/characters/                        # 6 张角色画风锚点
├── public/sample-books/                      # 3 本示例：插图、音频、占位图
├── public/gift-books/                        # 3 本礼物绘本素材
├── scripts/                                  # 开发工具与示例音频脚本
├── tests/
├── ROADMAP.md
├── .env.example
└── package.json
```

## 快速启动

建议使用 Node.js 24 和 pnpm，在仓库根目录执行（依赖锁文件为 `pnpm-lock.yaml`）：

```bash
pnpm install
cp .env.example .env.local
# 先填写管理员口令、Cookie 签名密钥及模型密钥加密主密钥
pnpm dev
```

访问 `http://localhost:3000`。

示例与礼物绘本无需模型凭据。首次创作前先访问 `/admin` 新建账号，在 `/login` 登录。不配置文本模型时可用 `STORY_TEXT_PROVIDER=mock` 验证故事流程；真实生成与朗读需要相应服务。开发环境配置见 [.env.example](.env.example)，凭据写入本机 `.env.local`，不要提交。

### 常用开发命令

| 命令 | 用途 |
|------|------|
| `pnpm dev` | 启动本地开发服务 |
| `npx tsc --noEmit` | TypeScript 检查 |
| `pnpm test` | 运行 Vitest 测试；可附加测试文件路径缩小范围 |
| `pnpm build` / `pnpm start` | 生产构建 / 启动已构建产物；不执行部署 |
| `docker compose up -d --build` | 构建并启动自托管容器 |

### 生产部署

自托管形态是**一个 Docker 容器 + 一个数据目录**（SQLite + 本地媒体），不使用 Redis 或外部对象存储。先按 [自托管部署说明](docs/self-host-deploy.md) 在 Compose 同目录的 `.env` 设置 `ADMIN_PASSWORD`、`ADMIN_COOKIE_SECRET`、`STORYBLOOM_MASTER_KEY` 和正式域名 `NEXT_PUBLIC_APP_URL`，单独备份加密主密钥，再执行：

```bash
mkdir -p data && sudo chown -R 1001:1001 data
docker compose up -d --build
curl -fsS localhost:3000/api/health
```

镜像由 GitHub Actions 在打 tag 时发布到 `ghcr.io/lyzz0612/storybloom`（标签：版本、主.次、latest、sha-短哈希）。本部署只支持单副本；容器启动会取数据目录锁，第二个实例会拒绝启动。

日常修改优先运行类型检查和相关测试。默认开发与生产构建共用 `.next`，不要同时运行，以免出现旧 chunk 错误。提交 PR 前的要求见 [贡献指南](CONTRIBUTING.md)。

## 绘本朗读音频

示例绘本使用静态中文 MP3，不请求 TTS。已发布绘本在用户开启朗读后按页请求 `/api/audio`，翻页后切换朗读内容，关闭朗读仍可手动翻页。

带旁白视频需要可解码的真实音频文件，因此仍会逐页调用 `/api/audio`；选择“无旁白”不会调用 TTS。接口要求登录，只允许已配置的模型与音色，并按客户端 IP 限制请求频率。

配置 `BAILIAN_TOKEN_KEY` 时，视频旁白首先使用 Token Plan 的 `qwen-audio-3.0-tts-plus`：中文默认音色 `longanlingxin`，英文默认音色 `longanlufeng`，输出为 24 kHz MP3。未配置、空字符串或设置 `TOKEN_PLAN_TTS_ENABLED=0` 时会完全跳过；普通 Token Plan 请求失败时直接回退 Edge。可通过 `TOKEN_PLAN_TTS_VOICE_ZH`、`TOKEN_PLAN_TTS_VOICE_EN` 和 `TOKEN_PLAN_TTS_TIMEOUT_MS` 调整行为。服务端只接受可信的北京 OSS 音频地址，下载并验证 MP3 后再写入私有缓存，不会向前端暴露临时签名 URL。

家庭声音开关为 `NEXT_PUBLIC_FAMILY_VOICE_CLONING_ENABLED=1` 时，视频逐页提交家庭角色 ID、授权版本与本页文字。服务器验证角色归属和当前绑定，从服务器私有目录读取已授权的录音，核对指纹后交给 `mimo-v2.5-tts-voiceclone`。旁白以 24 kHz MP3 返回并跳过长期缓存。录音撤回、版本变化或 MiMo 失败会中止这次导出。

配置 `GEMINI_API_KEY` 时，后续回退默认先使用价格更低的 `gemini-2.5-flash-preview-tts`，失败后尝试 `gemini-3.1-flash-tts-preview`：中文默认音色 `Leda`，英文默认音色 `Aoede`，Google 返回的 24 kHz、16-bit 单声道 PCM 会在服务端封装为 WAV。`GEMINI_API_KEY` 支持用英文逗号配置多个 key，例如 `key-1,key-2,key-3`；系统会去掉空格和重复项，并在每个 Gemini 模型内从左到右依次尝试全部 key。两个 Gemini 模型的全部 key 均失败时，系统自动回退到 `edge-tts`（中文 `zh-CN-XiaoxiaoNeural`、英文 `en-US-AnaNeural`、24 kHz MP3）。

生成的旁白缓存在 `data/media/story-audio/`，按文本哈希复用；缓存写入失败时接口回退为内联音频，不阻断视频旁白生成。

首页 3 本示例绘本使用一次生成、长期复用的静态中文 MP3：

```bash
npm run audio:generate-featured
# 需要重新生成时：
npm run audio:generate-featured -- --force
```

该命令会使用 Edge TTS 生成 3 本示例绘本的中文 MP3，并写入 `public/sample-books/audio`。可以先加 `--dry-run` 检查将要处理的书目，不写文件也不请求音频服务。

## 家庭角色库

已登录用户可在 `/me/characters` 建立可复用的家庭角色。参考照片保存在服务器的 `data/media/family-photos/<用户>/<角色>/`，只对本人可读；可选择将照片转换为统一绘本形象（每个角色最多 5 次）。上传前必须明确勾选本人或监护人授权，浏览器会缩放、转成 WebP 并移除 EXIF。

声音复刻默认关闭。开启后可录制 10–60 秒的单声道 16 位 WAV，确认小米 MiMo 授权后录音存到 `data/media/family-voice-samples/`，服务端校验容器、采样率、时长并保存样本指纹。制作视频时可使用已授权的家庭声音。删除声音或角色会同时删除录音文件。

```bash
NEXT_PUBLIC_FAMILY_VOICE_CLONING_ENABLED=1
MIMO_API_KEY=...        # 也可在 /admin 的「模型配置」里填写
FAMILY_VOICE_ENROLLMENT_RATE_LIMIT_PER_HOUR=12
```

## 核心生成流程

| 操作 | 接口与保存时机 |
|---|---|
| 记录灵感 | `/api/inspirations` 独立保存生活记录和现场照片 |
| 写故事 | 可选用 `/api/generate` 请求文本任务；自己写的或生成的正文均通过 `/api/story-texts` 保存 |
| 生成分镜 | `/api/story-texts/[id]/board` 对故事分页，确认前不创建草稿；确认后用 `/api/drafts` 创建或取回该故事已有的草稿 |
| 调整草稿 | `/api/draft-illustration` 逐页生成插图：`POST` 只返回任务号，生成在后台完成并直接写回页面，`GET ?taskId=` 查询进度，离开页面不会中断；`/api/drafts/[id]` 保存页面与修订；`/api/drafts/from-book` 从成品创建新草稿 |
| 发布与阅读 | `/api/drafts/[id]/publish` 写入快照；`/api/books` 只列已发布成品，`/api/reading-progress` 记录阅读位置 |

## 绘本视频

绘本视频功能按配置显示在已发布绘本的阅读器内，展开后才加载制作面板。

- 默认输出 720 × 1280、24 FPS 的 H.264 MP4；浏览器不支持 MP4 编码时会尝试 WebM。
- 带旁白模式逐页调用 `/api/audio`，无旁白模式不会调用 TTS。
- 推荐使用最新版 Chrome。是否可输出 MP4 取决于浏览器、系统和实际可用编码器；渲染器会按 H.264 硬件、H.264 软件、VP8/WebM 的顺序回退。
- 可用 `NEXT_PUBLIC_STORY_VIDEO_ENABLED=0` 随时关闭入口，不影响其他功能。
- Remotion 有独立许可条款和使用要求；正式启用前请核对官方文档，并按适用范围配置 `NEXT_PUBLIC_REMOTION_LICENSE_KEY`。

当前 Remotion 及全部 `@remotion/*` 依赖使用完全一致的固定版本。升级时应整组升级，并重新验证目标浏览器的实际编码能力。

## 下一阶段

- **近期**：家庭打印版排版、亲子共读小问题、结构化 Character Bible 和独立安全检查。
- **继续完善**：跨设备体验与手机 Web App 真机验收。
- **长期**：让熟悉的角色、地点和故事线跨多本绘本延续，并支持安全、有限的共同创作选择。

完整路线、验收边界和儿童隐私原则见 [ROADMAP.md](ROADMAP.md) 与 [docs/feature-roadmap-tasks.md](docs/feature-roadmap-tasks.md)。
