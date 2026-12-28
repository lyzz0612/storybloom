# Design

## Context

- 现状：`drafts` 行持有标题、`style`、`theme`、`summary`、`isbn`、`cover_style`、`back_style`、`characters`；`draft_pages` 持有当前页面（含图片字段）；`draft_revisions` 持有 `pages_snapshot`（整本页面 JSON，含 `imageUrl` / `imageStatus` 等）。读取路径只读 `draft_revisions`，`draft_pages` 实际上只写不读——这也是自动保存必须原地改写修订的原因。
- 写入路径只有一条：`writePages()` 先清空 `draft_pages` 再按「最新修订」重写，同时 upsert 最新修订，并把窗口外的修订行删掉。
- 裁剪是 `revisions.slice(-20)`，DB 侧对应 `DELETE ... WHERE revision < revisions[0].revision`——它依赖「保留窗口连续」这个前提。
- 自动保存由 `SaveQueue` 以 350ms 防抖驱动；`PATCH` 响应被 `Studio` 丢弃，只有 `commit()`（建版/恢复/发布）会消费返回值。
- 自动保存必须原地改写最新修订，否则读取端看不到内容；这让「版本」与「当前状态」被绑在同一行上。
- 插画文件写入发生在 `writeMediaObject` 之后、`commitDraftPageImage` 之前，命名带 `taskId`，旧文件无回收路径；`deleteDraft` 是唯一的目录级清理。
- MCP 工具结果统一经过 `textResult()`，以两空格缩进的 JSON 作为单个 text block 返回，没有大小上限。

## Goals / Non-Goals

**Goals:**

- 一次「有意义的编辑」对应一个可读、可命名、可回滚的版本，且样式与文字在同一个版本里。
- 版本数量与体积都是**可预测的常量**，不随编辑次数增长。
- 插画的存储量回到「一本书一套图」，废弃图片在有限保留期之后自动消失。
- 自动保存、建版、恢复三种语义在接口层分开，任何一次调用都不再搬运用不到的修订全文。
- MCP 上「建版 → 看列表 → 恢复」这条主路径的 token 成本下降两个数量级。

**Non-Goals:**

- 不做增量/差异存储。20 自动版 + 50 钉住版的窗口下，全量方案的单草稿上限约 0.8 MB，而行级 diff 只能再省 0.2 MB 量级，换来的是重放链、格式版本与 GC 三套复杂度。
- 不做跨设备协同、版本分享链接、按版本发布（钉住的列设计为将来可承载，但现在不实现）。
- 不回收 `books` bucket。已发布绘本的媒体由绘本自身的生命周期管理，本变更不碰。
- 不改变插画生成、分镜生成的后台任务模型。

## Decisions

### D1 修订快照 = meta + pages，且都不含图片

```ts
type RevisionMeta = Pick<StoryDraft,
  "title" | "style" | "theme" | "summary" | "isbn" | "coverStyle" | "backStyle">;

interface DraftRevision {
  revision: number;
  createdAt: string;
  pageCount: number;
  label?: string;
  pinned?: boolean;
  contentHash: string;
  meta: RevisionMeta;
  pages: DraftPage[];   // 无 imageUrl / imageStatus / imageJobId / imageStartedAt / imageError
}
```

DB 上对应 `meta_snapshot TEXT`，`pages_snapshot` 保持列名不变但写入前剥掉图片字段。历史行里已有的图片字段在读取时忽略（`hydrate` 时 strip），并由启动迁移直接清掉，不做文件回填——回填会把「旧版本的图」变成伪历史。

**当前页面与版本分开存放。** 自动保存如果继续原地改写最新修订，那么「最新修订」恒等于当前内容，任何建版请求都会与它重复，去重规则会退化成「永不建版」。所以：

```
draft_pages      当前可见状态（文字 + 插画），自动保存只写这里
draft_revisions  冻结的版本快照（文字 + 版面设置），只在版本边界写入
```

`draft_pages` 因此要补一列 `character_ids`——角色选择原本只存在于修订快照里，页面状态独立之后必须自己持有。

**角色清单（`characters`）不进 meta。** 角色带 `referenceImage`，而角色离开卡司时 `retiredCharacterReferencePaths()` 会删掉对应的参考图文件；如果版本快照持有角色清单，恢复一个旧版本就可能引用已被删除的参考图。页面上的 `characterIds` 进快照，但恢复时按当前角色表过滤（与 `withRecognizedCharacters` 现有的过滤方式一致）。

顺带的收益：快照里不再有任何媒体路径，`draft_revisions` 成为纯文本历史，媒体回收不需要做引用计数扫描。

### D2 恢复的确切语义

