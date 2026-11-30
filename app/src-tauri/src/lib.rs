//! Tauri-оболочка Clip Farm.
//!
//! При старте: выбирает свободный порт, генерирует одноразовый токен и запускает
//! Python-бэкенд (FastAPI). Фронтенд получает адрес и токен через команду `backend_info`.
//! При выходе бэкенд гасится; если оболочка упала, бэкенд сам завершится,
//! заметив, что родительский PID исчез (`--parent-pid`).
//!
//! Фоновый режим: значок в трее, крестик прячет окно (запись продолжается),
//! автозапуск с Windows (`--minimized` — сразу в трей), один экземпляр приложения,
//! системные уведомления о событиях фермы.

mod backend;

use std::sync::atomic::{AtomicBool, Ordering};

use backend::{Backend, BackendInfo};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_notification::NotificationExt;

/// Прятать окно в трей вместо выхода (меняется из настроек приложения).
struct TrayPrefs {
    hide_on_close: AtomicBool,
    quitting: AtomicBool,
}

#[tauri::command]
fn backend_info(state: State<'_, Backend>) -> BackendInfo {
    state.info()
}

/// Применить системные настройки: сворачивание в трей и автозапуск с Windows.
#[tauri::command]
fn apply_system_prefs(app: AppHandle, prefs: State<'_, TrayPrefs>, minimize_to_tray: bool, autostart: bool) -> Result<bool, String> {
    prefs.hide_on_close.store(minimize_to_tray, Ordering::Relaxed);
    let al = app.autolaunch();
    let enabled = al.is_enabled().map_err(|e| e.to_string())?;
    if autostart && !enabled {
        al.enable().map_err(|e| e.to_string())?;
    } else if !autostart && enabled {
        al.disable().map_err(|e| e.to_string())?;
    }
    al.is_enabled().map_err(|e| e.to_string())
}

/// Системное уведомление Windows (когда окно скрыто в трее).
#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification().builder().title(title).body(body).show().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_hidden(app: AppHandle) -> bool {
    app.get_webview_window("main")
        .map(|w| !w.is_visible().unwrap_or(true) || w.is_minimized().unwrap_or(false) || !w.is_focused().unwrap_or(true))
        .unwrap_or(true)
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Открыть Clip Farm", true, None::<&str>)?;
    let clip = MenuItem::with_id(app, "clip_now", "📍 Клип сейчас! (все эфиры)", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Выход (остановить запись)", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&open, &clip, &sep, &quit])?;
    TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().cloned().expect("нет иконки приложения"))
        .tooltip("Clip Farm — ферма работает")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "open" => show_main(app),
            "clip_now" => {
                // Отметку ставит фронтенд (у него есть адрес и токен бэкенда).
                let _ = app.emit("tray-clip-now", ());
            }
            "quit" => {
                app.state::<TrayPrefs>().quitting.store(true, Ordering::Relaxed);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

pub fn run() {
    let app = tauri::Builder::default()
        // Второй запуск (ярлык, автозапуск) не плодит копии — показывает уже открытое окно.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--minimized"])))
        .manage(TrayPrefs { hide_on_close: AtomicBool::new(true), quitting: AtomicBool::new(false) })
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let backend = Backend::spawn(&data_dir)?;
            app.manage(backend);
            build_tray(app)?;
            if std::env::args().any(|a| a == "--minimized") {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let prefs = window.app_handle().state::<TrayPrefs>();
                if prefs.hide_on_close.load(Ordering::Relaxed) && !prefs.quitting.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![backend_info, apply_system_prefs, notify, window_hidden])
        .build(tauri::generate_context!())
        .expect("ошибка инициализации Tauri");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            if let Some(b) = handle.try_state::<Backend>() {
                b.shutdown();
            }
        }
    });
}
