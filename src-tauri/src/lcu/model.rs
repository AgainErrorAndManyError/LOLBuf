//! Данные LCU и логика без сети: разбор ответов и событий, переходы фаз игры.
//!
//! - [`Phase`] — `/lol-gameflow/v1/gameflow-phase`;
//! - [`GameflowSession`] — `/lol-gameflow/v1/session` (id игры и очередь);
//! - [`ChampSelect`] — `/lol-champ-select/v1/session` (`myTeam[].assignedPosition`);
//! - [`ranked_entries`] — `/lol-ranked/v1/current-ranked-stats` в формате league-v4;
//! - [`Flow`] — какие действия вызывает смена фазы (снимок LP, начало и конец игры).

use std::collections::HashMap;

use serde::Deserialize;
use serde_json::Value;

use crate::dto::POSITIONS;
use crate::riot::dto::LeagueEntry;

// ——— Фаза ———

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum Phase {
    #[default]
    None,
    Lobby,
    Matchmaking,
    CheckedIntoTournament,
    ReadyCheck,
    ChampSelect,
    GameStart,
    FailedToLaunch,
    InProgress,
    Reconnect,
    WaitingForStats,
    PreEndOfGame,
    EndOfGame,
    TerminatedInError,
    Other(String),
}

impl Phase {
    pub fn parse(s: &str) -> Phase {
        match s {
            "None" | "" => Phase::None,
            "Lobby" => Phase::Lobby,
            "Matchmaking" => Phase::Matchmaking,
            "CheckedIntoTournament" => Phase::CheckedIntoTournament,
            "ReadyCheck" => Phase::ReadyCheck,
            "ChampSelect" => Phase::ChampSelect,
            "GameStart" => Phase::GameStart,
            "FailedToLaunch" => Phase::FailedToLaunch,
            "InProgress" => Phase::InProgress,
            "Reconnect" => Phase::Reconnect,
            "WaitingForStats" => Phase::WaitingForStats,
            "PreEndOfGame" => Phase::PreEndOfGame,
            "EndOfGame" => Phase::EndOfGame,
            "TerminatedInError" => Phase::TerminatedInError,
            other => Phase::Other(other.to_string()),
        }
    }

    /// Из события или ответа: JSON-строка `"InProgress"`.
    pub fn from_json(v: &Value) -> Phase {
        Phase::parse(v.as_str().unwrap_or(""))
    }

    pub fn as_str(&self) -> &str {
        match self {
            Phase::None => "None",
            Phase::Lobby => "Lobby",
            Phase::Matchmaking => "Matchmaking",
            Phase::CheckedIntoTournament => "CheckedIntoTournament",
            Phase::ReadyCheck => "ReadyCheck",
            Phase::ChampSelect => "ChampSelect",
            Phase::GameStart => "GameStart",
            Phase::FailedToLaunch => "FailedToLaunch",
            Phase::InProgress => "InProgress",
            Phase::Reconnect => "Reconnect",
            Phase::WaitingForStats => "WaitingForStats",
            Phase::PreEndOfGame => "PreEndOfGame",
            Phase::EndOfGame => "EndOfGame",
            Phase::TerminatedInError => "TerminatedInError",
            Phase::Other(s) => s,
        }
    }

    /// Игра идёт (в том числе после вылета, пока можно переподключиться).
    pub fn in_game(&self) -> bool {
        matches!(self, Phase::InProgress | Phase::Reconnect)
    }

    /// Игра только что закончилась: ждём статистику или смотрим экран итогов.
    pub fn post_game(&self) -> bool {
        matches!(self, Phase::WaitingForStats | Phase::PreEndOfGame | Phase::EndOfGame)
    }

    /// Нужен id игры из `/lol-gameflow/v1/session`.
    pub fn needs_game_id(&self) -> bool {
        self.in_game() || self.post_game() || *self == Phase::GameStart
    }
}

