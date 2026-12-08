//! Логика команд UI (повторяет функции src/lib/api.ts). commands.rs только оборачивает их для Tauri,
//! smoke-тест вызывает напрямую.
//!
//! Политика обновления:
//! - чтение профиля, ленты, сводок — из SQLite, 0 запросов;
//! - профиль, который ни разу не синхронизировался, — полная синхронизация сразу (P0);
//! - чужой профиль старше 15 минут — синхронизация в фоне при открытии, UI получает `profile-updated`;
//! - свои аккаунты — при запуске (старше 30 минут), по кнопке и после игры.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use serde::Serialize;
use tokio::task::JoinSet;

use crate::config::{ApiKey, KeySource, RATE_PER_2MIN_MAX, RATE_PER_SECOND_MAX};
use crate::db::{filter_queues, group_queues, now_ms, StatRow};
use crate::dto::*;
use crate::emit::names;
use crate::error::{AppError, AppResult};
use crate::riot::client::{encode_segment, KeyProbe, Route};
use crate::riot::dto::RiotAccount;
use crate::riot::scheduler::RateStatus;
use crate::riot::Priority;
use crate::state::Core;
use crate::sync::live::RANK_TTL_MS;
use crate::sync::{live, lp, profile, rebind};

fn round1(x: f64) -> f64 {
    (x * 10.0).round() / 10.0
}

fn empty_roles() -> BTreeMap<String, i64> {
    POSITIONS.iter().map(|p| (p.to_string(), 0)).collect()
}

// ——— Аккаунты ———

pub async fn list_accounts(core: &Arc<Core>) -> AppResult<Vec<AccountDto>> {
    Ok(core.db.own_accounts()?.iter().map(|a| a.to_dto()).collect())
}

pub async fn lookup_riot_id(core: &Arc<Core>, game_name: &str, tag_line: &str) -> AppResult<Option<AccountDto>> {
    let (g, t) = (game_name.trim(), tag_line.trim());
    if g.is_empty() || t.is_empty() {
        return Ok(None);
    }
    Ok(profile::lookup(core, g, t).await?.map(|a| a.to_dto()))
}

pub async fn add_account(core: &Arc<Core>, puuid: &str) -> AppResult<AccountDto> {
    let puuid = profile::ensure_account(core, puuid, Priority::Interactive).await?.puuid;
    let puuid = puuid.as_str();
    core.db.set_own(puuid, now_ms())?;
    core.lcu.own_changed(core, puuid, true);
    // ±LP для нового своего аккаунта считаем со следующей игры: снимок «сейчас» сделает синхронизация.
    let c = core.clone();
    let p = puuid.to_string();
    tokio::spawn(async move {
        if let Err(e) = profile::sync_profile(&c, &p, Priority::Interactive, None).await {
            log::warn!("синхронизация добавленного аккаунта: {e}");
        }
        c.backfill_wakeup.notify_one();
    });
    Ok(core.db.account(puuid)?.ok_or(AppError::NotFound)?.to_dto())
}

/// Убрать из своих аккаунтов: профиль становится чужим. Фоновый синк и докачка сезона его больше не трогают,
/// а через 3 дня без открытия очистка удалит его матчи и снимки LP (матчи с другими своими аккаунтами останутся).
pub fn remove_account(core: &Arc<Core>, puuid: &str) -> AppResult<()> {
    let puuid = core.db.canonical(puuid)?;
    core.db.unset_own(&puuid)?;
    core.lcu.own_changed(core, &puuid, false);
    if core.selected.read().unwrap().as_deref() == Some(puuid.as_str()) {
        core.selection_changed.notify_one();
    }
    Ok(())
}

pub async fn get_account(core: &Arc<Core>, puuid: &str) -> AppResult<AccountDto> {
    Ok(profile::ensure_account(core, puuid, Priority::Interactive).await?.to_dto())
}

