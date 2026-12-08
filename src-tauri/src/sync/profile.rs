//! Синхронизация профиля: summoner-v4, новые матчи (инкрементально по `startTime`), league-v4, снимок LP.

use std::sync::Arc;

use tokio::task::JoinSet;

use super::{lp, rebind};
use crate::db::{match_num, now_ms, AccountRow, QUEUES};
use crate::dto::SyncProgressDto;
use crate::error::{AppError, AppResult};
use crate::riot::Priority;
use crate::state::Core;

/// Свои аккаунты при запуске обновляем, если данным больше 30 минут.
pub const OWN_STALE_MS: i64 = 30 * 60 * 1000;
/// Чужие профили при открытии — если данным больше 15 минут.
pub const FOREIGN_STALE_MS: i64 = 15 * 60 * 1000;
/// Чужой профиль, который столько не открывали, удаляется из базы вместе с его матчами (свои данные — никогда).
pub const FOREIGN_KEEP_MS: i64 = 3 * 24 * 3_600_000;
/// Как часто проверяем, не пора ли чистить.
pub const PURGE_EVERY: std::time::Duration = std::time::Duration::from_secs(6 * 3600);
/// Сколько игр качаем сразу для нового профиля (остальное — фоном или по «Загрузить ещё»).
pub const FIRST_PAGE: u32 = 20;
/// Сколько матчей качаем параллельно (лимиты всё равно держит планировщик).
const PARALLEL: usize = 4;

/// Данные игрока из клиента LoL: тогда summoner-v4 и league-v4 при синхронизации не запрашиваются.
#[derive(Debug, Default, Clone)]
pub struct LocalData {
    /// Иконка и уровень.
    pub summoner: Option<(i64, i64)>,
    /// Ранги в формате league-v4 (пусто — без ранга). None — брать из league-v4.
    pub league: Option<Vec<crate::riot::dto::LeagueEntry>>,
}

#[derive(Debug, Default, Clone, Copy)]
pub struct SyncReport {
    pub new_matches: usize,
    pub requests: u64,
    pub skipped: bool,
}

/// Аккаунт по puuid. Если в базе нет: Riot ID из уже скачанных матчей (0 запросов) или account-v1, плюс summoner-v4.
pub async fn ensure_account(core: &Arc<Core>, puuid: &str, prio: Priority) -> AppResult<AccountRow> {
    let mut puuid = core.db.canonical(puuid)?;
    if let Some(a) = core.db.account(&puuid)? {
        return Ok(a);
    }
    if puuid.starts_with("bot-") {
        return Err(AppError::NotFound);
    }
    let (name, tag) = match core.db.latest_riot_id(&puuid)? {
        Some(id) => id,
        None => {
            let acc = core.riot.account_by_puuid(prio, &puuid).await?.ok_or(AppError::NotFound)?;
            (acc.game_name.unwrap_or_default(), acc.tag_line.unwrap_or_default())
        }
    };
    core.db.upsert_identity(&puuid, &name, &tag)?;
    let summoner = match core.riot.summoner_by_puuid(prio, &puuid).await {
        // PUUID из матча, скачанного со старым ключом: находим игрока по Riot ID.
        Err(e) if e.puuid_unknown() => match rebind::relink(core, &puuid, prio).await? {
            Some(new) => {
                puuid = new;
                core.riot.summoner_by_puuid(prio, &puuid).await?
            }
            None => return Err(e),
        },
        r => r?,
    };
    if let Some(s) = summoner {
        core.db.update_summoner(&puuid, s.profile_icon_id, s.summoner_level, now_ms())?;
    }
    core.db.account(&puuid)?.ok_or(AppError::NotFound)
}

/// Поиск по Riot ID: account-v1 → summoner-v4. Свои и недавно найденные — из базы, без запросов.
pub async fn lookup(core: &Arc<Core>, game_name: &str, tag_line: &str) -> AppResult<Option<AccountRow>> {
    if let Some(a) = core.db.account_by_riot_id(game_name, tag_line)? {
        if a.is_own || now_ms() - a.summoner_at < 24 * 3_600_000 {
            return Ok(Some(a));
        }
    }
    let Some(acc) = core.riot.account_by_riot_id(Priority::Interactive, game_name, tag_line).await? else {
        return Ok(None);
    };
    let name = acc.game_name.clone().unwrap_or_else(|| game_name.to_string());
    let tag = acc.tag_line.clone().unwrap_or_else(|| tag_line.to_string());
    // Riot-аккаунт есть, но LoL-призывателя на EUW нет — для приложения игрока «не существует».
    let Some(s) = core.riot.summoner_by_puuid(Priority::Interactive, &acc.puuid).await? else {
        return Ok(None);
    };
    core.db.upsert_identity(&acc.puuid, &name, &tag)?;
    core.db.update_summoner(&acc.puuid, s.profile_icon_id, s.summoner_level, now_ms())?;
    core.db.account(&acc.puuid)
}

