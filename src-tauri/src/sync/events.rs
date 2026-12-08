//! События «игра началась / закончилась» для своих аккаунтов.
//!
//! Источников два, оба шлют [`GameEvent`] в один канал:
//! - клиент LoL (LCU, `crate::lcu`): фазы gameflow, пока клиент подключён;
//! - опрос spectator-v5 раз в 2 минуты по выбранному аккаунту ([`SpectatorPoller`]) — только когда клиента нет.
//!
//! Обработчик один: снимок LP в начале игры (из клиента — без запросов к Riot, иначе league-v4); после конца —
//! раз в 60 с ищем матч (до 10 минут), затем синхронизация профиля (новый матч, ранги, снимок LP → ±LP).
//! Повтор события по той же игре (клиент перезапустился посреди игры, оба источника увидели одно и то же)
//! отсекается журналом последних игр.

use std::collections::VecDeque;
use std::sync::Arc;
use std::time::Duration;

use serde_json::json;
use tokio::sync::mpsc;
use tokio::time::Instant;

use super::{lp, profile};
use crate::db::now_ms;
use crate::emit::names;
use crate::error::AppError;
use crate::riot::dto::CurrentGame;
use crate::riot::Priority;
use crate::state::{Core, LiveEntry};

/// Как часто опрашивать spectator по выбранному аккаунту.
pub const SPECTATOR_INTERVAL: Duration = Duration::from_secs(120);
/// Ответ spectator считаем свежим столько времени (не запрашиваем повторно).
pub const LIVE_FRESH: Duration = Duration::from_secs(60);
const MATCH_POLL_INTERVAL: Duration = Duration::from_secs(60);
const MATCH_POLL_TRIES: u32 = 10;

/// `match_id` — `EUW1_<gameId>`, `queue_id` — очередь, если источник её знает.
#[derive(Debug, Clone)]
pub enum GameEvent {
    Started { puuid: String, match_id: String, queue_id: Option<i32> },
    Ended { puuid: String, match_id: String, queue_id: Option<i32> },
}

/// Источник событий игры, который запускается вместе с обработчиком: [`SpectatorPoller`].
/// Клиент LoL (`crate::lcu::run`) живёт отдельно и шлёт события через `Core::events_tx`.
pub trait EventSource: Send + Sync + 'static {
    fn name(&self) -> &'static str;
    fn start(self: Arc<Self>, core: Arc<Core>, tx: mpsc::UnboundedSender<GameEvent>);
}

/// Запустить источники и обработчик событий.
pub fn start(core: &Arc<Core>, sources: Vec<Arc<dyn EventSource>>) {
    let (tx, rx) = mpsc::unbounded_channel();
    *core.events_tx.lock().unwrap() = Some(tx.clone());
    for s in sources {
        log::info!("источник событий игры: {}", s.name());
        s.start(core.clone(), tx.clone());
    }
    tokio::spawn(handle(core.clone(), rx));
}

pub fn match_id_of(g: &CurrentGame) -> String {
    let platform = if g.platform_id.is_empty() { "EUW1" } else { g.platform_id.as_str() };
    format!("{platform}_{}", g.game_id)
}

/// Любой свежий ответ spectator (опрос, вкладка «Текущая игра», кнопка) проходит здесь:
/// кэш + событие для UI, а для своих аккаунтов — переходы «началась / закончилась».
pub fn apply_live(core: &Core, puuid: &str, game: Option<CurrentGame>) {
    let prev = {
        let mut live = core.live.lock().unwrap();
        let prev = live.get(puuid).map(|e| e.game.clone());
        live.insert(puuid.to_string(), LiveEntry { game: game.clone(), fetched_at: Instant::now() });
        prev
    };
    core.emitter.emit(names::LIVE_STATUS, json!({ "puuid": puuid, "inGame": game.is_some() }));
    // Игра закончилась или сменилась — загрузка полосок по ней больше не нужна.
    core.live_hub.on_spectator(core, puuid, game.as_ref().map(match_id_of).as_deref());
    // Игрок сейчас в клиенте LoL: начало и конец игры знает клиент, spectator только дополняет составы.
    if core.lcu.tracks(puuid) {
        return;
    }
    let own = core.db.account(puuid).ok().flatten().is_some_and(|a| a.is_own);
    if !own {
        return;
    }
    let Some(tx) = core.events_tx.lock().unwrap().clone() else { return };
    let started = |g: &CurrentGame| GameEvent::Started { puuid: puuid.into(), match_id: match_id_of(g), queue_id: g.game_queue_config_id };
    let ended = |g: &CurrentGame| GameEvent::Ended { puuid: puuid.into(), match_id: match_id_of(g), queue_id: g.game_queue_config_id };
    let prev = prev.flatten();
    match (prev, game) {
        (None, Some(g)) => {
            let _ = tx.send(started(&g));
        }
        (Some(p), None) => {
            let _ = tx.send(ended(&p));
        }
        (Some(p), Some(g)) if p.game_id != g.game_id => {
            let _ = tx.send(ended(&p));
            let _ = tx.send(started(&g));
        }
        _ => {}
    }
}

/// Журнал последних игр: какие «началась» и «закончилась» уже обработаны.
#[derive(Default)]
struct Ledger(VecDeque<(String, bool)>);

impl Ledger {
    /// true — событие новое (и теперь записано).
    fn first(&mut self, match_id: &str, ended: bool) -> bool {
        if self.0.iter().any(|(m, e)| m == match_id && *e == ended) {
            return false;
        }
        self.0.push_back((match_id.to_string(), ended));
        while self.0.len() > 32 {
            self.0.pop_front();
        }
        true
    }
}

