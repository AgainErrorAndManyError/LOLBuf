//! Синхронизация данных с Riot API и политика обновления.

pub mod events;
pub mod live;
pub mod lp;
pub mod profile;
pub mod rebind;
pub mod roles;
pub mod season;

use std::sync::Arc;
use std::time::Duration;

use crate::db::now_ms;
use crate::emit::names;
use crate::error::AppError;
use crate::riot::Priority;
use crate::state::Core;

/// Что делает приложение после запуска:
/// 1. справочник Data Dragon (в фоне);
/// 2. клиент LoL (LCU): поиск, подключение, автовыбор аккаунта, события игры; без клиента — опрос spectator
///    по выбранному аккаунту;
/// 3. свои аккаунты, у которых данным больше 30 минут, — синхронизация (P2), выбранный первым;
/// 4. фоновая докачка сезона (P3);
/// 5. раз в секунду — состояние лимитов для UI;
/// 6. при запуске и раз в 6 часов — удаление чужих профилей, не открытых 3 дня.
pub async fn startup(core: Arc<Core>) {
    {
        let c = core.clone();
        tokio::spawn(async move {
            if let Err(e) = c.ddragon.static_data().await {
                log::warn!("Data Dragon не загружен: {e}");
            }
        });
    }
    {
        let c = core.clone();
        tokio::spawn(async move { rate_ticker(c).await });
    }
    {
        let c = core.clone();
        tokio::spawn(async move { purge_worker(c).await });
    }

    // Ключ могли сменить на ключ другого проекта: тогда PUUID в базе чужие (1 запрос).
    match rebind::check_key_project(&core, Priority::Profile).await {
        Ok(0) => {}
        Ok(n) => log::info!("перепривязано своих аккаунтов: {n}"),
        Err(e) => log::warn!("проверка PUUID после смены ключа: {e}"),
    }
    // Начало сезона по сохранённому ответу клиента LoL или версиям матчей (до синков: они берут сезон).
    core.refresh_season(None);
        // ±LP по новым правилам (2026-12-08): дельты, записанные раньше, могли попасть на соседний матч — пересчёт один раз.
    if core.db.setting("lp_rules").ok().flatten().as_deref() != Some("2") {
        for a in core.db.own_accounts().unwrap_or_default() {
            match lp::rebuild(&core.db, &a.puuid) {
                Ok(n) => log::info!("±LP пересчитаны для {}: {n}", a.riot_id()),
                Err(e) => log::warn!("пересчёт ±LP для {}: {e}", a.riot_id()),
            }
        }
        let _ = core.db.set_setting("lp_rules", "2");
    }
        events::start(&core, vec![Arc::new(events::SpectatorPoller)]);
    // Клиент LoL — после обработчика событий (игра может уже идти): позиции союзников, автовыбор аккаунта, фазы игры.
    core.add_position_source(Arc::new(crate::lcu::LcuPositions(core.lcu.clone())));
    tokio::spawn(crate::lcu::run(core.clone()));

    let own = core.db.own_accounts();
    if let Err(e) = &own {
        log::warn!("свои аккаунты не прочитаны: {e}");
    }
    if let Ok(mut own) = own {
        let selected = core.selected_own();
        own.sort_by_key(|a| Some(&a.puuid) != selected.as_ref());
        for a in own {
            if now_ms() - a.updated_at <= profile::OWN_STALE_MS {
                log::info!("профиль {} свежий (обновлён {} мин назад) — без запросов", a.riot_id(), (now_ms() - a.updated_at) / 60_000);
                continue;
            }
            match profile::sync_profile(&core, &a.puuid, Priority::Profile, None).await {
                Ok(_) => {}
                Err(AppError::KeyExpired) => break,
                Err(e) => log::warn!("стартовое обновление {}: {e}", a.riot_id()),
            }
        }
    }
    tokio::spawn(season::worker(core.clone()));
}

/// При запуске и раз в 6 часов: удалить чужие профили, которые не открывали 3 дня.
async fn purge_worker(core: Arc<Core>) {
    loop {
        match core.db.purge_foreign(now_ms() - profile::FOREIGN_KEEP_MS) {
            Ok((0, 0)) => {}
            Ok((a, m)) => log::info!("очистка: удалено чужих профилей {a}, матчей {m}"),
            Err(e) => log::warn!("очистка чужих профилей: {e}"),
        }
        tokio::time::sleep(profile::PURGE_EVERY).await;
    }
}

async fn rate_ticker(core: Arc<Core>) {
    let mut last = None;
    loop {
        tokio::time::sleep(Duration::from_secs(1)).await;
        let st = core.riot.scheduler().status();
        if last.as_ref() != Some(&st) {
            core.emitter.emit(names::RATE_STATUS, serde_json::to_value(&st).unwrap_or_default());
            last = Some(st);
        }
    }
}

#[cfg(test)]
pub(crate) mod testutil {
    use crate::riot::dto::Match;
    use serde_json::json;

    /// Минимальный матч Match-V5: `me` в команде 100 на верхней линии, остальные 9 — боты-заглушки.
    pub fn fake_match(id: &str, queue: i32, start: i64, duration_sec: i64, me: &str, win: bool) -> Match {
        let mut participants = Vec::new();
        for i in 0..10 {
            let team = if i < 5 { 100 } else { 200 };
            let puuid = if i == 0 { me.to_string() } else { format!("p{i}") };
            let position = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"][i % 5];
            participants.push(json!({
                "puuid": puuid, "riotIdGameName": format!("Name{i}"), "riotIdTagline": "EUW",
                "championId": 100 + i, "teamId": team, "teamPosition": position,
                "win": (team == 100) == win, "kills": 2, "deaths": 1, "assists": 3,
                "totalMinionsKilled": 150, "neutralMinionsKilled": 10, "goldEarned": 10000,
                "item0": 1001, "item6": 3340, "summoner1Id": 4, "summoner2Id": 12,
                "perks": {"statPerks": {"offense": 5008, "flex": 5008, "defense": 5011},
                    "styles": [{"description": "primaryStyle", "style": 8000, "selections": [{"perk": 8010}, {"perk": 9111}, {"perk": 9104}, {"perk": 8299}]},
                               {"description": "subStyle", "style": 8400, "selections": [{"perk": 8444}, {"perk": 8451}]}]}
            }));
        }
        serde_json::from_value(json!({
            "metadata": {"matchId": id},
            "info": {
                "gameStartTimestamp": start, "gameEndTimestamp": start + duration_sec * 1000, "gameDuration": duration_sec,
                "gameVersion": "16.23.712.1234", "queueId": queue, "participants": participants,
                "teams": [{"teamId": 100, "win": win, "bans": [{"championId": 1, "pickTurn": 1}], "objectives": {"tower": {"kills": 5}, "dragon": {"kills": 2}}},
                          {"teamId": 200, "win": !win, "bans": [], "objectives": {}}]
            }
        }))
        .expect("fake match")
    }
}
