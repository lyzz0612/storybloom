# Tasks

## 1. 数据层

- [x] 1.1 `schema.ts` 新增 `ai_tasks` 表与 `ai_tasks_active` 索引，`SCHEMA_VERSION` 自增（另加 `ai_tasks_one_active` 部分唯一索引，同页只允许一个进行中任务）
- [x] 1.2 `ADDED_COLUMNS` 为 `draft_pages` 增加 `image_job_id`、`image_started_at`、`image_error`
- [x] 1.3 新增 `src/lib/ai-tasks/ai-task-store.ts`：`createAiTask`、`markAiTaskRunning`、`finishAiTask`、`cancelAiTasksForDraft`、`getAiTask`、`findActiveAiTask`
- [x] 1.4 完成/失败/cancelled 任务按 `finished_at` 保留 7 天，启动时顺带清理

## 2. 进程生命周期

- [x] 2.1 新增 `src/instrumentation.ts`，在 `register()` 中取得 `process_id`（存 `globalThis`，dev 模块重载不改身份）
- [x] 2.2 启动时把其他 `process_id` 的 `queued`/`running` 任务置为失败，原因写「服务进程已中断，请重试本页。」
- [x] 2.3 同步把对应页面落为 `failed` 并写 `image_error`（经草稿层写入，页面状态在修订快照里）

## 3. 草稿插画改为后台任务

- [x] 3.1 新增 `commitDraftPageImage()`：在 `withTransaction` 中按最新 revision 定位页面写图与状态，页面不存在或已换任务时返回 false
- [x] 3.2 `POST /api/draft-illustration` 改为写任务行 + 页面 `pending` + `202 {taskId}`，移除响应体里的 `imageUrl`
- [x] 3.3 同草稿同页已有 active 任务时复用任务并返回 202
- [x] 3.4 新增 `GET /api/draft-illustration?taskId=` 返回 202 / 200{page} / 200{error}
- [x] 3.5 `after()` 内改为：生成 → 指纹校验 → 落库 → 标完成；失败则标失败并写页面 `failed`
- [x] 3.6 生成前的限流与草稿归属校验保持在 POST 内

## 4. 草稿分镜改为后台任务

- [ ] 4.1 把 `panels/board.ts` 的 `regenerate()` 映射逻辑搬进 `applyGeneratedBoard()`，保留已有插画与页面 id
- [ ] 4.2 `POST /api/drafts/[id]/board` 改为 202 + 任务行，`after()` 内生成并应用为新 revision
- [ ] 4.3 新增 `GET /api/drafts/[id]/board?taskId=` 查询状态
- [ ] 4.4 该草稿任何整本替换页面的写入（含重建分镜、恢复修订）在同一事务内取消 active 任务

## 5. 客户端

- [x] 5.1 新增 `src/lib/draft-task-poll.ts`：2s 起、失败退避至 10s、6 分钟内可查、`isActive()` 结束
- [x] 5.2 `Studio.generate()` 改为 POST 后轮询任务，移除「POST 返回 imageUrl 再 change()」的写回路径
- [ ] 5.3 `Studio.assist("board")` 改为 POST 后轮询，结果以服务端返回的最新草稿为准
- [x] 5.4 页面区展示 `image_error`（含「页面文字已修改，插画可能与当前内容不符」与「已中断，请重试本页」）
- [x] 5.5 卸载/切页时停止轮询，不阻塞导航；重新打开草稿会接回仍在跑的任务

## 6. 验证

- [ ] 6.1 生成中关闭标签页，30s 后重新打开：状态正确且图已在库中（需真机验证）
- [ ] 6.2 生成中重启容器：页面显示「已中断，请重试本页」，无残留 pending（需真机验证）
- [ ] 6.3 两个标签页同点同一页：只产生一个任务，两边都能看到结果（单测覆盖唯一索引，界面待验）
- [ ] 6.4 生成中修改正文：图仍落库并带「可能与当前内容不符」提示（单测覆盖写库路径，界面待验）
- [ ] 6.5 生成中重建分镜：旧任务被取消，结果不写入已替换的页面（单测覆盖取消，需等 4.x）
- [x] 6.6 `npx tsc --noEmit` 通过；`pnpm test` 仅剩 1 个改动前就存在的 Windows 目录权限用例失败（`temporary-story-asset-store`，已在 stash 后复现）；新增 `ai-task-store`、`draft-image-tasks`、`draft-task-poll` 三个单测
- [x] 6.7 README「核心生成流程」表更新草稿插画一行
