//! Начало текущего рангового сезона — без ручной настройки.
//!
//! Источники по убыванию точности:
//! 1. Клиент LoL (LCU, только чтение): сезон и дата его начала ([`parse_lcu_season`]). Пока клиент запущен,
//!    значение сохраняется в базе (`settings.season_lcu`) и переживает перезапуск без клиента.
//! 2. Матчи в базе: первое число `gameVersion` (15.x → 16.x) — начало сезона. Дата первого матча с новым числом
//!    ([`from_versions`]). Работает, только если в базе есть и матчи прошлого сезона: иначе первый известный матч
//!    нового числа — это просто самая старая скачанная игра, а не начало сезона.
//! 3. Константа `config::DEFAULT_SEASON_START` (или `SEASON_START` в `.env`).
//!
//! Данные прошлых сезонов из базы не удаляются: статистика просто считается с начала текущего.

use serde_json::Value;

/// Откуда взято начало сезона.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SeasonSource {
    Client,
    Matches,
    Default,
}

impl SeasonSource {
    pub fn as_str(self) -> &'static str {
        match self {
            SeasonSource::Client => "клиент LoL",
            SeasonSource::Matches => "версии матчей",
            SeasonSource::Default => "значение по умолчанию",
        }
    }
}

/// Сезон из клиента: начало (unix ms) и номер, если клиент его сообщил.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LcuSeason {
    pub start_ms: i64,
    pub season_id: Option<i64>,
}

/// Правдоподобная дата: после 2020 года и не в будущем (с запасом сутки).
fn plausible(ms: i64, now_ms: i64) -> bool {
    ms > 1_577_836_800_000 && ms <= now_ms + 86_400_000
}

fn num(v: &Value) -> Option<i64> {
    v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)).or_else(|| v.as_str()?.parse().ok())
}

/// Ответ клиента → начало текущего сезона. Понимает:
/// - `/lol-season/v1/season/product/LOL`: `{ seasonId, seasonStart, seasonEnd, isActive, … }`;
/// - `/lol-ranked/v1/splits-config`: `{ currentSeasonId, splits: [{ startTimeMillis, … }] }` — начало сезона =
///   начало первого сплита (или `currentSeasonStart`, если есть).
///
/// Время в мс; если пришло в секундах — переводится. Неправдоподобные даты отбрасываются.
pub fn parse_lcu_season(v: &Value, now_ms: i64) -> Option<LcuSeason> {
    let to_ms = |x: i64| if x < 100_000_000_000 { x * 1000 } else { x };
    let id = ["seasonId", "currentSeasonId"].iter().find_map(|k| v.get(*k).and_then(num)).filter(|&i| i > 0);
    let direct = ["seasonStart", "currentSeasonStart", "seasonStartTime", "startTime"]
        .iter()
        .find_map(|k| v.get(*k).and_then(num))
        .map(to_ms)
        .filter(|&ms| plausible(ms, now_ms));
    let from_splits = v.get("splits").and_then(Value::as_array).and_then(|splits| {
        splits
            .iter()
            .filter_map(|s| ["startTimeMillis", "startTime", "splitStart"].iter().find_map(|k| s.get(*k).and_then(num)).map(to_ms))
            .filter(|&ms| plausible(ms, now_ms))
            .min()
    });
    let start_ms = direct.or(from_splits)?;
    Some(LcuSeason { start_ms, season_id: id })
}

/// Матчи в базе: (начало матча, первое число версии) → начало сезона с самым большим числом.
/// None — матчей прошлого сезона в базе нет (переход не виден) или матчей нет вовсе.
pub fn from_versions(rows: &[(i64, i64)]) -> Option<i64> {
    let newest = rows.iter().map(|r| r.1).max()?;
    if !rows.iter().any(|r| r.1 < newest) {
        return None;
    }
    rows.iter().filter(|r| r.1 == newest).map(|r| r.0).min()
}

