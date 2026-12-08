//! Приоритетная очередь запросов поверх лимитера.
//!
//! P0 интерактив (кнопки, поиск, раскрытие матча) > P1 лайв (spectator, снимки LP, лайв-игра) > P2 профиль
//! (автообновление) > P3 фоновая докачка сезона. Очередь всегда отдаёт слот самому срочному ожидающему; кроме того,
//! P1 и P2 не занимают последние 10%, а P3 — 20% каждого окна: этот запас держим для запросов, которые придут позже.
//! Без запаса лайв-игра (около сотни запросов разом) заняла бы всё окно 2 мин, и клик пользователя ждал бы его конца.
//!
//! Очередь своя у каждого хоста ([`Host`]), как и окна лимита: ждущий `europe` не задерживает `euw1`.

use std::cmp::Ordering;
use std::collections::BinaryHeap;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tokio::sync::{oneshot, Notify};
use tokio::time::{sleep_until, Duration, Instant};

use super::ratelimit::{Gate, Host, Limit, RateHeaders, RateLimiter};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
pub enum Priority {
    /// P0: пользователь ждёт ответа прямо сейчас.
    Interactive = 0,
    /// P1: текущая игра, снимки LP.
    Live = 1,
    /// P2: автообновление профилей.
    Profile = 2,
    /// P3: фоновая докачка сезона.
    Background = 3,
}

impl Priority {
    /// Какой процент каждого окна этот приоритет оставляет свободным для более срочных.
    pub fn reserve_pct(self) -> u32 {
        match self {
            Priority::Interactive => 0,
            Priority::Live | Priority::Profile => 10,
            Priority::Background => 20,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Priority::Interactive => "P0",
            Priority::Live => "P1",
            Priority::Profile => "P2",
            Priority::Background => "P3",
        }
    }
}

struct Waiter {
    prio: Priority,
    seq: u64,
    method: String,
    tx: oneshot::Sender<()>,
}

impl PartialEq for Waiter {
    fn eq(&self, o: &Self) -> bool {
        self.prio == o.prio && self.seq == o.seq
    }
}
impl Eq for Waiter {}
impl PartialOrd for Waiter {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for Waiter {
    /// BinaryHeap — max-heap: «больше» тот, кто срочнее (меньший приоритет), при равенстве — кто раньше пришёл.
    fn cmp(&self, o: &Self) -> Ordering {
        o.prio.cmp(&self.prio).then_with(|| o.seq.cmp(&self.seq))
    }
}

struct State {
    limiter: RateLimiter,
    /// Очереди по хостам, порядок — [`Host::ALL`].
    queues: [BinaryHeap<Waiter>; 2],
    seq: u64,
    granted: [u64; 4],
}

/// Снимок для UI (событие `rate-status`).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RateStatus {
    pub windows: Vec<WindowUsage>,
    /// Ждут слота: [P0, P1, P2, P3].
    pub queued: [u32; 4],
    /// Отправлено с запуска: [P0, P1, P2, P3].
    pub sent: [u64; 4],
    pub total: u64,
    /// Сколько секунд ещё действует Retry-After.
    pub blocked_secs: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WindowUsage {
    /// `europe` | `euw1`.
    pub host: &'static str,
    pub window_secs: u64,
    pub limit: u32,
    pub used: u32,
}

pub struct Scheduler {
    state: Mutex<State>,
    notify: Notify,
}

impl Scheduler {
    pub fn new(limits: Vec<Limit>) -> Arc<Self> {
        Arc::new(Scheduler {
            state: Mutex::new(State { limiter: RateLimiter::new(limits), queues: Default::default(), seq: 0, granted: [0; 4] }),
            notify: Notify::new(),
        })
    }

    /// Запустить диспетчер. Нужен работающий рантайм tokio.
    pub fn start(self: &Arc<Self>) {
        let me = Arc::clone(self);
        tokio::spawn(async move { me.dispatch().await });
    }

