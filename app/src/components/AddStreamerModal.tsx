import { useState, type FormEvent } from "react";
import { useCreateStreamer } from "../lib/hooks";
import type { RecordMode } from "../lib/types";
import { Button, ErrorBox, Field, Modal, Toggle, inputCls } from "./ui";

export function AddStreamerModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const [login, setLogin] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [mode, setMode] = useState<RecordMode>("pc");
  const [retention, setRetention] = useState(24);
  const [stopWithEdit, setStopWithEdit] = useState(false);
  const create = useCreateStreamer();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate(
      {
        login,
        display_name: displayName || null,
        record_mode: mode,
        backup_retention_hours: retention,
        stop_record_with_edit: stopWithEdit,
      },
      { onSuccess: (s) => onCreated(s.id) },
    );
  };

  return (
    <Modal title="Новый стример" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Twitch-логин или ссылка" hint="Например: xqc или https://twitch.tv/xqc. Регистр не важен.">
          <input autoFocus className={inputCls} value={login} onChange={(e) => setLogin(e.target.value)} placeholder="streamer_login" required />
        </Field>
        <Field label="Отображаемое имя" hint="Как стример будет подписан в приложении. Если пусто — берётся логин.">
          <input className={inputCls} value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="необязательно" />
        </Field>
        <Field
          label="Режим записи"
          hint="«На ПК» — записи хранятся, пока не сработает лимит диска. «Резервная» — куски автоматически удаляются через заданное число часов после обработки."
        >
          <select className={inputCls} value={mode} onChange={(e) => setMode(e.target.value as RecordMode)}>
            <option value="pc">На ПК</option>
            <option value="backup">Резервная запись на ПК (автоудаление)</option>
          </select>
        </Field>
        {mode === "backup" && (
          <Field label="Хранить резервную запись, часов" hint="По умолчанию 24 часа. От 1 до 720.">
            <input type="number" min={1} max={720} className={inputCls} value={retention} onChange={(e) => setRetention(Number(e.target.value))} />
          </Field>
        )}
        <div className="flex items-center justify-between rounded-xl bg-bg px-3 py-2.5">
          <span className="text-sm text-slate-300">Выключать запись вместе с монтажом</span>
          <Toggle checked={stopWithEdit} onChange={setStopWithEdit} label="Выключать запись вместе с монтажом" />
        </div>
        <ErrorBox error={create.error} />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Отмена
          </Button>
          <Button type="submit" variant="primary" loading={create.isPending} disabled={!login.trim()}>
            Добавить
          </Button>
        </div>
      </form>
    </Modal>
  );
}