```
meta        ← 快照原样覆盖 drafts 行
pages.text  ← 快照原样
pages.description / characterIds ← 快照原样
pages 的图片字段 ← 从当前 draft_pages 按 page.id 继承；找不到则 empty
characters  ← 不动（草稿级状态，与现有语义一致）
```

恢复仍然**追加**一个新修订而不是改写历史（沿用 `restoreDraftRevision` 的既有约定），且新修订的 `label` 为空、`pinned` 为 false——「给奶奶看的版本」指的是那个具体快照，恢复出来的是一份新的工作稿。

按 `page.id` 继承是正确的：`reorder` 重排页码时保留 id，`insertPage` 才生成新 id，所以重排后图片跟随页面而不是页码。

页面文字变了但图没变，意味着恢复后可能出现图文不符。这是接受的代价（见 Risks），UI 在历史面板与恢复确认处明示「插画不随版本恢复」。

### D3 建版边界：操作节点 + 内容指纹

```
打字 ──350ms 合并──▶ 自动保存（只更新当前页面，版本不动）
切页 / 失焦 / 开始生图 / 发布 / 重建分镜 / 恢复 ──▶ 建版（把当前页面快照为新版本）
```

版本一旦写入就不可变。这样「第 1 版」永远是最初的样子，恢复它也会连同当时的页数一起回来。

建版前对 `{meta, pages(去图字段), pageCount}` 计算内容指纹（稳定序列化后 sha256，前 16 字节）。若与最新修订的 `content_hash` 相同，**不新增版本**，返回既有修订并标记 `created: false`。这同时解决两个问题：切换页面但什么都没改不会产生空版本；MCP 的 agent 重试不会堆出重复版本。

`updateDraft` 增加 `revision` 分支承载建版/恢复/命名/删除，全部在既有 `withTransaction` 内完成——钉住与裁剪必须同事务，否则「点钉住」与「一次自动保存的裁剪」交错会静默丢失。

### D4 保留策略：两条独立窗口

```
自动版：按 revision 倒序取最近 20 个（未钉住）
钉住版：全部保留，上限 50
两者互不占名额
```

因此 `trimRevisions()` 从「淘汰循环」退化为两段切片，没有边界 bug：

```ts
const pinned = revisions.filter(r => r.pinned);
const auto   = revisions.filter(r => !r.pinned).slice(-DRAFT_AUTO_REVISION_LIMIT);
```

DB 侧必须同步把「区间删除」改成「集合删除」（`WHERE revision NOT IN (...)`），因为钉住之后保留窗口不再连续，沿用 `revision < revisions[0].revision` 会误删被钉住的旧版本。

钉住上限 50 是**代码常量**而不是后台配置：它不是资源权衡（50 个约 0.57 MB，不到两张插画），而是 UI 与响应体约束；做成配置只会产生「为什么保存按钮灰了」的运维问题。达到上限时错误信息必须可操作（点名可取消钉住的版本号），因为 MCP 的调用方是 agent。

### D5 命名与钉住是修订上的列，不是行内 JSON

`label TEXT`、`pinned INTEGER NOT NULL DEFAULT 0` 直接加在 `draft_revisions` 上。理由不是存储，而是**引用稳定性**：将来若做「分享某一版」或「从某一版重新出版」，钉住的修订就是天然的可引用对象，塞进 `drafts` 行里的 JSON 数组会让这件事无从下手。

`label` 规范化：trim、空值回落「未命名版本」、长度上限 20 字、同一草稿内允许重名（列表以时间区分）。

### D6 接口语义分开

| 动作 | 端点 | 返回 |
|---|---|---|
| 自动保存（文字/样式/角色） | `PATCH /api/drafts/:id` | `{ ok: true }` |
| 建版 / 恢复 / 命名 / 钉住 / 删除修订 | `POST /api/drafts/:id/revisions` | 完整草稿视图（客户端需要新列表） |
| 打开草稿 | `GET /api/drafts/:id` | 草稿 + 修订**摘要** |
| 读某一版全文 | `GET /api/drafts/:id/revisions/:revision` | 该版 `meta` + `pages` |

摘要视图由 `draft-present.ts` 提供与 `presentDraft()` 同层的函数，HTTP 与 MCP 共用同一份实现，避免两边各写一个瘦身版本。摘要字段：`revision / createdAt / label / pinned / pageCount / preview`（封面与前三页的文字截断），不含页面数组。

`PATCH` 不再返回完整视图是破坏性变更，客户端与之一并改动，不存在需要兼容的第三方调用方。

### D7 MCP：摘要优先

实测同一份 20 版草稿：`draft.get` 当前返回约 143 KB 文本、约 8.3 万 token；单版约 3.5 千 token；20 条摘要约 600 token。

