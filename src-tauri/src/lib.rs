//! LolBuff — бэкенд на Tauri 2: Riot API, локальная база SQLite и клиент LoL (LCU API, только чтение).

pub mod commands;
pub mod config;
pub mod db;
pub mod ddragon;
pub mod dto;
pub mod emit;
pub mod error;
pub mod lcu;
pub mod riot;
pub mod season_detect;
pub mod secret;
pub mod service;
pub mod shell;
pub mod state;
pub mod sync;

use std::sync::Arc;

use tauri::{Emitter as _, Manager};

use crate::state::Core;

struct TauriEmitter(tauri::AppHandle);

impl emit::Emitter for TauriEmitter {
    fn emit(&self, event: &str, payload: serde_json::Value) {
        let _ = self.0.emit(event, payload);
    }
}

/// Логи: info для LolBuff, предупреждения для остального. `RUST_LOG` переопределяет.
/// В release консоли нет — лог пишется в `<каталог данных>\lolbuff.log` (см. [`log_file`]).
/// Ключ Riot и токен клиента LoL в лог не попадают.
pub fn init_logging() {
    let mut b = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("warn,lolbuff=info,lolbuff_lib=info,smoke=info"));
    b.format_timestamp_millis();
    if !cfg!(debug_assertions) {
        if let Some(f) = log_file() {
            b.target(env_logger::Target::Pipe(Box::new(f)));
        }
    }
    let _ = b.try_init();
}

/// `lolbuff.log` в каталоге данных, дописывается. Больше 5 МБ — прежний переименовывается в `lolbuff.old.log`.
fn log_file() -> Option<std::fs::File> {
    let dir = config::data_dir();
    std::fs::create_dir_all(&dir).ok()?;
    let path = dir.join("lolbuff.log");
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > 5 * 1024 * 1024) {
        let _ = std::fs::rename(&path, dir.join("lolbuff.old.log"));
    }
    std::fs::OpenOptions::new().create(true).append(true).open(path).ok()
}

pub fn run() {
    init_logging();
    log::info!("LolBuff {} запущен", env!("CARGO_PKG_VERSION"));
    // В release паника иначе пропадает молча (консоли нет) — пусть останется в логе.
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log::error!("сбой: {info}");
        default_hook(info);
    }));
    shell::single_instance(tauri::Builder::default())
        // Ссылки на профиль на op.gg и других сайтах — в системном браузере (адреса ограничены в capabilities).
        .plugin(tauri_plugin_opener::init())
        .plugin(shell::autostart_plugin())
        .on_window_event(shell::on_window_event)
        // Иконки Data Dragon / CommunityDragon из локального кэша: http://dd.localhost/cdn/... и /cdragon/...
        .register_asynchronous_uri_scheme_protocol("dd", |ctx, request, responder| {
            let path = request.uri().path().to_string();
            let core = ctx.app_handle().try_state::<Arc<Core>>().map(|s| s.inner().clone());
            tauri::async_runtime::spawn(async move {
                let (status, mime, body) = match core {
                    Some(core) => core.ddragon.serve(&path).await,
                    None => (503, "text/plain", Vec::new()),
                };
                let resp = tauri::http::Response::builder()
                    .status(status)
                    .header("Content-Type", mime)
                    .header("Cache-Control", "max-age=31536000, immutable")
                    .header("Access-Control-Allow-Origin", "*")
                    .body(body)
                    .unwrap_or_default();
                responder.respond(resp);
            });
        })
        .setup(|app| {
            let emitter: Arc<dyn emit::Emitter> = Arc::new(TauriEmitter(app.handle().clone()));
            // Ядро создаётся внутри рантайма Tauri: диспетчер лимитов и фоновые задачи живут в нём.
            let core = tauri::async_runtime::block_on(async move { Core::init(emitter) })?;
            app.manage(core.clone());
            // Трей и окно: при автозапуске с «сразу в трей» окно не показывается.
            shell::setup(app, &core)?;
            tauri::async_runtime::spawn(sync::startup(core));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_static_data,
            commands::list_accounts,
            commands::lookup_riot_id,
            commands::add_account,
            commands::remove_account,
            commands::get_account,
            commands::select_account,
            commands::get_profile,
            commands::refresh_profile,
            commands::get_lp_history,
            commands::get_play_style,
            commands::get_champion_mastery,
            commands::get_season_champions,
            commands::get_recent_summary,
            commands::get_matches,
            commands::get_match_details,
            commands::get_ranks,
            commands::get_live_game,
            commands::get_live_forms,
            commands::get_api_status,
            commands::reload_env,
            commands::get_backend_status,
            commands::get_lcu_status,
            commands::get_live_search,
            commands::set_live_search,
            commands::get_api_settings,
            commands::save_api_key,
            commands::forget_api_key,
            commands::set_rate_limits,
            commands::get_app_settings,
            commands::set_app_settings,
            commands::get_app_info,
            commands::close_main,
            commands::open_data_dir,
        ])
        .run(tauri::generate_context!())
        .expect("ошибка запуска LolBuff");
}
