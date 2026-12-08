//! Текущая игра (этап 3).
//!
//! - [`get_live_game`]: Spectator-V5 → участники, баны, спеллы, руны и роли (см. [`super::roles`]) — сразу.
//!   Ранг (league-v4, `rank_cache`, TTL 1 ч) и уровень (summoner-v4, `accounts`, TTL 24 ч) тех, чьих данных в
//!   кэше нет, догружаются параллельно на P1; по каждому игроку UI получает событие `live-player`.
//! - [`forms_state`]: полоски «последние 10 игр». Порядок — [`load_order`]: игроки грузятся по одному
//!   (match-ids + только те матчи, которых нет в SQLite), каждый — событием `live-form`. Загрузка идёт на P1 и
//!   уступает P0 (см. резерв P1 в планировщике). Раз в 90 с воркер проверяет, идёт ли ещё игра: spectator 404
//!   (или клиент LoL сказал, что игра кончилась) — загрузка отменяется. Одновременно грузится одна игра — та, что открыта в UI последней; остальные на паузе.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use serde_json::json;
use tokio::sync::Notify;
use tokio::time::Instant;

use super::events::{apply_live, match_id_of, LIVE_FRESH};
use super::{profile, roles};
use crate::db::now_ms;
use crate::dto::*;
use crate::emit::names;
use crate::error::{AppError, AppResult};
use crate::riot::dto::CurrentGame;
use crate::riot::Priority;
use crate::state::Core;

/// Сколько последних игр в полоске.
pub const FORM_GAMES: u32 = 10;
/// Ранги игроков живут в кэше час.
pub const RANK_TTL_MS: i64 = 3_600_000;
/// Уровень аккаунта меняется медленно: summoner-v4 не чаще раза в сутки.
pub const LEVEL_TTL_MS: i64 = 24 * 3_600_000;
/// Не повторять неудавшуюся догрузку ранга чаще.
const RETRY_FAILED: Duration = Duration::from_secs(60);
/// Как давно spectator должен был подтвердить игру, чтобы воркер не перепроверял её сам.
const RECHECK: Duration = Duration::from_secs(90);
/// Сколько загрузок (игр) помнить.
const MAX_RUNS: usize = 8;

/// Ранговые очереди лайв-игры: тогда и полоска — только из ранговых игр (`type=ranked`).
pub fn ranked_queue(queue_id: i32) -> bool {
    matches!(queue_id, 420 | 440)
}

// ——— Порядок загрузки ———

/// Участник для [`load_order`].
#[derive(Debug, Clone)]
pub struct OrderPlayer {
    pub puuid: String,
    pub team_id: i32,
    pub position: Option<String>,
}

fn role_rank(pos: Option<&str>) -> usize {
    pos.and_then(roles::position_index).unwrap_or(5)
}

fn at<'a>(list: &[&'a OrderPlayer], pos: &str) -> Option<&'a OrderPlayer> {
    list.iter().copied().find(|p| p.position.as_deref() == Some(pos))
}

/// Порядок по умолчанию для роли субъекта: ячейки `ally:РОЛЬ` / `enemy:РОЛЬ` (тот же список — в
/// `src/features/live/loadOrder.ts`, его можно поменять в настройках).
pub fn default_order(pos: &str) -> Option<[&'static str; 9]> {
    Some(match pos {
        "BOTTOM" => ["ally:UTILITY", "enemy:BOTTOM", "enemy:UTILITY", "ally:JUNGLE", "enemy:JUNGLE", "ally:MIDDLE", "enemy:MIDDLE", "ally:TOP", "enemy:TOP"],
        "UTILITY" => ["ally:BOTTOM", "enemy:BOTTOM", "enemy:UTILITY", "ally:JUNGLE", "enemy:JUNGLE", "ally:MIDDLE", "enemy:MIDDLE", "ally:TOP", "enemy:TOP"],
        "MIDDLE" => ["enemy:MIDDLE", "ally:JUNGLE", "enemy:JUNGLE", "ally:UTILITY", "enemy:UTILITY", "ally:BOTTOM", "enemy:BOTTOM", "ally:TOP", "enemy:TOP"],
        "JUNGLE" => ["enemy:JUNGLE", "ally:MIDDLE", "enemy:MIDDLE", "ally:UTILITY", "enemy:UTILITY", "ally:BOTTOM", "enemy:BOTTOM", "ally:TOP", "enemy:TOP"],
        "TOP" => ["enemy:TOP", "ally:JUNGLE", "enemy:JUNGLE", "ally:MIDDLE", "enemy:MIDDLE", "ally:UTILITY", "enemy:UTILITY", "ally:BOTTOM", "enemy:BOTTOM"],
        _ => return None,
    })
}

