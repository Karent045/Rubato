import { Sprout } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { ApiError, api, isTauri, resolveBackend, webAuthStatus, webLogin } from "../lib/api";
import { Button, Spinner } from "./ui";

type State = { kind: "waiting" } | { kind: "ready" } | { kind: "login" } | { kind: "failed"; message: string };

const TIMEOUT_MS = 30_000;

/** Ждёт, пока Python-бэкенд поднимется (первый запуск может занять несколько секунд). */
export function BackendGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ kind: "waiting" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const started = Date.now();
    setState({ kind: "waiting" });

    (async () => {
      while (!cancelled) {
        try {
          const info = await resolveBackend();
          if (info.exited !== null) {
            setState({ kind: "failed", message: `Процесс бэкенда завершился с кодом ${info.exited}. Подробности — в logs/backend.log в папке данных.` });
            return;
          }
          try {
            await api.health();
          } catch (e) {
            if (e instanceof ApiError && e.status === 401 && !isTauri() && (await webAuthStatus()).password) {
              if (!cancelled) setState({ kind: "login" });
              return;
            }
            throw e;
          }
          if (!cancelled) setState({ kind: "ready" });
          return;
        } catch (e) {
          if (Date.now() - started > TIMEOUT_MS) {
            if (!cancelled) setState({ kind: "failed", message: e instanceof Error ? e.message : String(e) });
            return;
          }
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (state.kind === "ready") return <>{children}</>;
  if (state.kind === "login") return <LoginScreen onDone={() => setAttempt((a) => a + 1)} />;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
      <Sprout className="h-12 w-12 text-accent-2" />
      {state.kind === "waiting" ? (
        <div className="flex items-center gap-2 text-muted">
          <Spinner /> Запуск бэкенда…
        </div>
      ) : (
        <>
          <div className="max-w-md text-red-300">Не удалось подключиться к бэкенду: {state.message}</div>
          <Button onClick={() => setAttempt((a) => a + 1)}>Повторить</Button>
        </>
      )}
    </div>
  );
}

function LoginScreen({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex h-full items-center justify-center p-6">
      <form
        className="w-full max-w-sm space-y-4 rounded-2xl border border-border bg-panel p-6 shadow-2xl"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          try {
            await webLogin(pw);
            onDone();
          } catch (x) {
            setErr(x instanceof Error ? x.message : String(x));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="flex items-center gap-3">
          <Sprout className="h-9 w-9 text-accent-2" />
          <div>
            <div className="text-lg font-semibold">Clip Farm</div>
            <div className="text-xs text-muted">Удалённый доступ к вашей ферме</div>
          </div>
        </div>
        <input
          type="password"
          autoFocus
          placeholder="Пароль (CLIPFARM_PASSWORD)"
          className="w-full rounded-lg border border-border bg-bg px-3 py-2 outline-none focus:border-accent"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
        />
        {err && <div className="text-sm text-red-300">{err}</div>}
        <Button type="submit" disabled={busy || !pw} className="w-full justify-center">
          {busy ? <Spinner /> : "Войти"}
        </Button>
      </form>
    </div>
  );
}