// ——— Сессия gameflow ———

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameflowSession {
    #[serde(default)]
    pub game_data: GameData,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameData {
    #[serde(default)]
    pub game_id: i64,
    #[serde(default)]
    pub queue: GameQueue,
    #[serde(default)]
    pub team_one: Vec<SessionPlayer>,
    #[serde(default)]
    pub team_two: Vec<SessionPlayer>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameQueue {
    #[serde(default)]
    pub id: i32,
    #[serde(default)]
    pub is_ranked: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionPlayer {
    #[serde(default)]
    pub champion_id: i64,
    #[serde(default)]
    pub puuid: String,
    #[serde(default)]
    pub selected_position: Option<String>,
}

impl GameflowSession {
    /// Id игры и очередь; 0 — клиент ещё не знает игру.
    pub fn game(&self) -> Option<(i64, i32)> {
        (self.game_data.game_id > 0).then_some((self.game_data.game_id, self.game_data.queue.id))
    }

    /// Позиции союзников по сессии gameflow (запасной путь, если выбор чемпионов не застали):
    /// команда, где есть `my_lcu_puuid`, `selectedPosition` по чемпиону.
    pub fn ally_positions(&self, my_lcu_puuid: &str) -> Vec<Ally> {
        let teams = [&self.game_data.team_one, &self.game_data.team_two];
        let Some(team) = teams.into_iter().find(|t| !my_lcu_puuid.is_empty() && t.iter().any(|p| p.puuid == my_lcu_puuid)) else {
            return Vec::new();
        };
        team.iter()
            .filter_map(|p| {
                let pos = normalize_position(p.selected_position.as_deref()?)?;
                (p.champion_id > 0).then(|| Ally { cell_id: -1, champion_id: p.champion_id, position: pos, lcu_puuid: p.puuid.clone(), me: p.puuid == my_lcu_puuid })
            })
            .collect()
    }
}

// ——— Выбор чемпионов ———

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChampSelectRaw {
    #[serde(default)]
    game_id: i64,
    #[serde(default = "minus_one")]
    local_player_cell_id: i64,
    #[serde(default)]
    my_team: Vec<ChampSelectPlayer>,
}

fn minus_one() -> i64 {
    -1
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChampSelectPlayer {
    #[serde(default)]
    cell_id: i64,
    #[serde(default)]
    champion_id: i64,
    #[serde(default)]
    champion_pick_intent: i64,
    #[serde(default)]
    assigned_position: String,
    #[serde(default)]
    puuid: String,
}

/// Союзник из выбора чемпионов.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ally {
    pub cell_id: i64,
    /// Выбранный чемпион (или намерение, пока не выбран); 0 — не выбран.
    pub champion_id: i64,
    /// `TOP | JUNGLE | MIDDLE | BOTTOM | UTILITY`.
    pub position: &'static str,
    /// PUUID клиента. Он не совпадает с PUUID Riot API (тот зашифрован под ключ), поэтому сопоставляем по чемпиону.
    pub lcu_puuid: String,
    pub me: bool,
}

/// Позиции союзников из выбора чемпионов.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ChampSelect {
    /// Id будущей игры (0 — клиент не сообщил; тогда его подставит фаза InProgress).
    pub game_id: i64,
    pub allies: Vec<Ally>,
}

/// Позиция LCU → позиция Match-V5. В LCU поддержка — `utility`, линии — строчными буквами.
pub fn normalize_position(p: &str) -> Option<&'static str> {
    let up = p.trim().to_ascii_uppercase();
    let up = match up.as_str() {
        "MID" => "MIDDLE",
        "ADC" | "BOT" => "BOTTOM",
        "SUPPORT" => "UTILITY",
        other => other,
    };
    POSITIONS.iter().copied().find(|x| *x == up)
}

impl ChampSelect {
    pub fn parse(v: &Value) -> Option<ChampSelect> {
        let raw: ChampSelectRaw = serde_json::from_value(v.clone()).ok()?;
        let allies = raw
            .my_team
            .iter()
            .filter_map(|p| {
                let position = normalize_position(&p.assigned_position)?;
                let champion_id = if p.champion_id > 0 { p.champion_id } else { p.champion_pick_intent.max(0) };
                Some(Ally { cell_id: p.cell_id, champion_id, position, lcu_puuid: p.puuid.clone(), me: p.cell_id == raw.local_player_cell_id })
            })
            .collect();
        Some(ChampSelect { game_id: raw.game_id.max(0), allies })
    }

    pub fn my_position(&self) -> Option<&'static str> {
        self.allies.iter().find(|a| a.me).map(|a| a.position)
    }
}