/// Профиль ни разу не синхронизирован — синхронизировать сейчас (остальные вызовы подождут его же).
/// Возвращает актуальный PUUID: после смены ключа он мог смениться (см. `sync::rebind`).
async fn ensure_synced(core: &Arc<Core>, puuid: &str) -> AppResult<String> {
    let acc = profile::ensure_account(core, puuid, Priority::Interactive).await?;
    if acc.updated_at == 0 {
        profile::sync_profile(core, &acc.puuid, Priority::Interactive, Some(1)).await?;
    }
    core.db.canonical(&acc.puuid)
}

// ——— Профиль ———

pub async fn get_profile(core: &Arc<Core>, puuid: &str) -> AppResult<ProfileDto> {
    let acc = profile::ensure_account(core, puuid, Priority::Interactive).await?;
    let puuid = acc.puuid.as_str();
    let now = now_ms();
    if !acc.is_own {
        core.db.touch_opened(puuid, now)?;
    }
    if acc.updated_at == 0 {
        profile::sync_profile(core, puuid, Priority::Interactive, Some(1)).await?;
    } else if !acc.is_own && now - acc.updated_at > profile::FOREIGN_STALE_MS {
        // Чужой профиль устарел: показываем кэш сразу, обновляем в фоне.
        let (c, p, threshold) = (core.clone(), puuid.to_string(), now - profile::FOREIGN_STALE_MS);
        tokio::spawn(async move {
            if let Err(e) = profile::sync_profile(&c, &p, Priority::Interactive, Some(threshold)).await {
                log::warn!("фоновое обновление профиля: {e}");
            }
        });
    }
    profile_from_db(core, &core.db.canonical(puuid)?)
}

pub fn profile_from_db(core: &Arc<Core>, puuid: &str) -> AppResult<ProfileDto> {
    let acc = core.db.account(puuid)?.ok_or(AppError::NotFound)?;
    let (entries, _) = core.db.league(puuid)?;
    let solo = entries.iter().find(|e| e.queue == "RANKED_SOLO_5x5").cloned();
    let flex = entries.iter().find(|e| e.queue == "RANKED_FLEX_SR").cloned();
    let now = now_ms();
    let season_start = core.season_start_ms();
    let (peak_solo, peak_flex) = if acc.is_own {
        (
            solo.as_ref().map(|s| lp::peak(&core.db, puuid, "RANKED_SOLO_5x5", Some(s), season_start, now)).transpose()?.flatten(),
            flex.as_ref().map(|f| lp::peak(&core.db, puuid, "RANKED_FLEX_SR", Some(f), season_start, now)).transpose()?.flatten(),
        )
    } else {
        (None, None)
    };
    Ok(ProfileDto { account: acc.to_dto(), season: core.cfg().season_name, solo, flex, peak_solo, peak_flex })
}

pub async fn refresh_profile(core: &Arc<Core>, puuid: &str) -> AppResult<AccountDto> {
    profile::sync_profile(core, puuid, Priority::Interactive, None).await?;
    Ok(core.db.account(&core.db.canonical(puuid)?)?.ok_or(AppError::NotFound)?.to_dto())
}

pub async fn get_lp_history(core: &Arc<Core>, puuid: &str, queue: &str) -> AppResult<Vec<LpPointDto>> {
    let puuid = &core.db.canonical(puuid)?;
    let own = core.db.account(puuid)?.is_some_and(|a| a.is_own);
    if !own {
        return Ok(Vec::new());
    }
    lp::history(&core.db, puuid, queue, core.season_start_ms())
}