/// Порядок загрузки полосок относительно `subject` (чей это профиль).
/// - Роль субъекта известна — по ячейкам «союзник/враг + роль»: свой список из настроек (`custom`) или [`default_order`].
///   Игроки без роли и не попавшие в список — в конце: союзники, затем враги.
/// - Роль неизвестна: союзники → враги, сверху вниз (верх, лес, мид, стрелок, поддержка, без роли).
///
/// Самого субъекта, ботов и скрытых игроков (без PUUID) в порядке нет: своя история — из базы, у остальных её не достать.
pub fn load_order(subject: &str, players: &[OrderPlayer], custom: Option<&[String]>) -> Vec<String> {
    let real = |p: &&OrderPlayer| !p.puuid.is_empty() && !p.puuid.starts_with("bot-") && !p.puuid.starts_with("hidden-");
    let mut sorted: Vec<&OrderPlayer> = players.iter().filter(real).collect();
    sorted.sort_by_key(|p| role_rank(p.position.as_deref()));
    let Some(me) = players.iter().find(|p| p.puuid == subject) else {
        let mut all = sorted;
        all.sort_by_key(|p| p.team_id);
        return all.into_iter().map(|p| p.puuid.clone()).collect();
    };
    let allies: Vec<&OrderPlayer> = sorted.iter().copied().filter(|p| p.team_id == me.team_id && p.puuid != me.puuid).collect();
    let enemies: Vec<&OrderPlayer> = sorted.iter().copied().filter(|p| p.team_id != me.team_id).collect();

    let mut out: Vec<String> = Vec::new();
    if let Some(pos) = me.position.as_deref() {
        let defaults: Vec<String> = default_order(pos).map(|d| d.iter().map(|s| s.to_string()).collect()).unwrap_or_default();
        let slots = custom.filter(|c| !c.is_empty()).unwrap_or(&defaults);
        for slot in slots {
            let Some((side, role)) = slot.split_once(':') else { continue };
            let found = match side {
                "ally" => at(&allies, role),
                "enemy" => at(&enemies, role),
                _ => None,
            };
            if let Some(p) = found.filter(|p| !out.contains(&p.puuid)) {
                out.push(p.puuid.clone());
            }
        }
    }
    for p in allies.iter().chain(enemies.iter()) {
        if !out.contains(&p.puuid) {
            out.push(p.puuid.clone());
        }
    }
    out
}

// ——— Состояние загрузок ———

/// Сколько запросов к Riot ушло на одну лайв-игру.
#[derive(Debug, Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveRequests {
    pub spectator: u32,
    pub league: u32,
    pub summoner: u32,
    pub match_ids: u32,
    pub matches: u32,
    /// Матчи, которые уже были в SQLite (запросов не было).
    pub matches_cached: u32,
}

impl LiveRequests {
    pub fn total(&self) -> u32 {
        self.spectator + self.league + self.summoner + self.match_ids + self.matches
    }
}

impl std::fmt::Display for LiveRequests {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{} (spectator {}, league-v4 {}, summoner-v4 {}, match-ids {}, матчи {}; матчей из базы {})",
            self.total(),
            self.spectator,
            self.league,
            self.summoner,
            self.match_ids,
            self.matches,
            self.matches_cached
        )
    }
}

struct Run {
    game_id: String,
    subject: String,
    ranked: bool,
    order: Vec<String>,
    loaded: HashMap<String, Vec<RecentGameDto>>,
    failed: HashSet<String>,
    status: RunStatus,
    created: Instant,
}

impl Run {
    fn dto(&self) -> LiveFormsStateDto {
        LiveFormsStateDto {
            game_id: self.game_id.clone(),
            order: self.order.clone(),
            loaded: self.loaded.clone(),
            failed: self.failed.iter().cloned().collect(),
            status: self.status,
        }
    }

    fn next(&self) -> Option<&String> {
        self.order.iter().find(|p| !self.loaded.contains_key(*p) && !self.failed.contains(*p))
    }
}

#[derive(Default)]
struct HubState {
    runs: HashMap<String, Run>,
    /// Какая игра грузится сейчас.
    active: Option<String>,
    requests: HashMap<String, LiveRequests>,
    /// Игроки, чей ранг / уровень догружается прямо сейчас.
    enrich_inflight: HashSet<String>,
    /// Не удалось догрузить — когда.
    enrich_failed: HashMap<String, Instant>,
}

