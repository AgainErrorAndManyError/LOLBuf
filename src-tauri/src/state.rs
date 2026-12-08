//! Общее состояние бэкенда: конфиг, база, клиент Riot, Data Dragon, кэш лайв-игр и прогресс синхронизации.
//! Используется командами Tauri и smoke-тестом (без окна).

use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use serde_json::json;
use tokio::sync::{mpsc, Notify};
use tokio::time::Instant;

use crate::config::{data_dir, ApiKey, Config, KeySource, Stored};
use crate::db::Db;
use crate::ddragon::DDragon;
use crate::dto::SyncProgressDto;
use crate::emit::{names, Emitter};
use crate::error::AppResult;
use crate::lcu::LcuState;
use crate::riot::ratelimit::Limit;
use crate::riot::{RiotClient, Scheduler};
use crate::sync::events::GameEvent;
use crate::sync::live::LiveHub;
use crate::sync::roles::PositionSource;

/// Поведение окна (настройки → «Приложение»). Хранится в таблице `settings`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ShellSettings {
    /// Крестик прячет окно в трей, а не закрывает приложение.
    pub close_to_tray: bool,
    /// При автозапуске с Windows не показывать окно — сразу в трей.
    pub start_hidden: bool,
    /// Пользователь уже выбрал, что делает крестик (при первом закрытии окно спрашивает).
    pub close_asked: bool,
    /// Про автозапуск с Windows уже спросили (один раз, после первого своего аккаунта).
    pub autostart_asked: bool,
}

impl ShellSettings {
    fn load(db: &Db) -> Self {
        let flag = |k: &str| db.setting(k).ok().flatten().is_some_and(|v| v == "1");
        ShellSettings {
            close_to_tray: flag("close_to_tray"),
            start_hidden: flag("start_hidden"),
            close_asked: flag("close_asked"),
            autostart_asked: flag("autostart_asked"),
        }
    }
}

/// Ключ (Диспетчер учётных данных) и лимиты (таблица `settings`), сохранённые в настройках приложения.
fn read_stored(db: &Db) -> Stored {
    let api_key = match crate::secret::read() {
        Ok(k) => k.map(ApiKey::new),
        Err(e) => {
            log::warn!("ключ из Диспетчера учётных данных не прочитан: {e}");
            None
        }
    };
    let num = |k: &str| db.setting(k).ok().flatten().and_then(|v| v.trim().parse::<u32>().ok());
    Stored { api_key, rate_per_second: num("rate_per_second"), rate_per_2min: num("rate_per_2min") }
}

/// Последний ответ spectator по игроку.
#[derive(Clone)]
pub struct LiveEntry {
    pub game: Option<crate::riot::dto::CurrentGame>,
    pub fetched_at: Instant,
}

/// Ключ настройки интервала автопоиска в таблице настроек.
const SPECTATOR_SETTING: &str = "spectator_interval_secs";
/// Сезон из клиента LoL: `<начало ms>:<номер сезона>`.
const SEASON_LCU_SETTING: &str = "season_lcu";

