# Design

## Context

动机见 `proposal.md`，行为契约见 `specs/`。现状约束：

- `src/lib/book-layout.ts` 写死三套版式主题（`default` / `warm` / `night`：paper、ink、accent、font）与字号常量；`PageFrame.module.css` 的字号与部分颜色也是写死的 `cqw` 值，`PageFrame.tsx` 读取主题 token 但字号未接入。PDF 在 `book-pdf.ts` 里另用一套固定字号（标签 12pt、副标签 9pt），与 Web 的 10pt 已经不一致。
- 封面、封底的主标签 `StoryBloom` 与副标签 `家庭自制绘本` 在 `PageFrame.tsx`、`book-pdf.ts` 里直接写死；视频水印在 `StoryVideoComposition.tsx` 写死 `StoryBloom`；PDF 元数据 Author/Creator/Producer 也写死。
- `drafts.theme` / `drafts.style` 与 `books.theme` / `books.style` 只存预设 id，渲染时 `resolveBookThemeId` / `getBookTheme` / `STYLE_SPINES[...]` / `STYLE_LOCKS[...]` 现查代码常量表。`book-pdf.ts` 也是 `getBookTheme(book.theme)`，所以后台一旦能改预设，已发布绘本就会跟着变。
- 画风提示词分散在 `illustration-style-spines.ts`（`STYLE_SPINES`）、`story-visual-bible.ts`（`STYLE_LOCKS` / `PALETTE_LOCKS`）；`IllustrationStyle` 是固定联合类型，`ILLUSTRATION_STYLES` 与 `BOOK_THEMES` 的展示名写死；draft-store / book-store 用固定集合校验 style。
- SQLite schema v9，用 `SCHEMA_STATEMENTS` + `ADDED_COLUMNS` 做幂等升级；管理后台已有 `app_settings` key-value（提示词覆盖、模型配置），管理员 API 走 `requireAdmin`，侧栏是扁平导航（概览/用户/AI 配置/AI 审计/提示词/系统）。

## Goals / Non-Goals

**Goals:**

- 画风预设、版式预设、标签都成为可后台管理的数据，保存即可生效。
- 草稿实时解析预设、可回落默认；已发布绘本冻结具体样式快照，任何预设/标签改动都不影响它。
- Web、PDF、视频三处消费同一份解析/快照数据，消除写死文字与字号漂移。

**Non-Goals:**

- 不做自定义字体上传或任意字体名，字体仍是 `serif | sans` 两套现有栈。
- 不做预设预览图、排序拖拽、版本历史。
- 不做逐本绘本自定义版式；绘本只能是“发布时预设的快照”。
- 不改动模型/提示词管理的既有界面与接口。

## Decisions

### D1 · 预设存 SQLite 独立表，内置项只作种子

新增两张表：

- `style_presets(id TEXT PK, name, spine, style_lock, palette, sort, is_builtin, is_default, updated_at)`
- `layout_presets(id TEXT PK, name, paper, ink, accent, font, sizes TEXT, sort, is_builtin, is_default, updated_at)`

内置画风（`watercolor` / `cartoon` / `fairytale`）和内置版式（`default` / `warm` / `night`）在 schema 升级（v10）时用 `INSERT OR IGNORE` 写入，取值来自现有代码常量；它们只作为种子，运行期不再读代码常量。内置 id 沿用旧值，旧草稿/绘本的引用无需迁移。`is_default` 标在 `watercolor` 与 `default` 上。

为什么不用 `app_settings` JSON：预设要按 id 引用、校验存在性、排序、判默认、增删改，独立表更直接，也避免把结构塞进字符串 key。`is_default` 不提供界面切换，默认预设不可删、但内容可编辑。

新建 id 用 `createWorkspaceId("style")` / `createWorkspaceId("layout")`；删除保护（默认不可删、每类至少留一个）放在存储层的同一事务里校验，不靠前端禁用按钮。