/// Загрузки лайв-игр: живёт в [`Core`].
#[derive(Default)]
pub struct LiveHub {
    st: Mutex<HubState>,
    wake: Notify,
    worker: AtomicBool,
}

struct Job {
    game_id: String,
    subject: String,
    ranked: bool,
    puuid: String,
}

impl LiveHub {
    fn count(&self, game_id: &str, f: impl FnOnce(&mut LiveRequests)) {
        f(self.st.lock().unwrap().requests.entry(game_id.to_string()).or_default());
    }

    /// Сколько запросов ушло на игру (для лога и smoke).
    pub fn requests(&self, game_id: &str) -> LiveRequests {
        self.st.lock().unwrap().requests.get(game_id).cloned().unwrap_or_default()
    }

    /// Состояние загрузки полосок (None — загрузку не начинали).
    pub fn status(&self, game_id: &str) -> Option<(RunStatus, usize, usize)> {
        let st = self.st.lock().unwrap();
        st.runs.get(game_id).map(|r| (r.status, r.order.iter().filter(|p| r.loaded.contains_key(*p) || r.failed.contains(*p)).count(), r.order.len()))
    }

    /// Сколько игроков ещё ждут ранга / уровня.
    pub fn enrich_pending(&self) -> usize {
        self.st.lock().unwrap().enrich_inflight.len()
    }

    fn set_status(&self, core: &Core, game_id: &str, status: RunStatus) {
        let summary = {
            let mut st = self.st.lock().unwrap();
            let Some(run) = st.runs.get_mut(game_id) else { return };
            if run.status == status || run.status.finished() {
                return;
            }
            run.status = status;
            if status != RunStatus::Running && st.active.as_deref() == Some(game_id) {
                st.active = None;
            }
            status.finished().then(|| st.requests.get(game_id).cloned().unwrap_or_default())
        };
        core.emitter.emit(names::LIVE_FORMS_STATUS, json!({ "gameId": game_id, "status": status }));
        if status == RunStatus::Done {
            // Полоски скачали матчи игроков — по их истории роли угадываются точнее: UI перечитает игру из кэша.
            if let Some(subject) = self.st.lock().unwrap().runs.get(game_id).map(|r| r.subject.clone()) {
                core.emitter.emit(names::LIVE_STATUS, json!({ "puuid": subject, "inGame": true }));
            }
        }
        if let Some(r) = summary {
            let what = if status == RunStatus::Done { "полоски загружены" } else { "игра закончилась, загрузка остановлена" };
            log::info!("лайв-игра {game_id}: {what}; запросов к Riot {r}");
        }
    }

    /// Свежий ответ spectator по игроку: если его игра закончилась или сменилась, загрузки по нему отменяются.
    pub fn on_spectator(&self, core: &Core, puuid: &str, game_id: Option<&str>) {
        let stale: Vec<String> = {
            let st = self.st.lock().unwrap();
            st.runs.values().filter(|r| r.subject == puuid && !r.status.finished() && Some(r.game_id.as_str()) != game_id).map(|r| r.game_id.clone()).collect()
        };
        for g in stale {
            self.set_status(core, &g, RunStatus::Cancelled);
        }
    }

    fn next_job(&self, core: &Core) -> Option<Job> {
        let done = {
            let st = self.st.lock().unwrap();
            let gid = st.active.clone()?;
            let run = st.runs.get(&gid)?;
            if run.status != RunStatus::Running {
                return None;
            }
            match run.next() {
                Some(p) => return Some(Job { game_id: gid, subject: run.subject.clone(), ranked: run.ranked, puuid: p.clone() }),
                None => gid,
            }
        };
        self.set_status(core, &done, RunStatus::Done);
        None
    }

    fn ensure_worker(&self, core: &Arc<Core>) {
        if !self.worker.swap(true, Ordering::SeqCst) {
            tokio::spawn(worker(core.clone()));
        }
    }
}

// ——— Участники ———

/// Игра по клиенту LoL уже идёт, а spectator её ещё не отдал: спрашивать снова не чаще.
/// Сколько последних игр игрока из базы смотреть, угадывая его роль.
const ROLE_HISTORY: i64 = 20;

pub const LCU_RECHECK: Duration = Duration::from_secs(10);

/// Кнопка «Проверить» не чаще раза в 5 с: повторные нажатия берут только что полученный ответ.
const FORCE_MIN: std::time::Duration = std::time::Duration::from_secs(5);

