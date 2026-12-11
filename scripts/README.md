# StoryBloom 运维脚本

本目录只保留一个脚本。绘本馆内容生产线、生产配置检查与定制绘本兑换码脚本已随对应功能移除；自托管的就绪判断见 [自托管部署说明](../docs/self-host-deploy.md) 与 `GET /api/health`。

## generate-featured-audio.mjs — 示例绘本朗读音频

为首页三本示例绘本重新生成中文朗读 MP3，输出到 `public/sample-books/audio/<id>/zh.mp3`。使用仓库内置的 Edge TTS 链路，不需要额外 API key：

```bash
npm run audio:generate-featured
```

覆盖写入前会校验时长与解码结果；生成后请确认三本示例仍能在阅读器里正常连播。