**内置预设恢复默认**：`is_builtin` 行保留初始种子值（代码常量中），后台对内置预设提供“恢复内置默认”，直接把该行字段写回初始值；自定义预设没有这个操作。

### D2 · 画风预设承载全部画风提示词片段

画风预设包含 `spine`（主画风说明）、`styleLock`（造型锁定）、`palette`（调色锁定）。`draft-illustration-prompt.ts`、`character-reference-prompt.ts`、`story-generator.ts`、`story-visual-bible.ts` 改为经统一的 `resolveStylePreset(id)` 取值：查不到或数据库不可用时回落默认画风（与提示词模块测试模式的安全回落一致）。`IllustrationStyle` 从联合类型改为字符串（预设 id），draft-store/book-store 的合法值校验改为检查预设是否存在，缺失则回落默认。

草稿工作区 `Cast.tsx` 的画风选择器不再读 `ILLUSTRATION_STYLES`，改从预设列表渲染名称；demo 图片的 `getPalette(style)` 只用于无 provider 的占位图，保持现状即可，不随自定义预设变化。

### D3 · 版式预设 token 与字号统一供 Web/PDF 消费

版式预设的 `sizes` 存 JSON：`{ body, coverTitle, coverSummary, backText, brand }`（单位 pt），默认取现有 `BOOK_LAYOUT` 字号。模板 `BookPageStyleTokens` 由颜色 + 字体 + 字号组成（含字体栈 `BOOK_FONT_STACKS[tokens.font]`）。

- Web：`PageFrame` 接收解析后的 tokens，把五项字号换算成 `cqw`（1cqw = 4.195pt）写入 CSS 变量，替换当前写死的 `3.34cqw` / `8.1cqw` 等字号；主标签用 `brand` 字号，封面/封底保持一致。
- PDF：`book-pdf.ts` 的封面、封底、内页、空白页都从 tokens 取字号，主标签字号用 `brand`，副标签沿用较小的固定比例，消除当前 Web 10pt 与 PDF 12pt 的漂移。
- `BOOK_LAYOUT` 只保留页面几何（A5 尺寸、边距、图位、文本区），不再承载字号。

### D4 · 标签作为独立全局配置，随快照冻结

标签存 `app_settings` 两个 key：`BOOK_LABEL_TEXT`（主标签，默认 `StoryBloom`）、`BOOK_LABEL_NOTE`（封底副标签，默认 `家庭自制绘本`）。读取时 key 缺失用默认值，空字符串表示不渲染。

- `PageFrame` 增加 `label` 入参（`{ text, note }`），封面渲染 `text`（空则不渲染），封底渲染 `text` 与 `note`（各空不渲染）。
- 视频：`StoryVideoPanel` 从绘本快照取主标签传给 `renderStoryVideo` → `StoryVideoComposition`，为空则不渲染水印。
- PDF：封面/封底合成接收标签；元数据 `Author = label.text.trim() || "StoryBloom"`，`Creator` 与 `Producer` 固定 `StoryBloom`。

### D5 · 绘本样式快照 `books.layout_style`

`books` 表新增 `layout_style TEXT`（登记到 `ADDED_COLUMNS`），发布时写入：

```
{
  paper, ink, accent, font,
  sizes: { body, coverTitle, coverSummary, backText, brand },
  label: { text, note }
}
```

发布时用当前版式预设（按草稿 `theme` 解析，缺失回落默认）和当前标签配置生成并写入。阅读器、PDF、视频一律只读该快照，不读预设表、不读 `app_settings`。`books.theme` / `books.style` 保留为预设引用，仅在 `createDraftFromBook` 时使用（查当前预设，缺失回落默认）。

旧书在 schema v10 升级事务里按迁移时的版式预设与标签回填 `layout_style`；回填后不再受后续预设/标签编辑影响。迁移前已有行不会丢失原有主题外观。

