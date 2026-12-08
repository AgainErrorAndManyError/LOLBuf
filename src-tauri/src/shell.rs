//! Оболочка приложения: значок в трее, крестик («закрыть» или «спрятать в трей»), автозапуск с Windows,
//! одна копия приложения.
//!
//! - Трей есть всегда: щелчок или «Открыть» показывает окно, «Выход» закрывает приложение.
//! - Крестик (свой в рамке окна, Alt+F4) приходит сюда как `CloseRequested`: при «прятать в трей» окно
//!   скрывается, приложение продолжает следить за игрой и LP.
//! - Автозапуск — запись в `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` (tauri-plugin-autostart)
//!   с аргументом `--autostart`. Dev-сборка пишет отдельное имя (`LolBuff-dev`), чтобы не задеть рабочее приложение.
//! - Окно создаётся скрытым (`visible: false` в tauri.conf.json) и показывается в `setup`, если это не автозапуск
//!   с «сразу в трей».

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::plugin::TauriPlugin;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Builder, Emitter, Manager, Runtime, Window, WindowEvent};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_opener::OpenerExt as _;

use crate::error::{AppError, AppResult};
use crate::state::{Core, ShellSettings};

/// Аргумент командной строки, с которым Windows запускает LolBuff при входе в систему.
pub const AUTOSTART_ARG: &str = "--autostart";
const MAIN: &str = "main";

pub fn autostart_plugin<R: Runtime>() -> TauriPlugin<R> {
    tauri_plugin_autostart::Builder::new()
        .args([AUTOSTART_ARG])
        .app_name(if cfg!(debug_assertions) { "LolBuff-dev" } else { "LolBuff" })
        .build()
}

/// Вторая копия приложения не запускается, а показывает окно первой: две копии писали бы в одну базу.
/// Только в release: dev-сборки параллельных веток (и рабочее приложение рядом) не должны мешать друг другу.
pub fn single_instance<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    if cfg!(debug_assertions) {
        return builder;
    }
    builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
}

pub fn launched_by_autostart() -> bool {
    std::env::args().any(|a| a == AUTOSTART_ARG)
}

/// Показать окно из трея (или поверх других, если оно уже открыто).
pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Значок в трее и окно при запуске. Вызывается из `setup`, когда ядро уже создано.
pub fn setup<R: Runtime>(app: &tauri::App<R>, core: &Arc<Core>) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Открыть", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &PredefinedMenuItem::separator(app)?, &quit])?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("LolBuff")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id().as_ref() {
            "open" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;

    let hidden = launched_by_autostart() && core.shell().start_hidden;
    log::info!("{}", if hidden { "автозапуск: окно спрятано в трей" } else { "окно открыто" });
    if !hidden {
        if let Some(w) = app.get_webview_window(MAIN) {
            w.show()?;
        }
    }
    Ok(())
}

/// Событие для окна: крестик нажат впервые — спросить, закрывать LolBuff или прятать в трей.
pub const CLOSE_REQUESTED: &str = "close-requested";

/// Окно уже спрашивает про крестик. Второе нажатие крестика, пока вопрос открыт (или интерфейс не ответил), закрывает.
static ASKING: AtomicBool = AtomicBool::new(false);

/// Крестик главного окна: закрыть приложение или спрятать окно в трей (настройки → «Приложение»).
/// Пока пользователь не выбирал — не закрываемся, а спрашиваем в окне (`close-requested`, ответ — `close_main`).
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else { return };
    if window.label() != MAIN {
        return;
    }
    let Some(shell) = window.app_handle().try_state::<Arc<Core>>().map(|c| c.shell()) else { return };
    if !shell.close_asked && !ASKING.swap(true, Ordering::SeqCst) {
        api.prevent_close();
        let _ = window.emit(CLOSE_REQUESTED, ());
        return;
    }
    if shell.close_to_tray {
        api.prevent_close();
        let _ = window.hide();
    }
}

/// Ответ на вопрос о крестике: выбор уже сохранён через `set_app_settings`, теперь закрыть или спрятать окно.
/// `proceed: false` — пользователь передумал закрывать.
pub fn close_main<R: Runtime>(app: &AppHandle<R>, core: &Core, proceed: bool) {
    ASKING.store(false, Ordering::SeqCst);
    if !proceed {
        return;
    }
    if core.shell().close_to_tray {
        if let Some(w) = app.get_webview_window(MAIN) {
            let _ = w.hide();
        }
    } else {
        app.exit(0);
    }
}

/// Открыть папку данных в Проводнике.
pub fn open_data_dir<R: Runtime>(app: &AppHandle<R>) -> AppResult<()> {
    let dir = crate::config::data_dir();
    app.opener().open_path(dir.display().to_string(), None::<&str>).map_err(|e| AppError::internal(format!("Не удалось открыть папку: {e}")))
}

/// Раздел настроек «Приложение».
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettingsDto {
    pub close_to_tray: bool,
    /// Запускать вместе с Windows (читается из реестра, а не из базы).
    pub autostart: bool,
    pub start_hidden: bool,
    /// Про крестик уже спрашивали.
    #[serde(default)]
    pub close_asked: bool,
    /// Про автозапуск уже спрашивали.
    #[serde(default)]
    pub autostart_asked: bool,
    /// Автозапуск не прочитан или не изменён (ошибка реестра).
    #[serde(default, skip_deserializing)]
    pub autostart_error: Option<String>,
}

pub fn settings<R: Runtime>(app: &AppHandle<R>, core: &Core) -> AppSettingsDto {
    let s = core.shell();
    let (autostart, autostart_error) = match app.autolaunch().is_enabled() {
        Ok(v) => (v, None),
        Err(e) => (false, Some(e.to_string())),
    };
    AppSettingsDto {
        close_to_tray: s.close_to_tray,
        autostart,
        start_hidden: s.start_hidden,
        close_asked: s.close_asked,
        autostart_asked: s.autostart_asked,
        autostart_error,
    }
}

pub fn apply<R: Runtime>(app: &AppHandle<R>, core: &Core, dto: &AppSettingsDto) -> AppResult<AppSettingsDto> {
    core.set_shell(ShellSettings {
        close_to_tray: dto.close_to_tray,
        start_hidden: dto.start_hidden,
        close_asked: dto.close_asked,
        autostart_asked: dto.autostart_asked,
    })?;
    let al = app.autolaunch();
    if al.is_enabled().ok() != Some(dto.autostart) {
        let r = if dto.autostart { al.enable() } else { al.disable() };
        r.map_err(|e| AppError::internal(format!("Не удалось {} автозапуск: {e}", if dto.autostart { "включить" } else { "выключить" })))?;
        log::info!("автозапуск с Windows {}", if dto.autostart { "включён" } else { "выключен" });
    }
    Ok(settings(app, core))
}

/// «О программе».
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfoDto {
    pub version: &'static str,
    pub tauri_version: &'static str,
    pub data_dir: String,
}

pub fn info() -> AppInfoDto {
    AppInfoDto { version: env!("CARGO_PKG_VERSION"), tauri_version: tauri::VERSION, data_dir: crate::config::data_dir().display().to_string() }
}
