//! Команды Tauri — один к одному с функциями src/lib/api.ts. Аргументы приходят из JS в camelCase
//! (`gameName` → `game_name`), ошибки уходят как `{ code, message }`.

use std::collections::HashMap;
use std::sync::Arc;

use tauri::State;

use crate::dto::*;
use crate::error::AppError;
use crate::service::{self, ApiSettingsDto, BackendStatusDto, KeySaveDto};
use crate::shell::{self, AppInfoDto, AppSettingsDto};
use crate::state::Core;

type Res<T> = Result<T, AppError>;
type Ctx<'a> = State<'a, Arc<Core>>;

#[tauri::command]
pub async fn get_static_data(core: Ctx<'_>) -> Res<StaticDataDto> {
    Ok((*core.ddragon.static_data().await?).clone())
}

#[tauri::command]
pub async fn list_accounts(core: Ctx<'_>) -> Res<Vec<AccountDto>> {
    service::list_accounts(&core).await
}

#[tauri::command]
pub async fn lookup_riot_id(core: Ctx<'_>, game_name: String, tag_line: String) -> Res<Option<AccountDto>> {
    service::lookup_riot_id(&core, &game_name, &tag_line).await
}

#[tauri::command]
pub async fn add_account(core: Ctx<'_>, puuid: String) -> Res<AccountDto> {
    service::add_account(&core, &puuid).await
}

#[tauri::command]
pub async fn remove_account(core: Ctx<'_>, puuid: String) -> Res<()> {
    service::remove_account(&core, &puuid)
}

#[tauri::command]
pub async fn get_account(core: Ctx<'_>, puuid: String) -> Res<AccountDto> {
    service::get_account(&core, &puuid).await
}

#[tauri::command]
pub async fn select_account(core: Ctx<'_>, puuid: String) -> Res<()> {
    service::select_account(&core, &puuid)
}

#[tauri::command]
pub async fn get_profile(core: Ctx<'_>, puuid: String) -> Res<ProfileDto> {
    service::get_profile(&core, &puuid).await
}

#[tauri::command]
pub async fn refresh_profile(core: Ctx<'_>, puuid: String) -> Res<AccountDto> {
    service::refresh_profile(&core, &puuid).await
}

#[tauri::command]
pub async fn get_lp_history(core: Ctx<'_>, puuid: String, queue: String) -> Res<Vec<LpPointDto>> {
    service::get_lp_history(&core, &puuid, &queue).await
}

#[tauri::command]
pub async fn get_champion_mastery(core: Ctx<'_>, puuid: String) -> Res<Vec<ChampionMasteryDto>> {
    service::get_champion_mastery(&core, &puuid).await
}

#[tauri::command]
pub async fn get_play_style(core: Ctx<'_>, puuid: String) -> Res<PlayStyleDto> {
    service::get_play_style(&core, &puuid).await
}

#[tauri::command]
pub async fn get_season_champions(core: Ctx<'_>, puuid: String, group: String) -> Res<Vec<ChampionSeasonStatDto>> {
    service::get_season_champions(&core, &puuid, &group).await
}

#[tauri::command]
pub async fn get_recent_summary(core: Ctx<'_>, puuid: String, filter: String) -> Res<RecentSummaryDto> {
    service::get_recent_summary(&core, &puuid, &filter).await
}

#[tauri::command]
pub async fn get_matches(core: Ctx<'_>, puuid: String, filter: String, offset: Option<i64>, count: Option<i64>) -> Res<MatchPageDto> {
    service::get_matches(&core, &puuid, &filter, offset.unwrap_or(0), count.unwrap_or(20)).await
}

#[tauri::command]
pub async fn get_match_details(core: Ctx<'_>, match_id: String) -> Res<MatchDetailsDto> {
    service::get_match_details(&core, &match_id).await
}

#[tauri::command]
pub async fn get_ranks(core: Ctx<'_>, puuids: Vec<String>) -> Res<HashMap<String, Option<RankDto>>> {
    service::get_ranks(&core, &puuids).await
}

