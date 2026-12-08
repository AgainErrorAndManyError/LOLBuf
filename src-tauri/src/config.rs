//! Настройки: ключ Riot API, лимиты, начало сезона, ограничение фоновой докачки.
//!
//! Ключ и лимиты задаются в настройках приложения ([`Stored`]: ключ — в Диспетчере учётных данных Windows,
//! лимиты — в таблице `settings`). `.env` — запасной путь для разработки: из него берётся то, чего нет в настройках.
//!
//! Где ищется `.env`: в dev-сборке — в корне проекта (на уровень выше `src-tauri`), в release — рядом с exe.
//! Команда «Перечитать» вызывает [`Config::load`] заново, без перезапуска приложения.

use std::collections::HashMap;
use std::fmt;
use std::path::PathBuf;

use serde::Serialize;

/// Начало текущего сезона (UTC). Матчи раньше этой даты не качаем и не считаем.
/// Переопределяется строкой `SEASON_START=YYYY-MM-DD` в `.env`.
pub const DEFAULT_SEASON_START: &str = "2026-01-08";
/// Подпись сезона в профиле. Переопределяется `SEASON_NAME=...`.
pub const DEFAULT_SEASON_NAME: &str = "2026";
/// Допустимые лимиты в настройках (у Personal API Key — 20 / 1 с и 100 / 2 мин).
pub const RATE_PER_SECOND_MAX: u32 = 500;
pub const RATE_PER_2MIN_MAX: u32 = 100_000;

/// Ключ Riot API. Никогда не печатается: `Debug` показывает только звёздочки.
#[derive(Clone, Default)]
pub struct ApiKey(String);

impl ApiKey {
    pub fn new(s: impl Into<String>) -> Self {
        ApiKey(s.into().trim().to_string())
    }

    /// Значение для заголовка `X-Riot-Token`. Больше нигде не использовать.
    pub fn expose(&self) -> &str {
        &self.0
    }

    /// Пустой ключ или заглушка из `.env.example` — запросы даже не отправляем.
    pub fn is_usable(&self) -> bool {
        let k = self.0.as_str();
        !k.is_empty() && k.starts_with("RGAPI-") && !k.trim_start_matches("RGAPI-").chars().all(|c| c == '0' || c == '-')
    }

    /// Последние 4 символа — чтобы в настройках было видно, какой ключ сохранён. Сам ключ не показываем.
    pub fn hint(&self) -> Option<String> {
        let chars: Vec<char> = self.0.chars().collect();
        (self.is_usable() && chars.len() > 10).then(|| chars[chars.len() - 4..].iter().collect())
    }
}

/// Откуда взят ключ.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum KeySource {
    /// Настройки приложения (Диспетчер учётных данных Windows).
    Settings,
    /// `.env` или переменная окружения `RIOT_API_KEY`.
    Env,
    /// Ключа нет.
    #[default]
    #[serde(rename = "none")]
    Missing,
}

/// Сохранённое в настройках приложения: ключ (из Диспетчера учётных данных) и лимиты (таблица `settings`).
/// Важнее `.env`.
#[derive(Debug, Clone, Default)]
pub struct Stored {
    pub api_key: Option<ApiKey>,
    pub rate_per_second: Option<u32>,
    pub rate_per_2min: Option<u32>,
}

impl fmt::Debug for ApiKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(if self.0.is_empty() { "ApiKey(<пусто>)" } else { "ApiKey(***)" })
    }
}

#[derive(Debug, Clone)]
pub struct Config {
    pub api_key: ApiKey,
    pub rate_per_second: u32,
    pub rate_per_2min: u32,
    /// Начало сезона, unix ms.
    pub season_start_ms: i64,
    pub season_name: String,
    /// Фоновая докачка сезона включена.
    pub backfill_enabled: bool,
    /// Сколько матчей максимум докачивать за один проход (для отладки). None — без ограничений.
    pub backfill_limit: Option<u32>,
    /// Откуда прочитан `.env` (None — файл не найден).
    pub env_path: Option<PathBuf>,
    pub key_source: KeySource,
    /// В `.env` (или `RIOT_API_KEY` окружения) есть рабочий ключ — на него вернёмся, если удалить ключ из настроек.
    pub env_key_usable: bool,
    /// Лимиты из `.env` или по умолчанию — к ним сбрасывает «По умолчанию».
    pub env_rate_per_second: u32,
    pub env_rate_per_2min: u32,
    /// Лимиты заданы в настройках приложения.
    pub rates_from_settings: bool,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            api_key: ApiKey::default(),
            rate_per_second: 20,
            rate_per_2min: 100,
            season_start_ms: parse_date_ms(DEFAULT_SEASON_START).unwrap_or(0),
            season_name: DEFAULT_SEASON_NAME.into(),
            backfill_enabled: true,
            backfill_limit: None,
            env_path: None,
            key_source: KeySource::Missing,
            env_key_usable: false,
            env_rate_per_second: 20,
            env_rate_per_2min: 100,
            rates_from_settings: false,
        }
    }
}

