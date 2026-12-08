//! Клиент League of Legends (LCU API) — этап 4. Только чтение состояния клиента.
//!
//! - Подключение ([`run`]): процесс `LeagueClientUx.exe` или lockfile → HTTPS (GET) и WebSocket на `127.0.0.1`.
//!   Клиента нет — тихо проверяем раз в 5 с. Клиент перезапустился — подключаемся заново.
//! - Аккаунт: `/lol-summoner/v1/current-summoner` → Riot ID → свой аккаунт выбирается в приложении,
//!   новый — UI предлагает добавить (сами не добавляем).
//! - События игры (`/lol-gameflow/v1/gameflow-phase`) вместо опроса spectator: пока клиент подключён,
//!   опрос выключен ([`crate::sync::events::SpectatorPoller`]).
//!   - ChampSelect — снимок LP «до» из `/lol-ranked/v1/current-ranked-stats` (без запросов к Riot API);
//!   - InProgress — «Текущая игра» открывается сразу, составы — из spectator, как только он их отдаст;
//!   - WaitingForStats / PreEndOfGame / EndOfGame — ожидание матча в Match-V5, снимок LP «после», обновление профиля.
//! - Роли союзников: `myTeam[].assignedPosition` из выбора чемпионов ([`LcuPositions`]).
//!
//! Никаких POST/PUT/PATCH, никаких действий в клиенте и игре, без оверлея. Live Client Data API (порт 2999) не нужен.

pub mod conn;
pub mod discover;
pub mod model;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::Value;
use tokio::sync::Notify;

use self::conn::Http;
use self::discover::Credentials;
use self::model::{ranked_entries, ChampSelect, CurrentSummoner, Flow, FlowAction, GameflowSession, LivePlayer, Phase};
use crate::db::now_ms;
use crate::dto::{LcuAccountDto, LcuStatusDto};
use crate::emit::names;
use crate::error::{AppError, AppResult};
use crate::riot::dto::LeagueEntry;
use crate::riot::Priority;
use crate::state::Core;
use crate::sync::events::{apply_live, match_id_of, GameEvent};
use crate::sync::profile::{self, LocalData};
use crate::sync::roles::{PositionQuery, PositionSource};
use crate::sync::{live, lp};

const PATH_PHASE: &str = "/lol-gameflow/v1/gameflow-phase";
const PATH_SESSION: &str = "/lol-gameflow/v1/session";
const PATH_CHAMP_SELECT: &str = "/lol-champ-select/v1/session";
const PATH_SUMMONER: &str = "/lol-summoner/v1/current-summoner";
const PATH_RANKED: &str = "/lol-ranked/v1/current-ranked-stats";

/// На что подписываемся в WebSocket.
const EVENTS: [&str; 4] = [
    "OnJsonApiEvent_lol-gameflow_v1_gameflow-phase",
    "OnJsonApiEvent_lol-champ-select_v1_session",
    "OnJsonApiEvent_lol-summoner_v1_current-summoner",
    "OnJsonApiEvent_lol-ranked_v1_current-ranked-stats",
];

/// Как часто искать клиент, пока его нет (снимок процессов — миллисекунды, без сети).
const DISCOVER_EVERY: Duration = Duration::from_secs(5);
/// Сколько ждать, пока только что запущенный клиент поднимет API и загрузит игрока.
const READY_TIMEOUT: Duration = Duration::from_secs(180);
/// Платформа: приложение работает только с EUW.
const PLATFORM: &str = "EUW1";

pub fn match_id(game_id: i64) -> String {
    format!("{PLATFORM}_{game_id}")
}

/// Игрок клиента, сопоставленный с Riot API.
#[derive(Debug, Clone, PartialEq)]
struct Account {
    summoner: CurrentSummoner,
    /// PUUID Riot API (None — не нашли: нет ключа или сети).
    puuid: Option<String>,
    own: bool,
}