/// Spectator (кэш 60 с) → DTO лайв-игры. Ранги и уровни, которых нет в кэше, догружаются в фоне (`live-player`).
/// `force` — проверка по кнопке: кэш старше 5 с не используется (1 запрос к Riot).
pub async fn get_live_game(core: &Arc<Core>, puuid: &str, force: bool) -> AppResult<Option<LiveGameDto>> {
    let puuid = core.db.canonical(puuid)?;
    // Игрок в клиенте LoL: клиент точно знает, идёт ли игра.
    let lcu = core.lcu.tracked_game(&puuid);
    if lcu == Some(None) && !force {
        return Ok(None);
    }
    let fresh = if force {
        FORCE_MIN
    } else {
        let waiting = |e: &crate::state::LiveEntry| match (&lcu, &e.game) {
            // Клиент говорит «игра идёт», а spectator её ещё не видел — ответ «нет игры» живёт 10 с, а не 60.
            (Some(Some(mid)), g) => g.as_ref().is_none_or(|g| match_id_of(g) != *mid),
            _ => false,
        };
        match core.live.lock().unwrap().get(&puuid) {
            Some(e) if waiting(e) => LCU_RECHECK,
            _ => LIVE_FRESH,
        }
    };
    let cached = core.live.lock().unwrap().get(&puuid).filter(|e| e.fetched_at.elapsed() < fresh).map(|e| e.game.clone());
    let (game, fetched) = match cached {
        Some(g) => (g, false),
        None => {
            let g = core.riot.active_game(Priority::Interactive, &puuid).await?;
            apply_live(core, &puuid, g.clone());
            (g, true)
        }
    };
    let Some(g) = game else { return Ok(None) };
    let gid = match_id_of(&g);
    if fetched {
        core.live_hub.count(&gid, |r| r.spectator += 1);
    }
    let (dto, need) = build_dto(core, &puuid, &g);
    enrich(core, &gid, need);
    Ok(Some(dto))
}

/// Кого догрузить: ранг и/или уровень.
struct Need {
    puuid: String,
    name: String,
    tag: String,
    rank: bool,
    level: bool,
}

fn pick_rank(entries: &[LeagueEntryDto]) -> Option<LeagueEntryDto> {
    entries.iter().find(|e| e.queue == "RANKED_SOLO_5x5").or_else(|| entries.iter().find(|e| e.queue == "RANKED_FLEX_SR")).cloned()
}

/// Позиции из подключённых внешних источников (клиент LoL: союзники из выбора чемпионов).
fn external_positions(core: &Core, game_id: i64, players: &[roles::GamePlayer]) -> HashMap<String, String> {
    let query: Vec<roles::PositionQuery> =
        players.iter().map(|p| roles::PositionQuery { puuid: &p.puuid, team_id: p.team_id, champion_id: p.champion_id }).collect();
    let mut out = HashMap::new();
    for src in core.position_sources.read().unwrap().iter() {
        for (puuid, pos) in src.positions(game_id, &query) {
            if roles::position_index(&pos).is_some() {
                out.entry(puuid).or_insert(pos);
            }
        }
    }
    out
}

