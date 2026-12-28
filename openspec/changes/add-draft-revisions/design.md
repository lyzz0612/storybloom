# Design

## Context

- `drafts` 行持有标题、`style`、`theme`、`summary`、`isbn`、`cover_style`、`back_style`、`characters`；`draft_pages` 持有当前页面（含图片字段）；`draft_revisions` 持有 `pages_snapshot`（整本页面 JSON，含 `imageUrl`/`imageStatus` 等）。旧实现读取只读 `draft_revisions`，`draft_pages` 只写不读。
- 自动保存原地改写最新修订，否则读取端看不到内容——这把「版本」与「当前状态」绑在同一行上。
- 裁剪是 `revisions.slice(-20)`，DB 侧 `DELETE ... WHERE revision < revisions[0].revision`，依赖「保留窗口连续」。
- `PATCH` 响应被 `Studio` 丢弃，只有 `commit()`（建版/恢复/发布）消费返回值。
- 插画先写文件、后提交指针，文件名带 `taskId`，旧文件无回收路径。
- MCP 工具结果统一 `JSON.stringify(value, null, 2)`，无大小上限。

## Goals / Non-Goals

**Goals:** 一次有意义的编辑对应一个可读、可命名、可回滚的版本，样式与文字同版；版本数量与体积是可预测常量；插画存储回到「一本书一套图」；自动保存/建版/恢复在接口层分开；MCP 版本主路径 token 成本下降两个数量级。

**Non-Goals:** 不做增量/差异存储；不做跨设备协同、版本分享、按版本发布；不回收 `books` bucket；不改变后台任务模型。

## Decisions

### D0 当前页面与冻结版本必须分离（关键）

若自动保存继续原地改写最新修订，则「最新修订」恒等于当前内容，任何建版请求都与它重复，去重退化为「永不建版」。所以：

```
draft_pages      当前可见状态（文字 + 插画），自动保存只写这里
draft_revisions  冻结的版本快照（文字 + 版面设置），只在版本边界写入
```

`draft_pages` 因此要补 `character_ids` 列——角色选择原本只存在于修订快照里。版本一旦写入不可变，「第 1 版」永远是最初的样子，恢复它连同当时页数一起回来。

### D1 修订快照 = meta + pages，都不含图片

```ts
type RevisionMeta = Pick<StoryDraft,
  "title" | "style" | "theme" | "summary" | "isbn" | "coverStyle" | "backStyle">;

interface DraftRevision {
  revision: number; createdAt: string; pageCount: number;
  label?: string; pinned: boolean; contentHash?: string;
  meta?: RevisionMeta;   // 旧版本无样式记录时为 undefined
  pages: DraftPage[];    // 无 imageUrl/imageStatus/imageJobId/imageStartedAt/imageError
}
```

`pages_snapshot` 写入前剥掉图片字段；历史行的图片字段读取时 strip，并由启动迁移清除。**角色清单不进 meta**（角色参考图会随卡司变化被删，版本持有它会引用死链）；页面的 `characterIds` 进快照，恢复时按当前角色表过滤。

### D2 恢复的确切语义

```
meta        ← 快照原样覆盖 drafts 行（旧版无 meta 则沿用当前）
pages       ← 快照文字/描述/角色选择，图片按 page.id 从 draft_pages 继承
characters  ← 不动
```

恢复**追加**一个新版本，不改写历史；新版本不继承 `label`/`pinned`。按 `page.id` 继承图片（重排保留 id，图片跟随页面而非页码）。恢复后图文可能不符，靠 UI 提示与「重新生成」兜底，不自动作废插画。

### D3 建版边界：操作节点 + 内容指纹

```
打字 ──350ms──▶ 自动保存（只更新当前页面，版本不动）
切页/失焦/开始生图/发布/重建分镜/恢复 ──▶ 建版（当前页面快照为新版本）
```

建版前对 `{meta, pages(去图), pageCount}` 算内容指纹。与最新版本指纹相同则复用（`created:false`），解决「切页未改产生空版本」与「MCP 重试堆重复版本」。指纹用双 32 位 FNV-1a（`draft-model` 会被客户端导入，不能用 `node:crypto`）。

### D4 保留策略：两条独立窗口

自动版取最近 20 个未钉住；钉住版全保留、上限 50、不占自动名额。裁剪是两段切片而非淘汰循环。DB 清理改**集合删除**（`revision NOT IN (...)`），否则钉住版本会被区间删除误删。钉住上限是常量不是后台配置（它是 UI/响应体约束，非资源权衡），达上限错误要点名可取消的版本号。

### D5 命名与钉住是修订上的列

`label`/`pinned` 加在 `draft_revisions` 上，不塞 JSON——钉住版本是将来「分享某版/从某版出版」的天然引用对象。`label` trim、空回落默认名、≤20 字、允许重名。

### D6 接口语义分开

| 动作 | 端点 | 返回 |
|---|---|---|
| 自动保存 | `PATCH /api/drafts/:id` | `{ ok: true }` |
| 建版/恢复/命名/钉住/删除 | `POST /api/drafts/:id/revisions` | 完整草稿视图 |
| 打开草稿 | `GET /api/drafts/:id` | 草稿 + 修订**摘要** |
| 读单版全文 | `GET /api/drafts/:id/revisions/:revision` | 该版 meta + pages |

摘要视图由 `draft-present.ts` 提供，HTTP 与 MCP 共用。摘要字段：`revision/createdAt/pageCount/label/pinned/preview/hasMeta`，不含页面数组。

### D7 MCP：摘要优先

`list_revisions` 默认摘要；新增 `get_revision`（单版全文）；`snapshot` 加 `label`/`pin` 返回 `{revision, created, duplicateOf?}` 而非整本；新增 `update_revision`（命名/钉住）、`delete_revision`（带 `confirmation`，当前版不可删）；`restore` 描述写明「样式回滚、插画不回滚」；`get` 加 `includeRevisions` 默认 false。

### D8 媒体回收：按引用集合与年龄

```
引用集合 = SELECT image_url FROM draft_pages WHERE image_url IS NOT NULL（去前缀 + decode）
候选     = listMediaObjects("drafts") 中不在引用集合的文件
删除     = 候选且 mtime 早于「现在 - 保留天数」
```

只扫 `drafts` bucket；`listMediaObjects` 补 `mtime`；`mtime` 判龄天然保护「已写未提交」的新文件；保留天数默认 2、后台可配 1~90（它控制峰值非稳态）；启动跑一次 + 每 24h 一次（`unref()`），启动前先 `applyStoredSettings()`；失败逐条记日志不中断；结果写入 `meta` 供后台展示。

### D9 旧数据半恢复

升级前的版本无 `meta_snapshot`，恢复时 meta 沿用当前（不回滚样式），UI 标注「该版本只含页面内容」。不伪造「当时的样式」。

### D10 迁移

`SCHEMA_VERSION` 18 → 19，`draft_revisions` 四列 + `draft_pages.character_ids` 走 `ADDED_COLUMNS`。不回填 `meta_snapshot`/`content_hash`；`draft_pages` 历史行的角色选择由 `hydrate` 从快照回落。

## Risks / Trade-offs

- 恢复后图文可能失衡：接受，UI 提示 + 重新生成入口。
- 延迟回收放大峰值：保留天数线性放大峰值，默认 2 天折中。
- 早期版本只能半恢复（无 meta）。
- `PATCH` 响应变更是破坏性的，客户端同次改完。
- MCP 返回体变更对已接入 agent 是破坏性的，工具描述给显式开关。
- `content_hash` 去重边界：图片状态变化不在指纹里，生图完成不建版（刻意的）。