| 命令 | 变更 |
|---|---|
| `list_revisions` | 默认返回摘要；不再返回页面快照 |
| `get_revision` | 新增，按 revision 取单版 `meta` + `pages` |
| `snapshot` | 增加 `label?: string`、`pin?: boolean`；返回 `{ revision, label, created, duplicateOf? }` 而非整本 |
| `update_revision` | 新增，`{ draftId, revision, label?, pinned? }` |
| `delete_revision` | 新增，删除非当前修订；需要 `confirmation` 常量 |
| `restore` | 行为随 D1/D2 变化，工具描述必须写明「会连样式一起回滚，插画不回滚」 |
| `get` | 增加 `includeRevisions`，默认 false |

`delete_revision` 的边界：不能删除当前最新修订（那等于丢弃工作副本，语义含糊），这一点在 schema 与工具描述里都要写清楚。

### D8 媒体回收：按引用集合与年龄

```
引用集合 = SELECT image_url FROM draft_pages WHERE image_url IS NOT NULL
         → 去掉 /api/media/drafts/ 前缀并 decodeURIComponent
候选     = listMediaObjects("drafts") 中不在引用集合里的文件
删除     = 候选且 mtime 早于「现在 - 保留天数」
```

- **只扫 `drafts` bucket。** `books`、`stories`、角色参考图三个 bucket 各有自己的生命周期；误扫 `books` 会删掉已发布绘本的插画。
- `listMediaObjects` 需要补一个 `mtime` 字段（当前只返回 `path/name/size`）。
- 生成流程是「先写文件、后提交指针」，两者之间有窗口；`mtime` 判龄天然保护这类刚写入的文件，所以无需额外加锁。
- 保留天数默认 2 天、后台可配 1~90。**这个参数控制的是峰值而不是稳态**：稳态永远是一套图，保留期越长，峰值越高。默认 2 天的峰值约为稳态的 2 倍；配成 30 天等于放弃本功能。
- 频率：进程启动时跑一次（`instrumentation.ts` 已有同类先例），之后每 24 小时一次，定时器需 `unref()` 以免阻止进程退出。单副本部署下不需要分布式锁；删除操作幂等，多实例重复扫描只会浪费 IO。
- 失败只记日志、不中断启动，与既有的 `migrateDraftImagesToFiles` 错误处理一致。

### D9 旧数据：版本没有 meta 时怎么恢复

`schema_version` 升级前写入的修订只有 `pages_snapshot`。读取时 `meta` 为 `undefined`，摘要视图标注「该版本只含页面内容」。

恢复旧版本时，**meta 沿用当前草稿的值**（即不回滚样式），而不是去伪造一份当时的样式——伪造出来的「当时样式」比明说「这一版没有样式记录」更糟。UI 在恢复确认里对这类版本单独提示。

### D10 迁移顺序

`SCHEMA_VERSION` 18 → 19，`draft_revisions` 四列（`meta_snapshot` / `label` / `pinned` / `content_hash`）与 `draft_pages.character_ids` 都走 `ADDED_COLUMNS`。升级时**不回填** `meta_snapshot` 与 `content_hash`：前者无源可依，后者要回填就得逐行解析全部历史快照，收益仅是省掉一次「首版无 hash」的边界。`draft_pages` 的历史行由 `hydrate` 回落到修订快照里的角色选择。

## Risks / Trade-offs

- **恢复后图文可能失衡**：插画不回滚是明确接受的行为，靠 UI 提示与「重新生成本页」入口兜底，不做自动作废插画（那会让用户丢失已付费的图）。
- **延迟回收放大峰值**：保留天数直接线性放大峰值占用；默认 2 天是「给多标签页留余量」与「把峰值压在 2 倍」之间的折中。
- **早期版本只能半恢复**：升级前的版本没有 meta，恢复不回滚样式。用户能感知但不会出错。
- **`PATCH` 响应变更是破坏性的**：客户端必须同一次改动完成，无法灰度。收益是每次自动保存少传 117 KB（gzip）。
- **MCP 返回体变更是破坏性的**：已接入的 agent 需要按新形状读版本列表；`get` 默认不带修订会影响「一步拿到全部」的用法，因此在工具描述里给出显式开关。
- **`content_hash` 去重的边界**：图片状态变化（生成完成）不在指纹里，所以生图完成不会建版——这是刻意的，否则每张图完成都会挤掉一个自动版名额。
- **钉住被当成存档用**：50 个钉住版本约 0.57 MB，存储无压力，但历史面板会变得难读；到上限时以「先取消最早的一个」引导，而不是自动淘汰。