fn build_dto(core: &Arc<Core>, subject: &str, g: &CurrentGame) -> (LiveGameDto, Vec<Need>) {
    let now = now_ms();
    let key_ok = !core.riot.key_expired();
    let players: Vec<roles::GamePlayer> = g
        .participants
        .iter()
        .enumerate()
        .map(|(i, p)| roles::GamePlayer {
            // Без PUUID: бот или игрок, скрывший себя в спектаторе (вместо ника — имя чемпиона). Ни истории, ни ранга.
            puuid: p.puuid.clone().filter(|s| !s.is_empty()).unwrap_or_else(|| if p.bot { format!("bot-{i}") } else { format!("hidden-{i}") }),
            team_id: p.team_id,
            champion_id: p.champion_id,
            spells: [p.spell1_id, p.spell2_id],
            prior: p
                .puuid
                .as_deref()
                .filter(|s| !s.is_empty())
                .and_then(|id| core.db.recent_positions(id, ROLE_HISTORY).ok())
                .map(|games| roles::history_prior(p.champion_id, &games))
                .unwrap_or_default(),
        })
        .collect();
    let classic = g.map_id == 11 || (g.map_id == 0 && matches!(g.game_mode.as_str(), "" | "CLASSIC"));
    let hints = external_positions(core, g.game_id, &players);
    if !hints.is_empty() {
        log::info!("лайв-игра {}: позиции из клиента LoL — {} игроков", match_id_of(g), hints.len());
    }
    let positions = roles::assign_game(&players, classic, &hints);

    let (inflight, failed) = {
        let st = core.live_hub.st.lock().unwrap();
        (st.enrich_inflight.clone(), st.enrich_failed.clone())
    };
    let mut need = Vec::new();
    let participants = g
        .participants
        .iter()
        .zip(players.iter().zip(positions))
        .map(|(p, (gp, position))| {
            let puuid = gp.puuid.clone();
            let (name, tag) = match p.riot_id.as_deref().and_then(|r| r.rsplit_once('#')) {
                Some((n, t)) => (n.to_string(), t.to_string()),
                None => (p.riot_id.clone().filter(|s| !s.is_empty()).unwrap_or_else(|| "Бот".into()), String::new()),
            };
            let perks = p.perks.clone().unwrap_or_default();
            let id = |i: usize| perks.perk_ids.get(i).copied().unwrap_or(0) as i32;
            let runes = RunePageDto {
                primary_style: perks.perk_style as i32,
                sub_style: perks.perk_sub_style as i32,
                primary: [id(0), id(1), id(2), id(3)],
                secondary: [id(4), id(5)],
                shards: [id(6), id(7), id(8)],
            };
            let bot = p.bot || puuid.starts_with("bot-") || puuid.starts_with("hidden-");
            let (entries, fetched) = core.db.league(&puuid).unwrap_or_default();
            let acc = core.db.account(&puuid).ok().flatten();
            let level = acc.as_ref().map(|a| a.level).filter(|&l| l > 0);
            let rank_fresh = fetched.is_some_and(|f| now - f < RANK_TTL_MS);
            let level_fresh = acc.as_ref().is_some_and(|a| a.level > 0 && now - a.summoner_at < LEVEL_TTL_MS);
            let rank_status = if bot || (rank_fresh && level_fresh) {
                None
            } else if inflight.contains(&puuid) {
                Some("loading")
            } else if !key_ok || failed.get(&puuid).is_some_and(|t| t.elapsed() < RETRY_FAILED) {
                Some("failed")
            } else {
                need.push(Need { puuid: puuid.clone(), name: name.clone(), tag: tag.clone(), rank: !rank_fresh, level: !level_fresh });
                Some("loading")
            };
            LiveParticipantDto {
                puuid,
                riot_id_game_name: name,
                riot_id_tagline: tag,
                champion_id: p.champion_id,
                team_id: p.team_id,
                position: position.map(str::to_string),
                spells: [p.spell1_id, p.spell2_id],
                keystone: id(0) as i64,
                primary_style: perks.perk_style,
                sub_style: perks.perk_sub_style,
                runes,
                rank: pick_rank(&entries),
                summoner_level: level,
                rank_status,
            }
        })
        .collect();
    let dto = LiveGameDto {
        game_id: match_id_of(g),
        queue_id: g.game_queue_config_id.unwrap_or(0),
        start_ts: if g.game_start_time > 0 { g.game_start_time } else { now },
        subject_puuid: subject.to_string(),
        participants,
        bans: g.banned_champions.iter().filter(|b| b.champion_id > 0).map(|b| LiveBanDto { team_id: b.team_id, champion_id: b.champion_id }).collect(),
    };
    (dto, need)
}

