//! HTTP-клиент Riot API: account-v1 и match-v5 через `europe`, summoner-v4, league-v4 и spectator-v5 через `euw1`.
//!
//! Каждый запрос проходит через планировщик (приоритет + лимиты), отвечает лимитеру заголовками
//! и пишет в лог строку с порядковым номером — по логу видно, сколько запросов ушло.
//! Ключ уходит только в заголовок `X-Riot-Token` и нигде не печатается.

use std::sync::atomic::{AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, RwLock};
use std::time::Duration;

use reqwest::header::HeaderMap;
use serde::de::DeserializeOwned;
use serde_json::json;

use super::dto::*;
use super::ratelimit::RateHeaders;
use super::scheduler::{Priority, Scheduler};
use crate::config::ApiKey;
use crate::emit::{names, Emitter};
use crate::error::{AppError, AppResult};

#[derive(Clone, Copy, Debug)]
pub enum Route {
    /// Региональный хост: account-v1, match-v5.
    Europe,
    /// Платформа EUW: summoner-v4, league-v4, spectator-v5.
    Euw1,
}

impl Route {
    fn host(self) -> &'static str {
        match self {
            Route::Europe => "https://europe.api.riotgames.com",
            Route::Euw1 => "https://euw1.api.riotgames.com",
        }
    }
}

const KEY_UNKNOWN: u8 = 0;
const KEY_OK: u8 = 1;
const KEY_EXPIRED: u8 = 2;

/// Почему ключ не принят (для текста баннера).
const REASON_NONE: u8 = 0;
const REASON_MISSING: u8 = 1;
const REASON_401: u8 = 2;
const REASON_403: u8 = 3;

fn reason_name(r: u8) -> Option<&'static str> {
    match r {
        REASON_MISSING => Some("missing"),
        REASON_401 => Some("unauthorized"),
        REASON_403 => Some("forbidden"),
        _ => None,
    }
}

pub struct RiotClient {
    http: reqwest::Client,
    sched: Arc<Scheduler>,
    key: RwLock<ApiKey>,
    key_state: AtomicU8,
    key_reason: AtomicU8,
    requests: AtomicU64,
    emitter: Arc<dyn Emitter>,
}

