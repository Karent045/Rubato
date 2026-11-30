# Clip Farm — серверный режим (VPS / домашний сервер / Oracle Always Free).
# Сборка:  docker build -t clipfarm .
# Запуск:  docker compose up -d   (см. docker-compose.yml)

FROM node:22-slim AS web
WORKDIR /src
COPY app/package.json app/package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY app/ ./
RUN npx vite build

FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    CLIPFARM_HOST=0.0.0.0 PORT=8765 \
    CLIPFARM_DATA_DIR=/data CLIPFARM_WEB_DIR=/app/web \
    TZ=Europe/Berlin
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg tzdata ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/ ./backend/
RUN pip install ./backend && mkdir -p /data
COPY --from=web /src/dist ./web
# Без отдельного пользователя: подключаемый диск Render (/data) принадлежит root.
VOLUME ["/data"]
EXPOSE 8765
HEALTHCHECK --interval=60s --timeout=5s CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:'+__import__('os').environ.get('PORT','8765')+'/api/auth/status')" || exit 1
# пароль обязателен: без CLIPFARM_PASSWORD сервер не стартует на 0.0.0.0
CMD ["python", "-m", "clipfarm"]
