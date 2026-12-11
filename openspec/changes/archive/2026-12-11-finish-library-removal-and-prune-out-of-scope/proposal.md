# Proposal

## Why

本仓库已删除 386 本静态馆藏，但删除尚未收尾：`src/middleware.ts`、首页、`sitemap.ts` 等 7 处仍在 import 已删除的 `@/lib/library/*`，当前工作区无法通过生产构建。同时，一批范围外功能（定制书、分享链接、邮件订阅、每日灵感、真人验证）在后续自托管迁移中只会成为无谓的迁移面。本变更先把代码面收敛到"范围内功能"，让构建恢复可用，并让后续迁移只需面对保留功能。

## What Changes

- 补齐馆藏移除的引用面：`middleware`、`app/page`、`app/en/page`、`sitemap`、`HomeExperience`、`HomeIntroduction`、`BookPreview`、`SharedStoryReader` 中指向已删模块的引用。
- **BREAKING** 删除定制书工作台：`/custom` 页面、`api/custom/*` 5 个路由、`lib/custom-book/` 8 个文件、4 个组件、5 张表迁移、`custom-books` bucket、`CUSTOM_BOOK_*` 6 个变量、2 篇文档。
- **BREAKING** 删除绘本分享链接：`/s/[shareId]`、`api/share`、`share-store.ts`、`shared_stories` 迁移、`story-shares` bucket。
- **BREAKING** 删除邮件订阅与每日灵感：`api/newsletter/*`、`api/webhooks/resend`、`api/cron/*`、`vercel.json`、3 张邮件表与 1 张灵感表、`Resend` 与 `svix` 依赖。
- **BREAKING** 删除 Cloudflare Turnstile：前端两处 widget、`/api/generate` 的强制校验、`production-readiness` 中的必填项。
- 修正 4 处指向 `/custom` 的悬空入口（`Footer`、`HomeGiftShowcase`、`IllustratedGift`、`GraduationGift`），保留页面本身。
- 瘦身静态资源：移除 `public/library/`（约 1.1 GB）、`content-drafts/`（约 234 MB），以及与已删内容绑定的 `miniprogram/` 与相关 `scripts/`。

## Capabilities

### New Capabilities

- `feature-scope`: 定义本部署对外提供哪些功能、已移除功能的路由与入口不得存在，以及仓库只携带被保留功能的资源。

### Modified Capabilities

无。项目此前没有已归档的 spec。

## Impact

- 代码：删除约 40 个文件与 4 个组件，修改 7 个仍引用已删模块的文件，修改 4 个入口文案。
- 依赖：移除 `resend`、`svix`。
- 数据：删除 9 个迁移文件；不提供数据迁移，因为这些表从未在生产使用。
- 配置：移除约 20 个环境变量（`RESEND_*`、`NEWSLETTER_*`、`CRON_SECRET`、`TURNSTILE_*`、`CUSTOM_BOOK_*`）。
- 资源：仓库体积从约 1.5 GB 降到约 100 MB 量级。
- 前置：本地 `node_modules` 只有 `.pnpm` 没有顶层链接，验收前需先 `pnpm install`。