pub struct Core {
    pub config: RwLock<Config>,
    pub db: Db,
    pub riot: RiotClient,
    pub ddragon: DDragon,
    pub emitter: Arc<dyn Emitter>,
    /// Один синк профиля на игрока за раз; остальные ждут его и читают результат из базы.
    sync_locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    pub live: Mutex<HashMap<String, LiveEntry>>,
    /// Выбранный свой аккаунт: его опрашивает spectator.
    pub selected: RwLock<Option<String>>,
    pub selection_changed: Notify,
    /// Разбудить фоновую докачку сезона.
    pub backfill_wakeup: Notify,
    pub progress: Mutex<HashMap<String, SyncProgressDto>>,
    /// Куда источники событий (клиент LoL или опрос spectator) шлют «игра началась / закончилась».
    pub events_tx: Mutex<Option<mpsc::UnboundedSender<GameEvent>>>,
    /// Загрузки лайв-игр: ранги и уровни участников, полоски «последние 10 игр».
    pub live_hub: LiveHub,
    /// Внешние источники позиций игроков лайв-игры (клиент LoL: `assignedPosition` союзников).
    pub position_sources: RwLock<Vec<Arc<dyn PositionSource>>>,
    /// Подключение к клиенту LoL (LCU API).
    pub lcu: Arc<LcuState>,
    /// Интервал автопоиска текущей игры через spectator, секунды; 0 — выключен. Хранится в настройках базы.
    spectator_secs: AtomicU64,
    /// Интервал поменяли — разбудить опрос.
    pub spectator_settings: Notify,
    /// Трей и автозапуск.
    pub shell: RwLock<ShellSettings>,
    /// Начало текущего сезона (unix ms), найденное автоматически ([`crate::season_detect`]); 0 — из конфига.
    season_start: AtomicI64,
}

impl Core {
    /// Создать ядро. Нужен рантайм tokio (запускается диспетчер лимитов).
    pub fn init(emitter: Arc<dyn Emitter>) -> AppResult<Arc<Core>> {
        let dir = data_dir();
        std::fs::create_dir_all(&dir)?;
        let db = Db::open(&dir.join("lolbuff.db"))?;
        let mut config = Config::load();
        config.apply_stored(&read_stored(&db));
        log::info!(
            ".env: {}; ключ {}; лимиты {}/1 с и {}/2 мин; сезон с {} ; докачка {}",
            config.env_path.as_ref().map(|p| p.display().to_string()).unwrap_or_else(|| "не найден".into()),
            match config.key_source {
                KeySource::Settings => "из настроек",
                KeySource::Env => "из .env",
                KeySource::Missing => "НЕ задан",
            },
            config.rate_per_second,
            config.rate_per_2min,
            config.season_start_ms,
            match (config.backfill_enabled, config.backfill_limit) {
                (false, _) => "выключена".to_string(),
                (true, Some(n)) => format!("не больше {n} матчей за проход"),
                (true, None) => "без ограничений".to_string(),
            }
        );
        let sched = Scheduler::new(limits_of(&config));
        sched.start();
        let riot = RiotClient::new(sched, config.api_key.clone(), emitter.clone());
        let ddragon = DDragon::new(dir.join("cache"));
        let selected = db.setting("selected_puuid")?;
        let spectator_secs = db
            .setting(SPECTATOR_SETTING)?
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(crate::sync::events::SPECTATOR_INTERVAL.as_secs());
        let shell = ShellSettings::load(&db);
        Ok(Arc::new(Core {
            config: RwLock::new(config),
            db,
            riot,
            ddragon,
            emitter,
            sync_locks: Mutex::new(HashMap::new()),
            live: Mutex::new(HashMap::new()),
            selected: RwLock::new(selected),
            selection_changed: Notify::new(),
            backfill_wakeup: Notify::new(),
            progress: Mutex::new(HashMap::new()),
            events_tx: Mutex::new(None),
            live_hub: LiveHub::default(),
            position_sources: RwLock::new(Vec::new()),
            lcu: Arc::new(LcuState::default()),
            spectator_secs: AtomicU64::new(spectator_secs),
            spectator_settings: Notify::new(),
            season_start: AtomicI64::new(0),
            shell: RwLock::new(shell),
        }))
    }

    pub fn cfg(&self) -> Config {
        self.config.read().unwrap().clone()
    }

    /// Начало текущего сезона: клиент LoL → версии матчей в базе → константа / `.env` (см. [`crate::season_detect`]).
    pub fn season_start_ms(&self) -> i64 {
        match self.season_start.load(Ordering::Relaxed) {
            0 => self.config.read().unwrap().season_start_ms,
            ms => ms,
        }
    }