async fn handle(core: Arc<Core>, mut rx: mpsc::UnboundedReceiver<GameEvent>) {
    let mut ledger = Ledger::default();
    while let Some(ev) = rx.recv().await {
        match ev {
            GameEvent::Started { puuid, match_id, .. } => {
                if !ledger.first(&match_id, false) {
                    continue;
                }
                log::info!("игра началась: {} ({match_id})", puuid_label(&core, &puuid));
                core.emitter.emit(names::GAME_STARTED, json!({ "puuid": puuid, "gameId": match_id }));
                let core = core.clone();
                tokio::spawn(async move {
                    // Снимок LP «до игры»: из клиента LoL (бесплатно) или league-v4.
                    let entries = match crate::lcu::ranked_for(&core, &puuid).await {
                        Some(e) => Ok(e),
                        None => core.riot.league_by_puuid(Priority::Live, &puuid).await,
                    };
                    match entries {
                        Ok(entries) => {
                            let now = now_ms();
                            let _ = core.db.save_league(&puuid, &entries, now);
                            let _ = lp::record_snapshots(&core.db, &puuid, &entries, now);
                        }
                        Err(e) => log::warn!("снимок LP перед игрой не сделан: {e}"),
                    }
                });
            }
            GameEvent::Ended { puuid, match_id, .. } => {
                if !ledger.first(&match_id, true) {
                    continue;
                }
                // «Началась» по этой игре больше не придёт (если клиент перезапустится — не повторяем).
                ledger.first(&match_id, false);
                log::info!("игра закончилась: {} ({match_id}), ждём матч в Match-V5", puuid_label(&core, &puuid));
                core.emitter.emit(names::GAME_ENDED, json!({ "puuid": puuid, "gameId": match_id }));
                let core = core.clone();
                tokio::spawn(async move { after_game(core, puuid, match_id).await });
            }
        }
    }
}

/// Раз в 60 с (до 10 минут) ищем матч, затем обновляем профиль: новый матч, ранги, снимок LP «после».
/// Игрок в клиенте LoL — уровень и ранги берутся из клиента (summoner-v4 и league-v4 не нужны).
async fn after_game(core: Arc<Core>, puuid: String, match_id: String) {
    for attempt in 1..=MATCH_POLL_TRIES {
        tokio::time::sleep(MATCH_POLL_INTERVAL).await;
        if core.db.has_match(&match_id).unwrap_or(false) {
            break;
        }
        match core.riot.match_by_id(Priority::Live, &match_id).await {
            Ok(Some((raw, m))) => {
                if let Err(e) = core.db.insert_match(&m, &raw) {
                    log::warn!("матч {match_id} не сохранён: {e}");
                }
                break;
            }
            Ok(None) => log::info!("матча {match_id} ещё нет (попытка {attempt}/{MATCH_POLL_TRIES})"),
            Err(AppError::KeyExpired) => return,
            Err(e) => log::warn!("поиск матча {match_id}: {e}"),
        }
    }
    let local = crate::lcu::post_game_data(&core, &puuid, &match_id).await;
    if let Err(e) = profile::sync_profile_local(&core, &puuid, Priority::Live, local).await {
        log::warn!("обновление профиля после игры: {e}");
    }
}

fn puuid_label(core: &Core, puuid: &str) -> String {
    core.db.account(puuid).ok().flatten().map(|a| a.riot_id()).unwrap_or_else(|| puuid.chars().take(8).collect())
}

/// Опрос spectator-v5 раз в 2 минуты по выбранному своему аккаунту, пока приложение открыто и клиент LoL
/// не подключён (с клиентом начало и конец игры известны без запросов к Riot).
pub struct SpectatorPoller;

impl EventSource for SpectatorPoller {
    fn name(&self) -> &'static str {
        "опрос spectator-v5 (раз в 2 мин, когда клиент LoL не подключён)"
    }

    fn start(self: Arc<Self>, core: Arc<Core>, _tx: mpsc::UnboundedSender<GameEvent>) {
        tokio::spawn(async move {
            // Дать стартовой синхронизации занять очередь первой (у spectator приоритет выше, но спешить некуда).
            tokio::time::sleep(Duration::from_secs(3)).await;
            loop {
                let puuid = if core.lcu.connected() { None } else { core.selected_own() };
                if let Some(puuid) = puuid {
                    let fresh = core.live.lock().unwrap().get(&puuid).is_some_and(|e| e.fetched_at.elapsed() < LIVE_FRESH);
                    if !fresh {
                        match core.riot.active_game(Priority::Live, &puuid).await {
                            Ok(g) => apply_live(&core, &puuid, g),
                            Err(AppError::KeyExpired) => {}
                            Err(e) => log::warn!("spectator: {e}"),
                        }
                    }
                }
                tokio::select! {
                    _ = tokio::time::sleep(SPECTATOR_INTERVAL) => {}
                    _ = core.selection_changed.notified() => {}
                    // Клиент LoL пропал — сразу проверить игру через spectator.
                    _ = core.lcu.changed.notified() => {}
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ledger_drops_repeats() {
        let mut l = Ledger::default();
        assert!(l.first("EUW1_1", false));
        assert!(!l.first("EUW1_1", false), "клиент и spectator увидели одну игру");
        assert!(l.first("EUW1_1", true));
        assert!(!l.first("EUW1_1", true));
        assert!(l.first("EUW1_2", false));
        for i in 0..40 {
            l.first(&format!("EUW1_x{i}"), false);
        }
        assert!(l.0.len() <= 32);
    }
}
