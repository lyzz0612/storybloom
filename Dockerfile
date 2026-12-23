# Single-container StoryBloom runtime.
# Debian slim (not alpine) because better-sqlite3 and sharp are native modules.
FROM node:22-bookworm-slim AS base
RUN npm install --global pnpm@12.10.1
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS dependencies
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Next standalone tracing needs real package paths, not links into pnpm's store.
RUN pnpm install --frozen-lockfile --config.node-linker=hoisted

FROM base AS builder
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN pnpm build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    NODE_ENV=production \
    PORT=3000 \
    STORYBLOOM_DATA_DIR=/data

# PDF export renders text through sharp/SVG, which needs fontconfig and CJK fonts.
RUN apt-get update \
    && apt-get install -y --no-install-recommends fontconfig fonts-noto-cjk \
    && fc-cache -f \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd --system --gid 1001 storybloom \
    && useradd --system --uid 1001 --gid storybloom --create-home storybloom

COPY --from=builder --chown=storybloom:storybloom /app/.next/standalone ./
COPY --from=builder --chown=storybloom:storybloom /app/.next/static ./.next/static
COPY --from=builder --chown=storybloom:storybloom /app/public ./public
# Built-in fonts (LXGW WenKai, the two Noto CJK faces, ZCOOL KuaiLe) are read by
# the font route and by fontconfig for PDF export.
COPY --from=builder --chown=storybloom:storybloom /app/assets/fonts ./assets/fonts
COPY --from=builder --chown=storybloom:storybloom /app/docker/boot.cjs ./boot.cjs

RUN mkdir -p /data/db /data/media /data/fonts \
    && chown -R storybloom:storybloom /data

USER storybloom
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "boot.cjs"]
