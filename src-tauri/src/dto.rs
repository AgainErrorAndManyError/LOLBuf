//! DTO для UI — зеркало src/lib/types.ts (camelCase). Меняется вместе с ним.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};

pub const POSITIONS: [&str; 5] = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountDto {
    pub puuid: String,
    pub game_name: String,
    pub tag_line: String,
    pub platform: &'static str,
    pub profile_icon_id: i64,
    pub summoner_level: i64,
    pub is_own: bool,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChampionMasteryDto {
    pub champion_id: i32,
    pub level: i32,
    pub points: i64,
    pub last_play_time: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RankDto {
    pub tier: String,
    pub division: Option<String>,
    pub lp: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LeagueEntryDto {
    pub queue: String,
    pub tier: String,
    pub division: Option<String>,
    pub lp: i32,
    pub wins: i32,
    pub losses: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeakRankDto {
    pub tier: String,
    pub division: Option<String>,
    pub lp: i32,
    pub reached_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileDto {
    pub account: AccountDto,
    pub season: String,
    pub solo: Option<LeagueEntryDto>,
    pub flex: Option<LeagueEntryDto>,
    pub peak_solo: Option<PeakRankDto>,
    pub peak_flex: Option<PeakRankDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LpPointDto {
    pub tier: String,
    pub division: Option<String>,
    pub lp: i32,
    pub ts: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClassCount {
    pub tag: String,
    pub games: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayStyleDto {
    pub roles: BTreeMap<String, i64>,
    pub classes: Vec<ClassCount>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChampionSeasonStatDto {
    pub champion_id: i32,
    pub games: i64,
    pub wins: i64,
    pub avg_kills: f64,
    pub avg_deaths: f64,
    pub avg_assists: f64,
    pub avg_cs: f64,
    pub cs_per_min: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct RunePageDto {
    pub primary_style: i32,
    pub sub_style: i32,
    pub primary: [i32; 4],
    pub secondary: [i32; 2],
    pub shards: [i32; 3],
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParticipantBaseDto {
    pub puuid: String,
    pub riot_id_game_name: String,
    pub riot_id_tagline: String,
    pub champion_id: i32,
    pub team_id: i32,
    pub position: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParticipantStatsDto {
    pub puuid: String,
    pub riot_id_game_name: String,
    pub riot_id_tagline: String,
    pub champion_id: i32,
    pub team_id: i32,
    pub position: String,
    pub champ_level: i32,
    pub spells: [i32; 2],
    pub keystone: i32,
    pub primary_style: i32,
    pub sub_style: i32,
    pub runes: RunePageDto,
    pub kills: i32,
    pub deaths: i32,
    pub assists: i32,
    pub cs: i32,
    pub gold: i32,
    pub damage_dealt: i32,
    pub damage_taken: i32,
    pub items: [i32; 6],
    pub trinket: i32,
    pub role_bound_item: i32,
    pub win: bool,
}

impl ParticipantStatsDto {
    pub fn base(&self) -> ParticipantBaseDto {
        ParticipantBaseDto {
            puuid: self.puuid.clone(),
            riot_id_game_name: self.riot_id_game_name.clone(),
            riot_id_tagline: self.riot_id_tagline.clone(),
            champion_id: self.champion_id,
            team_id: self.team_id,
            position: self.position.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchSummaryDto {
    pub match_id: String,
    pub queue_id: i32,
    pub start_ts: i64,
    pub duration_sec: i64,
    pub me: ParticipantStatsDto,
    pub kill_participation: f64,
    pub lp_delta: Option<i32>,
    pub picks: Vec<ParticipantBaseDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchPageDto {
    pub items: Vec<MatchSummaryDto>,
    pub total: i64,
    /// false — сезон докачан не полностью и сколько всего игр, мы не знаем (UI не пишет «из N»).
    pub total_known: bool,
    pub next_offset: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TeamSummaryDto {
    pub team_id: i32,
    pub win: bool,
    pub kills: i32,
    pub gold: i32,
    pub towers: i32,
    pub dragons: i32,
    pub barons: i32,
    pub heralds: i32,
    pub grubs: i32,
    pub inhibitors: i32,
    pub bans: Vec<i32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchDetailsDto {
    pub match_id: String,
    pub queue_id: i32,
    pub start_ts: i64,
    pub duration_sec: i64,
    pub teams: Vec<TeamSummaryDto>,
    pub participants: Vec<ParticipantStatsDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TopChampionDto {
    pub champion_id: i32,
    pub games: i64,
    pub wins: i64,
    pub kills: i64,
    pub deaths: i64,
    pub assists: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentSummaryDto {
    pub games: i64,
    pub wins: i64,
    pub losses: i64,
    pub avg_kills: f64,
    pub avg_deaths: f64,
    pub avg_assists: f64,
    pub kill_participation: f64,
    pub lp_net: Option<i32>,
    pub lp_games: i64,
    pub top_champions: Vec<TopChampionDto>,
    pub roles: BTreeMap<String, i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveParticipantDto {
    pub puuid: String,
    pub riot_id_game_name: String,
    pub riot_id_tagline: String,
    pub champion_id: i64,
    pub team_id: i32,
    pub position: Option<String>,
    pub spells: [i64; 2],
    pub keystone: i64,
    pub primary_style: i64,
    pub sub_style: i64,
    pub runes: RunePageDto,
    pub rank: Option<LeagueEntryDto>,
    /// Уровень аккаунта (summoner-v4, кэш в accounts). None — неизвестен.
    pub summoner_level: Option<i64>,
    /// "loading" — ранг и уровень догружаются (придёт `live-player`), "failed" — не загрузились. Нет поля — готово.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rank_status: Option<&'static str>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveBanDto {
    pub team_id: i32,
    pub champion_id: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveGameDto {
    pub game_id: String,
    pub queue_id: i32,
    pub start_ts: i64,
    pub subject_puuid: String,
    pub participants: Vec<LiveParticipantDto>,
    pub bans: Vec<LiveBanDto>,
}

/// Вход команды get_live_forms: UI передаёт LiveGameDto целиком, нам нужны только эти поля.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveGameRef {
    pub game_id: String,
    pub subject_puuid: String,
    #[serde(default)]
    pub queue_id: i32,
    pub participants: Vec<LiveParticipantRef>,
    /// Порядок загрузки полосок из настроек для роли субъекта: `ally:UTILITY`, `enemy:BOTTOM`, …
    /// None — порядок по умолчанию (`live::default_order`).
    #[serde(default)]
    pub load_order: Option<Vec<String>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveParticipantRef {
    pub puuid: String,
    #[serde(default)]
    pub team_id: i32,
    /// Роль, которую бэкенд сам отдал в LiveGameDto (эвристика или внешний источник).
    #[serde(default)]
    pub position: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentGameDto {
    pub match_id: String,
    pub champion_id: i32,
    pub win: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveFormsStateDto {
    pub game_id: String,
    pub order: Vec<String>,
    pub loaded: HashMap<String, Vec<RecentGameDto>>,
    /// Историю этих игроков загрузить не удалось.
    pub failed: Vec<String>,
    pub status: RunStatus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RunStatus {
    /// Грузится (или ждёт очереди к лимиту).
    Running,
    /// На паузе: открыта другая игра или ключ не принят.
    Paused,
    /// Все полоски загружены.
    Done,
    /// Игра закончилась (spectator 404) — загрузка остановлена.
    Cancelled,
}

impl RunStatus {
    pub fn finished(self) -> bool {
        matches!(self, RunStatus::Done | RunStatus::Cancelled)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiStatusDto {
    pub key_status: &'static str,
    /// Почему ключ не работает: "missing" — в .env нет ключа, "unauthorized" — 401, "forbidden" — 403.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
}

// ——— Клиент LoL (LCU) ———

/// Состояние подключения к клиенту LoL: индикатор в рамке окна и настройках, автовыбор аккаунта.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LcuStatusDto {
    /// Клиент найден и отвечает (LCU API + WebSocket).
    pub connected: bool,
    /// Фаза gameflow: None, Lobby, Matchmaking, ReadyCheck, ChampSelect, GameStart, InProgress, EndOfGame…
    pub phase: Option<String>,
    /// Кто вошёл в клиент.
    pub account: Option<LcuAccountDto>,
    /// Идущая игра (`EUW1_<gameId>`), пока фаза InProgress / Reconnect.
    pub game_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LcuAccountDto {
    /// PUUID Riot API (не путать с PUUID клиента). None — игрока ещё не нашли через Riot API.
    pub puuid: Option<String>,
    pub game_name: String,
    pub tag_line: String,
    pub profile_icon_id: i64,
    pub summoner_level: i64,
    /// Аккаунт уже в «Моих аккаунтах».
    pub own: bool,
}

// ——— Справочник Data Dragon ———

#[derive(Debug, Clone, Serialize)]
pub struct ChampionInfo {
    pub id: String,
    pub name: String,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SpellInfo {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct StyleInfo {
    pub name: String,
    pub icon: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct KeystoneInfo {
    pub name: String,
    pub icon: String,
    pub style: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct RuneInfo {
    pub name: String,
    pub icon: String,
    pub style: i64,
    pub row: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StaticDataDto {
    pub version: String,
    pub champions: BTreeMap<i64, ChampionInfo>,
    pub items: BTreeMap<i64, String>,
    pub spells: BTreeMap<i64, SpellInfo>,
    pub rune_styles: BTreeMap<i64, StyleInfo>,
    pub keystones: BTreeMap<i64, KeystoneInfo>,
    pub runes: BTreeMap<i64, RuneInfo>,
    pub shards: BTreeMap<i64, StyleInfo>,
}

/// Состояние фоновой синхронизации для UI (настройки → «Состояние»).
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SyncProgressDto {
    pub puuid: String,
    /// "profile" | "season"
    pub phase: String,
    pub done: u32,
    pub total: u32,
    pub running: bool,
}