/// Участник лайв-игры (spectator) для сопоставления позиций: PUUID Riot API, команда, чемпион.
#[derive(Debug, Clone)]
pub struct LivePlayer<'a> {
    pub puuid: &'a str,
    pub team_id: i32,
    pub champion_id: i64,
}

/// Позиции союзников в лайв-игре: союзная команда — та, где чемпионы совпали с выбором чемпионов
/// (не меньше трёх), позиция — по чемпиону. Если id игры известен с обеих сторон, он должен совпасть.
pub fn match_positions(cs: &ChampSelect, game_id: i64, players: &[LivePlayer]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    if cs.allies.is_empty() || (cs.game_id > 0 && game_id > 0 && cs.game_id != game_id) {
        return out;
    }
    let by_champ: HashMap<i64, &'static str> = cs.allies.iter().filter(|a| a.champion_id > 0).map(|a| (a.champion_id, a.position)).collect();
    let mut teams: Vec<i32> = players.iter().map(|p| p.team_id).collect();
    teams.sort_unstable();
    teams.dedup();
    let hits = |team: i32| players.iter().filter(|p| p.team_id == team && by_champ.contains_key(&p.champion_id)).count();
    let Some(team) = teams.into_iter().max_by_key(|&t| hits(t)) else { return out };
    // Если id игры неизвестен, совпадение состава — единственная защита от позиций прошлой игры.
    let need = if cs.game_id > 0 { 1 } else { 3.min(by_champ.len()) };
    if hits(team) < need.max(1) {
        return out;
    }
    for p in players.iter().filter(|p| p.team_id == team) {
        if let Some(pos) = by_champ.get(&p.champion_id) {
            out.insert(p.puuid.to_string(), pos.to_string());
        }
    }
    out
}

// ——— Игрок и ранги ———

#[derive(Debug, Clone, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CurrentSummoner {
    #[serde(default)]
    pub game_name: String,
    #[serde(default)]
    pub tag_line: String,
    #[serde(default)]
    pub puuid: String,
    #[serde(default)]
    pub summoner_level: i64,
    #[serde(default)]
    pub profile_icon_id: i64,
}

impl CurrentSummoner {
    pub fn riot_id(&self) -> String {
        format!("{}#{}", self.game_name, self.tag_line)
    }

