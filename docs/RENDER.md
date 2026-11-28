# Запуск на Render

На Render приложение работает как **один Docker-сервис** (`Dockerfile.render`): внутри него API, Telegram-бот, обработчик FFmpeg и сайт, у всего один адрес `https://<имя>.onrender.com`. Миграции базы применяются автоматически при старте.

Нужно: аккаунт GitHub, Postgres на Render (у вас уже есть) и бесплатное хранилище файлов Cloudflare R2. Файловая система Render не годится для музыки: на бесплатном тарифе она стирается при каждом перезапуске.

## 1. Залейте код на GitHub

Render собирает приложение из репозитория. Создайте **приватный** репозиторий, например `rubato`, и загрузите туда содержимое папки `rubato` из архива (именно содержимое — `render.yaml` должен лежать в корне репозитория).

Проще всего через [GitHub Desktop](https://desktop.github.com): File → Add local repository → выберите распакованную папку → Publish repository (галочка Private).

Или в терминале:
```bash
cd rubato
git init && git add . && git commit -m "Rubato"
git branch -M main
git remote add origin https://github.com/<ваш-логин>/rubato.git
git push -u origin main
```
Файл `.env` с секретами в репозиторий не попадает (он в `.gitignore`), так и должно быть.

## 2. Создайте хранилище Cloudflare R2 (бесплатно до 10 ГБ)

1. <https://dash.cloudflare.com> → **R2 Object Storage** → **Create bucket** → имя `rubato` (доступ оставьте приватным).
2. R2 → **Manage R2 API Tokens** → **Create API token** → права **Object Read & Write** только для бакета `rubato`.
3. Сохраните **Access Key ID**, **Secret Access Key** и адрес **S3 endpoint** вида `https://<account-id>.r2.cloudflarestorage.com`.

## 3. Создайте сервис на Render

### Вариант А — Blueprint (создаст сервис и новую базу)
Dashboard → **New → Blueprint** → выберите репозиторий → Render прочитает `render.yaml` и спросит значения:

| Переменная | Значение |
|---|---|
| `BOT_TOKEN` | токен от @BotFather |
| `BOT_USERNAME` | username бота без `@` |
| `ADMIN_PASSWORD` | пароль для `/admin` (логин — `admin`) |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | из шага 2 |
| `JAMENDO_CLIENT_ID` | необязательно — для готового каталога |

Секреты (`JWT_SECRET` и др.) Render сгенерирует сам.

### Вариант Б — с вашей существующей базой
1. Dashboard → **New → Web Service** → выберите репозиторий.
2. **Language: Docker**, **Dockerfile Path:** `./Dockerfile.render`, регион — тот же, что у базы (желательно Frankfurt), тариф — ваш платный.
   Если ваш нынешний сервис создан не как Docker, создайте новый, а старый удалите, чтобы не платить за два.
3. **Health Check Path:** `/api/health`.
4. **Environment** — добавьте переменные:

| Переменная | Значение |
|---|---|
| `DATABASE_URL` | вашей базы: страница базы → **Connections → Internal Database URL** |
| `NODE_ENV` | `production` |
| `BOT_TOKEN`, `BOT_USERNAME` | из @BotFather |
| `BOT_MODE` | `webhook` |
| `BOT_WEBHOOK_SECRET`, `JWT_SECRET`, `MEDIA_SECRET`, `ADMIN_JWT_SECRET` | разные длинные случайные строки (кнопка **Generate** у переменной) |
| `ADMIN_PASSWORD` | пароль админ-панели |
| `STORAGE_DRIVER` | `s3` |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | из шага 2 |
| `S3_REGION` | `auto` |
| `WORKER_CONCURRENCY` | `1` (для 512 МБ памяти) |
| `JAMENDO_CLIENT_ID` | необязательно |

Адрес сайта указывать не нужно: приложение само берёт его у Render.

5. **Create Web Service** — первая сборка занимает 5–10 минут.

Проверка: `https://<имя>.onrender.com/api/health` → `{"ok":true}`. В логах будет строка `bot webhook registered`.

## 4. Подключите Mini App в Telegram

1. @BotFather → `/mybots` → бот → **Bot Settings → Configure Mini App → Enable Mini App** → `https://<имя>.onrender.com`.
   Затем в Render поставьте переменную `BOT_MAIN_APP=true` — ссылки на треки будут открывать приложение сразу.
2. `/setdomain` → `<имя>.onrender.com` (вход через Telegram на компьютере).
3. `/setinline` — делиться треками через `@бот` в любом чате.
4. Откройте бота → `/start` → **Открыть музыку**.

## Что важно знать про Render
- **Бесплатный web-сервис засыпает** после 15 минут без запросов, первое открытие после сна занимает около минуты. На платном тарифе этого нет.
- **Бесплатная база Postgres удаляется через 30 дней.** Для постоянной работы нужна платная база.
- **Память.** На тарифе 512 МБ держите `WORKER_CONCURRENCY=1`. Если при загрузке больших файлов сервис перезапускается, перейдите на тариф с 2 ГБ.
- **Свой домен:** Settings → Custom Domains, затем обновите адрес в BotFather.
- **Обновления:** каждый `git push` в `main` автоматически пересобирает и выкатывает приложение.
