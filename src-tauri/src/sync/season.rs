//! Фоновая докачка всего сезона своих аккаунтов (приоритет P3: уступает лимиты всем остальным).
//! Уже скачанные матчи повторно не запрашиваются. Для отладки число матчей за проход ограничивается
//! `SEASON_BACKFILL_LIMIT` в `.env` или переменной окружения `LOLBUFF_BACKFILL_LIMIT`.

use std::sync::Arc;

use super::profile::{download_matches, sort_ids};
use crate::db::{now_ms, QUEUES};
use crate::dto::SyncProgressDto;
use crate::error::{AppError, AppResult};
use crate::riot::Priority;
use crate::state::Core;

#[derive(Debug, Default, Clone, Copy)]
pub struct BackfillReport {
    pub ids_total: usize,
    pub missing: usize,
    pub downloaded: usize,
    pub requests: u64,
    pub complete: bool,
}

/// Вечный цикл: пройти свои аккаунты, затем ждать пробуждения (новый аккаунт, разрыв в истории).
pub async fn worker(core: Arc<Core>) {
    loop {
        run_once(&core).await;
        core.backfill_wakeup.notified().await;
    }
}

async fn run_once(core: &Arc<Core>) {
    let cfg = core.cfg();
    if !cfg.backfill_enabled {
        log::info!("докачка сезона выключена");
        return;
    }
    let Ok(mut accounts) = core.db.own_accounts() else { return };
    accounts.retain(|a| a.season_done_at.is_none());
    // Сначала выбранный аккаунт.
    let selected = core.selected_own();
    accounts.sort_by_key(|a| Some(&a.puuid) != selected.as_ref());
    for a in accounts {
        match backfill(core, &a.puuid, cfg.backfill_limit).await {
            Ok(r) => log::info!(
                "сезон {}: id в сезоне {}, не хватало {}, скачано {}, запросов {}{}",
                a.riot_id(),
                r.ids_total,
                r.missing,
                r.downloaded,
                r.requests,
                if r.complete { ", сезон докачан" } else { "" }
            ),
            Err(AppError::KeyExpired) => return,
            Err(e) if e.puuid_unknown() => match super::rebind::relink(core, &a.puuid, Priority::Background).await {
                // PUUID сменился — следующий проход цикла докачает уже под новым.
                Ok(Some(_)) => core.backfill_wakeup.notify_one(),
                _ => log::warn!("докачка сезона {}: игрок не найден", a.riot_id()),
            },
            Err(e) => log::warn!("докачка сезона {} прервана: {e}", a.riot_id()),
        }
    }
}

pub async fn backfill(core: &Arc<Core>, puuid: &str, limit: Option<u32>) -> AppResult<BackfillReport> {
    let req0 = core.riot.request_count();
    let season = core.season_start_ms() / 1000;
    let progress = |done: u32, total: u32, running: bool| SyncProgressDto { puuid: puuid.into(), phase: "season".into(), done, total, running };
    core.set_progress(progress(0, 0, true));

    // Все id сезона по очередям, страницами по 100.
    let mut all = Vec::new();
    for q in QUEUES {
        let mut start = 0;
        loop {
            let ids = core.riot.match_ids(Priority::Background, puuid, Some(q), start, 100, Some(season), None).await?;
            let n = ids.len();
            all.extend(ids);
            if n < 100 {
                break;
            }
            start += 100;
        }
    }
    sort_ids(&mut all);
    let missing = core.db.missing_matches(&all)?;
    let take = limit.map_or(missing.len(), |l| missing.len().min(l as usize));
    let total = take as u32;
    core.set_progress(progress(0, total, true));

    let downloaded = download_matches(core, Priority::Background, &missing[..take], |done| {
        if done % 5 == 0 || done == take {
            core.set_progress(progress(done as u32, total, true));
        }
        if done % 25 == 0 {
            // Чемпионы сезона и роли пересчитываются по мере докачки.
            core.emit_profile_updated(puuid);
        }
    })
    .await?;

    let complete = take == missing.len() && downloaded == take;
    if complete {
        core.db.set_season_done(puuid, Some(now_ms()))?;
    }
    core.set_progress(progress(downloaded as u32, total, false));
    core.emit_profile_updated(puuid);
    Ok(BackfillReport { ids_total: all.len(), missing: missing.len(), downloaded, requests: core.riot.request_count() - req0, complete })
}