/// Догрузить ранги и уровни (P1, все игроки параллельно: лимиты держит планировщик). Ранги идут в очередь первыми.
fn enrich(core: &Arc<Core>, game_id: &str, need: Vec<Need>) {
    {
        let mut st = core.live_hub.st.lock().unwrap();
        for n in &need {
            st.enrich_inflight.insert(n.puuid.clone());
            st.enrich_failed.remove(&n.puuid);
        }
    }
    for n in need {
        let (core, gid) = (core.clone(), game_id.to_string());
        tokio::spawn(async move {
            let mut ok = true;
            if n.rank {
                core.live_hub.count(&gid, |r| r.league += 1);
                match core.riot.league_by_puuid(Priority::Live, &n.puuid).await {
                    Ok(entries) => {
                        if let Err(e) = core.db.save_league(&n.puuid, &entries, now_ms()) {
                            log::warn!("ранг игрока лайв-игры не сохранён: {e}");
                        }
                    }
                    Err(e) => {
                        ok = false;
                        log::warn!("лайв-игра {gid}: ранг {}#{} не загружен: {e}", n.name, n.tag);
                    }
                }
            }
            if n.level && ok {
                core.live_hub.count(&gid, |r| r.summoner += 1);
                match core.riot.summoner_by_puuid(Priority::Live, &n.puuid).await {
                    Ok(Some(s)) => {
                        // Строка в accounts: уровень в кэше, а клик по нику найдёт профиль по Riot ID без запросов.
                        let saved = if n.name.is_empty() || n.tag.is_empty() {
                            Ok(())
                        } else {
                            core.db.upsert_identity(&n.puuid, &n.name, &n.tag)
                        }
                        .and_then(|_| core.db.update_summoner(&n.puuid, s.profile_icon_id, s.summoner_level, now_ms()));
                        if let Err(e) = saved {
                            log::warn!("уровень игрока лайв-игры не сохранён: {e}");
                        }
                    }
                    Ok(None) => {}
                    Err(e) => {
                        ok = false;
                        log::warn!("лайв-игра {gid}: уровень {}#{} не загружен: {e}", n.name, n.tag);
                    }
                }
            }
            {
                let mut st = core.live_hub.st.lock().unwrap();
                st.enrich_inflight.remove(&n.puuid);
                if !ok {
                    st.enrich_failed.insert(n.puuid.clone(), Instant::now());
                }
            }
            let (entries, _) = core.db.league(&n.puuid).unwrap_or_default();
            let level = core.db.account(&n.puuid).ok().flatten().map(|a| a.level).filter(|&l| l > 0);
            core.emitter.emit(
                names::LIVE_PLAYER,
                json!({
                    "gameId": gid,
                    "puuid": n.puuid,
                    "rank": pick_rank(&entries),
                    "summonerLevel": level,
                    "rankStatus": if ok { serde_json::Value::Null } else { json!("failed") },
                }),
            );
        });
    }
}

// ——— Полоски «последние 10 игр» ———

/// Последние игры из SQLite (своя история субъекта).
fn recent_from_db(core: &Core, puuid: &str, ranked: bool) -> AppResult<Vec<RecentGameDto>> {
    let queues: &[i32] = if ranked { &[420, 440] } else { &crate::db::QUEUES };
    core.db.recent_games_in(puuid, queues, FORM_GAMES as i64)
}

/// Состояние полосок игры; при первом вызове — начать загрузку. Загрузка другой игры встаёт на паузу.
pub fn forms_state(core: &Arc<Core>, game: &LiveGameRef) -> AppResult<LiveFormsStateDto> {
    let subject = core.db.canonical(&game.subject_puuid)?;
    let hub = &core.live_hub;
    let mut paused = None;
    let (dto, resumed) = {
        let mut st = hub.st.lock().unwrap();
        if !st.runs.contains_key(&game.game_id) {
            let players: Vec<OrderPlayer> =
                game.participants.iter().map(|p| OrderPlayer { puuid: p.puuid.clone(), team_id: p.team_id, position: p.position.clone() }).collect();
            let ranked = ranked_queue(game.queue_id);
            let mut loaded = HashMap::new();
            if game.participants.iter().any(|p| p.puuid == subject) {
                loaded.insert(subject.clone(), recent_from_db(core, &subject, ranked)?);
            }
            let order = load_order(&subject, &players, game.load_order.as_deref());
            log::info!("лайв-игра {}: порядок загрузки полосок — {} игроков", game.game_id, order.len());
            st.runs.insert(
                game.game_id.clone(),
                Run {
                    game_id: game.game_id.clone(),
                    subject: subject.clone(),
                    ranked,
                    order,
                    loaded,
                    failed: HashSet::new(),
                    status: RunStatus::Running,
                    created: Instant::now(),
                },
            );
            // Старые загрузки забываем (их матчи остаются в базе).
            while st.runs.len() > MAX_RUNS {
                let Some(oldest) = st.runs.values().filter(|r| r.game_id != game.game_id).min_by_key(|r| r.created).map(|r| r.game_id.clone()) else {
                    break;
                };
                st.runs.remove(&oldest);
                st.requests.remove(&oldest);
            }
        }
        if let Some(prev) = st.active.clone().filter(|a| *a != game.game_id) {
            if st.runs.get(&prev).is_some_and(|r| r.status == RunStatus::Running) {
                paused = Some(prev);
            }
        }
        let run = st.runs.get_mut(&game.game_id).expect("run");
        let resumed = run.status == RunStatus::Paused;
        if resumed {
            run.status = RunStatus::Running;
        }
        let running = run.status == RunStatus::Running;
        let dto = run.dto();
        if running {
            st.active = Some(game.game_id.clone());
        }
        (dto, resumed)
    };
    if let Some(prev) = paused {
        if let Some(r) = hub.st.lock().unwrap().runs.get_mut(&prev) {
            r.status = RunStatus::Paused;
        }
        core.emitter.emit(names::LIVE_FORMS_STATUS, json!({ "gameId": prev, "status": RunStatus::Paused }));
    }
    if resumed {
        core.emitter.emit(names::LIVE_FORMS_STATUS, json!({ "gameId": game.game_id, "status": RunStatus::Running }));
    }
    hub.ensure_worker(core);
    hub.wake.notify_one();
    Ok(dto)
}

