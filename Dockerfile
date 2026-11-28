# Same as Dockerfile.render — Render uses ./Dockerfile by default.
# All-in-one image for Render (or any single-container host):
# API + Telegram bot + FFmpeg worker + Next.js in one service, one public URL.
FROM node:22-bookworm-slim AS server
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/tsconfig.json ./
COPY server/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS web
WORKDIR /app
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
ENV NEXT_TELEMETRY_DISABLED=1 API_ORIGIN=http://127.0.0.1:4000
RUN npm run build

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates tini && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=server /app/node_modules ./server/node_modules
COPY --from=server /app/dist ./server/dist
COPY server/package.json ./server/
COPY server/migrations ./server/migrations
COPY --from=web /app/.next/standalone ./web
COPY --from=web /app/.next/static ./web/.next/static
COPY --from=web /app/public ./web/public
COPY scripts/render-start.sh ./start.sh
RUN chmod +x start.sh && mkdir -p /tmp/rubato && chown -R node:node /tmp/rubato
USER node
EXPOSE 10000
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["./start.sh"]
