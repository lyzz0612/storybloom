# Design

## Context

- 根布局 `src/app/layout.tsx` 只挂 `Providers`、`GlobalMiniAudioPlayer`、`FamilyPlatformNav`，没有任何布局容器。
- `FamilyPlatformNav` 是唯一跨页组件，但 CSS 里默认 `display:none`，只在 `@media (max-width: 680px)` 变成固定底栏。
- 桌面首页另有一套导航写在 `HomeExperience` 顶栏（精品绘本 / 成长记录 / 我的），与底栏项不同。
- `/user` 有自己的 `AccountShell`（248px 侧栏 + 顶栏），并在 ≤980px 把侧栏转成横向 pill 条，于是手机上出现「pill 条 + 固定底栏」两条导航。
- `globals.css` 10545 行、43 个 media query、断点有 560/581/620/640/680/700/720/860/920/980/999 等十余种。

## Goals / Non-Goals

**Goals:**

- 一个 `nav.ts` 决定根导航，两端只做呈现。
- 两套外壳各自独立实现交互模型，页面不感知外壳。
- 首帧确定外壳，无闪烁。
- 建立令牌与基础组件层，后续页面直接复用。

**Non-Goals:**

- 不在本变更内重写任何业务页面内容；页面分批在后续变更迁入。
- 不处理主题色以外的品牌视觉细化。
- 不改管理后台的布局。

## Decisions

### 1. 路由组承载「有没有壳」

```
src/app/
  layout.tsx              # html/body、Providers、令牌、首帧 data-shell 探测
  (bare)/                 # 无壳：/、/en、/gifts/*、/login、/install、/about、/privacy
  (app)/                  # 有壳
    layout.tsx            # <AppShell>{children}</AppShell>
    ...（后续变更填充 moments/stories/drafts/books/characters/settings、创作）
  admin/                  # 保持现有独立布局
```

- 理由：壳的有无是路由级属性，用路由组表达最直接，且不需要在每个页面判断路径。
- 替代方案：在外壳里按 pathname 判断排除 —— 会把「哪些页面不套壳」散成 if 条件。

### 2. 首帧用内联脚本写 `data-shell`

```tsx
<script dangerouslySetInnerHTML={{__html:
  `document.documentElement.dataset.shell =
     matchMedia('(min-width:1024px)').matches ? 'desktop' : 'mobile'`}} />
```

`AppShell` 通过 `useSyncExternalStore` 订阅同一判定，CSS 也能直接 `[data-shell="desktop"] .sidebar {...}`。

- 理由：服务端不知道视口，若靠 hydration 决定会出现「先渲染一套再换」的闪烁。
- 替代方案：两套外壳都渲染、用 CSS 隐藏 —— DOM 翻倍，页面重，且无障碍树会出现重复导航。

### 3. 只用一套断点：1024px

外壳切换只在 1024px 一处判定；页面内部不再按宽度分叉布局，宽度适配交给弹性布局与容器查询。

- 理由：现有十余个断点是「每个页面自己猜」的产物，是布局不一致的根源。
- 例外：`/admin` 保持现有后台样式，不参与外壳断点。

### 4. 交互差异放在两个外壳里，而不是页面里

同一条路由在两端的差异由外壳承担：

| 能力 | 桌面 | 手机 |
|---|---|---|
| 详情呈现 | 右侧抽屉/分栏 | 整页推进 |
| 次要操作 | 顶栏按钮 + 抽屉 | 底部 Sheet |
| 列表 | 表格/栅格 + 行内操作 | 卡片整块可点 |
| 返回 | 面包屑 | 顶栏返回 + 手势 |

页面只渲染内容语义（列表、详情、表单），不关心呈现方式。

### 5. 令牌先行，页面样式不许写断点

`src/ui/tokens.css` 定义颜色、间距、字号、圆角、阴影、动效时长。页面样式 MUST 只引用令牌变量；密度与布局差异由外壳给出的容器类决定。

### 6. 基础组件是最小集

`Button`、`IconButton`、`Field`、`Sheet`、`Drawer`、`List`、`ListRow`、`EmptyState`、`PageHeader`、`Toast`、`Segmented`、`Tabs`。只在这些组件里出现交互与无障碍细节。

## Risks / Trade-offs

- **迁移期两套壳并存**：旧页面在 `(bare)` 之外仍保留自己的布局，可能出现「新壳 + 旧页」的错位。缓解：`(app)` 先只放 `创作` 一个落地页验证，其余页面在原位置保留到各自变更迁入。
- **`data-shell` 依赖内联脚本**：CSP 若收紧会失效。缓解：脚本极短且无外链，必要时改用 nonce。
- **1024px 单断点**：窄桌面（如 900px 窗口）会拿到手机壳。可接受，且比现在十余个断点更可预测。
- **`globals.css` 短期不会变小**：本变更只新增令牌与外壳样式，不删除旧样式，体积在 `retire-legacy-ui` 才下降。
