# Tasks

## 1. 预设数据层与迁移

- [x] 1.1 在 `src/lib/db/schema.ts` 新增 `style_presets`、`layout_presets` 表并升 `SCHEMA_VERSION` 到 10；升级事务内写入内置种子（`watercolor`/`cartoon`/`fairytale`、`default`/`warm`/`night`，取值来自现有常量，`is_default` 标在 `watercolor` 与 `default`）。验证：单测新建库后两表各有 3 行且默认标记唯一
- [x] 1.2 在 `ADDED_COLUMNS` 登记 `books.layout_style`，并把旧书按迁移时版式预设与标签回填快照（仅在列值为空时写，重复打开不覆盖）。验证：旧库 fixture 升级后旧书快照非空，再次初始化不重写；新库不产生空快照
- [x] 1.3 新增预设存储与解析模块（服务端，数据库不可用/测试模式回落内置种子）：列出、读取、解析（未知 id 回落默认）、新增、编辑、删除、恢复内置默认，以及标签读写（`BOOK_LABEL_TEXT` / `BOOK_LABEL_NOTE`，缺省用默认值、空串表示隐藏）。验证：单测覆盖 CRUD、默认与最后一个删除被拒、非法输入被拒、未知 id 回落、内置恢复默认
- [x] 1.4 同步更新预设/快照相关单元的旧测试（原主题表、固定画风集合的断言改为预设解析）。验证：改动涉及的测试文件通过

## 2. 画风预设接入生成

- [x] 2.1 把 `STYLE_SPINES`、`STYLE_LOCKS`、`PALETTE_LOCKS` 改为仅作内置种子，`draft-illustration-prompt.ts`、`character-reference-prompt.ts`、`story-generator.ts`、`story-visual-bible.ts` 改为经解析器取当前画风预设的 `spine` / `styleLock` / `palette`。验证：单测证明修改预设后构造出的提示词包含新文本，未知 id 回落默认
- [x] 2.2 将 `IllustrationStyle` 与草稿/绘本校验从固定联合类型改为预设 id 字符串（存在性校验、缺失回落默认），并更新相关类型引用。验证：`npx tsc --noEmit` 通过，draft-store / book-store 单测覆盖有效与已删预设
- [x] 2.3 草稿 `Cast.tsx` 画风选择器改从预设列表渲染名称，新增预设可被选中并用于后续生成。验证：选择器相关测试或手工验收 + `npx tsc --noEmit`
- [x] 2.4 更新画风相关文档（README / 内容模型说明），描述后台预设与回退规则；验证：文档描述与实现一致

## 3. 版式预设与标签接入渲染

- [x] 3.1 定义版式 token 类型（颜色、字体、五项字号）与标签类型；`PageFrame` 改为接收解析后的 tokens 与 `label`，用 CSS 变量接入五项字号（pt→cqw），主标签支持自定义且空串不渲染、封底副标签可隐藏。验证：组件/单测断言空标签不渲染、字号写入样式；`npx tsc --noEmit` 通过
- [x] 3.2 `Studio` 使用草稿解析后的 tokens 与当前标签渲染预览，`Reader` 使用 `book.layoutStyle` 快照渲染；版式预设选择器改从预设列表读取。验证：相关调用点类型检查通过，手工验收草稿切换/后台修改立即生效、已发布绘本不变
- [x] 3.3 `book-pdf.ts` 的封面、内页、封底、空白页统一从快照 tokens 与标签取颜色/字号/文字；`Author` 跟随主标签（空回落 `StoryBloom`），`Creator` 与 `Producer` 固定 `StoryBloom`。验证：PDF 测试断言标签文本与字号、空标签时不出现主标签、元数据 Author 符合规则
- [x] 3.4 `StoryVideoPanel` 把绘本快照的主标签传给 `renderStoryVideo` 与 `StoryVideoComposition`，水印为空时不渲染。验证：组件测试或手工验收视频水印随标签变化/隐藏
- [x] 3.5 更新版式与标签相关文档；验证：文档与实现一致

## 4. 草稿与绘本流程

- [x] 4.1 草稿读取时把 `theme` / `style` 解析为 `layoutStyle` tokens 与当前标签随响应下发；保存切换时校验新预设 id 存在；引用被删时读时回落默认且不改写旧 id。验证：draft-store 与草稿接口单测覆盖这些路径
- [x] 4.2 `publishBook` 解析当前版式预设与标签写入 `books.layout_style`，保留 `theme`/`style` 引用；阅读与 PDF 只读快照。验证：发布单测 + 单测证明发布后修改/删除预设或标签不改变该书渲染与 PDF 输出
- [x] 4.3 `createDraftFromBook` 用 `books.theme` / `books.style` 查当前预设（缺失回落默认），原绘本内容与快照不变。验证：单测覆盖预设存在与已删两种情况
- [x] 4.4 回归草稿发布、再次编辑相关接口与现有测试。验证：相关测试全部通过

## 5. 后台管理与接口

- [x] 5.1 新增 `/api/admin/style-presets`、`/api/admin/layout-presets`、`/api/admin/book-label` 路由（GET/POST/PUT/DELETE，`PUT` 支持 `reset: true` 恢复内置默认，标签仅 GET/PUT），全部经 `requireAdmin`，带字段校验与 no-store。验证：路由单测覆盖增删改查、401、校验错误与删除保护
- [x] 5.2 新增登录可读的 `GET /api/book-styles`，返回画风预设 `{ id, name }[]` 与版式预设 `{ id, name, tokens }[]` 供草稿选择器使用。验证：接口测试返回当前预设并随后台编辑更新
- [x] 5.3 新增 `/admin/styles` 页面与组件：三个页签（画风预设、版式预设、标签），列表只留常用操作、编辑走右侧抽屉；版式抽屉含实时 A5 小样预览，内置项含恢复默认按钮；`AdminShell` 侧栏在「系统」前加「样式」入口。验证：`npx tsc --noEmit` 通过，手工在后台新增/编辑/删除/清空标签后草稿立即生效、刷新后值仍在
- [x] 5.4 更新后台样式管理相关文档说明；验证：文档与实现一致

## 6. 集成验证

- [x] 6.1 运行 `npx tsc --noEmit`，结果零错误
- [x] 6.2 运行 `pnpm test`，无新增失败
- [ ] 6.3 端到端人工验收：后台改预设、新增/删除预设、清空标签后，草稿实时变化、已发布绘本及其 PDF/视频保持发布时快照；旧书升级后冻结；无法删除默认与最后一个预设
- [x] 6.4 检查 `git diff` 仅包含本变更相关文件，无越界改动