/// Полная синхронизация профиля. `fresh_after` — пропустить, если профиль уже обновлён после этого момента
/// (пока ждали блокировку, его синхронизировала другая задача).
/// Если Riot не узнал PUUID (ключ другого проекта), игрок один раз перепривязывается по Riot ID и синк повторяется.
/// Игрок сейчас в клиенте LoL — уровень и ранги берутся из клиента (см. [`LocalData`]).
pub async fn sync_profile(core: &Arc<Core>, puuid: &str, prio: Priority, fresh_after: Option<i64>) -> AppResult<SyncReport> {
    sync_with(core, puuid, prio, fresh_after, None).await
}

/// Синхронизация с готовыми данными клиента LoL (после игры: ранги уже проверены на свежесть).
pub async fn sync_profile_local(core: &Arc<Core>, puuid: &str, prio: Priority, local: Option<LocalData>) -> AppResult<SyncReport> {
    sync_with(core, puuid, prio, None, local).await
}

async fn sync_with(core: &Arc<Core>, puuid: &str, prio: Priority, fresh_after: Option<i64>, local: Option<LocalData>) -> AppResult<SyncReport> {
    let puuid = core.db.canonical(puuid)?;
    match sync_once(core, &puuid, prio, fresh_after, local.clone()).await {
        Err(e) if e.puuid_unknown() => {
            if core.db.account(&puuid)?.is_none() {
                return Err(e);
            }
            match rebind::relink(core, &puuid, prio).await? {
                Some(new) => sync_once(core, &new, prio, fresh_after, local).await,
                None => Err(e),
            }
        }
        r => r,
    }
}

async fn sync_once(core: &Arc<Core>, puuid: &str, prio: Priority, fresh_after: Option<i64>, local: Option<LocalData>) -> AppResult<SyncReport> {
    let lock = core.sync_lock(puuid);
    let _guard = lock.lock().await;
    let acc = ensure_account(core, puuid, prio).await?;
    if let Some(t) = fresh_after {
        if acc.updated_at >= t {
            return Ok(SyncReport { skipped: true, ..Default::default() });
        }
    }
    let req0 = core.riot.request_count();
    core.set_progress(SyncProgressDto { puuid: puuid.into(), phase: "profile".into(), running: true, ..Default::default() });
    let local = match local {
        Some(l) => Some(l),
        None => crate::lcu::local_data(core, puuid).await,
    };
    let res = sync_inner(core, &acc, prio, local).await;
    core.set_progress(SyncProgressDto { puuid: puuid.into(), phase: "profile".into(), running: false, ..Default::default() });
    let new_matches = res?;
    let requests = core.riot.request_count() - req0;
    log::info!("профиль {}: новых матчей {new_matches}, запросов к Riot {requests} ({})", acc.riot_id(), prio.label());
    core.emit_profile_updated(puuid);
    Ok(SyncReport { new_matches, requests, skipped: false })
}

async fn sync_inner(core: &Arc<Core>, acc: &AccountRow, prio: Priority, local: Option<LocalData>) -> AppResult<usize> {
    let puuid = acc.puuid.as_str();
    let local = local.unwrap_or_default();
    // Иконка и уровень: из клиента LoL или summoner-v4. Свежий summoner (только что нашли игрока) повторно не запрашиваем.
    if let Some((icon, level)) = local.summoner {
        core.db.update_summoner(puuid, icon, level, now_ms())?;
    } else if now_ms() - acc.summoner_at > 5 * 60_000 {
        let s = core.riot.summoner_by_puuid(prio, puuid).await?.ok_or(AppError::NotFound)?;
        core.db.update_summoner(puuid, s.profile_icon_id, s.summoner_level, now_ms())?;
    }

    let new_matches = sync_new_matches(core, puuid, prio).await?;
    if new_matches > 0 {
        // Новые матчи могли принести новое число версии — начало сезона по ним (если клиент LoL его не сообщил).
        core.refresh_season(None);
    }

    // Riot ID мог смениться — берём из самого свежего матча, без account-v1.
    if let Some((name, tag)) = core.db.latest_riot_id(puuid)? {
        if name != acc.game_name || tag != acc.tag {
            core.db.upsert_identity(puuid, &name, &tag)?;
        }
    }

    // Ранги — после матчей: так пара снимков LP видит уже скачанный матч. Из клиента LoL — без запроса.
    let entries = match local.league {
        Some(e) => e,
        None => core.riot.league_by_puuid(prio, puuid).await?,
    };
    let now = now_ms();
    core.db.save_league(puuid, &entries, now)?;
    if acc.is_own {
        lp::record_snapshots(&core.db, puuid, &entries, now)?;
        let n = lp::resolve(&core.db, puuid)?;
        if n > 0 {
            log::info!("±LP: записано {n} новых дельт для {}", acc.riot_id());
        }
    }
    core.db.set_updated(puuid, now)?;
    Ok(new_matches)
}