/// Мастерство чемпионов — для чужих профилей вместо чемпионов сезона: один запрос, без матчей.
/// В базу не пишем: держим в памяти 30 минут.
pub async fn get_champion_mastery(core: &Arc<Core>, puuid: &str) -> AppResult<Vec<ChampionMasteryDto>> {
    use std::sync::{Mutex, OnceLock};
    static CACHE: OnceLock<Mutex<HashMap<String, (i64, Vec<ChampionMasteryDto>)>>> = OnceLock::new();
    const TTL_MS: i64 = 30 * 60_000;
    let cache = CACHE.get_or_init(Default::default);
    let puuid = core.db.canonical(puuid)?;
    let now = now_ms();
    if let Some((at, v)) = cache.lock().unwrap().get(&puuid) {
        if now - at < TTL_MS {
            return Ok(v.clone());
        }
    }
    let list: Vec<ChampionMasteryDto> = core
        .riot
        .champion_masteries(Priority::Interactive, &puuid)
        .await?
        .into_iter()
        .map(|m| ChampionMasteryDto { champion_id: m.champion_id, level: m.champion_level, points: m.champion_points, last_play_time: m.last_play_time })
        .collect();
    let mut c = cache.lock().unwrap();
    c.retain(|_, (at, _)| now - *at < TTL_MS);
    c.insert(puuid, (now, list.clone()));
    Ok(list)
}

pub async fn get_play_style(core: &Arc<Core>, puuid: &str) -> AppResult<PlayStyleDto> {
    let puuid = &ensure_synced(core, puuid).await?;
    let rows = core.db.stat_rows(puuid, &[420, 440], core.season_start_ms(), None)?;
    let mut roles = empty_roles();
    let mut classes: HashMap<String, i64> = HashMap::new();
    let data = core.ddragon.loaded();
    const CLASSES: [&str; 6] = ["Marksman", "Assassin", "Mage", "Tank", "Fighter", "Support"];
    for r in &rows {
        *roles.entry(r.position.clone()).or_default() += 1;
        if let Some(tag) = data.as_ref().and_then(|d| d.champions.get(&(r.champ as i64))).and_then(|c| c.tags.first()) {
            if CLASSES.contains(&tag.as_str()) {
                *classes.entry(tag.clone()).or_default() += 1;
            }
        }
    }
    let mut classes: Vec<ClassCount> = classes.into_iter().map(|(tag, games)| ClassCount { tag, games }).collect();
    classes.sort_by_key(|c| std::cmp::Reverse(c.games));
    Ok(PlayStyleDto { roles, classes })
}

pub async fn get_season_champions(core: &Arc<Core>, puuid: &str, group: &str) -> AppResult<Vec<ChampionSeasonStatDto>> {
    let puuid = &ensure_synced(core, puuid).await?;
    let rows = core.db.stat_rows(puuid, group_queues(group), core.season_start_ms(), None)?;
    let mut by: HashMap<i32, Vec<&StatRow>> = HashMap::new();
    for r in &rows {
        by.entry(r.champ).or_default().push(r);
    }
    let mut out: Vec<ChampionSeasonStatDto> = by
        .into_iter()
        .map(|(champ, rs)| {
            let n = rs.len() as f64;
            let sum = |f: fn(&StatRow) -> i64| rs.iter().map(|r| f(r)).sum::<i64>() as f64;
            let minutes = sum(|r| r.duration) / 60.0;
            ChampionSeasonStatDto {
                champion_id: champ,
                games: rs.len() as i64,
                wins: rs.iter().filter(|r| r.win).count() as i64,
                avg_kills: round1(sum(|r| r.k) / n),
                avg_deaths: round1(sum(|r| r.d) / n),
                avg_assists: round1(sum(|r| r.a) / n),
                avg_cs: (sum(|r| r.cs) / n).round(),
                cs_per_min: if minutes > 0.0 { round1(sum(|r| r.cs) / minutes) } else { 0.0 },
            }
        })
        .collect();
    out.sort_by(|a, b| b.games.cmp(&a.games).then(b.wins.cmp(&a.wins)));
    Ok(out)
}

// ——— Матчи ———

