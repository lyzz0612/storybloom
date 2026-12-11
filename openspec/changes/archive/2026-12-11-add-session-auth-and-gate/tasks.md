# Tasks

## 1. Account tables

- [x] 1.1 新增 `users` 表：`id`、`username` 唯一、`password_hash`、`display_name`、`disabled`、`daily_limit`、`created_at`、`created_by`
- [x] 1.2 新增 `sessions` 表：`token_hash` 唯一、`user_id`、`expires_at`、`created_at`、`last_seen_at`
- [x] 1.3 新增 `generations` 表：`user_id`、`day`、`count`，唯一键为 `(user_id, day)`
- [x] 1.4 密码哈希用 `node:crypto` 的 `scrypt` + 随机 salt，校验用 `timingSafeEqual`

## 2. Session module

- [x] 2.1 新增会话模块 `src/lib/auth/session.ts`，导出 `getAuthenticatedUser(request)` 与 `requireAuthenticatedUser(request)`，返回 `{ id, username, displayName, dailyLimit }`
- [x] 2.2 登录：校验用户名与密码，创建会话行，设置 `sb_session` cookie（httpOnly、SameSite=Lax；按 `x-forwarded-proto` 判断 HTTPS 时加 Secure，兼容反代）
- [x] 2.3 登出：删除会话行并清 cookie
- [x] 2.4 请求内缓存会话查询结果，避免同请求重复查库
- [x] 2.5 校验时同时判断 `expires_at` 与 `users.disabled`

## 3. Switch call sites

- [x] 3.1 全局替换 `@/lib/supabase/server-auth` 的 import 到新模块（实际 14 处，其余调用点已在变更 ① 随功能删除）
- [x] 3.2 逐处确认返回形状兼容（原 `User` 只用到 `.id`）
- [x] 3.3 删除 `src/lib/supabase/` 与 `AuthProvider.tsx` 中的 Supabase 客户端
- [x] 3.4 登录页改为提交 `/api/auth/login`，移除验证码与密码重置入口

## 4. Gate generation

- [x] 4.1 `/api/generate` 主路径新增 `requireAuthenticatedUser`，未登录返回 401
- [x] 4.2 `/api/illustration`、`/api/audio`、`/api/character-recognition` 同样要求登录
- [x] 4.3 删除 `STORYBLOOM_ASSET_PRINCIPAL_SECRET` 与匿名 cookie；`story-asset-principal.ts` 缩为用户 id 的稳定哈希，导出名保留以免改动调用点
- [x] 4.4 临时资产存储的主体参数只接受用户主体

## 5. Page gating

- [x] 5.1 `middleware.ts` 只检查 `sb_session` cookie 是否存在，缺失则重定向到 `/login?next=<站内相对路径>`
- [x] 5.2 `/me/*`、`/family`、`/growth/*` 页面在 Node 运行时做精确会话校验，失败重定向
- [x] 5.3 `next` 参数只接受站内相对路径，拒绝外部链接
- [x] 5.4 确认首页、关于、隐私、安装、登录页在匿名下可访问

## 6. Quota per user

- [x] 6.1 配额计数键从 `ip|fingerprint` 改为 `user_id`
- [x] 6.2 读取 `users.daily_limit`，未设置时回退全局默认值
- [x] 6.3 前端的「剩余次数」显示改为来自服务端

## 7. Verify

- [x] 7.1 未登录请求 `POST /api/generate` 返回 401（在读请求体之前拒绝，不创建任务、不占额度）
- [x] 7.2 未登录访问 `/me/books` 得到重定向而非页面内容
- [x] 7.3 登录后生成一本绘本成功
- [x] 7.4 登出后同一 cookie 请求被拒绝
- [x] 7.5 停用用户后其旧 cookie 立即被拒绝
- [x] 7.6 两个用户从同一网络登录，配额互不影响（mama 额度 2 用完后 429，papa 仍 200）