#[derive(Default)]
struct Inner {
    creds: Option<Credentials>,
    connected: bool,
    phase: Option<Phase>,
    account: Option<Account>,
    /// Последний выбор чемпионов (позиции союзников).
    champ_select: Option<ChampSelect>,
    /// Идущая игра по LCU: id и очередь.
    game: Option<(i64, i32)>,
    last_status: Option<LcuStatusDto>,
}

/// Состояние подключения к клиенту. Живёт в [`Core`].
pub struct LcuState {
    inner: Mutex<Inner>,
    http: Option<Http>,
    /// Клиент подключился или пропал: опрос spectator включается и выключается.
    pub changed: Notify,
}

impl Default for LcuState {
    fn default() -> Self {
        let http = Http::new().map_err(|e| log::warn!("LCU: TLS-клиент не создан: {e}")).ok();
        LcuState { inner: Mutex::new(Inner::default()), http, changed: Notify::new() }
    }
}

impl LcuState {
    /// Клиент LoL подключён (события игры идут из него, опрос spectator выключен).
    pub fn connected(&self) -> bool {
        self.inner.lock().unwrap().connected
    }

    /// Этот игрок (PUUID Riot API) сейчас вошёл в подключённый клиент.
    pub fn tracks(&self, puuid: &str) -> bool {
        let st = self.inner.lock().unwrap();
        st.connected && st.account.as_ref().and_then(|a| a.puuid.as_deref()) == Some(puuid)
    }

    /// Для игрока из клиента: `Some(Some(match_id))` — идёт игра, `Some(None)` — не в игре; `None` — клиент о нём не знает.
    pub fn tracked_game(&self, puuid: &str) -> Option<Option<String>> {
        let st = self.inner.lock().unwrap();
        let tracked = st.connected && st.account.as_ref().and_then(|a| a.puuid.as_deref()) == Some(puuid);
        tracked.then(|| st.game.map(|(g, _)| match_id(g)))
    }

    pub fn status(&self) -> LcuStatusDto {
        status_of(&self.inner.lock().unwrap())
    }

    fn update(&self, core: &Core, f: impl FnOnce(&mut Inner)) {
        let changed = {
            let mut st = self.inner.lock().unwrap();
            f(&mut st);
            let dto = status_of(&st);
            if st.last_status.as_ref() == Some(&dto) {
                None
            } else {
                st.last_status = Some(dto.clone());
                Some(dto)
            }
        };
        if let Some(dto) = changed {
            core.emitter.emit(names::LCU_STATUS, serde_json::to_value(&dto).unwrap_or_default());
        }
    }

    /// Аккаунт добавили в свои или убрали из них: если он сейчас в клиенте — обновить статус (UI выберет его
    /// или снова предложит добавить).
    pub fn own_changed(&self, core: &Core, puuid: &str, own: bool) {
        self.update(core, |st| {
            if let Some(a) = st.account.as_mut().filter(|a| a.puuid.as_deref() == Some(puuid)) {
                a.own = own;
            }
        });
    }

    fn creds(&self) -> Option<Credentials> {
        let st = self.inner.lock().unwrap();
        st.connected.then(|| st.creds.clone()).flatten()
    }
}

fn status_of(st: &Inner) -> LcuStatusDto {
    LcuStatusDto {
        connected: st.connected,
        phase: st.connected.then(|| st.phase.as_ref().map(|p| p.as_str().to_string())).flatten(),
        account: st.connected.then_some(()).and(st.account.as_ref()).map(|a| LcuAccountDto {
            puuid: a.puuid.clone(),
            game_name: a.summoner.game_name.clone(),
            tag_line: a.summoner.tag_line.clone(),
            profile_icon_id: a.summoner.profile_icon_id,
            summoner_level: a.summoner.summoner_level,
            own: a.own,
        }),
        game_id: st.connected.then_some(st.game).flatten().map(|(g, _)| match_id(g)),
    }
}

// ——— Данные клиента для синхронизации профиля (без запросов к Riot API) ———