pub async fn get_recent_summary(core: &Arc<Core>, puuid: &str, filter: &str) -> AppResult<RecentSummaryDto> {
    let puuid = &ensure_synced(core, puuid).await?;
    let rows = core.db.stat_rows(puuid, filter_queues(filter), core.season_start_ms(), Some(20))?;
    let n = rows.len() as i64;
    let d = n.max(1) as f64;
    let wins = rows.iter().filter(|r| r.win).count() as i64;
    // Итог LP — только для одной ранговой очереди и только по сплошной серии последних игр с известным LP.
    let (mut lp_net, mut lp_games) = (0, 0);
    if filter == "solo" || filter == "flex" {
        for r in &rows {
            let Some(l) = r.lp else { break };
            lp_net += l;
            lp_games += 1;
        }
    }
    let mut roles = empty_roles();
    let mut champs: HashMap<i32, TopChampionDto> = HashMap::new();
    let mut kp = 0.0;
    for r in &rows {
        *roles.entry(r.position.clone()).or_default() += 1;
        if r.team_kills > 0 {
            kp += ((r.k + r.a) as f64 / r.team_kills as f64).min(1.0);
        }
        let c = champs.entry(r.champ).or_insert(TopChampionDto { champion_id: r.champ, games: 0, wins: 0, kills: 0, deaths: 0, assists: 0 });
        c.games += 1;
        c.wins += r.win as i64;
        c.kills += r.k;
        c.deaths += r.d;
        c.assists += r.a;
    }
    let mut top: Vec<TopChampionDto> = champs.into_values().collect();
    top.sort_by(|a, b| b.games.cmp(&a.games).then(b.wins.cmp(&a.wins)));
    top.truncate(3);
    Ok(RecentSummaryDto {
        games: n,
        wins,
        losses: n - wins,
        avg_kills: rows.iter().map(|r| r.k).sum::<i64>() as f64 / d,
        avg_deaths: rows.iter().map(|r| r.d).sum::<i64>() as f64 / d,
        avg_assists: rows.iter().map(|r| r.a).sum::<i64>() as f64 / d,
        kill_participation: kp / d,
        lp_net: (lp_games > 0).then_some(lp_net),
        lp_games,
        top_champions: top,
        roles,
    })
}

pub async fn get_matches(core: &Arc<Core>, puuid: &str, filter: &str, offset: i64, count: i64) -> AppResult<MatchPageDto> {
    let puuid = &ensure_synced(core, puuid).await?;
    let queues = filter_queues(filter);
    let season = core.season_start_ms();
    let count = count.clamp(1, 100);
    let acc = core.db.account(puuid)?.ok_or(AppError::NotFound)?;
    let mut exhausted = false;
    // «Загрузить ещё» дальше локальной базы — дотягиваем из Match-V5 (P0).
    if offset > 0 && acc.season_done_at.is_none() && offset + count > core.db.count_matches(puuid, queues, season)? {
        exhausted = profile::fetch_older(core, puuid, queues, count as u32).await? == 0;
    }
    let items = core.db.match_page(puuid, queues, season, offset, count)?;
    let db_count = core.db.count_matches(puuid, queues, season)?;
    let done = acc.season_done_at.is_some() || exhausted;
    let end = offset + items.len() as i64;
    // Дальше есть игры: в базе, или (сезон ещё не докачан) на сервере Riot.
    let next_offset = if end < db_count {
        Some(end)
    } else if done || items.is_empty() {
        None
    } else {
        Some(end)
    };
    // Сколько всего — точно знаем, только когда сезон докачан или сервер больше ничего не отдаёт.
    let total_known = done || next_offset.is_none();
    Ok(MatchPageDto { items, total: db_count.max(end), total_known, next_offset })
}

pub async fn get_match_details(core: &Arc<Core>, match_id: &str) -> AppResult<MatchDetailsDto> {
    if let Some(m) = core.db.match_details(match_id)? {
        return Ok(m);
    }
    let (raw, m) = core.riot.match_by_id(Priority::Interactive, match_id).await?.ok_or(AppError::NotFound)?;
    core.db.insert_match(&m, &raw)?;
    core.db.match_details(match_id)?.ok_or(AppError::NotFound)
}

