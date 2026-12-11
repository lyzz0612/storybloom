# Tasks

## 1. Admin session

- [ ] 1.1 新增管理员会话模块：cookie 内容为 `HMAC(ADMIN_COOKIE_SECRET, ADMIN_PASSWORD)`
- [ ] 1.2 新增 `requireAdmin(request)`，用于 `/admin/*` 与 `/api/admin/*`
- [ ] 1.3 cookie 名使用独立命名空间 `sb_admin`，属性 httpOnly、SameSite=Lax、非 localhost 时 Secure
- [ ] 1.4 新增 `ADMIN_PASSWORD`、`ADMIN_COOKIE_SECRET` 环境变量并在启动时校验非空

## 2. Admin shell

- [ ] 2.1 新增 `/admin` 页面：未认证显示口令表单，认证后显示管理界面
- [ ] 2.2 后台样式使用独立命名空间，不与用户页样式互相影响
- [ ] 2.3 登录接口按 IP 限速，失败次数增加时延迟递增
- [ ] 2.4 登出清除 `sb_admin` cookie

## 3. User management

- [ ] 3.1 用户列表：用户名、显示名、停用状态、每日额度、绘本数量、创建时间
- [ ] 3.2 新建用户：用户名 + 初始密码，校验用户名唯一
- [ ] 3.3 重置密码：设置新密码后删除该用户全部会话
- [ ] 3.4 停用 / 启用：翻转 `disabled`，停用时同时删除该用户全部会话
- [ ] 3.5 删除用户：先删媒体目录，再删数据库行（级联带走绘本、资产、会话、配额）
- [ ] 3.6 调整单个用户的每日额度

## 4. Model configuration

- [ ] 4.1 新增 `app_settings` 表：`key`、`value`、`is_secret`、`updated_at`
- [ ] 4.2 新增 AES-256-GCM 加解密模块，主密钥来自 `STORYBLOOM_MASTER_KEY`
- [ ] 4.3 配置项：文本接口地址、文本 API key、文本模型名、图片 provider 顺序、各图片 provider key
- [ ] 4.4 配置读写带 30 秒进程内缓存，保存后立即清缓存
- [ ] 4.5 `getStoryTextEndpoint()` 改为配置优先、环境变量兜底
- [ ] 4.6 图片 provider 解析同样接入配置读取
- [ ] 4.7 后台配置页显示密钥明文并提供复制

## 5. Boundary

- [ ] 5.1 除 `/admin/*` 与 `/api/admin/*` 外，携带 `sb_admin` 的请求按游客处理
- [ ] 5.2 确认仅持管理员会话请求 `POST /api/generate` 返回 401

## 6. Verify

- [ ] 6.1 正确口令进入后台，错误口令被拒绝
- [ ] 6.2 后台新建的用户可登录并生成绘本
- [ ] 6.3 修改 `ADMIN_PASSWORD` 并重启后，旧管理员 cookie 被拒绝
- [ ] 6.4 删除一个有绘本的用户，确认媒体目录被清空、无法登录
- [ ] 6.5 修改文本接口地址后，下一次生成使用新地址
- [ ] 6.6 只取走数据库文件、不提供主密钥时，无法还原模型密钥明文
- [ ] 6.7 后台配置页可看到并复制完整密钥值