    pub fn with_limiter<R>(&self, f: impl FnOnce(&mut RateLimiter) -> R) -> R {
        let mut st = self.state.lock().unwrap();
        let r = f(&mut st.limiter);
        drop(st);
        self.notify.notify_one();
        r
    }

    /// Дождаться слота. После ответа обязательно вызвать [`Scheduler::complete`].
    pub async fn acquire(&self, prio: Priority, method: &str) {
        let (tx, rx) = oneshot::channel();
        {
            let mut st = self.state.lock().unwrap();
            st.seq += 1;
            let seq = st.seq;
            st.queues[Host::of(method).index()].push(Waiter { prio, seq, method: method.to_string(), tx });
        }
        self.notify.notify_one();
        // Диспетчер живёт столько же, сколько планировщик: ошибка тут означает остановку приложения.
        let _ = rx.await;
    }

    /// Запрос завершён: передать заголовки ответа лимитеру (None — ответа нет, сеть оборвалась).
    pub fn complete(&self, method: &str, headers: Option<&RateHeaders>) {
        self.state.lock().unwrap().limiter.observe(method, headers, Instant::now());
        self.notify.notify_one();
    }

    pub fn status(&self) -> RateStatus {
        let st = self.state.lock().unwrap();
        let now = Instant::now();
        let mut queued = [0u32; 4];
        for w in st.queues.iter().flat_map(|q| q.iter()) {
            queued[w.prio as usize] += 1;
        }
        let windows = |host: Host| {
            st.limiter.usage(host, now).into_iter().map(move |(l, used)| WindowUsage { host: host.name(), window_secs: l.window.as_secs(), limit: l.count, used })
        };
        RateStatus {
            windows: Host::ALL.into_iter().flat_map(windows).collect(),
            queued,
            sent: st.granted,
            total: st.limiter.total_sent(),
            blocked_secs: st.limiter.blocked_for(now).as_secs(),
        }
    }

