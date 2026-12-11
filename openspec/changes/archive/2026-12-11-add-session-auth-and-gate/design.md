# Design

## Context

- 现有身份来自 Supabase Auth：登录由浏览器直连 Supabase 完成（`AuthProvider.tsx` 用 `signInWithOtp` / `signInWithPassword`），服务端通过 `getAuthenticatedUser(request)` 校验 Bearer access token。
- `signInWithOtp` 带 `shouldCreateUser: true`，等于"输入邮箱即可自助注册"，与"只能管理员建号"直接冲突。
- 43 处调用 `getAuthenticatedUser` / `requireAuthenticatedUser`，分布在各 API 路由；`/api/generate` 的主生成路径没有登录校验，只有家庭角色分支有。
- `story-asset-principal.ts`（132 行）把登录用户 ID 或匿名 cookie 派生为 HMAC 主体，用于临时资产归属；登录成为硬前提后这套抽象失去意义。
- Next.js 的 `middleware.ts` 运行在 edge runtime，**无法访问 `better-sqlite3`**。这直接决定页面门的位置。

## Goals / Non-Goals

**Goals:**

- 账号只能由管理员创建，密码登录，服务端可撤销会话。
- 生成能力与全部用户数据都要求登录。
- 把 43 处调用点的改动限制在 import 层面。

**Non-Goals:**

- 不做邮件验证码、找回密码邮件、第三方登录、多因素认证。
- 不做角色体系：只有"登录用户"和"管理员口令"，没有角色字段。
- 不做 API token / 移动端长期凭据。

## Decisions

### D1 密码用 `node:crypto` 的 `scrypt`，不引入额外依赖

`scrypt` 是标准库能力，参数（N=16384, r=8, p=1）与随机 salt 存库；校验使用 `timingSafeEqual`。自用规模下没有必要引入 argon2 原生模块，多一个原生依赖就多一处镜像构建风险。

### D2 保持 `getAuthenticatedUser` / `requireAuthenticatedUser` 的签名

新模块返回的最小用户形状只需 `{ id: string }`。这样 43 处调用点只改 import 路径，不改判断逻辑，差异面极小，回归风险最低。

替代方案：改成 `getCurrentUser(context)` 之类的新 API。否决理由是它会把 43 处都变成需要逐一复核的改动。

### D3 页面门放在 Node 运行时，middleware 只做粗判

- `middleware.ts`：只检查 cookie 是否存在，缺失则重定向到 `/login?next=...`。不查库。
- 页面组件（Node runtime）：调用会话模块做精确校验（是否过期、用户是否被停用），再决定渲染或重定向。

理由：middleware 在 edge 跑不了 SQLite；而"只判存在"足以挡掉绝大多数匿名访问，剩下的由页面层兜住。**不做**在 middleware 里发内部 HTTP 请求查库的方案——它会给每个请求加一跳，且失败模式更复杂。

### D4 会话存表，cookie 只放随机令牌

`sb_session=<32 字节 base64url>`，库里存 `sha256(token)`。校验时取哈希查 `sessions`，顺带判断 `expires_at` 与 `users.disabled`。登出删行、停用删该用户所有行、管理员可踢人。

集中在一处的好处是"撤销"是 O(1) 且立即生效，不需要 token 黑名单。

### D5 匿名资产主体整块删除

登录成为前提后，资产归属直接就是 `userId`。删除 `story-asset-principal.ts` 及 `STORYBLOOM_ASSET_PRINCIPAL_SECRET`，`temporary-story-asset-store` 的主体参数只接受用户主体。

### D6 配额按用户落库

`generations(user_id, day, count)`，`day` 用固定时区日界（沿用现有实现里的日界计算）。管理员可给单个用户设 `daily_limit`，未设置时用全局默认。

## Risks / Trade-offs

- **cookie 与管理员 cookie 命名空间冲突**：用户用 `sb_session`，管理员用 `sb_admin`，校验函数分开，避免"管理员 cookie 被误认成用户"。
- **停用用户的存量会话**：停用必须同时删会话行；只翻 `disabled` 标记不够，因为页面层可能缓存了未查询状态。任务里显式列出"停用 = 翻标记 + 删会话"。
- **登录页与 `next` 参数**：重定向必须只接受站内相对路径，防止开放重定向。
- **首屏变慢**：登录态校验需要查一次库，页面从纯静态变为动态渲染。自用规模可忽略，但要避免在每次请求上重复查同一会话（请求内缓存）。