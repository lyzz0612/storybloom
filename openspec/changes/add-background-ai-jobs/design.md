# Design

## Context

- 部署形态是**单容器、单副本**，SQLite 由 `docker/boot.cjs` 的实例锁保证只有一个写者（见 `self-host-runtime`）。
- 12-11 的 `migrate-persistence-to-sqlite` 变更按当时的成本结构**主动删除了 durable job 子系统**（`generation-jobs`、`generation-worker`、lease / claim / attempt fence），理由是「单容器杀进程只丢失进行中的生成，重试即可」。该结论在正文生成上成立，在插画上不成立：一页图是真金白银，且当前结果只存在于响应体里。
- 因此本变更不做外部队列、不做跨进程重投，只做 A 档：**异步返回 + 服务端落库 + 启动时把遗留任务标为失败**。
- 残留脚手架：`storage.ts` 的 `publishTextGenerationTaskResult`、`text-generation-executor.ts` 的 `publishIdentity`、`TextGenerationTask.durableJob*` 字段仍在，但生产者不传。本变更不复活它们。

## Goals / Non-Goals

**Goals:**

- 用户离开界面后，已开始的插画与分镜生成仍能完成并落到服务端。
- 进程重启后不存在「永远 pending」的页面：遗留任务明确变为失败，并带可读原因。
- 客户端不再参与结果的持久化，只轮询状态。

**Non-Goals:**

- 不跨进程重跑（重启即失败，用户手动重试）。`payload` 保留在行内，未来若要改成重跑只需改一行 SQL。
- 不做多副本、不做任务优先级与限流调度。
- `image_url` 仍为 data URI；改为 `/api/media` 指针属于 A+，单独立变更。
- 不把「用户正在等结果才能继续」的短调用（画面描述、角色识别）异步化。

## Decisions

### D1 任务状态用一张 `ai_tasks` 表，而不是继续用 `kv`

`kv` 适配器只有 `get/set/del/incr/expire`，**没有前缀扫描**，无法「一次扫出所有遗留任务」；而「进程关闭」的权威判据是「这行任务是不是当前进程建的」，需要 `process_id` 列，靠页面时间戳只能猜。

```sql
CREATE TABLE ai_tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('draft_illustration','draft_board')),
  target_id TEXT NOT NULL,            -- 草稿 id
  page_id TEXT,                       -- 插画任务对应的页面 id
  status TEXT NOT NULL CHECK(status IN ('queued','running','complete','failed','cancelled')),
  process_id TEXT NOT NULL,
  payload TEXT NOT NULL,              -- 重跑所需的全部输入
  prompt_hash TEXT,                   -- 插画：输入内容指纹
  error TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX ai_tasks_active ON ai_tasks(user_id, status);
```

顺带满足可观测性：失败原因与耗时都在行上，页面与后台可查。

### D2 结果由服务端写库，客户端只轮询

插画：`after()` 内生成成功后调用新的 `commitDraftPageImage()`，在 `withTransaction` 里按**当前最新 revision** 定位页面并写入图片与 `image_status = 'complete'`。响应体只回状态，不回图。

分镜：`after()` 内把 `GeneratedBoard` 直接应用为新 revision。客户端 `regenerate()` 里「保留已有插画的页面 id 与图」的映射逻辑（`src/features/draft/panels/board.ts`）搬到服务端 store 函数 `applyGeneratedBoard()`，保持同一份语义。

> 这一步是 A 的成败所在。只做 202 而不落库，用户离开后回来会看到「已完成但结果不见了」。

### D3 页面级字段是真相源

`draft_pages` 新增 `image_job_id`、`image_started_at`、`image_error`。轮询接口返回的是**页面状态**，不是任务内部状态，因此任务行与页面不会出现两套口径。这与旧 8 页绘本管线的 `imageJobId` / `imageStartedAt` / `imageError` 语义一致，判定「是否还在跑」的逻辑可以直接沿用 `illustration-request-policy.ts` 里的思路。

### D4 进程关闭 = 遗留任务标失败

进程启动时（`src/instrumentation.ts` 的 `register()`）执行一次：

```sql
UPDATE ai_tasks
   SET status = 'failed',
       error = '服务进程已中断，请重试本页。',
       finished_at = ?
 WHERE status IN ('queued','running') AND process_id <> ?;
```

同时把对应页面从 `pending` 落为 `failed` 并写入 `image_error`。用户回来看到的是「已中断，重试本页」，而不是转圈。

`process_id` 取进程启动时生成的随机值，模块级保存。

### D5 输入变了怎么办：保留结果，标注不一致

生成期间用户可能改了该页正文或画面描述。已付过费的图不丢弃，但也不能静默贴错：

- 生成开始时把输入指纹写入 `prompt_hash`；
- 发布时重算指纹，不一致则仍然写图，但把 `image_error` 写成「页面文字已修改，插画可能与当前内容不符」；
- UI 在缩略图与页面区展示该提示，并保留「重新生成插画」入口。

### D6 重建分镜会换掉整本页面 id，必须取消在跑的任务

`applyDraftPages` 是整体替换 `draft_pages`。因此重建分镜（以及任何整本替换页面的操作）必须在同一事务内把该草稿名下 `queued`/`running` 的任务标为 `cancelled`；发布时若 `page_id` 已不存在则丢弃结果并记一条审计。

### D7 请求入口语义

- `POST /api/draft-illustration` → `202 {taskId, page}`；同草稿同页已有 active 任务时复用该任务并同样返回 202（多标签页天然安全）。
- `GET /api/draft-illustration?taskId=` → `202`（排队/运行）、`200 {page}`（完成）、`200 {error}`（失败）。失败后再 POST 即重试。
- `POST /api/drafts/[id]/board` → `202 {taskId}`；`GET .../board?taskId=` 同理。
- 限流仍在 POST 时判定，避免重试被无限放大。

### D8 客户端轮询复用既有策略

草稿工作区复用 `illustration-client-request.ts` 的形态：约 2.5s 间隔、失败后指数退避到 15s、页面不可达时不中断、`isActive()` 负责卸载清理。不引入 SSE。

## Risks / Trade-offs

- **进程重启丢一次生成**：D4 明确接受。代价是用户点一次重试，换来的是「没有永远 pending」。
- **服务端改页面**：分镜改为服务端应用后，客户端不能再对结果做「用户想保留哪些页」的二次选择。当前 UI 也没有这个能力（直接 `regenerate` 覆盖），语义不变。
- **`after()` 与请求同寿**：它始终是进程内收尾，本变更不改变这一点；因此 D4 是唯一的安全网，必须实现。
- **data URI 仍在库里膨胀**：本变更不解决，`GET /api/drafts/:id` 仍会打包全部页面图片。已在 Non-Goals 中单列。
- **任务行无限增长**：按 `finished_at` 清理保留 7 天的完成/失败行（`cancelled` 同）。