### D6 · 草稿只存引用、服务端解析后下发

草稿继续存 `theme` / `style` id。读取草稿时，服务端把引用解析成 `layoutStyle`（tokens）与标签（当前全局标签）随草稿响应返回，`Studio` 的 `PageFrame` 直接用解析结果渲染；保存切换时校验新 id 必须存在预设表。若引用已被删，读时回落默认并正常展示，不报错，也不强制改写存储中的旧 id（用户下次切换时才覆盖）。

草稿工作区需要可选预设列表：新增登录后可访问的只读接口 `GET /api/book-styles`，返回画风预设 `{ id, name }[]` 与版式预设 `{ id, name, tokens }[]`（含当前解析值，方便切换即渲染）。管理端接口与管理页不依赖这个公开接口。

### D7 · 后台「样式」分区与接口

`AdminShell` 导航在「系统」前加「样式」（`/admin/styles`），页面顶部三页签：画风预设、版式预设、标签。列表只做浏览与常用操作（新增按钮、每行编辑/删除），编辑与新增走右侧抽屉；版式预设抽屉带实时 A5 小样预览；内置项抽屉提供“恢复内置默认”。

接口（全部 `requireAdmin`，`force-dynamic` + no-store）：

- `GET/POST/PUT/DELETE /api/admin/style-presets`（PUT 带 `id`，`reset: true` 恢复内置默认）
- `GET/POST/PUT/DELETE /api/admin/layout-presets`
- `GET/PUT /api/admin/book-label`

校验：名称 1–40 字；画风四段文本必填；版式色值为 `#rgb`/`#rrggbb`，字体枚举合法，字号在允许区间（正文 8–24、封面标题 16–60、封面摘要 7–24、封底正文 8–24、标签 6–20 pt）；标签最长 40 字、可为空。

### D8 · 迁移与兼容

- `SCHEMA_VERSION` 升到 10；`SCHEMA_STATEMENTS` 加两张预设表；`ADDED_COLUMNS` 加 `books.layout_style`。
- `ensureSchema` 事务里按顺序：建表/补列 → 种子内置预设（`INSERT OR IGNORE`）→ 为 `layout_style IS NULL` 的 books 用当前预设/标签解析回填 → 更新 schema_version。已是 v10 的库不会再跑这些步骤，后台后来的编辑不会被覆盖。
- 保留旧 `theme`/`style` 列与旧 id；回滚到旧代码时，自定义预设因旧代码不认识会回落默认版式，仅影响回滚期间的显示，数据不丢。

## Risks / Trade-offs

- [后台改默认预设导致所有草稿一起变样] → 符合“草稿随预设走”的约定；已发布绘本有快照不受影响，界面在标签页签写明快照规则。
- [提示词构造器改为查库，纯函数测试变复杂] → 解析器在无数据库/测试环境回落内置种子，纯构造器可接收已解析的提示词文本；只新增少量集成测试访问真实表。
- [快照增加重复 JSON 占用] → 单本约数百字节，可忽略；换取了完全不依赖预设表。
- [字体只支持两套栈] → 明确作为非目标；避免容器无字体导致 Web/PDF 回退不一致。
- [标签过长可能破坏封面版式] → 校验最长 40 字；沿用现有居中省略/换行策略，后续如有需要再调。
- [Web 字号换算 cqw 后与 PDF 仍有细微差别] → 以 pt 为准统一换算（1cqw = 4.195pt），用同一份字号 token，差异仅来自渲染器取整。

## Migration Plan

1. 升级 schema 到 v10：建预设表并写种子，给 `books` 加 `layout_style`，回填旧书快照。
2. 上线即按当前内置预设与默认标签生效；后台可立即编辑或新增预设。
3. 回滚：新表和新列保留，旧代码忽略它们；旧代码读 `books.theme` 渲染，自定义预设会回落默认，不影响数据完整性。