async fn get<T: serde::de::DeserializeOwned>(core: &Core, path: &str) -> Option<T> {
    let creds = core.lcu.creds()?;
    let http = core.lcu.http.as_ref()?;
    match http.get::<T>(&creds, path).await {
        Ok(v) => v,
        Err(e) => {
            log::warn!("LCU {path}: {e}");
            None
        }
    }
}

/// Ранги игрока из клиента, если он сейчас в клиенте.
pub async fn ranked_for(core: &Core, puuid: &str) -> Option<Vec<LeagueEntry>> {
    if !core.lcu.tracks(puuid) {
        return None;
    }
    ranked_entries(&get::<Value>(core, PATH_RANKED).await?)
}

/// Уровень, иконка и ранги из клиента для синхронизации профиля: тогда summoner-v4 и league-v4 не нужны.
pub async fn local_data(core: &Core, puuid: &str) -> Option<LocalData> {
    if !core.lcu.tracks(puuid) {
        return None;
    }
    let s = get::<CurrentSummoner>(core, PATH_SUMMONER).await.filter(|s| s.summoner_level > 0);
    let league = get::<Value>(core, PATH_RANKED).await.and_then(|v| ranked_entries(&v));
    Some(LocalData { summoner: s.map(|s| (s.profile_icon_id, s.summoner_level)), league })
}

/// После ранговой игры: ранги из клиента годятся, только если в них уже есть эта игра (W+L выросло по сравнению
/// со снимком до начала матча). Клиент обновляет LP через секунды после конца игры; ждём до 30 с, иначе — league-v4.
pub async fn post_game_data(core: &Core, puuid: &str, match_id: &str) -> Option<LocalData> {
    let mut data = local_data(core, puuid).await?;
    let Ok(Some((start_ts, queue_id))) = core.db.match_start(match_id) else {
        // Матча нет в базе (Match-V5 не отдал за 10 минут): проверить свежесть рангов не по чему.
        data.league = None;
        return Some(data);
    };
    let Some(&(queue, _)) = lp::RANKED.iter().find(|(_, q)| *q == queue_id) else { return Some(data) };
    let before = core.db.snapshot_at_or_before(puuid, queue, start_ts).ok().flatten();
    let Some(before) = before else { return Some(data) };
    for attempt in 0..4 {
        let games = data.league.as_ref().and_then(|l| l.iter().find(|e| e.queue_type == queue)).map(|e| e.wins + e.losses);
        if games.is_some_and(|g| g > before.wins + before.losses) {
            return Some(data);
        }
        if attempt < 3 {
            tokio::time::sleep(Duration::from_secs(10)).await;
            data.league = get::<Value>(core, PATH_RANKED).await.and_then(|v| ranked_entries(&v));
        }
    }
    log::info!("LCU: ранги после игры ещё не обновились — берём league-v4");
    data.league = None;
    Some(data)
}

/// Записать ранги из клиента: кэш рангов, снимок LP, ±LP. Только для своих аккаунтов.
fn store_ranked(core: &Core, puuid: &str, entries: &[LeagueEntry]) {
    let now = now_ms();
    let res = (|| -> AppResult<(usize, usize)> {
        core.db.save_league(puuid, entries, now)?;
        let snaps = lp::record_snapshots(&core.db, puuid, entries, now)?;
        let deltas = if snaps > 0 { lp::resolve(&core.db, puuid)? } else { 0 };
        Ok((snaps, deltas))
    })();
    match res {
        Ok((0, _)) => {}
        Ok((s, d)) => {
            log::info!("LCU: снимков LP {s}, новых ±LP {d}");
            core.emit_profile_updated(puuid);
        }
        Err(e) => log::warn!("LCU: ранги не сохранены: {e}"),
    }
}

// ——— Позиции союзников ———

/// Источник позиций для лайв-игры: `assignedPosition` союзников из выбора чемпионов.
pub struct LcuPositions(pub Arc<LcuState>);