/// unix ms → `YYYY-MM-DD` (UTC) — для логов.
pub fn date(ms: i64) -> String {
    // civil_from_days (Howard Hinnant)
    let z = ms.div_euclid(86_400_000) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Первое число `gameVersion`/`patch` (`16.1.712.3311` или `16.1` → 16).
pub fn major(version: &str) -> Option<i64> {
    version.split('.').next()?.trim().parse().ok()
}

/// Сколько клиентская дата может «отстать» от смены версий, чтобы считать её устаревшей (прошлый сезон, сохранённый
/// год назад): тогда новее — версии матчей.
const STALE_CLIENT_MS: i64 = 30 * 86_400_000;

/// Итоговое начало сезона: клиент → версии матчей → по умолчанию.
pub fn choose(client: Option<i64>, matches: Option<i64>, fallback: i64) -> (i64, SeasonSource) {
    match (client, matches) {
        // Клиент сохранил дату прошлого сезона, а в матчах уже новое число версии.
        (Some(c), Some(m)) if m > c + STALE_CLIENT_MS => (m, SeasonSource::Matches),
        (Some(c), _) => (c, SeasonSource::Client),
        // Новое число версии появилось намного позже константы — константа от прошлого сезона. Если близко, точнее
        // константа: первый матч новой версии — это первая игра игрока в сезоне, а не его начало.
        (None, Some(m)) if m > fallback + STALE_CLIENT_MS => (m, SeasonSource::Matches),
        _ => (fallback, SeasonSource::Default),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOW: i64 = 1_796_700_000_000; // 2026-12
    const JAN8: i64 = 1_767_830_400_000; // 2026-01-08

    #[test]
    fn season_product_format() {
        let v = json!({ "seasonId": 16, "seasonStart": JAN8, "seasonEnd": 1_799_000_000_000i64, "isActive": true });
        assert_eq!(parse_lcu_season(&v, NOW), Some(LcuSeason { start_ms: JAN8, season_id: Some(16) }));
    }

    #[test]
    fn splits_format_and_seconds() {
        let v = json!({ "currentSeasonId": 16, "splits": [
            { "splitId": 2, "startTimeMillis": 1_778_000_000_000i64 },
            { "splitId": 1, "startTimeMillis": JAN8 },
            { "splitId": 3, "startTimeMillis": 1_799_999_999_000i64 } // в будущем — не считается
        ]});
        assert_eq!(parse_lcu_season(&v, NOW).unwrap().start_ms, JAN8);
        // Секунды вместо мс.
        let v = json!({ "seasonStart": JAN8 / 1000 });
        assert_eq!(parse_lcu_season(&v, NOW).unwrap().start_ms, JAN8);
    }

    #[test]
    fn junk_is_ignored() {
        assert_eq!(parse_lcu_season(&json!({}), NOW), None);
        assert_eq!(parse_lcu_season(&json!({ "seasonStart": 0 }), NOW), None);
        assert_eq!(parse_lcu_season(&json!({ "seasonStart": NOW + 10 * 86_400_000 }), NOW), None);
    }

    #[test]
    fn version_change_marks_season_start() {
        let rows = [(JAN8 - 5_000_000, 15), (JAN8 + 3_600_000, 16), (JAN8 + 90_000_000, 16), (JAN8 - 90_000_000, 15)];
        assert_eq!(from_versions(&rows), Some(JAN8 + 3_600_000));
        // Только матчи нового сезона — переход не виден.
        assert_eq!(from_versions(&[(JAN8 + 1, 16), (JAN8 + 2, 16)]), None);
        assert_eq!(from_versions(&[]), None);
        assert_eq!(major("16.1.712.3311"), Some(16));
        assert_eq!(major("15.24"), Some(15));
        assert_eq!(major("abc"), None);
        assert_eq!(date(JAN8), "2026-01-08");
    }

    #[test]
    fn choose_priority() {
        let next_year = JAN8 + 365 * 86_400_000;
        // Клиент точнее всего.
        assert_eq!(choose(Some(JAN8), Some(JAN8 + 3_600_000), 0), (JAN8, SeasonSource::Client));
        // Дата клиента с прошлого года, а матчи уже нового сезона.
        assert_eq!(choose(Some(JAN8), Some(next_year), 0), (next_year, SeasonSource::Matches));
        // Без клиента: матчи нового сезона новее константы.
        assert_eq!(choose(None, Some(next_year), JAN8), (next_year, SeasonSource::Matches));
        // Ничего нет — константа.
        assert_eq!(choose(None, None, JAN8), (JAN8, SeasonSource::Default));
    }
}
