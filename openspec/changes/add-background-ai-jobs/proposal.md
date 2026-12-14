# Proposal

## Why

现在最贵的三个 AI 生成是**同步 HTTP**：草稿插画（`POST /api/draft-illustration`，最长 300s）、草稿重建分镜（`POST /api/drafts/[id]/board`，最长 150s）、家庭角色卡通化（`POST /api/family/characters/[id]/generate`，最长 300s）。三者都把结果放在响应体里，于是：

- 用户关掉标签页或切到后台，浏览器中止请求，服务端已经付过的生成费用直接作废；
- 插画更糟：图以 base64 回传给浏览器，再由浏览器 PATCH 写回 SQLite。**浏览器是必经的数据中转站**，离开界面等于这项工作从未发生；
- 进程重启后，页面停在 `image_status = 'pending'`，前端只能靠 330s 超时惰性判死，中间状态无人负责。

故事正文与故事分镜已经走了「202 + taskId + 轮询」，说明这套形态在本项目里可行；缺的是把它补齐到插画与草稿分镜，并让**服务端自己落库**。

## What Changes

- 新增 `ai_tasks` 表记录后台生成任务，行内保存 `process_id` 与 `payload`。
- 草稿插画改为：`POST` 落任务行并返回 `202 {taskId}`，`after()` 内生成、**服务端直接把图写进 `draft_pages`**，新增 `GET` 查询任务状态。
- 草稿重建分镜改为同样的 202 + 轮询，且**服务端直接应用**结果到页面（含已有插画与页面 id 的保留），不再靠客户端合并。
- 新增启动清理：进程启动时把不属于本进程的 `queued`/`running` 任务标记为失败，页面显示「已中断，请重试本页」。
- 页面新增 `image_job_id` / `image_started_at` / `image_error` 三个字段，作为页面级状态的真相源。
- 生成期间用户改了正文或画面描述时，按「保留结果并标注不一致」处理，不静默贴错图，也不静默丢弃。
- 重建分镜时取消该草稿名下仍在运行的任务，避免结果写到已被替换的页面上。

## Capabilities

### New Capabilities

- `ai-task-runtime`: 定义后台 AI 任务的生命周期（入队、执行、发布、失败、进程中断清理）、任务与业务对象的一致性规则，以及客户端只轮询不中转结果的约束。

### Modified Capabilities

（无）

## Impact

- 数据：新增 `ai_tasks` 表；`draft_pages` 新增三列；`SCHEMA_VERSION` 升级
- 接口：`/api/draft-illustration` 由同步改为 202 + `GET` 查询；`/api/drafts/[id]/board` 同上；两者响应不再包含结果本体
- 服务端：新增任务仓储与启动清理（`src/instrumentation.ts`）、`after()` 内改为「生成 → 落库 → 标完成」
- 客户端：草稿工作区的生成按钮改为轮询；移除插画结果经浏览器写回的路径
- 不做：图片 URL 由 data URI 改为媒体指针（单独变更）、视频渲染、跨进程重投、多副本