/// Недостающие матчи: для нового профиля — последние 20 по всем очередям, иначе всё после самого свежего известного.
async fn sync_new_matches(core: &Arc<Core>, puuid: &str, prio: Priority) -> AppResult<usize> {
    let season = core.season_start_ms();
    let newest = core.db.newest_start_ts(puuid, season)?;
    let mut ids = Vec::new();
    let mut gap = false;
    for q in QUEUES {
        match newest {
            None => ids.extend(core.riot.match_ids(prio, puuid, Some(q), 0, FIRST_PAGE, Some(season / 1000), None).await?),
            Some(ts) => {
                let got = core.riot.match_ids(prio, puuid, Some(q), 0, 100, Some(ts / 1000), None).await?;
                gap |= got.len() >= 100;
                ids.extend(got);
            }
        }
    }
    sort_ids(&mut ids);
    if newest.is_none() {
        ids.truncate(FIRST_PAGE as usize);
    }
    let missing = core.db.missing_matches(&ids)?;
    let stored = download_matches(core, prio, &missing, |_| {}).await?;
    if gap {
        // Больше 100 новых игр в очереди: между ними и старыми мог остаться разрыв — его закроет докачка сезона.
        core.db.set_season_done(puuid, None)?;
        core.backfill_wakeup.notify_one();
    }
    Ok(stored)
}

/// Новые сверху, без повторов.
pub fn sort_ids(ids: &mut Vec<String>) {
    ids.sort_by_key(|id| std::cmp::Reverse(match_num(id)));
    ids.dedup();
}

/// Скачать матчи (по `PARALLEL` одновременно) и сохранить в базу. Возвращает число сохранённых.
pub async fn download_matches(core: &Arc<Core>, prio: Priority, ids: &[String], mut on_done: impl FnMut(usize)) -> AppResult<usize> {
    let mut set: JoinSet<(String, AppResult<bool>)> = JoinSet::new();
    let mut queue = ids.iter().cloned();
    let (mut done, mut stored) = (0usize, 0usize);
    loop {
        while set.len() < PARALLEL {
            let Some(id) = queue.next() else { break };
            let c = core.clone();
            set.spawn(async move {
                let r = download_one(&c, prio, &id).await;
                (id, r)
            });
        }
        let Some(joined) = set.join_next().await else { break };
        done += 1;
        match joined {
            Ok((_, Ok(true))) => stored += 1,
            Ok((id, Ok(false))) => log::warn!("матч {id} не найден в Match-V5"),
            Ok((_, Err(AppError::KeyExpired))) => {
                set.abort_all();
                return Err(AppError::KeyExpired);
            }
            Ok((id, Err(e))) => log::warn!("матч {id} не скачан: {e}"),
            Err(e) => log::warn!("задача скачивания упала: {e}"),
        }
        on_done(done);
    }
    Ok(stored)
}

async fn download_one(core: &Arc<Core>, prio: Priority, match_id: &str) -> AppResult<bool> {
    if core.db.has_match(match_id)? {
        return Ok(true);
    }
    match core.riot.match_by_id(prio, match_id).await? {
        Some((raw, m)) => {
            core.db.insert_match(&m, &raw)?;
            Ok(true)
        }
        None => Ok(false),
    }
}

/// «Загрузить ещё» дальше локальной базы: следующие `count` матчей старше самого старого известного (P0).
/// Возвращает число новых матчей (0 — сервер больше ничего не отдал).
pub async fn fetch_older(core: &Arc<Core>, puuid: &str, queues: &[i32], count: u32) -> AppResult<usize> {
    let season = core.season_start_ms();
    let oldest = match core.db.oldest_start_ts(puuid, queues, season)? {
        Some(t) => Some(t),
        None => core.db.oldest_start_ts(puuid, &QUEUES, season)?,
    };
    let mut ids = Vec::new();
    for &q in queues {
        ids.extend(core.riot.match_ids(Priority::Interactive, puuid, Some(q), 0, count, Some(season / 1000), oldest.map(|t| t / 1000)).await?);
    }
    sort_ids(&mut ids);
    let mut missing = core.db.missing_matches(&ids)?;
    missing.truncate(count as usize);
    download_matches(core, Priority::Interactive, &missing, |_| {}).await
}
