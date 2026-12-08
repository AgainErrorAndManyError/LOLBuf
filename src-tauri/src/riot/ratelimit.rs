//! Лимитер запросов Riot API.
//!
//! - Локальный журнал отправок в скользящих окнах (по умолчанию 20 / 1 с и 100 / 2 мин из `.env`).
//!   Скользящее окно строже фиксированных «корзин» Riot, поэтому превысить лимит сервера своими силами нельзя.
//! - Окна приложения свои у каждого хоста ([`Host`]): Riot считает лимит ключа на `europe` и на `euw1`
//!   независимо. Журнал, заголовки счётчиков, пробный запрос и пауза после 429 — тоже по хостам.
//! - Заголовки ответа:
//!   * `X-App-Rate-Limit` / `X-Method-Rate-Limit` — настоящие лимиты ключа и метода (берётся минимум с `.env`);
//!   * `X-App-Rate-Limit-Count` / `X-Method-Rate-Limit-Count` — сколько сервер уже насчитал. Если больше, чем у нас
//!     (перезапуск приложения, второй процесс), дописываем «фантомные» отправки, чтобы не упереться в 429;
//!   * `Retry-After` при 429 — блокирует приложение или метод до указанного момента.
//! - Пока не пришёл первый ответ с заголовками, в полёте держим только один запрос (сначала узнаём счётчик сервера).
//!
//! Время передаётся параметром: в тестах используется виртуальное время tokio.

use std::collections::{HashMap, VecDeque};
use tokio::time::{Duration, Instant};

/// Запас на сетевую задержку: окно считаем чуть длиннее, чем у сервера.
const MARGIN: Duration = Duration::from_millis(75);

/// Хост Riot API: на каждом свой счётчик лимита приложения.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Host {
    /// Региональный: account-v1, match-v5.
    Europe,
    /// Платформа EUW: summoner-v4, league-v4, spectator-v5, champion-mastery-v4.
    Euw1,
}

impl Host {
    pub const ALL: [Host; 2] = [Host::Europe, Host::Euw1];

    /// Хост по имени метода (`match-v5.match`). Должен совпадать с `Route`, который метод получает в `client.rs`:
    /// новый метод регионального API нужно добавить сюда.
    pub fn of(method: &str) -> Host {
        match method.split('.').next() {
            Some("account-v1" | "match-v5") => Host::Europe,
            _ => Host::Euw1,
        }
    }

    pub fn index(self) -> usize {
        self as usize
    }

