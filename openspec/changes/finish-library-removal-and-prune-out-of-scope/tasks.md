# Tasks

## 1. Baseline

- [x] 1.1 运行 `pnpm install`，确认 `node_modules/.bin/tsc` 存在
- [x] 1.2 记录当前 `npx tsc --noEmit` 与 `pnpm build` 的失败清单，作为基线
- [x] 1.3 `git status` 保存 95 个删除的文件清单，确认没有需要恢复的误删

## 2. Repair library-removal references

- [x] 2.1 `src/middleware.ts`：去掉 `@/lib/library/paths` 依赖，保留 `legacyStoryCreationRedirect`
- [x] 2.2 `src/app/page.tsx` 与 `src/app/en/page.tsx`：改为使用 `SAMPLE_BOOKS` 提供首页展示书
- [x] 2.3 `src/app/sitemap.ts`：移除 library 系列与专题入口，只保留站内保留页面
- [x] 2.4 `src/components/home/HomeExperience.tsx`、`HomeIntroduction.tsx`：移除 `WaitingLibraryShelf` 与 `topic-links` 引用
- [x] 2.5 `src/components/book/BookPreview.tsx`、`SharedStoryReader.tsx`：改用保留的阅读组件
- [x] 2.6 复跑 `npx tsc --noEmit`，确认无指向已删模块的 import

## 3. Remove custom book workbench

- [x] 3.1 删除 `src/app/custom/`、`src/app/api/custom/` 全部路由
- [x] 3.2 删除 `src/lib/custom-book/`（8 个文件）与 `src/lib/custom-workbench.ts`
- [x] 3.3 删除 `CustomWorkbench`、`CustomSampleGallery`、`WorkbenchBook`、`WorkbenchCanvas` 组件
- [x] 3.4 删除迁移 `202609150001_custom_book_workbench.sql`、`202609170001_custom_book_code_security.sql`
- [x] 3.5 移除 `CUSTOM_BOOK_*` 环境变量与 `custom-books` bucket 相关说明
- [x] 3.6 修改 `Footer`、`HomeGiftShowcase`、`IllustratedGift`、`GraduationGift` 中的 `/custom` 链接为无链接文案
- [x] 3.7 删除 `docs/custom-workbench-production.md`、`docs/custom-workbench-prototype.md`

## 4. Remove share links

- [x] 4.1 删除 `src/app/s/[shareId]/` 与 `src/app/api/share/`
- [x] 4.2 删除 `src/lib/share-store.ts`，并清理调用点
- [x] 4.3 删除迁移 `202607210001_shared_stories.sql`
- [x] 4.4 移除客户端「生成分享链接」入口与其文案

## 5. Remove newsletter and daily inspiration

- [x] 5.1 删除 `src/app/api/newsletter/`、`src/app/api/webhooks/resend/`
- [x] 5.2 删除 `src/app/api/cron/`、`vercel.json`
- [x] 5.3 删除 `src/lib/email/`、`src/lib/inspiration/` 及相关页面
- [x] 5.4 删除迁移 `202607120001_newsletter_subscriptions.sql`、`202607130001_daily_story_inspirations.sql`
- [x] 5.5 从 `package.json` 移除 `resend`、`svix` 并重装
- [x] 5.6 移除 `RESEND_*`、`NEWSLETTER_*`、`CRON_SECRET` 环境变量

## 6. Remove Turnstile

- [x] 6.1 删除 `StoryForm.tsx` 与 `MinimalStoryEntry.tsx` 中的 widget、script 加载与 token 状态
- [x] 6.2 删除 `/api/generate` 中的 `verifyTurnstile` 与相关分支
- [x] 6.3 从 `production-readiness.ts` 移除 turnstile 必填项
- [x] 6.4 移除 `NEXT_PUBLIC_TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY`

## 7. Asset slimming

- [x] 7.1 删除 `public/library/`（约 1.1 GB）
- [x] 7.2 删除 `content-drafts/`（约 234 MB）并更新 `.gitignore`
- [x] 7.3 确认 `miniprogram/` 与 `scripts/` 无 Web 端依赖后删除指向已删内容的脚本
- [x] 7.4 更新 README 中关于馆藏、订阅、定制书的章节

## 8. Verify

- [x] 8.1 `npx tsc --noEmit` 退出码 0
- [x] 8.2 `pnpm build` 成功
- [x] 8.3 核对路由表：`/custom`、`/s/*`、`/api/share`、`/api/newsletter/*` 均不存在
- [x] 8.4 核对首页与 3 个礼物页无悬空链接
- [x] 8.5 统计 `public/` 体积，确认低于 150 MB