/// Ранги игроков раскрытого матча: rank_cache (час), недостающие — league-v4 (P0, параллельно).
pub async fn get_ranks(core: &Arc<Core>, puuids: &[String]) -> AppResult<HashMap<String, Option<RankDto>>> {
    let now = now_ms();
    let mut out = HashMap::new();
    let mut set = JoinSet::new();
    // Ответ — по тем PUUID, что прислал UI; читаем и пишем — по актуальным (после смены ключа).
    let canon: HashMap<&String, String> = puuids.iter().map(|p| Ok((p, core.db.canonical(p)?))).collect::<AppResult<_>>()?;
    for (asked, p) in &canon {
        if p.starts_with("bot-") {
            out.insert((*asked).clone(), None);
            continue;
        }
        let (_, fetched) = core.db.league(p)?;
        if fetched.is_some_and(|f| now - f < RANK_TTL_MS) {
            continue;
        }
        let (c, p) = (core.clone(), p.clone());
        set.spawn(async move {
            let r = c.riot.league_by_puuid(Priority::Interactive, &p).await;
            if let Ok(entries) = &r {
                let _ = c.db.save_league(&p, entries, now_ms());
            }
            r.map(|_| ())
        });
    }
    while let Some(r) = set.join_next().await {
        if let Ok(Err(AppError::KeyExpired)) = r {
            return Err(AppError::KeyExpired);
        }
    }
    for (asked, p) in &canon {
        if out.contains_key(*asked) {
            continue;
        }
        let (entries, _) = core.db.league(p)?;
        let pick = entries.iter().find(|e| e.queue == "RANKED_SOLO_5x5").or_else(|| entries.iter().find(|e| e.queue == "RANKED_FLEX_SR"));
        out.insert((*asked).clone(), pick.map(|e| RankDto { tier: e.tier.clone(), division: e.division.clone(), lp: e.lp }));
    }
    Ok(out)
}

// ——— Текущая игра (sync/live.rs) ———

/// Spectator-V5 → участники с ролями, рангами и уровнями из кэша; недостающее догружается в фоне (`live-player`).
pub async fn get_live_game(core: &Arc<Core>, puuid: &str, force: bool) -> AppResult<Option<LiveGameDto>> {
    live::get_live_game(core, puuid, force).await
}

/// Полоски «последние 10 игр»: что уже есть, и порядок, в котором бэкенд догружает остальное (`live-form`).
pub async fn get_live_forms(core: &Arc<Core>, game: &LiveGameRef) -> AppResult<LiveFormsStateDto> {
    live::forms_state(core, game)
}

// ——— Ключ, состояние ———

pub fn api_status(core: &Arc<Core>) -> ApiStatusDto {
    let usable = core.config.read().unwrap().api_key.is_usable();
    if !usable {
        return ApiStatusDto { key_status: "expired", reason: Some("missing") };
    }
    let reason = core.riot.key_reason();
    ApiStatusDto { key_status: if core.riot.key_expired() { "expired" } else { "ok" }, reason }
}

/// «Перечитать»: заново читаем .env и проверяем ключ одним запросом (account-v1 своего аккаунта).
/// Тот же запрос показывает, не из другого ли проекта новый ключ: тогда свои аккаунты перепривязываются.
pub async fn reload_env(core: &Arc<Core>) -> AppResult<ApiStatusDto> {
    let cfg = core.reload_config();
    let mut reason = None;
    let status = if !cfg.api_key.is_usable() {
        reason = Some("missing");
        "expired"
    } else {
        match rebind::check_key_project(core, Priority::Interactive).await {
            Ok(n) => {
                if n > 0 {
                    log::info!("перепривязано своих аккаунтов: {n}");
                }
                "ok"
            }
            Err(AppError::KeyExpired) => {
                reason = core.riot.key_reason();
                "expired"
            }
            Err(e) => return Err(e),
        }
    };
    core.emitter.emit(names::API_STATUS, serde_json::json!({ "keyStatus": status, "reason": reason }));
    if status == "ok" {
        core.backfill_wakeup.notify_one();
    }
    Ok(ApiStatusDto { key_status: status, reason })
}