    /// Пересчитать начало сезона. `client` — свежий ответ клиента LoL (сохраняется в базе и переживает перезапуск).
    /// true — дата поменялась (статистику надо перечитать).
    pub fn refresh_season(&self, client: Option<crate::season_detect::LcuSeason>) -> bool {
        use crate::season_detect::{choose, from_versions};
        if let Some(c) = client {
            let v = format!("{}:{}", c.start_ms, c.season_id.unwrap_or(0));
            if self.db.setting(SEASON_LCU_SETTING).ok().flatten().as_deref() != Some(v.as_str()) {
                let _ = self.db.set_setting(SEASON_LCU_SETTING, &v);
            }
        }
        let stored = self
            .db
            .setting(SEASON_LCU_SETTING)
            .ok()
            .flatten()
            .and_then(|v| v.split(':').next().and_then(|x| x.parse::<i64>().ok()))
            .filter(|&ms| ms > 0);
        let matches = self.db.season_version_rows().ok().and_then(|rows| from_versions(&rows));
        let fallback = self.config.read().unwrap().season_start_ms;
        let (ms, source) = choose(stored, matches, fallback);
        let prev = self.season_start.swap(ms, Ordering::Relaxed);
        let changed = prev != ms && !(prev == 0 && ms == fallback);
        if prev != ms {
            log::info!("начало сезона: {} ({})", crate::season_detect::date(ms), source.as_str());
        }
        changed
    }

    /// «Перечитать»: `.env` и настройки приложения заново — новый ключ и лимиты без перезапуска.
    pub fn reload_config(&self) -> Config {
        let mut cfg = Config::load();
        cfg.apply_stored(&read_stored(&self.db));
        self.riot.set_key(cfg.api_key.clone());
        self.riot.scheduler().with_limiter(|l| l.set_config_limits(limits_of(&cfg)));
        *self.config.write().unwrap() = cfg.clone();
        log::info!("конфиг перечитан: ключ {}", if cfg.api_key.is_usable() { "задан" } else { "НЕ задан" });
        cfg
    }

    /// Ключ из настроек (уже проверен и сохранён в Диспетчере учётных данных) — сразу в работу.
    pub fn apply_key(&self, key: ApiKey, source: KeySource) {
        self.riot.set_key(key.clone());
        let mut cfg = self.config.write().unwrap();
        cfg.api_key = key;
        cfg.key_source = source;
    }

    /// Лимиты из настроек; `None` — вернуть значение из `.env` (или по умолчанию). Журнал отправок сохраняется.
    pub fn set_rate_limits(&self, per_second: Option<u32>, per_2min: Option<u32>) -> AppResult<Config> {
        let text = |n: Option<u32>| n.map(|n| n.to_string()).unwrap_or_default();
        self.db.set_setting("rate_per_second", &text(per_second))?;
        self.db.set_setting("rate_per_2min", &text(per_2min))?;
        let mut cfg = self.config.write().unwrap();
        cfg.rate_per_second = per_second.unwrap_or(cfg.env_rate_per_second);
        cfg.rate_per_2min = per_2min.unwrap_or(cfg.env_rate_per_2min);
        cfg.rates_from_settings = per_second.is_some() || per_2min.is_some();
        self.riot.scheduler().with_limiter(|l| l.set_config_limits(limits_of(&cfg)));
        log::info!("лимиты из настроек: {}/1 с и {}/2 мин", cfg.rate_per_second, cfg.rate_per_2min);
        Ok(cfg.clone())
    }

    pub fn shell(&self) -> ShellSettings {
        *self.shell.read().unwrap()
    }

    pub fn set_shell(&self, s: ShellSettings) -> AppResult<()> {
        let flag = |b: bool| if b { "1" } else { "0" };
        self.db.set_setting("close_to_tray", flag(s.close_to_tray))?;
        self.db.set_setting("start_hidden", flag(s.start_hidden))?;
        self.db.set_setting("close_asked", flag(s.close_asked))?;
        self.db.set_setting("autostart_asked", flag(s.autostart_asked))?;
        *self.shell.write().unwrap() = s;
        Ok(())
    }