    pub fn name(self) -> &'static str {
        match self {
            Host::Europe => "europe",
            Host::Euw1 => "euw1",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Limit {
    pub count: u32,
    pub window: Duration,
}

impl Limit {
    pub fn new(count: u32, window_secs: u64) -> Self {
        Limit { count, window: Duration::from_secs(window_secs) }
    }
}

/// Разбор `20:1,100:120` → лимиты (или счётчики) по окнам.
pub fn parse_pairs(s: &str) -> Vec<(u32, u64)> {
    s.split(',')
        .filter_map(|p| {
            let (a, b) = p.trim().split_once(':')?;
            Some((a.trim().parse().ok()?, b.trim().parse().ok()?))
        })
        .collect()
}

/// Заголовки ответа, нужные лимитеру. Заполняет клиент.
#[derive(Debug, Clone, Default)]
pub struct RateHeaders {
    pub status: u16,
    pub app_limit: Option<String>,
    pub app_count: Option<String>,
    pub method_limit: Option<String>,
    pub method_count: Option<String>,
    pub retry_after: Option<u64>,
    /// `X-Rate-Limit-Type`: application | method | service.
    pub limit_type: Option<String>,
}

/// Журнал отправок и набор лимитов для одного «ведра»: всё приложение или один метод API.
#[derive(Debug, Default)]
struct Bucket {
    limits: Vec<Limit>,
    log: VecDeque<Instant>,
    blocked_until: Option<Instant>,
}

impl Bucket {
    fn longest(&self) -> Duration {
        self.limits.iter().map(|l| l.window).max().unwrap_or(Duration::from_secs(120))
    }

    fn prune(&mut self, now: Instant) {
        let keep = self.longest().max(Duration::from_secs(120)) + MARGIN;
        while let Some(&t) = self.log.front() {
            if t + keep <= now {
                self.log.pop_front();
            } else {
                break;
            }
        }
    }

    /// Сколько отправок попадает в окно длиной `window`, заканчивающееся сейчас.
    fn count_in(&self, now: Instant, window: Duration) -> usize {
        // Журнал отсортирован по времени: ищем первую запись, которая ещё в окне.
        let first = self.log.partition_point(|&t| t + window + MARGIN <= now);
        self.log.len() - first
    }

    /// Через сколько можно отправить, оставив `reserve_pct` процентов каждого окна для более срочных запросов.
    fn wait(&self, now: Instant, reserve_pct: u32) -> Duration {
        let mut wait = Duration::ZERO;
        if let Some(b) = self.blocked_until {
            wait = wait.max(b.saturating_duration_since(now));
        }
        for l in &self.limits {
            let reserve = l.count * reserve_pct / 100;
            let cap = l.count.saturating_sub(reserve).max(1) as usize;
            let n = self.count_in(now, l.window);
            if n >= cap {
                // Нужно, чтобы из окна ушли (n - cap + 1) самых старых отправок.
                let idx = self.log.len() - cap;
                let free_at = self.log[idx] + l.window + MARGIN;
                wait = wait.max(free_at.saturating_duration_since(now));
            }
        }
        wait
    }

    fn record(&mut self, now: Instant) {
        self.prune(now);
        // Порядок важен для partition_point: время не идёт назад.
        let t = self.log.back().map_or(now, |&last| last.max(now));
        self.log.push_back(t);
    }

    /// Сервер насчитал больше, чем мы: дописываем недостающие отправки «сейчас».
    fn sync_counts(&mut self, counts: &[(u32, u64)], now: Instant) {
        let mut counts = counts.to_vec();
        counts.sort_by_key(|&(_, w)| std::cmp::Reverse(w));
        for (c, w) in counts {
            let local = self.count_in(now, Duration::from_secs(w));
            for _ in local..c as usize {
                self.record(now);
            }
        }
    }

    fn block(&mut self, until: Instant) {
        self.blocked_until = Some(self.blocked_until.map_or(until, |b| b.max(until)));
    }
}

/// Ответ лимитера: когда можно отправить запрос.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gate {
    Now,
    After(Duration),
    /// Ждём ответа на пробный запрос (счётчик сервера ещё неизвестен).
    Probe,
}

/// Лимит приложения на одном хосте.
#[derive(Debug, Default)]
struct App {
    bucket: Bucket,
    /// Уже видели заголовки счётчиков от сервера.
    synced: bool,
    /// Отправлено, но ответ ещё не обработан.
    outstanding: u32,
}

#[derive(Debug)]
pub struct RateLimiter {
    config_limits: Vec<Limit>,
    /// По одному на хост, порядок — [`Host::ALL`].
    apps: [App; 2],
    methods: HashMap<String, Bucket>,
    total_sent: u64,
}

impl RateLimiter {
    pub fn new(config_limits: Vec<Limit>) -> Self {
        let apps = Host::ALL.map(|_| App { bucket: Bucket { limits: config_limits.clone(), ..Default::default() }, ..Default::default() });
        RateLimiter { config_limits, apps, methods: HashMap::new(), total_sent: 0 }
    }

    /// Считать, что счётчик сервера известен (тесты, или когда точно знаем, что ключ свежий).
    pub fn assume_synced(&mut self) {
        for app in &mut self.apps {
            app.synced = true;
        }
    }

    /// После «Перечитать .env»: новые лимиты из конфига, журнал сохраняется.
    pub fn set_config_limits(&mut self, limits: Vec<Limit>) {
        for app in &mut self.apps {
            app.bucket.limits = limits.clone();
        }
        self.config_limits = limits;
    }

    pub fn gate(&self, method: &str, now: Instant, reserve_pct: u32) -> Gate {
        let app = &self.apps[Host::of(method).index()];
        if !app.synced && app.outstanding > 0 {
            return Gate::Probe;
        }
        let mut wait = app.bucket.wait(now, reserve_pct);
        if let Some(m) = self.methods.get(method) {
            wait = wait.max(m.wait(now, reserve_pct));
        }
        if wait.is_zero() {
            Gate::Now
        } else {
            Gate::After(wait)
        }
    }

    pub fn record(&mut self, method: &str, now: Instant) {
        let app = &mut self.apps[Host::of(method).index()];
        app.bucket.record(now);
        app.outstanding += 1;
        self.methods.entry(method.to_string()).or_default().record(now);
        self.total_sent += 1;
    }

