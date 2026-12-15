# Design

## Context

动机见 `proposal.md`。现状约束：

- `book-pdf.ts` 用 sharp + SVG 在服务端把每页合成 1600×1200 图片再嵌进 PDF（800×600pt）；文字按 `maxLines: 3` 截断，图片 `fit: "cover"` 会裁切。
- `Studio.tsx` 的预览是 `figure` + `figcaption`（1:1 图、左对齐文字）；`Reader.tsx` 是 `1.15fr / 1fr` 两栏。三个渲染器互不相干。
- `StoryDraft` / `PublishedBook` 已有 `style`（插画风格），没有版式主题字段；`drafts` / `books` 表字段为显式列 + JSON 快照（`pages_snapshot`、`characters_snapshot`）。
- 页面种类已存在 `cover` / `inner` / `back`，封面封底本来就是 `DraftPage` 记录，自带 `imageUrl`。

## Goals / Non-Goals

**Goals**
- 一套 A5 页面规格同时在 Web（草稿页、草稿预览、绘本阅读）和服务端 PDF 生效。
- 主题预设可切换、随发布快照保存、老绘本有默认主题。
- 封面/封底各有独立图与独立版式；PDF 只产 A5 逐页版。

**Non-Goals**
- 不做 A4 拼版导出（交给打印机「小册子」模式或外部工具）。
- 不做逐页自定义版式/拖拽排版，也不做用户上传字体。
- 不改动角色形象相关行为（见 `add-character-references`）。
- 开发环境的编译性能优化不在这里（属开发体验，不在产品行为规格内）。

## Decisions

### D1 · 共享「规格」而不是共享「组件」
PDF 在服务端用 sharp + SVG 栅格化，无法复用 React 组件。因此抽出纯模块 `src/lib/book-layout.ts`：页面毫米尺寸、页边距、图位、文字区、字号、以及主题 token 表。Web 端用一个共享的 `<PageFrame>` 组件消费这些 token；服务端 PDF 用同一份常量与 token 表绘制。两端都不再各写一套尺寸。

### D2 · 页序与空白页由渲染层派生
不在草稿/绘本数据里存空白页记录。提供一个 `sequenceBookPages(pages)`：封面后插一张空白、封底前插一张空白。草稿预览、阅读器、PDF 共用它。这样内页数量、修订快照、发布校验都不受影响，也不会有「空白页」被编辑或删除。

### D3 · A5 逐页 PDF 渲染
PDF 页面尺寸改为 A5 竖版（419.53 × 595.28 pt）。每页在服务端按 200dpi（约 1165 × 1654）合成 RGB JPEG 后嵌入。文字用 SVG `<text>` 渲染，按可用文字区自动换行 + 字号收缩到能放下，不再固定 3 行截断；插画用 `contain` 放进 128×150mm 图位，不再 cover 裁切。主题字体 token 在服务端映射到容器可用的 CJK 字体栈（沿用现有 `FONT_STACK` 的 Noto 方案），客户端映射到 `--sb-serif` / `--sb-sans` 一类栈。

### D4 · 主题作为草稿级预设
主题是 `StoryDraft.theme`（字符串预设 id），发布时写入 `PublishedBook.theme`。预设集中定义在 `book-layout.ts`（如默认白底深棕 + 若干备选），字体/字色/底色/文字位置都是 token。缺失/未知 id 一律回退默认主题，老绘本因此自动适配。主题与 `style`（插画风格）正交：`style` 影响生图，`theme` 影响页面排版。

### D5 · 封面封底配置复用现有 cover/back 页
封面、封底的图片继续存在对应的 `title`/`imageUrl` 所属页（cover/back 的 `DraftPage`）里，新增两个草稿/绘本级字段：`summary`（封面上的故事简介）和 `isbn`（封底条码区，可空）。封面版式 = 满版图 + 标题 + summary；封底版式 = 小图 + 封底文字 + 可选 ISBN 区（`isbn` 为空则不渲染该区）。

### D6 · 按页类型传入出图尺寸
`image-generator` 增加按请求传入的目标尺寸/比例：内页 128:150、封面 A5 满版（148:210）、封底图位比例。provider 支持任意尺寸的按最近可用比例下发，环境变量里的默认 size 退化为兜底。

### D7 · 前端页面组件化与阅读器单页化
抽 `<PageFrame>`（封面/内页/封底三种变体）供 Studio 页面画布、Studio 预览、Reader 复用；用容器查询单位或 `aspect-ratio` 保证缩放到任意宽度比例不变。Reader 从左右两栏改为单页 A5 翻页（移动端手势/桌面键盘翻页与朗读控件保留）。

### D8 · 数据迁移
`drafts`、`books` 各增加 `theme TEXT`、`summary TEXT`、`isbn TEXT`，走现有 `ADDED_COLUMNS` 的增量 `ALTER TABLE`，不重写已有行。读取时 `null` 视为默认主题、空简介、无 ISBN。

## Risks / Trade-offs

- [服务端没有主题所需字体] → 服务端统一用容器内 Noto CJK 字体栈，主题只区分衬线/无衬线、字重与色板；启动时不做字体探测，缺少则回退系统栈。
- [竖版生图改变构图，且部分 provider 不支持任意比例] → 下发生图时取最近可用比例，页面始终 `contain` 显示，避免裁切主体。
- [200dpi 整页 JPEG 增大 PDF 体积] → 12 页约 1MB 量级可接受；必要时降低 JPEG 质量再导出。
- [老绘本视觉突变] → 统一按默认主题渲染，发布后的内容快照不变；这是有意的版式统一。
- [阅读时出现两张空白页] → 与打印版序保持一致；空白页在设计上就是页面序列的一环。

## Migration Plan

1. schema 增加列（幂等 `ADDED_COLUMNS`）。
2. 模型与存储层读取旧数据时回退默认值，不写迁移脚本。
3. 上线后新导出/新预览立即用新版式；已发布绘本按默认主题展示。
4. 回滚：新列可保留（旧代码忽略未知列），无需数据回滚。

## Open Questions

- 主题预设首批具体风格（暂定：默认白底、暖纸、夜晚蓝三套，可后续增补，不影响数据结构）。
- 阅读器对空白页是否要跳过翻页；当前按序列显示，后续可调。