async fn worker(core: Arc<Core>) {
    let hub = &core.live_hub;
    loop {
        let Some(job) = hub.next_job(&core) else {
            hub.wake.notified().await;
            continue;
        };
        match still_live(&core, &job).await {
            Ok(true) => {}
            Ok(false) => {
                hub.set_status(&core, &job.game_id, RunStatus::Cancelled);
                continue;
            }
            Err(AppError::KeyExpired) => {
                hub.set_status(&core, &job.game_id, RunStatus::Paused);
                continue;
            }
            // Сеть моргнула — игру считаем идущей, проверим в следующий раз.
            Err(e) => log::warn!("лайв-игра {}: проверка spectator: {e}", job.game_id),
        }
        let res = load_player(&core, &job).await;
        let (games, from_cache, failed) = match res {
            Ok((games, from_cache)) => (games, from_cache, false),
            Err(AppError::KeyExpired) => {
                hub.set_status(&core, &job.game_id, RunStatus::Paused);
                continue;
            }
            Err(e) => {
                log::warn!("лайв-игра {}: история игрока не загружена: {e}", job.game_id);
                (Vec::new(), false, true)
            }
        };
        let keep = {
            let mut st = hub.st.lock().unwrap();
            match st.runs.get_mut(&job.game_id) {
                // Пока грузили, игра закончилась: результат не показываем.
                Some(run) if run.status != RunStatus::Cancelled => {
                    if failed {
                        run.failed.insert(job.puuid.clone());
                    } else {
                        run.loaded.insert(job.puuid.clone(), games.clone());
                    }
                    true
                }
                _ => false,
            }
        };
        if keep {
            core.emitter.emit(
                names::LIVE_FORM,
                json!({ "gameId": job.game_id, "puuid": job.puuid, "games": games, "fromCache": from_cache, "failed": failed }),
            );
        }
    }
}

/// Идёт ли игра: клиент LoL (если субъект в нём), свежий ответ spectator из кэша (опрос, вкладка)
/// или новый запрос (P1).
async fn still_live(core: &Arc<Core>, job: &Job) -> AppResult<bool> {
    if let Some(game) = core.lcu.tracked_game(&job.subject) {
        return Ok(game.as_deref() == Some(job.game_id.as_str()));
    }
    let entry = core.live.lock().unwrap().get(&job.subject).cloned();
    if let Some(e) = entry.filter(|e| e.fetched_at.elapsed() < RECHECK) {
        return Ok(e.game.as_ref().is_some_and(|g| match_id_of(g) == job.game_id));
    }
    core.live_hub.count(&job.game_id, |r| r.spectator += 1);
    let g = core.riot.active_game(Priority::Live, &job.subject).await?;
    let same = g.as_ref().is_some_and(|g| match_id_of(g) == job.game_id);
    apply_live(core, &job.subject, g);
    Ok(same)
}