    async fn dispatch(&self) {
        loop {
            let wake: Option<Instant> = {
                let mut st = self.state.lock().unwrap();
                let now = Instant::now();
                let mut wake: Option<Instant> = None;
                let mut granted = false;
                // У каждого хоста свой первый в очереди; проспать можно до ближайшего освобождения.
                for host in Host::ALL {
                    let i = host.index();
                    // Отменённые ожидания (задача снята) не должны занимать слоты.
                    while st.queues[i].peek().is_some_and(|w| w.tx.is_closed()) {
                        st.queues[i].pop();
                    }
                    let Some(top) = st.queues[i].peek() else { continue };
                    let gate = st.limiter.gate(&top.method, now, top.prio.reserve_pct());
                    match gate {
                        Gate::Now => {
                            let w = st.queues[i].pop().expect("peek");
                            st.limiter.record(&w.method, now);
                            st.granted[w.prio as usize] += 1;
                            let _ = w.tx.send(());
                            granted = true;
                        }
                        Gate::After(d) => {
                            let at = now + d.max(Duration::from_millis(1));
                            wake = Some(wake.map_or(at, |t| t.min(at)));
                        }
                        Gate::Probe => {}
                    }
                }
                if granted {
                    continue;
                }
                wake
            };
            match wake {
                Some(t) => {
                    tokio::select! {
                        _ = sleep_until(t) => {}
                        _ = self.notify.notified() => {}
                    }
                }
                None => self.notify.notified().await,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    /// Сервер Riot в миниатюре: фиксированные «корзины», как у настоящего API (окно стартует с первого запроса).
    struct FakeRiot {
        limits: Vec<(u32, u64)>,
        buckets: HashMap<u64, (Instant, u32)>,
        arrivals: Vec<Instant>,
    }

    impl FakeRiot {
        fn new() -> Self {
            FakeRiot { limits: vec![(20, 1), (100, 120)], buckets: HashMap::new(), arrivals: Vec::new() }
        }

        fn handle(&mut self, now: Instant) -> RateHeaders {
            self.arrivals.push(now);
            let mut over = false;
            let mut counts = Vec::new();
            for &(limit, w) in &self.limits {
                let b = self.buckets.entry(w).or_insert((now, 0));
                if now >= b.0 + Duration::from_secs(w) {
                    *b = (now, 0);
                }
                b.1 += 1;
                over |= b.1 > limit;
                counts.push(format!("{}:{}", b.1, w));
            }
            RateHeaders {
                status: if over { 429 } else { 200 },
                app_limit: Some("20:1,100:120".into()),
                app_count: Some(counts.join(",")),
                method_limit: Some("2000:10".into()),
                method_count: Some("1:10".into()),
                retry_after: over.then_some(1),
                limit_type: over.then(|| "application".into()),
            }
        }
    }

    fn max_in_window(times: &[Instant], window: Duration) -> usize {
        let mut best = 0;
        for (i, &t) in times.iter().enumerate() {
            let n = times[i..].iter().take_while(|&&x| x < t + window).count();
            best = best.max(n);
        }
        best
    }

    /// Главный тест лимитера: 150 запросов не превышают 20 / 1 с и 100 / 2 мин, сервер ни разу не отвечает 429.
    #[tokio::test(start_paused = true)]
    async fn simulated_150_requests_respect_both_windows() {
        let sched = Scheduler::new(vec![Limit::new(20, 1), Limit::new(100, 120)]);
        sched.start();
        let server = Arc::new(Mutex::new(FakeRiot::new()));
        let start = Instant::now();

        let mut tasks = Vec::new();
        for i in 0..150u32 {
            let sched = sched.clone();
            let server = server.clone();
            let prio = [Priority::Interactive, Priority::Live, Priority::Profile][(i % 3) as usize];
            tasks.push(tokio::spawn(async move {
                sched.acquire(prio, "match-v5").await;
                // Сетевая задержка до сервера и обратно.
                tokio::time::sleep(Duration::from_millis(30 + (i as u64 % 7) * 10)).await;
                let h = server.lock().unwrap().handle(Instant::now());
                tokio::time::sleep(Duration::from_millis(30)).await;
                sched.complete("match-v5", Some(&h));
                h.status
            }));
        }
        let mut statuses = Vec::new();
        for t in tasks {
            statuses.push(t.await.unwrap());
        }

        let arrivals = server.lock().unwrap().arrivals.clone();
        assert_eq!(arrivals.len(), 150);
        assert!(statuses.iter().all(|&s| s == 200), "сервер ответил 429");
        assert!(max_in_window(&arrivals, Duration::from_secs(1)) <= 20);
        assert!(max_in_window(&arrivals, Duration::from_secs(120)) <= 100);
        // 101-й запрос не раньше, чем через 2 минуты после первого: лимитер не простаивает зря и не спешит.
        let elapsed = Instant::now() - start;
        assert!(elapsed >= Duration::from_secs(120), "слишком быстро: {elapsed:?}");
        assert!(elapsed < Duration::from_secs(130), "слишком медленно: {elapsed:?}");
        assert_eq!(sched.status().total, 150);
    }

    #[tokio::test(start_paused = true)]
    async fn retry_after_is_respected() {
        let sched = Scheduler::new(vec![Limit::new(20, 1), Limit::new(100, 120)]);
        sched.with_limiter(|l| l.assume_synced());
        sched.start();

        sched.acquire(Priority::Interactive, "league-v4").await;
        let t429 = Instant::now();
        let h = RateHeaders { status: 429, retry_after: Some(5), limit_type: Some("application".into()), ..Default::default() };
        sched.complete("league-v4", Some(&h));

        // Любой следующий запрос (даже другой метод и высший приоритет) ждёт Retry-After.
        sched.acquire(Priority::Interactive, "summoner-v4").await;
        let waited = Instant::now() - t429;
        assert!(waited >= Duration::from_secs(5), "ждали только {waited:?}");
        assert!(waited < Duration::from_secs(6));
        sched.complete("summoner-v4", None);
    }

    /// Забитое окно `europe` не задерживает `euw1`: у хостов свои окна и очереди.
    #[tokio::test(start_paused = true)]
    async fn full_europe_does_not_hold_euw1() {
        let sched = Scheduler::new(vec![Limit::new(20, 1), Limit::new(100, 120)]);
        sched.with_limiter(|l| l.assume_synced());
        sched.start();
        let start = Instant::now();

        // Лайв-игра: 99 запросов матчей, а приоритету P1 в окне доступно 90.
        let matches: Vec<_> = (0..99)
            .map(|_| {
                let s = sched.clone();
                tokio::spawn(async move {
                    s.acquire(Priority::Live, "match-v5.match").await;
                    s.complete("match-v5.match", None);
                    Instant::now()
                })
            })
            .collect();
        tokio::time::sleep(Duration::from_secs(10)).await;

        // Ранги того же приоритета, пришедшие позже, не стоят за матчами.
        let t = Instant::now();
        for _ in 0..9 {
            sched.acquire(Priority::Live, "league-v4.by-puuid").await;
            sched.complete("league-v4.by-puuid", None);
        }
        assert!(Instant::now() - t < Duration::from_secs(1));

        let st = sched.status();
        let used = |host: &str| st.windows.iter().find(|w| w.host == host && w.window_secs == 120).map(|w| w.used);
        assert_eq!(used("europe"), Some(90));
        assert_eq!(used("euw1"), Some(9));
        assert_eq!(st.queued[Priority::Live as usize], 9, "9 матчей ждут окна europe");

        let mut last = start;
        for m in matches {
            last = last.max(m.await.unwrap());
        }
        assert!(last - start >= Duration::from_secs(120));
    }

    #[tokio::test(start_paused = true)]
    async fn background_yields_to_interactive() {
        let sched = Scheduler::new(vec![Limit::new(20, 1), Limit::new(100, 120)]);
        sched.with_limiter(|l| l.assume_synced());
        sched.start();
        let order = Arc::new(Mutex::new(Vec::new()));

        let mut tasks = Vec::new();
        for i in 0..100 {
            let (s, o) = (sched.clone(), order.clone());
            tasks.push(tokio::spawn(async move {
                s.acquire(Priority::Background, "match-v5").await;
                o.lock().unwrap().push(("bg", i, Instant::now()));
                s.complete("match-v5", None);
            }));
        }
        // Пусть фон поработает 10 секунд (успеет выбрать свои 80% окна), затем приходит пользователь.
        tokio::time::sleep(Duration::from_secs(10)).await;
        let t_click = Instant::now();
        for i in 0..5 {
            let (s, o) = (sched.clone(), order.clone());
            tasks.push(tokio::spawn(async move {
                s.acquire(Priority::Interactive, "account-v1").await;
                o.lock().unwrap().push(("ui", i, Instant::now()));
                s.complete("account-v1", None);
            }));
        }
        for t in tasks {
            t.await.unwrap();
        }
        let order = order.lock().unwrap();
        // Фон не съел резерв: 80 фоновых за первые секунды, дальше ждёт окна, а 5 интерактивных проходят сразу.
        let ui: Vec<_> = order.iter().filter(|e| e.0 == "ui").collect();
        assert_eq!(ui.len(), 5);
        for e in &ui {
            assert!(e.2 - t_click < Duration::from_secs(1), "интерактивный запрос ждал {:?}", e.2 - t_click);
        }
        let bg_before_click = order.iter().filter(|e| e.0 == "bg" && e.2 < t_click).count();
        assert_eq!(bg_before_click, 80, "фон должен оставить 20% окна");
    }
}
