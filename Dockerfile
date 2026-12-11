# syntax=docker/dockerfile:1
# 构建前端（需要 devDependencies）
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
RUN ./node_modules/.bin/esbuild scripts/lib/kernel-entry.ts --bundle --platform=node --format=esm --target=node20 --main-fields=module,main --outfile=.tmp/geometry-kernel.bundle.mjs

# 运行镜像：只保留服务端与 dist，SQLite 数据放在 /data
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    STRU_DATA_DIR=/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY server ./server
COPY shared ./shared
COPY docs/AI.md ./docs/AI.md
COPY --from=build /app/.tmp/geometry-kernel.bundle.mjs ./server/ai/geometry-kernel.bundle.mjs
EXPOSE 8787
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--experimental-sqlite", "server/index.js"]