/// match-ids (1 запрос) + матчи, которых нет в базе. Возвращает игры в порядке «свежие первыми» и признак
/// «всё было в базе».
async fn load_player(core: &Arc<Core>, job: &Job) -> AppResult<(Vec<RecentGameDto>, bool)> {
    let hub = &core.live_hub;
    hub.count(&job.game_id, |r| r.match_ids += 1);
    let ids = core.riot.recent_match_ids(Priority::Live, &job.puuid, job.ranked.then_some("ranked"), FORM_GAMES).await?;
    let missing = core.db.missing_matches(&ids)?;
    hub.count(&job.game_id, |r| {
        r.matches += missing.len() as u32;
        r.matches_cached += (ids.len() - missing.len()) as u32;
    });
    if !missing.is_empty() {
        profile::download_matches(core, Priority::Live, &missing, |_| {}).await?;
    }
    Ok((core.db.games_by_ids(&job.puuid, &ids)?, missing.is_empty()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pl(puuid: &str, team_id: i32, position: Option<&str>) -> OrderPlayer {
        OrderPlayer { puuid: puuid.into(), team_id, position: position.map(str::to_string) }
    }

    /// Обе команды в «перемешанном» порядке, как может прийти от spectator.
    fn game() -> Vec<OrderPlayer> {
        vec![
            pl("a-sup", 100, Some("UTILITY")),
            pl("a-top", 100, Some("TOP")),
            pl("me", 100, Some("BOTTOM")),
            pl("a-mid", 100, Some("MIDDLE")),
            pl("a-jg", 100, Some("JUNGLE")),
            pl("e-mid", 200, Some("MIDDLE")),
            pl("e-sup", 200, Some("UTILITY")),
            pl("e-top", 200, Some("TOP")),
            pl("e-adc", 200, Some("BOTTOM")),
            pl("e-jg", 200, Some("JUNGLE")),
        ]
    }

    #[test]
    fn order_when_subject_is_adc() {
        let order = load_order("me", &game(), None);
        assert_eq!(order, vec!["a-sup", "e-adc", "e-sup", "a-jg", "e-jg", "a-mid", "e-mid", "a-top", "e-top"]);
    }

    /// Роль субъекта → ожидаемый порядок (сокращения: a-/e- — союзник/враг).
    fn swap_me(role: &str) -> Vec<OrderPlayer> {
        // Субъект берёт роль `role`, союзник с этой ролью становится стрелком.
        let mut g = game();
        let other = g.iter().position(|p| p.team_id == 100 && p.puuid != "me" && p.position.as_deref() == Some(role));
        if let Some(i) = other {
            g[i].position = Some("BOTTOM".into());
            g[i].puuid = "a-adc".into();
        }
        g[2].position = Some(role.into());
        g
    }

    #[test]
    fn order_for_every_role() {
        assert_eq!(load_order("me", &swap_me("UTILITY"), None), vec!["a-adc", "e-adc", "e-sup", "a-jg", "e-jg", "a-mid", "e-mid", "a-top", "e-top"]);
        assert_eq!(load_order("me", &swap_me("MIDDLE"), None), vec!["e-mid", "a-jg", "e-jg", "a-sup", "e-sup", "a-adc", "e-adc", "a-top", "e-top"]);
        assert_eq!(load_order("me", &swap_me("JUNGLE"), None), vec!["e-jg", "a-mid", "e-mid", "a-sup", "e-sup", "a-adc", "e-adc", "a-top", "e-top"]);
        assert_eq!(load_order("me", &swap_me("TOP"), None), vec!["e-top", "a-jg", "e-jg", "a-mid", "e-mid", "a-sup", "e-sup", "a-adc", "e-adc"]);
    }

    #[test]
    fn custom_order_from_settings() {
        let custom: Vec<String> = ["enemy:BOTTOM", "ally:UTILITY", "bad", "enemy:NOPE"].iter().map(|s| s.to_string()).collect();
        let order = load_order("me", &game(), Some(&custom));
        assert_eq!(order[..2], ["e-adc", "a-sup"]);
        // Не попавшие в список — союзники, затем враги, сверху вниз.
        assert_eq!(order[2..], ["a-top", "a-jg", "a-mid", "e-top", "e-jg", "e-mid", "e-sup"]);
    }

    #[test]
    fn order_when_subject_role_unknown() {
        let mut g = game();
        g[2].position = None;
        let order = load_order("me", &g, None);
        assert_eq!(order, vec!["a-top", "a-jg", "a-mid", "a-sup", "e-top", "e-jg", "e-mid", "e-adc", "e-sup"]);
    }

    #[test]
    fn order_skips_missing_lane_partners_and_bots() {
        // Стрелок, но вражеский стрелок не определился, у союзников есть бот.
        let mut g = game();
        g[8].position = None;
        g[1].puuid = "bot-1".into();
        g[5].puuid = "hidden-5".into(); // вражеский мидер скрыл себя в спектаторе
        let order = load_order("me", &g, None);
        assert_eq!(order[..2], ["a-sup", "e-sup"]);
        assert!(!order.contains(&"bot-1".to_string()) && !order.contains(&"hidden-5".to_string()));
        assert!(!order.contains(&"me".to_string()));
        assert_eq!(order.len(), 7);
        // Враг без роли — последним.
        assert_eq!(order.last().map(String::as_str), Some("e-adc"));
    }
}
