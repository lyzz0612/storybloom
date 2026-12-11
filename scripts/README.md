# StoryBloom 运维脚本

本目录只保留与当前站点形态相关的三个脚本。绘本馆内容生产线（草稿生成、审校联系表、批量导入、小程序导出）已随 386 本馆藏一并移除。

## check-production-readiness.ts — 生产配置检查

在部署前检查 Reliable Generation 所需的生产环境基线：

```bash
npm run check:production
```

脚本只读取当前进程中的环境变量，不联网、不调用 provider 或 Supabase，也不会打印 secret 值。它报告的是 `configurationReady`；为兼容保留的 `ok` 只是同义字段，`productionVerified` 始终为 `false`。生产环境必须配置一组且仅一组完整的共享持久化配对：`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`，或 `KV_REST_API_URL` + `KV_REST_API_TOKEN`；缺失、混用或同时配置两组会返回失败。通过检查不等于生产部署或真实 provider 已验证，部署后仍需按根目录 README 的 smoke 清单人工验收。

## generate-featured-audio.mjs — 示例绘本朗读音频

为首页三本示例绘本重新生成中文朗读 MP3，输出到 `public/sample-books/audio/<id>/zh.mp3`。使用仓库内置的 Edge TTS 链路，不需要额外 API key：

```bash
npm run audio:generate-featured
```

覆盖写入前会校验时长与解码结果；生成后请确认三本示例仍能在阅读器里正常连播。

## create-custom-book-codes.mjs — 定制绘本兑换码

为定制绘本工作台生成一次性兑换码，明文与签发记录写入 `.private/custom-book-codes/`（已被 git 忽略，绝不提交），同时写入选定的 Supabase 表。需要本机 `.env.local` 中存在 Supabase URL 与 service-role key：

```bash
node scripts/create-custom-book-codes.mjs --count 10 --days 90
```

支持 `--count`、`--days`、`--user`，以及批量的 `--revoke-batch <id>` 与 `--status-batch <id>`；签发记录用于核对兑换码是否已被使用。