impl Config {
    /// Читает первый найденный `.env`, затем переопределения из переменных окружения процесса
    /// (`LOLBUFF_BACKFILL`, `LOLBUFF_BACKFILL_LIMIT`, `LOLBUFF_ENV` — путь к другому `.env`).
    pub fn load() -> Config {
        let mut cfg = Config::default();
        let path = env_candidates().into_iter().find(|p| p.is_file());
        let mut vars = HashMap::new();
        if let Some(p) = &path {
            match std::fs::read_to_string(p) {
                Ok(text) => vars = parse_env(&text),
                Err(e) => log::warn!("не удалось прочитать {}: {e}", p.display()),
            }
        }
        cfg.env_path = path;
        cfg.apply(&vars);

        // Переопределения из окружения: удобно ограничить докачку на отладке, не трогая .env.
        if let Ok(v) = std::env::var("LOLBUFF_BACKFILL") {
            cfg.backfill_enabled = !matches!(v.trim(), "0" | "false" | "off" | "no");
        }
        if let Ok(v) = std::env::var("LOLBUFF_BACKFILL_LIMIT") {
            cfg.backfill_limit = v.trim().parse().ok().filter(|n: &u32| *n > 0);
        }
        if !cfg.api_key.is_usable() {
            if let Ok(v) = std::env::var("RIOT_API_KEY") {
                cfg.api_key = ApiKey::new(v);
            }
        }
        cfg.env_key_usable = cfg.api_key.is_usable();
        cfg.key_source = if cfg.env_key_usable { KeySource::Env } else { KeySource::Missing };
        cfg.env_rate_per_second = cfg.rate_per_second;
        cfg.env_rate_per_2min = cfg.rate_per_2min;
        cfg
    }

    /// Настройки приложения поверх `.env`: ключ из настроек важнее ключа из `.env`, лимиты — тоже.
    pub fn apply_stored(&mut self, s: &Stored) {
        if let Some(k) = s.api_key.as_ref().filter(|k| k.is_usable()) {
            self.api_key = k.clone();
            self.key_source = KeySource::Settings;
        }
        if let Some(n) = s.rate_per_second.filter(|n| (1..=RATE_PER_SECOND_MAX).contains(n)) {
            self.rate_per_second = n;
            self.rates_from_settings = true;
        }
        if let Some(n) = s.rate_per_2min.filter(|n| (1..=RATE_PER_2MIN_MAX).contains(n)) {
            self.rate_per_2min = n;
            self.rates_from_settings = true;
        }
    }

    fn apply(&mut self, vars: &HashMap<String, String>) {
        if let Some(k) = vars.get("RIOT_API_KEY") {
            self.api_key = ApiKey::new(k.clone());
        }
        if let Some(n) = vars.get("RATE_LIMIT_PER_SECOND").and_then(|v| v.parse().ok()).filter(|n: &u32| *n > 0) {
            self.rate_per_second = n;
        }
        if let Some(n) = vars.get("RATE_LIMIT_PER_2MIN").and_then(|v| v.parse().ok()).filter(|n: &u32| *n > 0) {
            self.rate_per_2min = n;
        }
        if let Some(ms) = vars.get("SEASON_START").and_then(|v| parse_date_ms(v)) {
            self.season_start_ms = ms;
        }
        if let Some(name) = vars.get("SEASON_NAME").filter(|v| !v.is_empty()) {
            self.season_name = name.clone();
        }
        if let Some(v) = vars.get("SEASON_BACKFILL") {
            self.backfill_enabled = !matches!(v.as_str(), "0" | "false" | "off" | "no");
        }
        if let Some(v) = vars.get("SEASON_BACKFILL_LIMIT") {
            self.backfill_limit = v.parse().ok().filter(|n: &u32| *n > 0);
        }
    }

    pub fn season_start_sec(&self) -> i64 {
        self.season_start_ms / 1000
    }
}

fn env_candidates() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(p) = std::env::var("LOLBUFF_ENV") {
        out.push(PathBuf::from(p));
    }
    let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join(".env")));
    if cfg!(debug_assertions) {
        // dev: корень проекта (src-tauri/..), затем рядом с exe.
        out.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join(".env"));
        out.extend(exe_dir);
    } else {
        out.extend(exe_dir);
    }
    out
}

/// Простейший разбор `.env`: `KEY=value`, комментарии `#`, кавычки вокруг значения.
pub fn parse_env(text: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for line in text.lines() {
        let line = line.trim().trim_start_matches('\u{feff}');
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let line = line.strip_prefix("export ").unwrap_or(line);
        let Some((k, v)) = line.split_once('=') else { continue };
        let mut v = v.trim();
        if v.len() >= 2 && ((v.starts_with('"') && v.ends_with('"')) || (v.starts_with('\'') && v.ends_with('\''))) {
            v = &v[1..v.len() - 1];
        } else if let Some(i) = v.find(" #") {
            v = v[..i].trim_end();
        }
        out.insert(k.trim().to_string(), v.to_string());
    }
    out
}