#[tauri::command]
pub async fn get_live_game(core: Ctx<'_>, puuid: String, force: Option<bool>) -> Res<Option<LiveGameDto>> {
    service::get_live_game(&core, &puuid, force.unwrap_or(false)).await
}

#[tauri::command]
pub async fn get_live_forms(core: Ctx<'_>, game: LiveGameRef) -> Res<LiveFormsStateDto> {
    service::get_live_forms(&core, &game).await
}

/// Автопоиск текущей игры через spectator: интервал в секундах, 0 — выключен.
#[tauri::command]
pub async fn get_live_search(core: Ctx<'_>) -> Res<u64> {
    Ok(core.spectator_secs())
}

#[tauri::command]
pub async fn set_live_search(core: Ctx<'_>, interval_secs: u64) -> Res<u64> {
    Ok(core.set_spectator_interval(interval_secs)?)
}

#[tauri::command]
pub async fn get_api_status(core: Ctx<'_>) -> Res<ApiStatusDto> {
    Ok(service::api_status(&core))
}

#[tauri::command]
pub async fn reload_env(core: Ctx<'_>) -> Res<ApiStatusDto> {
    service::reload_env(&core).await
}

#[tauri::command]
pub async fn get_backend_status(core: Ctx<'_>) -> Res<BackendStatusDto> {
    Ok(service::backend_status(&core))
}

/// Клиент LoL: подключён ли, фаза игры, кто вошёл (событие `lcu-status` — при каждом изменении).
#[tauri::command]
pub async fn get_lcu_status(core: Ctx<'_>) -> Res<LcuStatusDto> {
    Ok(core.lcu.status())
}

// ——— Настройки ———

/// Раздел «Riot API»: откуда ключ, его статус, лимиты. Сам ключ не отдаётся.
#[tauri::command]
pub async fn get_api_settings(core: Ctx<'_>) -> Res<ApiSettingsDto> {
    Ok(service::api_settings(&core))
}

/// Проверить ключ одним запросом и, если Riot его принял, сохранить в Диспетчере учётных данных Windows.
#[tauri::command]
pub async fn save_api_key(core: Ctx<'_>, key: String) -> Res<KeySaveDto> {
    service::save_api_key(&core, &key).await
}

/// Удалить ключ из настроек — вернуться к ключу из `.env`.
#[tauri::command]
pub async fn forget_api_key(core: Ctx<'_>) -> Res<ApiSettingsDto> {
    service::forget_api_key(&core).await
}

/// Лимиты запросов; null — из `.env` (или по умолчанию).
#[tauri::command]
pub async fn set_rate_limits(core: Ctx<'_>, per_second: Option<u32>, per_2min: Option<u32>) -> Res<ApiSettingsDto> {
    service::set_rate_limits(&core, per_second, per_2min)
}

/// Раздел «Приложение»: крестик, автозапуск, «сразу в трей».
#[tauri::command]
pub async fn get_app_settings(app: tauri::AppHandle, core: Ctx<'_>) -> Res<AppSettingsDto> {
    Ok(shell::settings(&app, &core))
}

#[tauri::command]
pub async fn set_app_settings(app: tauri::AppHandle, core: Ctx<'_>, settings: AppSettingsDto) -> Res<AppSettingsDto> {
    shell::apply(&app, &core, &settings)
}

#[tauri::command]
pub async fn get_app_info() -> Res<AppInfoDto> {
    Ok(shell::info())
}

/// Ответ на «что делает крестик» при первом закрытии: закрыть или спрятать окно (proceed: false — не закрывать).
#[tauri::command]
pub async fn close_main(app: tauri::AppHandle, core: Ctx<'_>, proceed: bool) -> Res<()> {
    shell::close_main(&app, &core, proceed);
    Ok(())
}

#[tauri::command]
pub async fn open_data_dir(app: tauri::AppHandle) -> Res<()> {
    shell::open_data_dir(&app)
}