// ——— Настройки: ключ Riot API и лимиты ———

/// Раздел настроек «Riot API». Сам ключ не отдаём: только откуда он и его последние 4 символа.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiSettingsDto {
    pub key_source: KeySource,
    pub key_hint: Option<String>,
    pub key_status: &'static str,
    pub key_reason: Option<&'static str>,
    /// Имя записи в Диспетчере учётных данных Windows.
    pub credential_target: String,
    pub env_path: Option<String>,
    /// В `.env` тоже есть ключ: на него вернёмся, если удалить ключ из настроек.
    pub env_key_usable: bool,
    pub rate_per_second: u32,
    pub rate_per_2min: u32,
    pub rates_from_settings: bool,
    /// К этим значениям сбрасывает «По умолчанию» (`.env` или 20 / 100).
    pub default_rate_per_second: u32,
    pub default_rate_per_2min: u32,
    pub max_rate_per_second: u32,
    pub max_rate_per_2min: u32,
}

pub fn api_settings(core: &Arc<Core>) -> ApiSettingsDto {
    let cfg = core.cfg();
    let st = api_status(core);
    ApiSettingsDto {
        key_source: cfg.key_source,
        key_hint: cfg.api_key.hint(),
        key_status: st.key_status,
        key_reason: st.reason,
        credential_target: crate::secret::target(),
        env_path: cfg.env_path.as_ref().map(|p| p.display().to_string()),
        env_key_usable: cfg.env_key_usable,
        rate_per_second: cfg.rate_per_second,
        rate_per_2min: cfg.rate_per_2min,
        rates_from_settings: cfg.rates_from_settings,
        default_rate_per_second: cfg.env_rate_per_second,
        default_rate_per_2min: cfg.env_rate_per_2min,
        max_rate_per_second: RATE_PER_SECOND_MAX,
        max_rate_per_2min: RATE_PER_2MIN_MAX,
    }
}

/// Итог «Сохранить ключ».
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeySaveDto {
    /// ok | invalid (не похоже на ключ) | unauthorized (401) | forbidden (403) | rate_limited (429) | network
    pub status: &'static str,
    /// Сколько своих аккаунтов перепривязано (ключ другого проекта Riot).
    pub rebound: usize,
    pub retry_after_secs: Option<u64>,
    pub message: Option<String>,
    pub settings: ApiSettingsDto,
}