/// Кодирование сегмента пути: Riot ID может содержать пробелы, юникод и т. п.
pub fn encode_segment(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn header(h: &HeaderMap, name: &str) -> Option<String> {
    h.get(name).and_then(|v| v.to_str().ok()).map(str::to_string)
}

fn rate_headers(status: u16, h: &HeaderMap) -> RateHeaders {
    RateHeaders {
        status,
        app_limit: header(h, "x-app-rate-limit"),
        app_count: header(h, "x-app-rate-limit-count"),
        method_limit: header(h, "x-method-rate-limit"),
        method_count: header(h, "x-method-rate-limit-count"),
        retry_after: header(h, "retry-after").and_then(|v| v.trim().parse().ok()),
        limit_type: header(h, "x-rate-limit-type"),
    }
}

/// Итог проверки нового ключа одним запросом (настройки → «Сохранить»).
#[derive(Debug)]
pub enum KeyProbe {
    /// Ключ принят. Тело ответа (None — 404: ключ рабочий, но запрошенного нет).
    Ok(Option<Vec<u8>>),
    /// 401: ключ не дошёл или записан с ошибкой.
    Unauthorized,
    /// 403: ключ истёк или недействителен.
    Forbidden,
    /// 429: лимит; проверить можно позже.
    RateLimited(u64),
    /// Нет связи или неожиданный ответ.
    Failed(String),
}

impl RiotClient {
    pub fn new(sched: Arc<Scheduler>, key: ApiKey, emitter: Arc<dyn Emitter>) -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .user_agent("LolBuff/0.1 (personal stats app)")
            .build()
            .expect("reqwest client");
        RiotClient { http, sched, key: RwLock::new(key), key_state: AtomicU8::new(KEY_UNKNOWN), key_reason: AtomicU8::new(REASON_NONE), requests: AtomicU64::new(0), emitter }
    }

    pub fn scheduler(&self) -> &Arc<Scheduler> {
        &self.sched
    }

    /// Сколько запросов к Riot отправлено с запуска.
    pub fn request_count(&self) -> u64 {
        self.requests.load(Ordering::Relaxed)
    }

    pub fn set_key(&self, key: ApiKey) {
        *self.key.write().unwrap() = key;
        self.key_state.store(KEY_UNKNOWN, Ordering::Relaxed);
    }

    pub fn key_expired(&self) -> bool {
        self.key_state.load(Ordering::Relaxed) == KEY_EXPIRED
    }

    /// Почему ключ не принят: "missing" | "unauthorized" (401) | "forbidden" (403). None — ключ в порядке.
    pub fn key_reason(&self) -> Option<&'static str> {
        if self.key_expired() {
            reason_name(self.key_reason.load(Ordering::Relaxed))
        } else {
            None
        }
    }

    /// `reason` — REASON_* при отказе (для ok не важен).
    fn set_key_state(&self, ok: bool, reason: u8) {
        let new = if ok { KEY_OK } else { KEY_EXPIRED };
        let old_reason = self.key_reason.swap(if ok { REASON_NONE } else { reason }, Ordering::Relaxed);
        let old = self.key_state.swap(new, Ordering::Relaxed);
        if (old != new && !(old == KEY_UNKNOWN && ok)) || (!ok && old_reason != reason) {
            let reason = if ok { None } else { reason_name(reason) };
            self.emitter.emit(names::API_STATUS, json!({ "keyStatus": if ok { "ok" } else { "expired" }, "reason": reason }));
        }
        if old != new && !ok {
            let what = match reason {
                REASON_MISSING => "ключ Riot API не задан (ни в настройках, ни в .env)",
                REASON_401 => "Riot API ответил 401: ключ не передан или повреждён",
                _ => "Riot API ответил 403: ключ истёк или недействителен",
            };
            log::warn!("{what} — введите новый ключ в настройках (раздел «Riot API»)");
        }
    }

    /// GET с учётом лимитов. `Ok(None)` — 404 (нет такого игрока / игрок не в игре).
    pub async fn get_bytes(&self, prio: Priority, route: Route, method: &'static str, path: &str) -> AppResult<Option<Vec<u8>>> {
        let key = self.key.read().unwrap().clone();
        if !key.is_usable() {
            self.set_key_state(false, REASON_MISSING);
            return Err(AppError::KeyExpired);
        }
        let url = format!("{}{}", route.host(), path);
        let mut backoff = Duration::from_millis(500);
        for _attempt in 0..5 {
            self.sched.acquire(prio, method).await;
            let n = self.requests.fetch_add(1, Ordering::Relaxed) + 1;
            let t0 = std::time::Instant::now();
            let res = self.http.get(&url).header("X-Riot-Token", key.expose()).send().await;
            let resp = match res {
                Ok(r) => r,
                Err(e) => {
                    self.sched.complete(method, None);
                    log::warn!("riot #{n} {} {method} {path}: сеть: {}", prio.label(), e.without_url());
                    tokio::time::sleep(backoff).await;
                    backoff *= 2;
                    continue;
                }
            };
            let status = resp.status().as_u16();
            let rh = rate_headers(status, resp.headers());
            self.sched.complete(method, Some(&rh));
            log::info!(
                "riot #{n} {} {method} {path} -> {status} ({} ms){}",
                prio.label(),
                t0.elapsed().as_millis(),
                rh.app_count.as_deref().map(|c| format!(" [счётчик {c}]")).unwrap_or_default()
            );
            match status {
                200 => {
                    self.set_key_state(true, REASON_NONE);
                    return Ok(Some(resp.bytes().await?.to_vec()));
                }
                404 => {
                    self.set_key_state(true, REASON_NONE);
                    return Ok(None);
                }
                401 | 403 => {
                    self.set_key_state(false, if status == 401 { REASON_401 } else { REASON_403 });
                    return Err(AppError::KeyExpired);
                }
                429 => {
                    // application/method — ждёт планировщик (Retry-After уже учтён); service — ждём сами.
                    let wait = Duration::from_secs(rh.retry_after.unwrap_or(2).max(1));
                    let scope = rh.limit_type.as_deref().unwrap_or("service");
                    log::warn!("riot 429 ({scope}), повтор через {} с", wait.as_secs());
                    self.emitter.emit(names::RATE_LIMITED, json!({ "retryAfterSecs": wait.as_secs(), "scope": scope }));
                    if !matches!(rh.limit_type.as_deref(), Some("application") | Some("method")) {
                        tokio::time::sleep(wait).await;
                    }
                    continue;
                }
                500..=599 => {
                    tokio::time::sleep(backoff).await;
                    backoff *= 2;
                    continue;
                }
                400 => {
                    // PUUID, зашифрованный под другой проект (сменили ключ), Riot отвергает так: «Exception decrypting …».
                    let body = resp.text().await.unwrap_or_default();
                    if body.to_ascii_lowercase().contains("decrypt") {
                        self.set_key_state(true, REASON_NONE);
                        return Err(AppError::ForeignPuuid);
                    }
                    return Err(AppError::Network(format!("Riot API ответил 400: {}", body.chars().take(200).collect::<String>())));
                }
                _ => return Err(AppError::Network(format!("Riot API ответил {status}"))),
            }
        }
        Err(AppError::RateLimited)
    }

    /// Один запрос с ключом-кандидатом, не трогая текущий ключ и его статус. Через планировщик (P0):
    /// лимиты общие, а у нового ключа того же проекта и счётчик тот же.
    pub async fn probe_key(&self, key: &ApiKey, route: Route, method: &'static str, path: &str) -> KeyProbe {
        let url = format!("{}{}", route.host(), path);
        self.sched.acquire(Priority::Interactive, method).await;
        let n = self.requests.fetch_add(1, Ordering::Relaxed) + 1;
        let t0 = std::time::Instant::now();
        let resp = match self.http.get(&url).header("X-Riot-Token", key.expose()).send().await {
            Ok(r) => r,
            Err(e) => {
                self.sched.complete(method, None);
                let msg = e.without_url().to_string();
                log::warn!("riot #{n} проверка ключа {method}: сеть: {msg}");
                return KeyProbe::Failed(msg);
            }
        };
        let status = resp.status().as_u16();
        let rh = rate_headers(status, resp.headers());
        self.sched.complete(method, Some(&rh));
        log::info!("riot #{n} проверка ключа {method} -> {status} ({} ms)", t0.elapsed().as_millis());
        match status {
            200 => match resp.bytes().await {
                Ok(b) => KeyProbe::Ok(Some(b.to_vec())),
                Err(e) => KeyProbe::Failed(e.without_url().to_string()),
            },
            404 => KeyProbe::Ok(None),
            401 => KeyProbe::Unauthorized,
            403 => KeyProbe::Forbidden,
            429 => {
                let secs = rh.retry_after.unwrap_or(1).max(1);
                self.emitter.emit(names::RATE_LIMITED, json!({ "retryAfterSecs": secs, "scope": rh.limit_type.as_deref().unwrap_or("service") }));
                KeyProbe::RateLimited(secs)
            }
            _ => KeyProbe::Failed(format!("Riot API ответил {status}")),
        }
    }

    /// Ключ только что проверен и принят.
    pub fn confirm_key(&self) {
        self.set_key_state(true, REASON_NONE);
    }

    pub async fn get_json<T: DeserializeOwned>(&self, prio: Priority, route: Route, method: &'static str, path: &str) -> AppResult<Option<T>> {
        match self.get_bytes(prio, route, method, path).await? {
            Some(b) => Ok(Some(serde_json::from_slice(&b)?)),
            None => Ok(None),
        }
    }

    // ——— Методы API ———

    pub async fn account_by_riot_id(&self, prio: Priority, game_name: &str, tag_line: &str) -> AppResult<Option<RiotAccount>> {
        let path = format!("/riot/account/v1/accounts/by-riot-id/{}/{}", encode_segment(game_name), encode_segment(tag_line));
        self.get_json(prio, Route::Europe, "account-v1.by-riot-id", &path).await
    }

    pub async fn account_by_puuid(&self, prio: Priority, puuid: &str) -> AppResult<Option<RiotAccount>> {
        let path = format!("/riot/account/v1/accounts/by-puuid/{}", encode_segment(puuid));
        self.get_json(prio, Route::Europe, "account-v1.by-puuid", &path).await
    }

    pub async fn summoner_by_puuid(&self, prio: Priority, puuid: &str) -> AppResult<Option<Summoner>> {
        let path = format!("/lol/summoner/v4/summoners/by-puuid/{}", encode_segment(puuid));
        self.get_json(prio, Route::Euw1, "summoner-v4.by-puuid", &path).await
    }

    pub async fn league_by_puuid(&self, prio: Priority, puuid: &str) -> AppResult<Vec<LeagueEntry>> {
        let path = format!("/lol/league/v4/entries/by-puuid/{}", encode_segment(puuid));
        Ok(self.get_json(prio, Route::Euw1, "league-v4.by-puuid", &path).await?.unwrap_or_default())
    }

    /// Champion-Mastery-V4: все чемпионы игрока по очкам мастерства (Riot отдаёт по убыванию очков). Один запрос.
    pub async fn champion_masteries(&self, prio: Priority, puuid: &str) -> AppResult<Vec<ChampionMastery>> {
        let path = format!("/lol/champion-mastery/v4/champion-masteries/by-puuid/{}", encode_segment(puuid));
        Ok(self.get_json(prio, Route::Euw1, "champion-mastery-v4.by-puuid", &path).await?.unwrap_or_default())
    }

    /// Spectator-V5: `None` — игрок сейчас не в игре.
    pub async fn active_game(&self, prio: Priority, puuid: &str) -> AppResult<Option<CurrentGame>> {
        let path = format!("/lol/spectator/v5/active-games/by-summoner/{}", encode_segment(puuid));
        self.get_json(prio, Route::Euw1, "spectator-v5.active-game", &path).await
    }

    /// League-V4: верх ладдера Соло/Дуо (`challenger` | `grandmaster` | `master`) — где искать идущие игры для проверки
    /// лайв-вкладки. Spectator featured-games личному ключу закрыт (403).
    pub async fn apex_league(&self, prio: Priority, tier: &str) -> AppResult<LeagueList> {
        let path = format!("/lol/league/v4/{tier}leagues/by-queue/RANKED_SOLO_5x5");
        Ok(self.get_json(prio, Route::Euw1, "league-v4.apex", &path).await?.unwrap_or_default())
    }

    /// Match-V5: id последних `count` игр за всё время. `kind` — `type` Match-V5 (`ranked`, `normal`…), None — любые.
    pub async fn recent_match_ids(&self, prio: Priority, puuid: &str, kind: Option<&str>, count: u32) -> AppResult<Vec<String>> {
        let mut q = format!("start=0&count={}", count.clamp(1, 100));
        if let Some(k) = kind {
            q.push_str(&format!("&type={k}"));
        }
        let path = format!("/lol/match/v5/matches/by-puuid/{}/ids?{q}", encode_segment(puuid));
        Ok(self.get_json(prio, Route::Europe, "match-v5.ids", &path).await?.unwrap_or_default())
    }

    /// Match-V5 ids. Время — unix секунды.
    pub async fn match_ids(
        &self,
        prio: Priority,
        puuid: &str,
        queue: Option<i32>,
        start: u32,
        count: u32,
        start_time: Option<i64>,
        end_time: Option<i64>,
    ) -> AppResult<Vec<String>> {
        let mut q = format!("start={start}&count={}", count.clamp(1, 100));
        if let Some(queue) = queue {
            q.push_str(&format!("&queue={queue}"));
        }
        if let Some(t) = start_time {
            q.push_str(&format!("&startTime={t}"));
        }
        if let Some(t) = end_time {
            q.push_str(&format!("&endTime={t}"));
        }
        let path = format!("/lol/match/v5/matches/by-puuid/{}/ids?{q}", encode_segment(puuid));
        Ok(self.get_json(prio, Route::Europe, "match-v5.ids", &path).await?.unwrap_or_default())
    }

    /// Match-V5 матч целиком: сырой JSON (для `raw_zstd`) и разобранная структура.
    pub async fn match_by_id(&self, prio: Priority, match_id: &str) -> AppResult<Option<(Vec<u8>, Match)>> {
        let path = format!("/lol/match/v5/matches/{}", encode_segment(match_id));
        match self.get_bytes(prio, Route::Europe, "match-v5.match", &path).await? {
            Some(raw) => {
                let m: Match = serde_json::from_slice(&raw)?;
                Ok(Some((raw, m)))
            }
            None => Ok(None),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_riot_ids() {
        assert_eq!(encode_segment("Aluna"), "Aluna");
        assert_eq!(encode_segment("Soft Grass"), "Soft%20Grass");
        assert_eq!(encode_segment("Мир#1"), "%D0%9C%D0%B8%D1%80%231");
    }
}
