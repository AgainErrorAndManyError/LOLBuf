//! Ответы Riot API (только нужные поля). Все числа с `#[serde(default)]`: Riot иногда добавляет и убирает поля.

use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RiotAccount {
    pub puuid: String,
    #[serde(default)]
    pub game_name: Option<String>,
    #[serde(default)]
    pub tag_line: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Summoner {
    pub puuid: String,
    #[serde(default)]
    pub profile_icon_id: i64,
    #[serde(default)]
    pub summoner_level: i64,
    #[serde(default)]
    pub revision_date: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeagueEntry {
    pub queue_type: String,
    #[serde(default)]
    pub tier: String,
    #[serde(default)]
    pub rank: String,
    #[serde(default)]
    pub league_points: i32,
    #[serde(default)]
    pub wins: i32,
    #[serde(default)]
    pub losses: i32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChampionMastery {
    pub champion_id: i32,
    #[serde(default)]
    pub champion_level: i32,
    #[serde(default)]
    pub champion_points: i64,
    /// unix ms
    #[serde(default)]
    pub last_play_time: i64,
}

// ——— Match-V5 ———

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Match {
    pub metadata: MatchMetadata,
    pub info: MatchInfo,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchMetadata {
    pub match_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchInfo {
    #[serde(default)]
    pub game_creation: i64,
    #[serde(default)]
    pub game_start_timestamp: i64,
    #[serde(default)]
    pub game_end_timestamp: Option<i64>,
    /// С патча 11.20 — секунды.
    #[serde(default)]
    pub game_duration: i64,
    #[serde(default)]
    pub game_version: String,
    #[serde(default)]
    pub queue_id: i32,
    #[serde(default)]
    pub participants: Vec<MatchParticipant>,
    #[serde(default)]
    pub teams: Vec<MatchTeam>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MatchParticipant {
    pub puuid: String,
    pub riot_id_game_name: Option<String>,
    pub riot_id_tagline: Option<String>,
    pub summoner_name: Option<String>,
    pub champion_id: i32,
    pub team_id: i32,
    pub team_position: Option<String>,
    pub individual_position: Option<String>,
    pub win: bool,
    pub kills: i32,
    pub deaths: i32,
    pub assists: i32,
    pub total_minions_killed: i32,
    pub neutral_minions_killed: i32,
    pub gold_earned: i32,
    pub total_damage_dealt_to_champions: i32,
    pub total_damage_taken: i32,
    pub champ_level: i32,
    pub item0: i32,
    pub item1: i32,
    pub item2: i32,
    pub item3: i32,
    pub item4: i32,
    pub item5: i32,
    pub item6: i32,
    /// Слот задания роли (с сезона 2026). В старых матчах поля нет.
    pub role_bound_item: Option<i32>,
    pub summoner1_id: i32,
    pub summoner2_id: i32,
    pub perks: Perks,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Perks {
    pub stat_perks: StatPerks,
    pub styles: Vec<PerkStyle>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct StatPerks {
    pub defense: i32,
    pub flex: i32,
    pub offense: i32,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PerkStyle {
    pub description: String,
    pub style: i32,
    pub selections: Vec<PerkSelection>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PerkSelection {
    pub perk: i32,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MatchTeam {
    pub team_id: i32,
    pub win: bool,
    pub bans: Vec<Ban>,
    pub objectives: Objectives,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Ban {
    pub champion_id: i32,
    pub pick_turn: i32,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Objectives {
    pub baron: Objective,
    pub champion: Objective,
    pub dragon: Objective,
    /// Личинки Бездны.
    pub horde: Objective,
    pub inhibitor: Objective,
    pub rift_herald: Objective,
    pub tower: Objective,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Objective {
    pub kills: i32,
}

// ——— Spectator-V5 ———

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurrentGame {
    pub game_id: i64,
    #[serde(default)]
    pub platform_id: String,
    /// 11 — Ущелье призывателей, 12 — Воющая бездна (ARAM), 30 — Арена. 0 — не пришло.
    #[serde(default)]
    pub map_id: i64,
    /// CLASSIC, ARAM, CHERRY…
    #[serde(default)]
    pub game_mode: String,
    #[serde(default)]
    pub game_queue_config_id: Option<i32>,
    /// unix ms; 0, пока игра грузится.
    #[serde(default)]
    pub game_start_time: i64,
    #[serde(default)]
    pub participants: Vec<CurrentGameParticipant>,
    #[serde(default)]
    pub banned_champions: Vec<BannedChampion>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CurrentGameParticipant {
    pub puuid: Option<String>,
    pub riot_id: Option<String>,
    pub champion_id: i64,
    pub team_id: i32,
    pub spell1_id: i64,
    pub spell2_id: i64,
    pub perks: Option<SpectatorPerks>,
    pub bot: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SpectatorPerks {
    pub perk_ids: Vec<i64>,
    pub perk_style: i64,
    pub perk_sub_style: i64,
}

/// League-V4: лига целиком (Challenger / Grandmaster) — список игроков с PUUID.
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LeagueList {
    pub entries: Vec<LeagueListEntry>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LeagueListEntry {
    pub puuid: String,
    pub league_points: i32,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct BannedChampion {
    pub champion_id: i64,
    pub team_id: i32,
    pub pick_turn: i32,
}