impl PositionSource for LcuPositions {
    fn name(&self) -> &'static str {
        "клиент LoL (выбор чемпионов)"
    }

    fn positions(&self, game_id: i64, players: &[PositionQuery]) -> HashMap<String, String> {
        let Some(cs) = self.0.inner.lock().unwrap().champ_select.clone() else { return HashMap::new() };
        let live: Vec<LivePlayer> = players.iter().map(|p| LivePlayer { puuid: p.puuid, team_id: p.team_id, champion_id: p.champion_id }).collect();
        model::match_positions(&cs, game_id, &live)
    }
}

// ——— Подключение ———

/// Искать клиент и держать с ним связь, пока работает приложение.
pub async fn run(core: Arc<Core>) {
    if core.lcu.http.is_none() {
        return;
    }
    let mut absent_logged = false;
    let mut last_err = String::new();
    loop {
        let creds = tokio::task::spawn_blocking(discover::find).await.ok().flatten();
        let Some(creds) = creds else {
            if !absent_logged {
                log::info!("клиент LoL не найден — события игры через Riot API (spectator раз в 2 мин)");
                absent_logged = true;
            }
            tokio::time::sleep(DISCOVER_EVERY).await;
            continue;
        };
        absent_logged = false;
        match session(&core, &creds).await {
            Ok(()) => {
                log::info!("клиент LoL закрыт");
                last_err.clear();
            }
            Err(e) => {
                let msg = e.to_string();
                if msg != last_err {
                    log::warn!("клиент LoL: {msg}");
                    last_err = msg;
                }
            }
        }
        disconnect(&core);
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
}

fn disconnect(core: &Core) {
    let was = core.lcu.connected();
    core.lcu.update(core, |st| {
        st.connected = false;
        st.creds = None;
        st.phase = None;
        st.game = None;
    });
    if was {
        // Опрос spectator снова нужен.
        core.lcu.changed.notify_one();
    }
}

/// Клиент запущен, но API поднимается не сразу: ждём игрока (current-summoner с Riot ID).
async fn wait_ready(http: &Http, creds: &Credentials) -> AppResult<CurrentSummoner> {
    let start = tokio::time::Instant::now();
    loop {
        match http.get::<CurrentSummoner>(creds, PATH_SUMMONER).await {
            Ok(Some(s)) if s.ready() => return Ok(s),
            Ok(_) => {}
            Err(e) if start.elapsed() > READY_TIMEOUT => return Err(e),
            Err(_) => {}
        }
        if start.elapsed() > READY_TIMEOUT {
            return Err(AppError::Network("клиент не загрузил игрока за 3 минуты".into()));
        }
        if creds.pid.is_some_and(|p| !discover::alive(p)) {
            return Err(AppError::Network("процесс клиента завершился".into()));
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
}

/// Запись сырых событий WebSocket для образцов тестов: `LOLBUFF_LCU_RECORD=<файл>` (только для отладки).
fn recorder() -> Option<std::fs::File> {
    let path = std::env::var("LOLBUFF_LCU_RECORD").ok()?;
    std::fs::OpenOptions::new().create(true).append(true).open(path).ok()
}

async fn session(core: &Arc<Core>, creds: &Credentials) -> AppResult<()> {
    let http = core.lcu.http.as_ref().ok_or_else(|| AppError::internal("нет TLS-клиента"))?;
    let summoner = wait_ready(http, creds).await?;
    let mut ws = conn::connect_ws(creds, &EVENTS).await?;
    log::info!("клиент LoL подключён: порт {} ({}), игрок {}", creds.port, creds.source, summoner.riot_id());
    core.lcu.update(core, |st| {
        st.creds = Some(creds.clone());
        st.connected = true;
        st.account = None;
        st.champ_select = None;
    });
    core.lcu.changed.notify_one();

    let mut flow = Flow::default();
    on_summoner(core, summoner).await;
    if let Ok(Some(v)) = http.get::<Value>(creds, PATH_CHAMP_SELECT).await {
        set_champ_select(core, &v);
    }
    let phase = http.get::<Value>(creds, PATH_PHASE).await?.map(|v| Phase::from_json(&v)).unwrap_or_default();
    on_phase(core, &mut flow, phase).await;
    if let Ok(Some(v)) = http.get::<Value>(creds, PATH_RANKED).await {
        on_ranked(core, &v);
    }
    detect_season(core, http, creds).await;

    let mut rec = recorder();
    let mut on_text = |raw: &str| {
        if let Some(f) = rec.as_mut() {
            use std::io::Write;
            let _ = writeln!(f, "{raw}");
        }
    };
    loop {
        let next = tokio::time::timeout(Duration::from_secs(20), conn::next_event(&mut ws, &mut on_text));
        let ev = match next.await {
            Err(_) => {
                // Тишина — это нормально (в меню событий почти нет). Проверим, жив ли процесс.
                if creds.pid.is_some_and(|p| !discover::alive(p)) {
                    return Ok(());
                }
                continue;
            }
            Ok(None) => return Ok(()),
            Ok(Some(Err(e))) => return Err(e),
            Ok(Some(Ok(ev))) => ev,
        };
        match ev.uri.as_str() {
            PATH_PHASE => on_phase(core, &mut flow, Phase::from_json(&ev.data)).await,
            PATH_CHAMP_SELECT if ev.event_type != "Delete" => set_champ_select(core, &ev.data),
            PATH_SUMMONER if ev.event_type != "Delete" => {
                if let Ok(s) = serde_json::from_value::<CurrentSummoner>(ev.data) {
                    let same = core.lcu.inner.lock().unwrap().account.as_ref().is_some_and(|a| a.summoner.riot_id() == s.riot_id());
                    if s.ready() && !same {
                        on_summoner(core, s).await;
                    } else if s.ready() {
                        core.lcu.update(core, |st| {
                            if let Some(a) = st.account.as_mut() {
                                a.summoner = s;
                            }
                        });
                    }
                }
            }
            PATH_RANKED if ev.event_type != "Delete" => on_ranked(core, &ev.data),
            _ => {}
        }
    }
}

/// Где клиент сообщает текущий сезон и дату его начала (пробуем по порядку, только GET).
const SEASON_PATHS: [&str; 2] = ["/lol-season/v1/season/product/LOL", "/lol-ranked/v1/splits-config"];

/// Начало текущего сезона из клиента → в базу; статистика своих аккаунтов перечитывается, если дата сменилась.
async fn detect_season(core: &Arc<Core>, http: &Http, creds: &Credentials) {
    let now = now_ms();
    let mut found = None;
    for path in SEASON_PATHS {
        match http.get::<Value>(creds, path).await {
            Ok(Some(v)) => {
                // Формат ответа — в лог (только имена полей): по нему видно, если Riot его поменяет.
                let keys: Vec<&str> = v.as_object().map(|o| o.keys().map(String::as_str).collect()).unwrap_or_default();
                log::debug!("LCU {path}: поля {keys:?}");
                if let Some(s) = crate::season_detect::parse_lcu_season(&v, now) {
                    log::info!(
                        "LCU: сезон {} с {} ({path})",
                        s.season_id.map(|i| i.to_string()).unwrap_or_else(|| "?".into()),
                        crate::season_detect::date(s.start_ms)
                    );
                    found = Some(s);
                    break;
                }
            }
            Ok(None) => log::debug!("LCU {path}: нет (404)"),
            Err(e) => log::debug!("LCU {path}: {e}"),
        }
    }
    if found.is_none() {
        log::info!("LCU: начало сезона клиент не сообщил — по версиям матчей или значению по умолчанию");
    }
    if core.refresh_season(found) {
        for a in core.db.own_accounts().unwrap_or_default() {
            core.emit_profile_updated(&a.puuid);
        }
    }
}

/// Игрок клиента → аккаунт Riot API (база или account-v1 по Riot ID). Свой — выбрать в приложении.
async fn on_summoner(core: &Arc<Core>, s: CurrentSummoner) {
    let row = match profile::lookup(core, &s.game_name, &s.tag_line).await {
        Ok(r) => r,
        Err(e) => {
            log::warn!("клиент LoL: {} не найден через Riot API: {e}", s.riot_id());
            None
        }
    };
    let (puuid, own) = match &row {
        Some(a) => (Some(a.puuid.clone()), a.is_own),
        None => (None, false),
    };
    if let Some(p) = &puuid {
        // Уровень и иконка из клиента — свежее, чем summoner-v4, и без запроса.
        if s.summoner_level > 0 {
            let _ = core.db.update_summoner(p, s.profile_icon_id, s.summoner_level, now_ms());
        }
        if own {
            if let Err(e) = core.select(p) {
                log::warn!("клиент LoL: аккаунт не выбран: {e}");
            }
        }
    }
    log::info!(
        "клиент LoL: {} — {}",
        s.riot_id(),
        match (&puuid, own) {
            (Some(_), true) => "свой аккаунт, выбран",
            (Some(_), false) => "не в «Моих аккаунтах» — предложим добавить",
            (None, _) => "не найден через Riot API",
        }
    );
    core.lcu.update(core, |st| st.account = Some(Account { summoner: s, puuid, own }));
}

fn set_champ_select(core: &Core, v: &Value) {
    let Some(cs) = ChampSelect::parse(v).filter(|cs| !cs.allies.is_empty()) else { return };
    let gid = {
        let mut st = core.lcu.inner.lock().unwrap();
        if st.champ_select.as_ref() == Some(&cs) {
            return;
        }
        log::debug!("LCU: выбор чемпионов — {} союзников с позициями, моя {:?}", cs.allies.len(), cs.my_position());
        let gid = cs.game_id;
        st.champ_select = Some(cs);
        gid
    };
    positions_changed(core, gid);
}

/// Позиции союзников из клиента появились или поменялись, а игра уже открыта по spectator
/// (например, LolBuff подключился к клиенту посреди игры). Роли считаются при сборке DTO из кэша spectator
/// (`live::build_dto`), поэтому кэш не сбрасываем — это был бы лишний запрос к Riot. Достаточно `live-status`:
/// UI перечитает вкладку этой игры (у любого её участника) и получит точные роли. Порядок полосок не меняется.
fn positions_changed(core: &Core, game_id: i64) {
    if game_id == 0 {
        return;
    }
    let puuids: Vec<String> = core
        .live
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, e)| e.game.as_ref().is_some_and(|g| g.game_id == game_id))
        .map(|(p, _)| p.clone())
        .collect();
    if puuids.is_empty() {
        return;
    }
    log::info!("LCU: позиции союзников для уже открытой игры {} — перечитываем вкладку", match_id(game_id));
    for p in puuids {
        core.emitter.emit(names::LIVE_STATUS, serde_json::json!({ "puuid": p, "inGame": true }));
    }
}

fn on_ranked(core: &Core, v: &Value) {
    let Some((puuid, own)) = core.lcu.inner.lock().unwrap().account.as_ref().and_then(|a| Some((a.puuid.clone()?, a.own))) else { return };
    if !own {
        return;
    }
    if let Some(entries) = ranked_entries(v) {
        store_ranked(core, &puuid, &entries);
    }
}

/// Свой аккаунт клиента (PUUID Riot API), если он определён.
fn own_puuid(core: &Core) -> Option<String> {
    core.lcu.inner.lock().unwrap().account.as_ref().filter(|a| a.own).and_then(|a| a.puuid.clone())
}

async fn on_phase(core: &Arc<Core>, flow: &mut Flow, phase: Phase) {
    let game = if phase.needs_game_id() {
        match get::<GameflowSession>(core, PATH_SESSION).await {
            Some(s) => {
                // Выбор чемпионов не застали (LolBuff открыли посреди игры) — позиции из сессии gameflow.
                let me = core.lcu.inner.lock().unwrap().account.as_ref().map(|a| a.summoner.puuid.clone()).unwrap_or_default();
                if let Some((gid, _)) = s.game() {
                    let set = {
                        let mut st = core.lcu.inner.lock().unwrap();
                        let stale = st.champ_select.as_ref().is_none_or(|cs| cs.game_id != 0 && cs.game_id != gid);
                        let allies = s.ally_positions(&me);
                        let set = stale && !allies.is_empty();
                        if set {
                            st.champ_select = Some(ChampSelect { game_id: gid, allies });
                        }
                        set
                    };
                    if set {
                        positions_changed(core, gid);
                    }
                }
                s.game()
            }
            None => None,
        }
    } else {
        None
    };
    let in_game = phase.in_game();
    let actions = flow.on_phase(phase.clone(), game);
    core.lcu.update(core, |st| {
        st.phase = Some(phase);
        st.game = if in_game { flow.active_game().map(|g| (g, game.map_or(0, |(_, q)| q))) } else { None };
    });
    for a in actions {
        on_action(core, a).await;
    }
}

async fn on_action(core: &Arc<Core>, action: FlowAction) {
    let puuid = own_puuid(core);
    match action {
        FlowAction::ChampSelectStarted => {
            log::info!("LCU: выбор чемпионов — снимок LP «до игры»");
            if let Some(p) = &puuid {
                if let Some(entries) = ranked_for(core, p).await {
                    store_ranked(core, p, &entries);
                }
            }
        }
        FlowAction::GameStarted { game_id, queue_id } => {
            let mid = match_id(game_id);
            log::info!("LCU: игра началась ({mid}, очередь {queue_id})");
            let filled = {
                // id игры для позиций, если выбор чемпионов его не сообщил.
                let mut st = core.lcu.inner.lock().unwrap();
                st.champ_select.as_mut().filter(|cs| cs.game_id == 0).map(|cs| cs.game_id = game_id).is_some()
            };
            if filled {
                positions_changed(core, game_id);
            }
            let Some(p) = puuid else { return };
            send(core, GameEvent::Started { puuid: p.clone(), match_id: mid.clone(), queue_id: Some(queue_id) });
            tokio::spawn(await_spectator(core.clone(), p, mid));
        }
        FlowAction::GameEnded { game_id, queue_id } => {
            let mid = match_id(game_id);
            log::info!("LCU: игра закончилась ({mid})");
            let Some(p) = puuid else { return };
            // Клиент знает точно: игры больше нет. Вкладка закроет её без запроса к spectator.
            apply_live(core, &p, None);
            send(core, GameEvent::Ended { puuid: p, match_id: mid, queue_id: Some(queue_id) });
        }
    }
}

fn send(core: &Core, ev: GameEvent) {
    if let Some(tx) = core.events_tx.lock().unwrap().clone() {
        let _ = tx.send(ev);
    }
}

/// Игра началась: составы, руны и баны есть только в spectator, а он видит игру не сразу.
/// Спрашиваем раз в 10 с (до 4 минут), пока не отдаст эту игру. UI получает `live-status` и перечитывает вкладку.
async fn await_spectator(core: Arc<Core>, puuid: String, mid: String) {
    tokio::time::sleep(Duration::from_secs(5)).await;
    for _ in 0..24 {
        if core.lcu.tracked_game(&puuid) != Some(Some(mid.clone())) {
            return;
        }
        let cached = core.live.lock().unwrap().get(&puuid).cloned();
        match cached {
            Some(e) if e.game.as_ref().is_some_and(|g| match_id_of(g) == mid) => return,
            // Только что спрашивали (вкладка) — не дублируем.
            Some(e) if e.fetched_at.elapsed() < live::LCU_RECHECK => {}
            _ => match core.riot.active_game(Priority::Live, &puuid).await {
                Ok(g) => {
                    let found = g.as_ref().is_some_and(|g| match_id_of(g) == mid);
                    apply_live(&core, &puuid, g);
                    if found {
                        return;
                    }
                }
                Err(AppError::KeyExpired) => return,
                Err(e) => log::warn!("spectator после начала игры: {e}"),
            },
        }
        tokio::time::sleep(live::LCU_RECHECK).await;
    }
}
