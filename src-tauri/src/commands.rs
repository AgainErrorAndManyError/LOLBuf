//! Команды Tauri — один к одному с функциями src/lib/api.ts. Аргументы приходят из JS в camelCase
//! (`gameName` → `game_name`), ошибки уходят как `{ code, message }`.

use std::collections::HashMap;
use std::sync::Arc;

use tauri::State;

use crate::dto::*;
use crate::error::AppError;
use crate::service::{self, BackendStatusDto};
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
