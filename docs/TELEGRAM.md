# Как запустить Rubato в Telegram — пошагово

Telegram открывает Mini App только по адресу **https://**. Поэтому приложение должно работать на сервере, доступном из интернета. Есть два пути:

- **А. Быстрый тест (30 минут, без домена)** — бесплатный туннель Cloudflare. Адрес меняется при перезапуске туннеля.
- **Б. Постоянный запуск** — VPS + свой домен, HTTPS настраивается сам.

---

## Шаг 1. Создайте бота (одинаково для обоих путей)

1. Откройте в Telegram **@BotFather** → `/newbot`.
2. Придумайте имя (например, «Rubato Music») и username, оканчивающийся на `bot` (например, `rubato_music_bot`).
3. BotFather пришлёт **токен** вида `123456789:AA…`. Сохраните его — это пароль от бота, никому не показывайте.
4. Там же включите inline-режим: `/setinline` → выберите бота → введите подсказку «Поиск трека». Это позволит делиться треками в любом чате через `@ваш_бот`.

## Шаг 2. Подготовьте сервер

Подойдёт любой VPS с Ubuntu 22.04+, 2 ГБ RAM и 20+ ГБ диска (Hetzner, Timeweb, Selectel, DigitalOcean и т.п.).
Для быстрого теста можно взять и свой компьютер с установленным Docker Desktop.

```bash
# на сервере (Ubuntu): установить Docker
curl -fsSL https://get.docker.com | sh
# загрузить проект (архив rubato.zip) и распаковать
unzip rubato.zip && cd rubato
cp .env.example .env
```

## Шаг 3. Заполните `.env`

Откройте `.env` в редакторе (`nano .env`) и заполните:

| Переменная | Что вписать |
|---|---|
| `BOT_TOKEN` | токен от BotFather |
| `BOT_USERNAME` | username бота без `@` |
| `JWT_SECRET`, `MEDIA_SECRET`, `ADMIN_JWT_SECRET`, `POSTGRES_PASSWORD`, `S3_SECRET_KEY` | разные случайные строки — каждую сгенерируйте командой `openssl rand -base64 48` |
| `ADMIN_PASSWORD_HASH` | см. ниже |
| `JAMENDO_CLIENT_ID` | (необязательно) для готового каталога музыки — см. шаг 7 |
| `DOMAIN` | ваш домен (путь Б) или адрес туннеля (путь А) |

Пароль администратора:
```bash
docker compose build server
docker compose run --rm server node -e "console.log(require('bcryptjs').hashSync(process.argv[1],12))" 'придумайте-надёжный-пароль'
```
Скопируйте полученную строку в `ADMIN_PASSWORD_HASH`, **заменив каждый символ `$` на `$$`**.

## Шаг 4А. Быстрый тест через туннель (без домена)

```bash
# 1) поднимаем туннель и узнаём адрес
docker compose -f docker-compose.yml -f docker-compose.tunnel.yml up -d tunnel
docker compose -f docker-compose.yml -f docker-compose.tunnel.yml logs tunnel | grep trycloudflare
#   → https://random-words-1234.trycloudflare.com
# 2) впишите в .env:  DOMAIN=random-words-1234.trycloudflare.com   (без https://)
#    и поставьте      BOT_MODE=polling
# 3) запускаем всё остальное
docker compose -f docker-compose.yml -f docker-compose.tunnel.yml up -d --build
```

## Шаг 4Б. Постоянный запуск со своим доменом

1. Купите домен (или используйте поддомен) и в DNS создайте запись **A** → IP вашего сервера. Например, `music.example.com`.
2. В `.env`: `DOMAIN=music.example.com`, `BOT_MODE=webhook`, `BOT_WEBHOOK_SECRET=` (любая случайная строка).
3. Откройте на сервере порты 80 и 443 и запустите:
```bash
docker compose up -d --build
```
Caddy сам получит HTTPS-сертификат. Бот сам зарегистрирует вебхук, команды и кнопку «Музыка» в меню чата.

Проверка: `https://ваш-домен/api/health` должен ответить `{"ok":true}`.

## Шаг 5. Привяжите Mini App в BotFather

1. `@BotFather` → `/mybots` → ваш бот → **Bot Settings → Configure Mini App → Enable Mini App** → вставьте `https://ваш-домен`.
   После этого в профиле бота появится кнопка «Открыть», а ссылки `t.me/ваш_бот?startapp=…` будут открывать нужный трек сразу в приложении. Поставьте в `.env` `BOT_MAIN_APP=true` и перезапустите: `docker compose up -d`.
2. Вход на компьютере через виджет Telegram: `/setdomain` → ваш бот → `ваш-домен`.
   (Без этого вход на ПК всё равно работает: команда `/login` в боте присылает одноразовую ссылку.)

## Шаг 6. Проверьте

1. Откройте бота в Telegram → `/start` → **🎧 Открыть музыку**.
2. Пришлите боту MP3 → подтвердите права → через несколько секунд придёт «✅ добавлено в библиотеку».
3. В приложении: **Профиль → Оформление** → выберите анимированный фон.
4. Откройте `https://ваш-домен/admin` → войдите логином `ADMIN_USERNAME` и паролем из шага 3.

## Шаг 7. Наполните каталог готовыми песнями

**Вариант 1 — Jamendo (сотни тысяч легальных треков под Creative Commons):**
1. Зарегистрируйтесь на <https://devportal.jamendo.com>, создайте приложение, скопируйте **Client ID**.
2. Впишите в `.env`: `JAMENDO_CLIENT_ID=…` и перезапустите `docker compose up -d`.
3. Админ-панель → **Каталог** → отметьте жанры → «Импортировать». Треки скачаются в фоне (только те, где автор разрешил скачивание), с обложками, жанром, настроением, автором и лицензией.
   Учтите: часть треков Jamendo под лицензией NonCommercial — их можно использовать в бесплатном сервисе; для платного или рекламного проекта нужна коммерческая лицензия Jamendo.

**Вариант 2 — свои файлы, на которые у вас есть права:**
```bash
# положите mp3 (и обложки song.jpg рядом с song.mp3) в папку ./music на сервере
docker compose run --rm -v "$PWD/music:/music" server node dist/import-folder.js /music \
  --license "CC BY 4.0" --license-url https://creativecommons.org/licenses/by/4.0/ --confirm-rights
```
Метаданные по каждому файлу можно задать в `music/catalog.json` (формат — в `server/src/import-folder.ts`).

## Шаг 8. Добавьте свои фоны

- Без пересборки: админ-панель → **Фоны** → «Выбрать файл». Видео и GIF станут лёгким MP4 без звука, картинки — WebP. Фон сразу появится у всех в «Оформлении».
- Вместе с приложением: положите файлы в `web/public/backgrounds/` и опишите их в `manifest.json` (пример в README той же папки), затем `docker compose up -d --build web`.

## Частые проблемы

| Симптом | Решение |
|---|---|
| Кнопка в боте открывает браузер, а не Mini App | `DOMAIN` должен быть https-адресом, проверьте `.env` и перезапустите `server` |
| «Подпись Telegram недействительна» | `BOT_TOKEN` в `.env` не совпадает с ботом, из которого открыто приложение |
| Бот молчит | `docker compose logs server` — чаще всего неверный токен или порт 443 закрыт (для webhook) |
| Файл из чата больше 20 МБ не принимается | ограничение Telegram для ботов; загружайте через приложение или поднимите локальный Bot API (README) |
| Туннель сменил адрес | обновите `DOMAIN` в `.env` и `docker compose -f docker-compose.yml -f docker-compose.tunnel.yml up -d` |