    /// Ответ получен (или запрос оборвался — тогда `headers = None`).
    pub fn observe(&mut self, method: &str, headers: Option<&RateHeaders>, now: Instant) {
        let app = &mut self.apps[Host::of(method).index()];
        app.outstanding = app.outstanding.saturating_sub(1);
        let Some(h) = headers else { return };

        if let Some(l) = &h.app_limit {
            let server = parse_pairs(l);
            if !server.is_empty() {
                // Минимум из лимитов сервера и .env по совпадающим окнам; окна только из .env тоже остаются.
                let mut merged: Vec<Limit> = server.iter().map(|&(c, w)| Limit::new(c, w)).collect();
                for cl in &self.config_limits {
                    match merged.iter_mut().find(|m| m.window == cl.window) {
                        Some(m) => m.count = m.count.min(cl.count),
                        None => merged.push(*cl),
                    }
                }
                app.bucket.limits = merged;
            }
        }
        if let Some(c) = &h.app_count {
            let counts = parse_pairs(c);
            if !counts.is_empty() {
                app.bucket.sync_counts(&counts, now);
                app.synced = true;
            }
        }
        let bucket = self.methods.entry(method.to_string()).or_default();
        if let Some(l) = &h.method_limit {
            let server = parse_pairs(l);
            if !server.is_empty() {
                bucket.limits = server.iter().map(|&(c, w)| Limit::new(c, w)).collect();
            }
        }
        if let Some(c) = &h.method_count {
            bucket.sync_counts(&parse_pairs(c), now);
        }

        if h.status == 429 {
            let secs = h.retry_after.unwrap_or(1).max(1);
            let until = now + Duration::from_secs(secs);
            match h.limit_type.as_deref() {
                Some("method") => bucket.block(until),
                // «service» — перегрузка конкретного сервиса Riot, не наш лимит: ждёт только этот запрос (см. client).
                Some("service") | None => {}
                _ => app.bucket.block(until),
            }
        }
    }

    /// Использование окон приложения на хосте: (лимит, занято сейчас).
    pub fn usage(&self, host: Host, now: Instant) -> Vec<(Limit, u32)> {
        let bucket = &self.apps[host.index()].bucket;
        bucket.limits.iter().map(|l| (*l, bucket.count_in(now, l.window) as u32)).collect()
    }

    pub fn total_sent(&self) -> u64 {
        self.total_sent
    }

