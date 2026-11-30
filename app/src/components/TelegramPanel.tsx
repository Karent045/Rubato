import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Link2, Send, Unlink } from "lucide-react";
import { useState } from "react";
import { api, openExternal } from "../lib/api";
import { errText, useToast } from "../lib/toast";
import { Button } from "./ui";

/** Привязка Telegram-бота: одна кнопка → бот открывается с кодом → чат запомнен. */
export function TelegramPanel() {
  const qc = useQueryClient();
  const push = useToast();
  const [waiting, setWaiting] = useState(false);
  const { data } = useQuery({ queryKey: ["telegram"], queryFn: api.telegram, refetchInterval: waiting ? 1500 : 10000 });
  if (!data) return null;
  if (waiting && data.linked) setWaiting(false);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) push({ kind: "success", title: ok });
      qc.invalidateQueries({ queryKey: ["telegram"] });
    } catch (e) {
      push({ kind: "error", title: "Telegram", text: errText(e) });
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-line bg-bg/50 p-4">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-600">
          <Send className="h-5 w-5" />
        </span>
        <div className="text-sm">
          <div className="font-semibold">
            {data.linked ? "Бот подключён" : data.token ? "Осталось привязать чат" : "Бот не настроен"}
            {data.bot && <span className="ml-2 text-muted">@{data.bot}</span>}
          </div>
          <div className="text-muted">
            Готовые ролики приходят в Telegram видео с кнопками «🚀 Сейчас», «📅 В очередь», «🗑 Удалить». Команды: /status, /clips,
            /clip (Клип сейчас!), /queue, /mute.
          </div>
          {data.error && <div className="mt-1 text-red-300">{data.error}</div>}
        </div>
      </div>
      {!data.token && (
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-300">
          <li>Откройте @BotFather в Telegram → /newbot → придумайте имя.</li>
          <li>Скопируйте токен и вставьте его в поле «Telegram bot token» ниже.</li>
          <li>Нажмите «Привязать» — бот откроется сам.</li>
        </ol>
      )}
      <div className="flex flex-wrap gap-2">
        {data.token && !data.linked && (
          <Button
            variant="primary"
            loading={waiting}
            onClick={() =>
              run(async () => {
                const l = await api.telegramLink();
                setWaiting(true);
                await openExternal(l.url);
                setTimeout(() => setWaiting(false), 600_000);
              })
            }
          >
            <Link2 className="h-4 w-4" /> {waiting ? "Нажмите «Start» в Telegram…" : "Привязать"}
          </Button>
        )}
        {data.linked && (
          <>
            <Button onClick={() => run(api.telegramTest, "Сообщение отправлено")}>
              <BellRing className="h-4 w-4" /> Проверить
            </Button>
            <Button variant="ghost" onClick={() => run(api.telegramUnlink, "Чат отвязан")}>
              <Unlink className="h-4 w-4" /> Отвязать
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