/// `YYYY-MM-DD` → unix ms (полночь UTC).
pub fn parse_date_ms(s: &str) -> Option<i64> {
    let mut it = s.trim().split('-');
    let y: i64 = it.next()?.parse().ok()?;
    let m: i64 = it.next()?.parse().ok()?;
    let d: i64 = it.next()?.parse().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    // days_from_civil (Howard Hinnant)
    let y2 = if m <= 2 { y - 1 } else { y };
    let era = if y2 >= 0 { y2 } else { y2 - 399 } / 400;
    let yoe = y2 - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(days * 86_400_000)
}

/// Каталог данных: `%APPDATA%\LolBuff` (переопределяется `LOLBUFF_DATA_DIR`).
pub fn data_dir() -> PathBuf {
    if let Ok(p) = std::env::var("LOLBUFF_DATA_DIR") {
        return PathBuf::from(p);
    }
    match std::env::var("APPDATA") {
        Ok(a) => PathBuf::from(a).join("LolBuff"),
        Err(_) => PathBuf::from(".lolbuff"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_env_file() {
        let v = parse_env("# c\nRIOT_API_KEY=RGAPI-abc\nRATE_LIMIT_PER_SECOND = 20 # лимит\nX=\"q v\"\n");
        assert_eq!(v["RIOT_API_KEY"], "RGAPI-abc");
        assert_eq!(v["RATE_LIMIT_PER_SECOND"], "20");
        assert_eq!(v["X"], "q v");
    }

    #[test]
    fn parses_dates() {
        assert_eq!(parse_date_ms("1970-01-01"), Some(0));
        assert_eq!(parse_date_ms("2026-01-08"), Some(1_767_830_400_000));
        assert_eq!(parse_date_ms("2026-13-01"), None);
    }

    #[test]
    fn key_is_never_printed() {
        let k = ApiKey::new("RGAPI-12345678-aaaa-bbbb-cccc-1234567890ab");
        assert!(k.is_usable());
        assert_eq!(format!("{k:?}"), "ApiKey(***)");
        assert!(!ApiKey::new("RGAPI-00000000-0000-0000-0000-000000000000").is_usable());
        assert_eq!(k.hint().as_deref(), Some("90ab"));
        assert_eq!(ApiKey::new("").hint(), None);
    }

    fn env_cfg(key: &str) -> Config {
        let mut c = Config::default();
        c.apply(&parse_env(&format!("RIOT_API_KEY={key}\nRATE_LIMIT_PER_SECOND=10\n")));
        c.env_key_usable = c.api_key.is_usable();
        c.key_source = if c.env_key_usable { KeySource::Env } else { KeySource::Missing };
        c.env_rate_per_second = c.rate_per_second;
        c.env_rate_per_2min = c.rate_per_2min;
        c
    }

    #[test]
    fn stored_key_wins_over_env() {
        let mut c = env_cfg("RGAPI-11111111-aaaa-bbbb-cccc-1234567890ab");
        c.apply_stored(&Stored { api_key: Some(ApiKey::new("RGAPI-22222222-aaaa-bbbb-cccc-1234567890cd")), ..Default::default() });
        assert_eq!(c.key_source, KeySource::Settings);
        assert_eq!(c.api_key.hint().as_deref(), Some("90cd"));
        assert!(c.env_key_usable);
        // Лимиты в настройках не заданы — остаются из .env.
        assert_eq!((c.rate_per_second, c.rate_per_2min), (10, 100));
        assert!(!c.rates_from_settings);
    }

    #[test]
    fn env_is_fallback() {
        let mut c = env_cfg("RGAPI-11111111-aaaa-bbbb-cccc-1234567890ab");
        c.apply_stored(&Stored::default());
        assert_eq!(c.key_source, KeySource::Env);
        let mut none = env_cfg("");
        none.apply_stored(&Stored { api_key: Some(ApiKey::new("мусор")), ..Default::default() });
        assert_eq!(none.key_source, KeySource::Missing);
        assert!(!none.api_key.is_usable());
    }

    #[test]
    fn stored_limits_override_env_within_bounds() {
        let mut c = env_cfg("");
        c.apply_stored(&Stored { rate_per_second: Some(15), rate_per_2min: Some(0), ..Default::default() });
        assert_eq!((c.rate_per_second, c.rate_per_2min), (15, 100));
        assert!(c.rates_from_settings);
        assert_eq!((c.env_rate_per_second, c.env_rate_per_2min), (10, 100));
        let mut big = env_cfg("");
        big.apply_stored(&Stored { rate_per_second: Some(RATE_PER_SECOND_MAX + 1), ..Default::default() });
        assert_eq!(big.rate_per_second, 10);
    }
}
