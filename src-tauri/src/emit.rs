//! События для UI. В приложении — `AppHandle::emit`, в smoke-тесте — запись в лог.

use serde_json::Value;

pub trait Emitter: Send + Sync + 'static {
    fn emit(&self, event: &str, payload: Value);
}

/// Для smoke-теста и юнит-тестов: события только в лог (уровень debug).
pub struct LogEmitter;

impl Emitter for LogEmitter {
    fn emit(&self, event: &str, payload: Value) {
        log::debug!("событие {event}: {payload}");
    }
}

/// Имена событий — те же строки слушает src/lib/api.ts.
pub mod names {
    /// `{ keyStatus: 'ok' | 'expired' }` — 401/403 от Riot или ключ снова рабочий.
    pub const API_STATUS: &str = "api-status";
    /// `{ puuid }` — данные профиля в базе изменились, UI перечитывает запросы этого игрока.
    pub const PROFILE_UPDATED: &str = "profile-updated";
    /// `{ puuid, phase, done, total, running }` — прогресс синхронизации.
    pub const SYNC_PROGRESS: &str = "sync-progress";
    /// Состояние лимитов (см. `RateStatus`).
    pub const RATE_STATUS: &str = "rate-status";
    /// `{ puuid, gameId }` — игра своего аккаунта началась (клиент LoL: фаза InProgress; без клиента — опрос spectator).
    pub const GAME_STARTED: &str = "game-started";
    /// `{ puuid, gameId }` — игра закончилась (клиент LoL: экран итогов; без клиента — игра пропала из spectator).
    pub const GAME_ENDED: &str = "game-ended";
    /// `{ puuid, matchId, queueId }` — после игры матч появился в Match-V5 и профиль обновлён: UI переходит на «Статистику».
    pub const MATCH_READY: &str = "match-ready";
    /// `{ puuid, inGame }` — свежий результат spectator по игроку.
    pub const LIVE_STATUS: &str = "live-status";
    /// `{ from, to }` — ключ Riot из другого проекта: PUUID игрока сменился, UI заменяет старый на новый.
    pub const ACCOUNT_REBOUND: &str = "account-rebound";
    /// `{ gameId, puuid, rank, summonerLevel, rankStatus }` — догружены ранг и уровень игрока лайв-игры.
    pub const LIVE_PLAYER: &str = "live-player";
    /// `{ gameId, puuid, games, fromCache, failed }` — полоска «последние 10 игр» одного игрока.
    pub const LIVE_FORM: &str = "live-form";
    /// `{ gameId, status }` — загрузка полосок: running | paused | done | cancelled (игра закончилась).
    pub const LIVE_FORMS_STATUS: &str = "live-forms-status";
    /// `{ retryAfterSecs, scope }` — Riot ответил 429: запросы ждут Retry-After (scope: application | method | service).
    pub const RATE_LIMITED: &str = "rate-limited";
    /// `LcuStatusDto` — клиент LoL подключился / пропал, сменилась фаза игры или аккаунт.
    pub const LCU_STATUS: &str = "lcu-status";
}
