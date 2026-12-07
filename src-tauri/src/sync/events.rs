//! События «игра началась / закончилась» для своих аккаунтов.
//!
//! Источник подключаемый ([`EventSource`]): сейчас это опрос spectator-v5 раз в 2 минуты по выбранному аккаунту,
//! на этапе LCU добавится клиент LoL — он будет слать те же [`GameEvent`] в тот же канал.
//! Обработчик один: снимок LP в начале игры; после конца — раз в 60 с ищем матч (до 10 минут),
//! затем синхронизация профиля (новый матч, ранги, снимок LP → ±LP).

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

#[derive(Debug, Clone)]
pub enum GameEvent {
    Started { puuid: String, game: CurrentGame },
    Ended { puuid: String, game: CurrentGame },
}

/// Источник событий игры. Реализации: [`SpectatorPoller`]; на этапе 4 — LCU (gameflow-phase).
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
    let own = core.db.account(puuid).ok().flatten().is_some_and(|a| a.is_own);
    if !own {
        return;
    }
    let Some(tx) = core.events_tx.lock().unwrap().clone() else { return };
    let prev = prev.flatten();
    match (prev, game) {
        (None, Some(g)) => {
            let _ = tx.send(GameEvent::Started { puuid: puuid.into(), game: g });
        }
        (Some(p), None) => {
            let _ = tx.send(GameEvent::Ended { puuid: puuid.into(), game: p });
        }
        (Some(p), Some(g)) if p.game_id != g.game_id => {
            let _ = tx.send(GameEvent::Ended { puuid: puuid.into(), game: p });
            let _ = tx.send(GameEvent::Started { puuid: puuid.into(), game: g });
        }
        _ => {}
    }
}

async fn handle(core: Arc<Core>, mut rx: mpsc::UnboundedReceiver<GameEvent>) {
    while let Some(ev) = rx.recv().await {
        match ev {
            GameEvent::Started { puuid, game } => {
                log::info!("игра началась: {} ({})", puuid_label(&core, &puuid), match_id_of(&game));
                core.emitter.emit(names::GAME_STARTED, json!({ "puuid": puuid, "gameId": match_id_of(&game) }));
                let core = core.clone();
                tokio::spawn(async move {
                    // Снимок LP «до игры».
                    match core.riot.league_by_puuid(Priority::Live, &puuid).await {
                        Ok(entries) => {
                            let now = now_ms();
                            let _ = core.db.save_league(&puuid, &entries, now);
                            let _ = lp::record_snapshots(&core.db, &puuid, &entries, now);
                        }
                        Err(e) => log::warn!("снимок LP перед игрой не сделан: {e}"),
                    }
                });
            }
            GameEvent::Ended { puuid, game } => {
                let match_id = match_id_of(&game);
                log::info!("игра закончилась: {} ({match_id}), ждём матч в Match-V5", puuid_label(&core, &puuid));
                core.emitter.emit(names::GAME_ENDED, json!({ "puuid": puuid, "gameId": match_id }));
                let core = core.clone();
                tokio::spawn(async move { after_game(core, puuid, match_id).await });
            }
        }
    }
}

/// Раз в 60 с (до 10 минут) ищем матч, затем обновляем профиль: новый матч, ранги, снимок LP «после».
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
    if let Err(e) = profile::sync_profile(&core, &puuid, Priority::Live, None).await {
        log::warn!("обновление профиля после игры: {e}");
    }
}

fn puuid_label(core: &Core, puuid: &str) -> String {
    core.db.account(puuid).ok().flatten().map(|a| a.riot_id()).unwrap_or_else(|| puuid.chars().take(8).collect())
}

/// Опрос spectator-v5 раз в 2 минуты по выбранному своему аккаунту, пока приложение открыто.
pub struct SpectatorPoller;

impl EventSource for SpectatorPoller {
    fn name(&self) -> &'static str {
        "опрос spectator-v5 (раз в 2 мин)"
    }

    fn start(self: Arc<Self>, core: Arc<Core>, _tx: mpsc::UnboundedSender<GameEvent>) {
        tokio::spawn(async move {
            // Дать стартовой синхронизации занять очередь первой (у spectator приоритет выше, но спешить некуда).
            tokio::time::sleep(Duration::from_secs(3)).await;
            loop {
                if let Some(puuid) = core.selected_own() {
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
                }
            }
        });
    }
}