    /// Самая долгая пауза Retry-After среди хостов.
    pub fn blocked_for(&self, now: Instant) -> Duration {
        let blocked = self.apps.iter().filter_map(|a| a.bucket.blocked_until);
        blocked.map(|b| b.saturating_duration_since(now)).max().unwrap_or(Duration::ZERO)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn limiter() -> RateLimiter {
        let mut l = RateLimiter::new(vec![Limit::new(20, 1), Limit::new(100, 120)]);
        l.assume_synced();
        l
    }

    #[test]
    fn parses_header_pairs() {
        assert_eq!(parse_pairs("20:1,100:120"), vec![(20, 1), (100, 120)]);
        assert_eq!(parse_pairs("1:1, 3:120"), vec![(1, 1), (3, 120)]);
        assert!(parse_pairs("").is_empty());
    }

    #[test]
    fn second_window_blocks_21st_request() {
        let mut l = limiter();
        let t0 = Instant::now();
        for _ in 0..20 {
            assert_eq!(l.gate("m", t0, 0), Gate::Now);
            l.record("m", t0);
            l.observe("m", None, t0);
        }
        match l.gate("m", t0, 0) {
            Gate::After(d) => assert!(d >= Duration::from_secs(1) && d <= Duration::from_secs(1) + MARGIN),
            g => panic!("ожидали ожидание, получили {g:?}"),
        }
        assert_eq!(l.gate("m", t0 + Duration::from_secs(1) + MARGIN, 0), Gate::Now);
    }

    #[test]
    fn server_count_adds_phantoms() {
        let mut l = limiter();
        let t0 = Instant::now();
        l.record("m", t0);
        // Сервер помнит 95 запросов за 2 минуты (например, до перезапуска приложения).
        let h = RateHeaders { status: 200, app_limit: Some("20:1,100:120".into()), app_count: Some("1:1,95:120".into()), ..Default::default() };
        l.observe("m", Some(&h), t0);
        let t1 = t0 + Duration::from_secs(2);
        for _ in 0..5 {
            assert_eq!(l.gate("m", t1, 0), Gate::Now);
            l.record("m", t1);
            l.observe("m", None, t1);
        }
        assert!(matches!(l.gate("m", t1, 0), Gate::After(_)));
    }

    #[test]
    fn header_limit_lowers_config() {
        let mut l = limiter();
        let t0 = Instant::now();
        l.record("m", t0);
        let h = RateHeaders { status: 200, app_limit: Some("10:1,50:120".into()), app_count: Some("1:1,1:120".into()), ..Default::default() };
        l.observe("m", Some(&h), t0);
        let u = l.usage(Host::of("m"), t0);
        assert!(u.iter().any(|(lim, _)| lim.count == 10 && lim.window == Duration::from_secs(1)));
        assert!(u.iter().any(|(lim, _)| lim.count == 50 && lim.window == Duration::from_secs(120)));
    }

    #[test]
    fn probe_until_first_response() {
        let mut l = RateLimiter::new(vec![Limit::new(20, 1)]);
        let t0 = Instant::now();
        assert_eq!(l.gate("m", t0, 0), Gate::Now);
        l.record("m", t0);
        assert_eq!(l.gate("m", t0, 0), Gate::Probe);
        let h = RateHeaders { status: 200, app_count: Some("1:1".into()), ..Default::default() };
        l.observe("m", Some(&h), t0);
        assert_eq!(l.gate("m", t0, 0), Gate::Now);
    }

    #[test]
    fn retry_after_blocks_app() {
        let mut l = limiter();
        let t0 = Instant::now();
        l.record("m", t0);
        let h = RateHeaders { status: 429, retry_after: Some(7), limit_type: Some("application".into()), ..Default::default() };
        l.observe("m", Some(&h), t0);
        assert_eq!(l.gate("other", t0, 0), Gate::After(Duration::from_secs(7)));
        assert_eq!(l.gate("other", t0 + Duration::from_secs(7), 0), Gate::Now);
    }

    #[test]
    fn method_429_blocks_only_method() {
        let mut l = limiter();
        let t0 = Instant::now();
        l.record("match", t0);
        let h = RateHeaders { status: 429, retry_after: Some(3), limit_type: Some("method".into()), ..Default::default() };
        l.observe("match", Some(&h), t0);
        assert!(matches!(l.gate("match", t0, 0), Gate::After(_)));
        assert_eq!(l.gate("league", t0, 0), Gate::Now);
    }

    #[test]
    fn methods_are_routed_to_hosts() {
        for m in ["account-v1.by-riot-id", "account-v1.by-puuid", "match-v5.ids", "match-v5.match"] {
            assert_eq!(Host::of(m), Host::Europe, "{m}");
        }
        for m in ["summoner-v4.by-puuid", "league-v4.by-puuid", "league-v4.apex", "champion-mastery-v4.by-puuid", "spectator-v5.active-game"] {
            assert_eq!(Host::of(m), Host::Euw1, "{m}");
        }
    }

    #[test]
    fn server_count_of_one_host_leaves_the_other_free() {
        let mut l = limiter();
        let t0 = Instant::now();
        l.record("match-v5.match", t0);
        // Окно europe занято целиком (по счётчику сервера).
        let h = RateHeaders { status: 200, app_count: Some("1:1,100:120".into()), ..Default::default() };
        l.observe("match-v5.match", Some(&h), t0);
        let t1 = t0 + Duration::from_secs(2);
        assert!(matches!(l.gate("match-v5.ids", t1, 0), Gate::After(_)));
        assert_eq!(l.gate("league-v4.by-puuid", t1, 0), Gate::Now);
        assert!(l.usage(Host::Euw1, t1).iter().all(|&(_, used)| used == 0));
    }

    #[test]
    fn application_429_blocks_only_its_host() {
        let mut l = limiter();
        let t0 = Instant::now();
        l.record("match-v5.match", t0);
        let h = RateHeaders { status: 429, retry_after: Some(7), limit_type: Some("application".into()), ..Default::default() };
        l.observe("match-v5.match", Some(&h), t0);
        assert_eq!(l.gate("match-v5.ids", t0, 0), Gate::After(Duration::from_secs(7)));
        assert_eq!(l.gate("league-v4.by-puuid", t0, 0), Gate::Now);
        assert_eq!(l.blocked_for(t0), Duration::from_secs(7));
    }

    #[test]
    fn each_host_probes_on_its_own() {
        let mut l = RateLimiter::new(vec![Limit::new(20, 1)]);
        let t0 = Instant::now();
        l.record("match-v5.ids", t0);
        assert_eq!(l.gate("match-v5.match", t0, 0), Gate::Probe);
        assert_eq!(l.gate("league-v4.by-puuid", t0, 0), Gate::Now);
    }

    #[test]
    fn reserve_keeps_headroom() {
        let mut l = limiter();
        let t0 = Instant::now();
        // 80 запросов за 2 минуты (по 10 в секунду, чтобы не упереться в секундное окно).
        for i in 0..80u64 {
            let t = t0 + Duration::from_millis(i * 100);
            l.record("m", t);
            l.observe("m", None, t);
        }
        let t = t0 + Duration::from_secs(10);
        // Фону (резерв 20%) нельзя, интерактиву можно.
        assert!(matches!(l.gate("m", t, 20), Gate::After(_)));
        assert_eq!(l.gate("m", t, 0), Gate::Now);
    }
}
