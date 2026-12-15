# Proposal

## Why

封面与封底的 StoryBloom 标签（及“家庭自制绘本”）写死在 Web、PDF 与视频渲染里，版式主题和画风也写死为代码常量，管理员无法修改颜色、字体、字号，也不能新增预设。另一方面，已发布的绘本应当是成品，不能因为后台改了一个预设就跟着变样。需要把画风、版式与标签收编为后台可管理的预设，并让已发布绘本渲染自己发布时的具体样式快照。

## What Changes

- 后台新增「样式」分区，含**画风预设**、**版式预设**、**标签**三个页签：
  - 画风预设可新增、编辑、删除：名称 + 提示词片段（spine / 造型锁定 / 调色锁定）；内置预设同样可改可删，每类至少保留一个，默认预设不可删除。
  - 版式预设可新增、编辑、删除：名称、纸色 / 墨色 / 强调色、字体（`serif` / `sans`）、五项字号（正文、封面标题、封面摘要、封底正文、标签）。同样内置可改可删、默认预设不可删。
  - 标签页签：主标签文本（默认 `StoryBloom`）与封底副标签文本（默认 `家庭自制绘本`），留空即对应位置不渲染。
- 画风提示词不再写死：草稿插画提示词与视觉圣经都改用当前画风预设的字段，不再直接读 `STYLE_SPINES` / `STYLE_LOCKS` / `PALETTE_LOCKS` 常量；新画风预设直接出现在草稿的画风选择器里（仅名称，不做预览图）。
- 草稿只保存预设引用，渲染时实时解析当前预设；引用的预设被删则回落到默认预设。
- 已发布绘本发布时把具体版式样式（纸色、墨色、强调色、字体、字号、标签）快照保存，阅读与导出 PDF 只读快照，不受后续预设编辑或删除影响；旧书在迁移时按当前主题解析并冻结快照。
- 标签统一作用于封面与封底；视频左下角水印跟随标签（空则隐藏）；PDF 的 Author 跟随主标签（空则回落 `StoryBloom`），Creator / Producer 保持 `StoryBloom`。
- 绘本仍保留预设引用（theme / style），但只用于“再次编辑 → 生成草稿”时作为初始选择；引用已被删除时回落到默认预设。

## Capabilities

### New Capabilities

- `book-styling`: 定义画风预设、版式预设与标签配置的内容行为，以及草稿实时解析（含回落）、绘本发布快照不可变、旧书迁移与各渲染通道（Web、PDF、视频）的呈现规则。

### Modified Capabilities

- `admin-console`: 后台新增管理画风预设、版式预设与标签的「样式」分区及对应接口，属于与模型配置并列的共享配置能力。

## Impact

- 后台前端：`AdminShell` 导航新增「样式」，新增 `/admin/styles` 页面（三个页签、列表与右侧抽屉编辑）。
- 后台接口：新增 `/api/admin/style-presets`、`/api/admin/layout-presets`、`/api/admin/book-label`（CRUD/读取），走现有管理员鉴权。
- 数据：新增 `style_presets`、`layout_presets` 表；`books` 增加 `layout_style` 快照列；标签存 `app_settings`；启动时种子内置预设，并为旧书回填快照。
- 渲染：`PageFrame`、`Studio`、`Reader`、`book-pdf.ts`、`StoryVideoComposition.tsx` 改为消费解析后的版式 token 与标签。
- 生成：`illustration-style-spines.ts`、`story-visual-bible.ts`、`image-generator.ts`、`draft-illustration-prompt.ts`、`character-reference-prompt.ts`、`story-generator.ts` 改为按画风预设读取提示词。
- 模型与校验：`StoryDraft.theme` / `.style` 与 `PublishedBook.theme` / `.style` 的合法值从固定联合类型改为“存在的预设 id，缺失则回落默认”；相关单测与文档同步更新。