    pub fn sync_lock(&self, puuid: &str) -> Arc<tokio::sync::Mutex<()>> {
        self.sync_locks.lock().unwrap().entry(puuid.to_string()).or_default().clone()
    }

    /// Интервал автопоиска текущей игры (None — выключен).
    pub fn spectator_interval(&self) -> Option<Duration> {
        match self.spectator_secs.load(Ordering::Relaxed) {
            0 => None,
            s => Some(Duration::from_secs(s).max(crate::sync::events::SPECTATOR_MIN)),
        }
    }

    /// Настройка «Автопоиск текущей игры через Riot API»: секунды (0 — выключить). Меньше минуты не бывает.
    pub fn set_spectator_interval(&self, secs: u64) -> AppResult<u64> {
        let secs = if secs == 0 { 0 } else { secs.max(crate::sync::events::SPECTATOR_MIN.as_secs()) };
        self.db.set_setting(SPECTATOR_SETTING, &secs.to_string())?;
        self.spectator_secs.store(secs, Ordering::Relaxed);
        self.spectator_settings.notify_one();
        log::info!("автопоиск текущей игры: {}", if secs == 0 { "выключен".to_string() } else { format!("раз в {secs} с") });
        Ok(secs)
    }

    pub fn spectator_secs(&self) -> u64 {
        self.spectator_secs.load(Ordering::Relaxed)
    }

    pub fn emit_profile_updated(&self, puuid: &str) {
        self.emitter.emit(names::PROFILE_UPDATED, json!({ "puuid": puuid }));
    }

    pub fn set_progress(&self, p: SyncProgressDto) {
        self.emitter.emit(names::SYNC_PROGRESS, serde_json::to_value(&p).unwrap_or_default());
        self.progress.lock().unwrap().insert(p.puuid.clone(), p);
    }

    pub fn selected_own(&self) -> Option<String> {
        let sel = self.selected.read().unwrap().clone();
        let own = self.db.own_accounts().ok()?;
        match sel {
            Some(p) if own.iter().any(|a| a.puuid == p) => Some(p),
            _ => own.first().map(|a| a.puuid.clone()),
        }
    }

    /// PUUID игрока сменился (ключ другого проекта): перенести данные в базе, выбор и кэши, сообщить UI.
    pub fn rebind(&self, old: &str, new: &str) -> AppResult<()> {
        self.db.rebind_puuid(old, new)?;
        {
            let mut sel = self.selected.write().unwrap();
            if sel.as_deref() == Some(old) {
                *sel = Some(new.to_string());
                self.selection_changed.notify_one();
            }
        }
        self.live.lock().unwrap().remove(old);
        self.progress.lock().unwrap().remove(old);
        self.emitter.emit(names::ACCOUNT_REBOUND, json!({ "from": old, "to": new }));
        self.emit_profile_updated(new);
        Ok(())
    }

    /// Подключить источник позиций (клиент LoL). Его позиции закрепляются поверх эвристики ролей.
    pub fn add_position_source(&self, src: Arc<dyn PositionSource>) {
        log::info!("источник позиций лайв-игры: {}", src.name());
        self.position_sources.write().unwrap().push(src);
    }

    pub fn select(&self, puuid: &str) -> AppResult<()> {
        let changed = self.selected.read().unwrap().as_deref() != Some(puuid);
        if changed {
            *self.selected.write().unwrap() = Some(puuid.to_string());
            self.db.set_setting("selected_puuid", puuid)?;
            self.selection_changed.notify_one();
        }
        Ok(())
    }
}

pub fn limits_of(cfg: &Config) -> Vec<Limit> {
    vec![Limit::new(cfg.rate_per_second, 1), Limit::new(cfg.rate_per_2min, 120)]
}