    /// Клиент ещё загружает игрока: Riot ID пустой.
    pub fn ready(&self) -> bool {
        !self.game_name.is_empty() && !self.tag_line.is_empty()
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RankedQueue {
    #[serde(default)]
    queue_type: String,
    #[serde(default)]
    tier: String,
    #[serde(default)]
    division: String,
    #[serde(default)]
    league_points: i32,
    #[serde(default)]
    wins: i32,
    #[serde(default)]
    losses: i32,
}

/// `/lol-ranked/v1/current-ranked-stats` → записи как у league-v4 (только Соло/Дуо и Флекс с рангом).
/// None — ответ не разобрался (тогда LP берём из league-v4).
pub fn ranked_entries(v: &Value) -> Option<Vec<LeagueEntry>> {
    let queues: Vec<RankedQueue> = match v.get("queues") {
        Some(q) => serde_json::from_value(q.clone()).ok()?,
        None => {
            let map: HashMap<String, RankedQueue> = serde_json::from_value(v.get("queueMap")?.clone()).ok()?;
            map.into_values().collect()
        }
    };
    Some(
        queues
            .into_iter()
            .filter(|q| matches!(q.queue_type.as_str(), "RANKED_SOLO_5x5" | "RANKED_FLEX_SR"))
            .filter(|q| !matches!(q.tier.as_str(), "" | "NONE" | "UNRANKED"))
            .map(|q| LeagueEntry {
                queue_type: q.queue_type,
                // У Мастера и выше в LCU деление «NA» — как и для league-v4, деление тогда не храним.
                rank: if matches!(q.division.as_str(), "NA" | "NONE") { String::new() } else { q.division },
                tier: q.tier,
                league_points: q.league_points,
                wins: q.wins,
                losses: q.losses,
            })
            .collect(),
    )
}

// ——— Переходы фаз ———

/// Что сделать после смены фазы.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FlowAction {
    /// Начался выбор чемпионов: снимок LP «до игры».
    ChampSelectStarted,
    /// Игра началась: открыть «Текущую игру», снимок LP (если выбор чемпионов не застали).
    GameStarted { game_id: i64, queue_id: i32 },
    /// Игра закончилась: ждать матч в Match-V5, снимок LP «после», обновить профиль.
    GameEnded { game_id: i64, queue_id: i32 },
}

/// Состояние одного подключения к клиенту. Новое подключение (перезапуск клиента) — новый `Flow`:
/// повторные события по той же игре отсекает журнал в `sync::events`.
#[derive(Debug, Default)]
pub struct Flow {
    pub phase: Phase,
    /// Игра, по которой отправлено «началась» и ещё не отправлено «закончилась».
    active: Option<(i64, i32)>,
    last_ended: Option<i64>,
    seen_first: bool,
}

impl Flow {
    pub fn active_game(&self) -> Option<i64> {
        self.active.map(|(g, _)| g)
    }

