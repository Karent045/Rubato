use std::fs::{self, OpenOptions};
use std::io;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use serde::Serialize;

#[derive(Serialize, Clone)]
pub struct BackendInfo {
    pub url: String,
    pub token: Option<String>,
    /// Код выхода, если процесс бэкенда уже завершился (для диагностики в UI).
    pub exited: Option<i32>,
}

pub struct Backend {
    child: Mutex<Option<Child>>,
    port: u16,
    token: String,
}

fn free_port() -> io::Result<u16> {
    // Порт освобождается сразу после выбора; гонка теоретически возможна, но для localhost
    // на практике не встречается. Бэкенд при занятом порту упадёт, и UI покажет код выхода.
    let l = TcpListener::bind(("127.0.0.1", 0))?;
    Ok(l.local_addr()?.port())
}

/// Команда запуска бэкенда.
/// debug: python из backend/.venv (или $CLIPFARM_PYTHON) + `-m clipfarm`.
/// release: собранный PyInstaller-ом `clipfarm-backend(.exe)` рядом с exe приложения (этап 6).
fn backend_command() -> io::Result<Command> {
    if cfg!(debug_assertions) {
        let backend_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("backend");
        let python = std::env::var_os("CLIPFARM_PYTHON").map(PathBuf::from).unwrap_or_else(|| {
            if cfg!(windows) {
                backend_dir.join(".venv").join("Scripts").join("python.exe")
            } else {
                backend_dir.join(".venv").join("bin").join("python")
            }
        });
        if !python.exists() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                format!("Python не найден: {} — создайте venv (см. README)", python.display()),
            ));
        }
        let mut cmd = Command::new(python);
        cmd.current_dir(&backend_dir).args(["-m", "clipfarm"]);
        Ok(cmd)
    } else {
        let exe_dir = std::env::current_exe()?
            .parent()
            .map(Path::to_path_buf)
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "нет каталога exe"))?;
        let name = if cfg!(windows) { "clipfarm-backend.exe" } else { "clipfarm-backend" };
        Ok(Command::new(exe_dir.join(name)))
    }
}

impl Backend {
    pub fn spawn(data_dir: &Path) -> Result<Self, Box<dyn std::error::Error>> {
        fs::create_dir_all(data_dir.join("logs"))?;
        let port = free_port()?;
        let token = uuid::Uuid::new_v4().simple().to_string();

        let log_path = data_dir.join("logs").join("backend.log");
        let log = OpenOptions::new().create(true).append(true).open(&log_path)?;

        let mut cmd = backend_command()?;
        cmd.arg("--host")
            .arg("127.0.0.1")
            .arg("--port")
            .arg(port.to_string())
            .arg("--data-dir")
            .arg(data_dir)
            .arg("--parent-pid")
            .arg(std::process::id().to_string())
            .env("CLIPFARM_TOKEN", &token)
            .env("PYTHONUNBUFFERED", "1")
            .env("PYTHONUTF8", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::from(log.try_clone()?))
            .stderr(Stdio::from(log));

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let child = cmd.spawn()?;
        log::info!("backend started pid={} port={}", child.id(), port);
        Ok(Self { child: Mutex::new(Some(child)), port, token })
    }

    pub fn info(&self) -> BackendInfo {
        let exited = self
            .child
            .lock()
            .ok()
            .and_then(|mut g| g.as_mut().and_then(|c| c.try_wait().ok().flatten()))
            .map(|s| s.code().unwrap_or(-1));
        BackendInfo {
            url: format!("http://127.0.0.1:{}", self.port),
            token: Some(self.token.clone()),
            exited,
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut child) = guard.take() {
                // TODO(этап 6): мягкая остановка через /api/shutdown, чтобы streamlink/ffmpeg
                // успели корректно закрыть файлы; сейчас — kill (дочерние процессы бэкенда
                // завершатся по watchdog родителя).
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

impl Drop for Backend {
    fn drop(&mut self) {
        self.shutdown();
    }
}