/// Новый ключ из настроек: проверить одним запросом и, если Riot его принял, сохранить в Диспетчере учётных данных
/// и сразу пустить в работу. Не принят — ничего не меняем: старый ключ остаётся.
///
/// Запрос — account-v1 by-riot-id выбранного своего аккаунта: он же показывает, не из другого ли проекта ключ
/// (тогда PUUID своих аккаунтов другие и их надо перепривязать, как при «Перечитать»). Без своих аккаунтов —
/// lol-status-v4 (состояние сервера EUW).
pub async fn save_api_key(core: &Arc<Core>, key: &str) -> AppResult<KeySaveDto> {
    let key = ApiKey::new(key);
    let fail = |status, retry_after_secs, message| KeySaveDto { status, rebound: 0, retry_after_secs, message, settings: api_settings(core) };
    if !key.is_usable() {
        return Ok(fail("invalid", None, None));
    }
    let own = rebind::own_for_check(core)?;
    let first = own.first().cloned();
    let probe = match &first {
        Some(a) => {
            let path = format!("/riot/account/v1/accounts/by-riot-id/{}/{}", encode_segment(&a.game_name), encode_segment(&a.tag));
            core.riot.probe_key(&key, Route::Europe, "account-v1.by-riot-id", &path).await
        }
        None => core.riot.probe_key(&key, Route::Euw1, "lol-status-v4", "/lol/status/v4/platform-data").await,
    };
    let body = match probe {
        KeyProbe::Ok(body) => body,
        KeyProbe::Unauthorized => return Ok(fail("unauthorized", None, None)),
        KeyProbe::Forbidden => return Ok(fail("forbidden", None, None)),
        KeyProbe::RateLimited(secs) => return Ok(fail("rate_limited", Some(secs), None)),
        KeyProbe::Failed(msg) => return Ok(fail("network", None, Some(msg))),
    };

    crate::secret::write(key.expose()).map_err(|e| AppError::internal(format!("Не удалось сохранить ключ в Диспетчере учётных данных Windows: {e}")))?;
    core.apply_key(key, KeySource::Settings);
    core.riot.confirm_key();
    log::info!("ключ Riot API из настроек проверен и сохранён ({})", crate::secret::target());
    core.emitter.emit(names::API_STATUS, serde_json::json!({ "keyStatus": "ok", "reason": null }));

    let mut rebound = 0;
    if let (Some(a), Some(body)) = (&first, body) {
        match serde_json::from_slice::<RiotAccount>(&body) {
            Ok(acc) if acc.puuid != a.puuid => match rebind::rebind_own(core, &own, a, &acc.puuid, Priority::Interactive).await {
                Ok(n) => rebound = n,
                Err(e) => log::warn!("перепривязка после смены ключа: {e}"),
            },
            Ok(_) => {}
            Err(e) => log::warn!("проверка ключа: ответ account-v1 не разобран: {e}"),
        }
    }
    core.backfill_wakeup.notify_one();
    Ok(KeySaveDto { status: "ok", rebound, retry_after_secs: None, message: None, settings: api_settings(core) })
}

/// Удалить ключ из настроек: дальше работает ключ из `.env` (если он есть), он проверяется как при «Перечитать».
pub async fn forget_api_key(core: &Arc<Core>) -> AppResult<ApiSettingsDto> {
    crate::secret::delete().map_err(|e| AppError::internal(format!("Не удалось удалить ключ из Диспетчера учётных данных Windows: {e}")))?;
    log::info!("ключ Riot API удалён из настроек");
    if let Err(e) = reload_env(core).await {
        log::warn!("проверка ключа из .env: {e}");
    }
    Ok(api_settings(core))
}

/// Лимиты в настройках. `None` — значение из `.env` (или по умолчанию).
pub fn set_rate_limits(core: &Arc<Core>, per_second: Option<u32>, per_2min: Option<u32>) -> AppResult<ApiSettingsDto> {
    if per_second.is_some_and(|n| !(1..=RATE_PER_SECOND_MAX).contains(&n)) {
        return Err(AppError::internal(format!("Лимит в секунду — от 1 до {RATE_PER_SECOND_MAX}")));
    }
    if per_2min.is_some_and(|n| !(1..=RATE_PER_2MIN_MAX).contains(&n)) {
        return Err(AppError::internal(format!("Лимит за 2 минуты — от 1 до {RATE_PER_2MIN_MAX}")));
    }
    core.set_rate_limits(per_second, per_2min)?;
    Ok(api_settings(core))
}

pub fn select_account(core: &Arc<Core>, puuid: &str) -> AppResult<()> {
    core.select(&core.db.canonical(puuid)?)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendStatusDto {
    pub rate: RateStatus,
    pub progress: Vec<SyncProgressDto>,
    pub backfill_enabled: bool,
    pub backfill_limit: Option<u32>,
    pub data_dir: String,
}

pub fn backend_status(core: &Arc<Core>) -> BackendStatusDto {
    let cfg = core.cfg();
    BackendStatusDto {
        rate: core.riot.scheduler().status(),
        progress: core.progress.lock().unwrap().values().cloned().collect(),
        backfill_enabled: cfg.backfill_enabled,
        backfill_limit: cfg.backfill_limit,
        data_dir: crate::config::data_dir().display().to_string(),
    }
}