    /// Новая фаза. `game` — id игры и очередь из `/lol-gameflow/v1/session` (если фаза его требует).
    pub fn on_phase(&mut self, phase: Phase, game: Option<(i64, i32)>) -> Vec<FlowAction> {
        let first = !self.seen_first;
        self.seen_first = true;
        let prev = std::mem::replace(&mut self.phase, phase.clone());
        let mut out = Vec::new();
        if phase == Phase::ChampSelect && (prev != Phase::ChampSelect || first) {
            out.push(FlowAction::ChampSelectStarted);
        }
        if phase.in_game() {
            if let Some((gid, q)) = game {
                if self.active_game() != Some(gid) {
                    if let Some((old, oq)) = self.active.take() {
                        out.push(FlowAction::GameEnded { game_id: old, queue_id: oq });
                    }
                    self.active = Some((gid, q));
                    out.push(FlowAction::GameStarted { game_id: gid, queue_id: q });
                }
            }
        } else if phase.post_game() {
            if let Some((gid, q)) = self.active.take() {
                self.last_ended = Some(gid);
                out.push(FlowAction::GameEnded { game_id: gid, queue_id: q });
            } else if let Some((gid, q)) = game {
                // Подключились уже после игры (клиент закрывался на время игры или LolBuff открыли позже).
                if first && self.last_ended != Some(gid) {
                    self.last_ended = Some(gid);
                    out.push(FlowAction::GameEnded { game_id: gid, queue_id: q });
                }
            }
        } else if phase != Phase::GameStart {
            // Лобби, поиск, выбор чемпионов после игры без экрана итогов (ремейк, вылет клиента) — игра кончилась.
            if let Some((gid, q)) = self.active.take() {
                self.last_ended = Some(gid);
                out.push(FlowAction::GameEnded { game_id: gid, queue_id: q });
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample(name: &str) -> Value {
        let text = match name {
            "champ-select" => include_str!("samples/champ-select-session.json"),
            "champ-select-hidden" => include_str!("samples/champ-select-session-hidden.json"),
            "gameflow-session" => include_str!("samples/gameflow-session.json"),
            "ranked" => include_str!("samples/current-ranked-stats.json"),
            "summoner" => include_str!("samples/current-summoner.json"),
            _ => unreachable!(),
        };
        serde_json::from_str(text).unwrap_or(Value::Null)
    }

    #[test]
    fn phases_parse() {
        assert_eq!(Phase::from_json(&json!("InProgress")), Phase::InProgress);
        assert_eq!(Phase::from_json(&json!("None")), Phase::None);
        assert_eq!(Phase::from_json(&Value::Null), Phase::None);
        assert_eq!(Phase::parse("SomethingNew"), Phase::Other("SomethingNew".into()));
        assert!(Phase::Reconnect.in_game() && !Phase::GameStart.in_game());
        assert!(Phase::EndOfGame.post_game() && Phase::WaitingForStats.post_game());
        assert_eq!(Phase::parse("PreEndOfGame").as_str(), "PreEndOfGame");
    }

    #[test]
    fn champ_select_positions() {
        let cs = ChampSelect::parse(&sample("champ-select")).expect("session");
        assert_eq!(cs.game_id, 7_412_345_678);
        assert_eq!(cs.allies.len(), 5);
        assert_eq!(cs.my_position(), Some("BOTTOM"));
        let by_cell: Vec<(i64, i64, &str)> = cs.allies.iter().map(|a| (a.cell_id, a.champion_id, a.position)).collect();
        assert_eq!(by_cell, vec![(0, 86, "TOP"), (1, 64, "JUNGLE"), (2, 103, "MIDDLE"), (3, 222, "BOTTOM"), (4, 412, "UTILITY")]);
    }

    #[test]
    fn champ_select_hidden_names_and_intents() {
        // Ранговая с анонимным выбором: у союзников пустые puuid, один ещё не выбрал (только намерение),
        // у одного позиции нет (обычная игра без ролей) — он пропускается.
        let cs = ChampSelect::parse(&sample("champ-select-hidden")).expect("session");
        assert_eq!(cs.game_id, 0);
        assert_eq!(cs.allies.len(), 4);
        assert!(cs.allies.iter().filter(|a| !a.me).all(|a| a.lcu_puuid.is_empty()));
        assert_eq!(cs.allies.iter().find(|a| a.cell_id == 7).map(|a| a.champion_id), Some(147), "намерение вместо пика");
        assert_eq!(cs.my_position(), Some("MIDDLE"));
    }

    #[test]
    fn position_names_normalized() {
        assert_eq!(normalize_position("utility"), Some("UTILITY"));
        assert_eq!(normalize_position("bottom"), Some("BOTTOM"));
        assert_eq!(normalize_position("mid"), Some("MIDDLE"));
        assert_eq!(normalize_position(""), None);
        assert_eq!(normalize_position("NONE"), None);
    }

    fn live(team: i32, champs: [i64; 5], prefix: &str) -> Vec<(String, i32, i64)> {
        champs.iter().enumerate().map(|(i, &c)| (format!("{prefix}{i}"), team, c)).collect()
    }

    #[test]
    fn positions_matched_by_champion() {
        let cs = ChampSelect::parse(&sample("champ-select")).unwrap();
        // Spectator: союзники (команда 200) в другом порядке, враги — с теми же чемпионами в зеркале нет.
        let mut all = live(200, [412, 222, 86, 103, 64], "a");
        all.extend(live(100, [17, 11, 7, 51, 53], "e"));
        let players: Vec<LivePlayer> = all.iter().map(|(p, t, c)| LivePlayer { puuid: p, team_id: *t, champion_id: *c }).collect();
        let m = match_positions(&cs, 7_412_345_678, &players);
        assert_eq!(m.len(), 5);
        assert_eq!(m["a0"], "UTILITY");
        assert_eq!(m["a1"], "BOTTOM");
        assert_eq!(m["a2"], "TOP");
        assert!(m.keys().all(|k| k.starts_with('a')), "врагам позиции не даём");
        // Другая игра — позиции прошлого выбора чемпионов не годятся.
        assert!(match_positions(&cs, 1, &players).is_empty());
    }

    #[test]
    fn positions_without_game_id_need_three_champions() {
        let mut cs = ChampSelect::parse(&sample("champ-select")).unwrap();
        cs.game_id = 0;
        let mut all = live(100, [412, 222, 1, 2, 3], "a");
        all.extend(live(200, [4, 5, 6, 8, 9], "e"));
        let players: Vec<LivePlayer> = all.iter().map(|(p, t, c)| LivePlayer { puuid: p, team_id: *t, champion_id: *c }).collect();
        assert!(match_positions(&cs, 99, &players).is_empty(), "двух совпадений мало");
        all[2].2 = 86;
        let players: Vec<LivePlayer> = all.iter().map(|(p, t, c)| LivePlayer { puuid: p, team_id: *t, champion_id: *c }).collect();
        let m = match_positions(&cs, 99, &players);
        assert_eq!(m.len(), 3);
        assert_eq!(m["a2"], "TOP");
    }

    #[test]
    fn gameflow_session_parsing() {
        let s: GameflowSession = serde_json::from_value(sample("gameflow-session")).unwrap();
        assert_eq!(s.game(), Some((7_412_345_678, 420)));
        assert!(s.game_data.queue.is_ranked);
        let allies = s.ally_positions("00000000-0000-4000-8000-00000000000a");
        assert_eq!(allies.len(), 5);
        assert_eq!(allies.iter().find(|a| a.me).map(|a| (a.champion_id, a.position)), Some((222, "BOTTOM")));
        assert!(s.ally_positions("someone-else").is_empty());
        let empty: GameflowSession = serde_json::from_value(json!({"phase": "None", "gameData": {"gameId": 0}})).unwrap();
        assert_eq!(empty.game(), None);
    }

    #[test]
    fn ranked_stats_to_league_entries() {
        let e = ranked_entries(&sample("ranked")).expect("ranked");
        assert_eq!(e.len(), 2, "TFT и пустой Флекс отброшены");
        let solo = e.iter().find(|x| x.queue_type == "RANKED_SOLO_5x5").unwrap();
        assert_eq!((solo.tier.as_str(), solo.rank.as_str(), solo.league_points, solo.wins, solo.losses), ("GOLD", "III", 18, 31, 29));
        let master = e.iter().find(|x| x.queue_type == "RANKED_FLEX_SR").unwrap();
        assert_eq!((master.tier.as_str(), master.rank.as_str()), ("MASTER", ""));
        // queueMap вместо queues — тоже понимаем.
        let alt = json!({"queueMap": {"RANKED_SOLO_5x5": {"queueType": "RANKED_SOLO_5x5", "tier": "SILVER", "division": "IV", "leaguePoints": 5, "wins": 1, "losses": 2}}});
        assert_eq!(ranked_entries(&alt).unwrap()[0].tier, "SILVER");
        assert!(ranked_entries(&json!({"x": 1})).is_none());
    }

    #[test]
    fn current_summoner_parsing() {
        let s: CurrentSummoner = serde_json::from_value(sample("summoner")).unwrap();
        assert_eq!(s.riot_id(), "Aluna#11111");
        assert!(s.ready());
        assert_eq!((s.summoner_level, s.profile_icon_id), (231, 5884));
        assert!(!CurrentSummoner::default().ready());
    }

    #[test]
    fn recorded_events_drive_the_flow() {
        // Записанная последовательность событий WebSocket одной ранговой игры (id и токены фиктивные).
        let text = include_str!("samples/ws-events.jsonl");
        let mut flow = Flow::default();
        let mut actions = Vec::new();
        let mut cs = None;
        for line in text.lines().filter(|l| !l.trim().is_empty()) {
            let ev = super::super::conn::parse_ws_message(line).expect("событие");
            match ev.uri.as_str() {
                "/lol-gameflow/v1/gameflow-phase" => {
                    let phase = Phase::from_json(&ev.data);
                    let game = phase.needs_game_id().then_some((7_412_345_678, 420));
                    actions.extend(flow.on_phase(phase, game));
                }
                "/lol-champ-select/v1/session" if ev.event_type != "Delete" => cs = ChampSelect::parse(&ev.data),
                _ => {}
            }
        }
        assert_eq!(
            actions,
            vec![
                FlowAction::ChampSelectStarted,
                FlowAction::GameStarted { game_id: 7_412_345_678, queue_id: 420 },
                FlowAction::GameEnded { game_id: 7_412_345_678, queue_id: 420 },
            ]
        );
        let cs = cs.expect("последняя сессия выбора чемпионов");
        assert_eq!(cs.my_position(), Some("BOTTOM"));
        assert_eq!(cs.allies.iter().map(|a| a.champion_id).collect::<Vec<_>>(), vec![86, 64, 103, 222, 412]);
    }

    #[test]
    fn flow_rules() {
        let g = Some((5, 420));
        // Перезапуск клиента посреди игры: первая фаза — уже InProgress.
        let mut f = Flow::default();
        assert_eq!(f.on_phase(Phase::InProgress, g), vec![FlowAction::GameStarted { game_id: 5, queue_id: 420 }]);
        assert_eq!(f.on_phase(Phase::Reconnect, g), vec![], "вылет из игры — игра ещё идёт");
        assert_eq!(f.on_phase(Phase::InProgress, g), vec![]);
        assert_eq!(f.on_phase(Phase::WaitingForStats, g), vec![FlowAction::GameEnded { game_id: 5, queue_id: 420 }]);
        assert_eq!(f.on_phase(Phase::PreEndOfGame, g), vec![]);
        assert_eq!(f.on_phase(Phase::EndOfGame, g), vec![]);
        assert_eq!(f.on_phase(Phase::Lobby, None), vec![]);

        // Подключились на экране итогов: игра закончилась без нас — обновить профиль.
        let mut f = Flow::default();
        assert_eq!(f.on_phase(Phase::EndOfGame, g), vec![FlowAction::GameEnded { game_id: 5, queue_id: 420 }]);
        // А дальше обычный экран итогов той же игры — без повторов.
        assert_eq!(f.on_phase(Phase::EndOfGame, g), vec![]);

        // Игра пропала без экрана итогов (ремейк, ошибка) — тоже конец.
        let mut f = Flow::default();
        f.on_phase(Phase::InProgress, g);
        assert_eq!(f.on_phase(Phase::None, None), vec![FlowAction::GameEnded { game_id: 5, queue_id: 420 }]);

        // Выбор чемпионов: снимок при входе, повторные события той же фазы — без повторов; додж и новый выбор — снова.
        let mut f = Flow::default();
        assert_eq!(f.on_phase(Phase::Lobby, None), vec![]);
        assert_eq!(f.on_phase(Phase::ChampSelect, None), vec![FlowAction::ChampSelectStarted]);
        assert_eq!(f.on_phase(Phase::ChampSelect, None), vec![]);
        assert_eq!(f.on_phase(Phase::Matchmaking, None), vec![]);
        assert_eq!(f.on_phase(Phase::ChampSelect, None), vec![FlowAction::ChampSelectStarted]);
        // GameStart без id и InProgress без id (сессия не прочиталась) — ждём id.
        assert_eq!(f.on_phase(Phase::GameStart, None), vec![]);
        assert_eq!(f.on_phase(Phase::InProgress, None), vec![]);
        assert_eq!(f.on_phase(Phase::InProgress, Some((6, 400))), vec![FlowAction::GameStarted { game_id: 6, queue_id: 400 }]);
        assert_eq!(f.active_game(), Some(6));
    }
}
