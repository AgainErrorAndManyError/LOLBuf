//! Smoke-тест бэкенда с реальным ключом Riot API (без окна). Ключ не печатается.
//!
//! cargo run --example smoke -- profile "Aluna#11111"    поиск, «свой» аккаунт, синк профиля и последних 20 игр,
//!                                                        затем повторное чтение из кэша (должно быть 0 запросов)
//! cargo run --example smoke -- season "Aluna#11111" 30  докачка сезона (P3), не больше 30 матчей
//! cargo run --example smoke -- add "Aluna#light" ...    добавить свои аккаунты (без синка: его сделает приложение)
//! cargo run --example smoke -- rekey                     после смены ключа: проверка проекта, перепривязка
//!                                                        своих аккаунтов и синк выбранного
//! cargo run --example smoke -- status                    что лежит в базе (0 запросов)
//! cargo run --example smoke -- lcu [секунд]               клиент LoL (LCU): подключение, игрок, фаза, ранги и позиции
//!                                                        из клиента; с событиями игры (снимки LP, конец игры, синк).
//!                                                        LOLBUFF_LCU_RECORD=<файл> — записать сырые события WebSocket
//! cargo run --example smoke -- live ["Name#Tag"]         лайв-игра: игрока или первого найденного в игре из верха
//!                                                        ладдера (featured-games личному ключу закрыт) — роли, ранги,
//!                                                        порядок и загрузка полосок, число запросов
//!
//! База — та же, что у приложения: %APPDATA%\LolBuff\lolbuff.db. Для проверок на чужих данных задайте
//! LOLBUFF_DATA_DIR на отдельную папку: тогда живая база приложения не трогается.

use std::sync::Arc;

use lolbuff_lib::db::now_ms;
use lolbuff_lib::dto::{LiveGameRef, LiveParticipantRef, RunStatus};
use lolbuff_lib::emit::LogEmitter;
use lolbuff_lib::riot::Priority;
use lolbuff_lib::service;
use lolbuff_lib::state::Core;
use lolbuff_lib::sync::{profile, rebind, roles, season};

fn split_riot_id(s: &str) -> (String, String) {
    match s.rsplit_once('#') {
        Some((n, t)) => (n.to_string(), t.to_string()),
        None => (s.to_string(), "EUW".to_string()),
    }
}

async fn resolve(core: &Arc<Core>, riot_id: &str) -> String {
    let (name, tag) = split_riot_id(riot_id);
    let acc = profile::lookup(core, &name, &tag).await.expect("lookup").unwrap_or_else(|| panic!("{riot_id} не найден на EUW"));
    log::info!("{riot_id}: puuid {}…, уровень {}, иконка {}", &acc.puuid[..12], acc.level, acc.icon_id);
    acc.puuid
}

#[tokio::main]
async fn main() {
    lolbuff_lib::init_logging();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let core = Core::init(Arc::new(LogEmitter)).expect("init");
    let cmd = args.first().map(String::as_str).unwrap_or("status");
    let r0 = core.riot.request_count();

    match cmd {
        "profile" => {
            let riot_id = args.get(1).map(String::as_str).unwrap_or("Aluna#11111");
            let puuid = resolve(&core, riot_id).await;
            core.db.set_own(&puuid, now_ms()).expect("set_own");
            core.select(&puuid).expect("select");
            let rep = profile::sync_profile(&core, &puuid, Priority::Interactive, None).await.expect("sync_profile");
            log::info!("СИНК: новых матчей {}, запросов {}", rep.new_matches, rep.requests);
            // После смены ключа синк мог перепривязать аккаунт на новый PUUID.
            let puuid = core.db.canonical(&puuid).expect("canonical");

            let p = service::profile_from_db(&core, &puuid).expect("profile");
            for e in p.solo.iter().chain(p.flex.iter()) {
                log::info!("ранг {}: {} {} {} LP, {}–{}", e.queue, e.tier, e.division.as_deref().unwrap_or(""), e.lp, e.wins, e.losses);
            }
            if p.solo.is_none() && p.flex.is_none() {
                log::info!("ранга нет");
            }

            // Повторное открытие профиля — только из кэша.
            let before = core.riot.request_count();
            let prof = service::get_profile(&core, &puuid).await.expect("get_profile");
            let page = service::get_matches(&core, &puuid, "all", 0, 20).await.expect("get_matches");
            let summary = service::get_recent_summary(&core, &puuid, "all").await.expect("summary");
            let champs = service::get_season_champions(&core, &puuid, "ranked").await.expect("season");
            let style = service::get_play_style(&core, &puuid).await.expect("style");
            let lp = service::get_lp_history(&core, &puuid, "RANKED_SOLO_5x5").await.expect("lp");
            if let Some(m) = page.items.first() {
                service::get_match_details(&core, &m.match_id).await.expect("details");
            }
            let cached = core.riot.request_count() - before;
            log::info!(
                "ИЗ КЭША: профиль {}#{} (обновлён {} с назад), в ленте {} игр (всего {}{}), сводка {}–{}, KP {:.0}%, чемпионов сезона {}, ролей {:?}, точек LP {} — запросов {}",
                prof.account.game_name,
                prof.account.tag_line,
                (now_ms() - prof.account.updated_at) / 1000,
                page.items.len(),
                page.total,
                if page.total_known { "" } else { ", не точно" },
                summary.wins,
                summary.losses,
                summary.kill_participation * 100.0,
                champs.len(),
                style.roles,
                lp.len(),
                cached
            );
            for m in page.items.iter().take(5) {
                log::info!(
                    "  {} очередь {} {} {}/{}/{} cs {} {}",
                    m.match_id,
                    m.queue_id,
                    if m.me.win { "победа" } else { "поражение" },
                    m.me.kills,
                    m.me.deaths,
                    m.me.assists,
                    m.me.cs,
                    m.lp_delta.map(|d| format!("{d:+} LP")).unwrap_or_default()
                );
            }
            assert_eq!(cached, 0, "повторное открытие профиля должно идти из кэша без запросов");
        }
        "season" => {
            let riot_id = args.get(1).map(String::as_str).unwrap_or("Aluna#11111");
            let limit = args.get(2).and_then(|s| s.parse().ok());
            let puuid = resolve(&core, riot_id).await;
            let r = season::backfill(&core, &puuid, limit).await.expect("backfill");
            log::info!("СЕЗОН: id {}, не хватало {}, скачано {}, запросов {}, докачан полностью: {}", r.ids_total, r.missing, r.downloaded, r.requests, r.complete);
        }
        "ddragon" => {
            // Справочник ru_RU и иконка через тот же обработчик, что у протокола dd (Riot API не трогает).
            let data = core.ddragon.static_data().await.expect("static data");
            let ahri = &data.champions[&103];
            log::info!("Data Dragon {}: чемпион 103 = {} ({}), предметов {}, ключевых рун {}", data.version, ahri.name, ahri.id, data.items.len(), data.keystones.len());
            for path in [format!("/cdn/{}/img/champion/{}.png", data.version, ahri.id), "/cdragon/latest/plugins/rcp-fe-lol-shared-components/global/default/gold.png".into()] {
                let t = std::time::Instant::now();
                let (status, mime, body) = core.ddragon.serve(&path).await;
                log::info!("иконка {path}: {status} {mime} {} байт за {} мс", body.len(), t.elapsed().as_millis());
            }
            log::info!("кэш: {}", core.ddragon.cache_dir().display());
        }
        "rekey" => {
            let before: Vec<String> = core.db.own_accounts().expect("own").iter().map(|a| a.puuid.clone()).collect();
            let n = rebind::check_key_project(&core, Priority::Interactive).await.expect("check_key_project");
            let r1 = core.riot.request_count() - r0;
            let after: Vec<String> = core.db.own_accounts().expect("own").iter().map(|a| a.puuid.clone()).collect();
            log::info!("ПРОВЕРКА КЛЮЧА: перепривязано {n}, запросов {r1}");
            for (b, a) in before.iter().zip(&after) {
                log::info!("  {}… → {}… (старый → новый: {})", &b[..8], &a[..8], core.db.canonical(b).expect("canon") == *a);
            }
            if let Some(puuid) = core.selected_own() {
                let rep = profile::sync_profile(&core, &puuid, Priority::Interactive, None).await.expect("sync_profile");
                let p = service::profile_from_db(&core, &puuid).expect("profile");
                log::info!("СИНК {}#{}: новых матчей {}, запросов {}", p.account.game_name, p.account.tag_line, rep.new_matches, rep.requests);
            }
            // Повторная проверка — PUUID уже свои, перепривязки нет.
            let n2 = rebind::check_key_project(&core, Priority::Interactive).await.expect("check again");
            assert_eq!(n2, 0);
        }
        "live" => live(&core, args.get(1).map(String::as_str)).await,
        "lcu" => lcu(&core, args.get(1).and_then(|s| s.parse().ok()).unwrap_or(15)).await,
        // Только найти игрока с ладдера в игре (Riot ID — в строке «в игре:»), без загрузки самой игры.
        "find" => {
            find_live_player(&core).await;
        }
        "add" => {
            for riot_id in &args[1..] {
                let puuid = resolve(&core, riot_id).await;
                core.db.set_own(&puuid, now_ms()).expect("set_own");
                log::info!("{riot_id} добавлен в свои");
            }
        }
        _ => {}
    }

    let (m, p, s) = core.db.stats().expect("stats");
    for a in core.db.own_accounts().expect("own") {
        let n = core.db.count_matches(&a.puuid, &lolbuff_lib::db::QUEUES, core.season_start_ms()).unwrap_or(0);
        log::info!("свой: {} — матчей сезона в базе {n}, синк {}", a.riot_id(), if a.updated_at > 0 { "был" } else { "ещё не было" });
    }
    log::info!("БАЗА: матчей {m}, строк участников {p}, снимков LP {s}. ВСЕГО ЗАПРОСОВ К RIOT ЗА ЗАПУСК: {}", core.riot.request_count() - r0);
}

/// Игрок из верха ладдера EUW, который сейчас в игре на Ущелье: league-v4 (1 запрос) + spectator по одному (P0).
async fn find_live_player(core: &Arc<Core>) -> String {
    let mut checked = 0;
    for tier in ["challenger", "grandmaster", "master"] {
        let mut list = core.riot.apex_league(Priority::Interactive, tier).await.expect("league-v4").entries;
        list.sort_by_key(|e| std::cmp::Reverse(e.league_points));
        log::info!("{tier}: игроков {}", list.len());
        for e in list.iter().filter(|e| !e.puuid.is_empty()) {
            if checked >= 60 {
                panic!("за {checked} проверок spectator никого в игре не нашли");
            }
            checked += 1;
            if let Some(g) = core.riot.active_game(Priority::Interactive, &e.puuid).await.expect("spectator") {
                let p = g.participants.iter().find(|p| p.puuid.as_deref() == Some(e.puuid.as_str())).expect("игрок в своей игре");
                log::info!(
                    "в игре: {} ({}, {} LP) — EUW1_{} очередь {:?}, карта {}, проверено {checked}",
                    p.riot_id.as_deref().unwrap_or("?"),
                    tier,
                    e.league_points,
                    g.game_id,
                    g.game_queue_config_id,
                    g.map_id
                );
                if g.map_id == 11 {
                    return e.puuid.clone();
                }
            }
        }
    }
    panic!("в игре на Ущелье никого не нашли");
}

fn champ(id: i64) -> String {
    roles::champion_key(id).map(str::to_string).unwrap_or_else(|| format!("#{id}"))
}

/// Лайв-игра от начала до конца загрузки, как её видит вкладка «Текущая игра».
async fn live(core: &Arc<Core>, riot_id: Option<&str>) {
    let r0 = core.riot.request_count();
    let t0 = std::time::Instant::now();
    let subject = match riot_id {
        Some(id) => resolve(core, id).await,
        None => find_live_player(core).await,
    };
    let game = service::get_live_game(core, &subject, false).await.expect("get_live_game").expect("игрок не в игре");
    let r_spectator = core.riot.request_count() - r0;
    log::info!("ИГРА {} очередь {} — базовые данные за {} мс, запросов {r_spectator}", game.game_id, game.queue_id, t0.elapsed().as_millis());

    // Ранги и уровни догружаются в фоне.
    for _ in 0..240 {
        if core.live_hub.enrich_pending() == 0 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
    log::info!("ранги и уровни за {} мс", t0.elapsed().as_millis());
    let game = service::get_live_game(core, &subject, false).await.expect("get_live_game (кэш)").expect("игра пропала");
    let name = |puuid: &str| game.participants.iter().find(|p| p.puuid == puuid).map(|p| format!("{}#{}", p.riot_id_game_name, p.riot_id_tagline)).unwrap_or_default();
    for p in &game.participants {
        let rank = p.rank.as_ref().map(|r| format!("{} {} {} LP ({}–{})", r.tier, r.division.as_deref().unwrap_or(""), r.lp, r.wins, r.losses)).unwrap_or_else(|| "без ранга".into());
        log::info!(
            "  {} {:<8} {:<14} спеллы {:?} {:<28} ур {:>4} {}{}",
            p.team_id,
            p.position.as_deref().unwrap_or("—"),
            champ(p.champion_id),
            p.spells,
            format!("{}#{}", p.riot_id_game_name, p.riot_id_tagline),
            p.summoner_level.map(|l| l.to_string()).unwrap_or_else(|| "?".into()),
            rank,
            p.rank_status.map(|s| format!(" [{s}]")).unwrap_or_default(),
        );
    }
    let bans: Vec<String> = game.bans.iter().map(|b| format!("{}:{}", b.team_id, champ(b.champion_id))).collect();
    log::info!("  баны: {}", bans.join(", "));

    let gref = LiveGameRef {
        game_id: game.game_id.clone(),
        subject_puuid: game.subject_puuid.clone(),
        queue_id: game.queue_id,
        participants: game.participants.iter().map(|p| LiveParticipantRef { puuid: p.puuid.clone(), team_id: p.team_id, position: p.position.clone() }).collect(),
        load_order: None,
    };
    let forms = service::get_live_forms(core, &gref).await.expect("get_live_forms");
    let me = game.participants.iter().find(|p| p.puuid == game.subject_puuid).expect("субъект");
    log::info!("ПОРЯДОК (субъект {} — {}):", name(&me.puuid), me.position.as_deref().unwrap_or("роль неизвестна"));
    for (i, p) in forms.order.iter().enumerate() {
        let pl = game.participants.iter().find(|x| x.puuid == *p).unwrap();
        log::info!("  {}. {} {} {}", i + 1, if pl.team_id == me.team_id { "союзник" } else { "враг   " }, pl.position.as_deref().unwrap_or("—"), name(p));
    }
    let mut last = usize::MAX;
    for _ in 0..600 {
        let Some((status, done, total)) = core.live_hub.status(&game.game_id) else { break };
        if done != last {
            log::info!("полоски: {done}/{total} ({:?}), {} с", status, t0.elapsed().as_secs());
            last = done;
        }
        if matches!(status, RunStatus::Done | RunStatus::Cancelled) {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
    }
    let forms = service::get_live_forms(core, &gref).await.expect("get_live_forms");
    for p in &forms.order {
        let strip: String = forms.loaded.get(p).map(|g| g.iter().map(|x| if x.win { 'W' } else { 'L' }).collect()).unwrap_or_else(|| "—".into());
        log::info!("  {:<28} {strip}", name(p));
    }
    let req = core.live_hub.requests(&game.game_id);
    log::info!("ЗАПРОСОВ НА ЛАЙВ-ИГРУ: {req}; счётчик клиента {}; {} с", core.riot.request_count() - r0, t0.elapsed().as_secs());

    // Повторное открытие вкладки: всё из кэша.
    let r1 = core.riot.request_count();
    service::get_live_game(core, &subject, false).await.expect("повтор get_live_game");
    service::get_live_forms(core, &gref).await.expect("повтор get_live_forms");
    log::info!("ПОВТОРНОЕ ОТКРЫТИЕ: запросов {}", core.riot.request_count() - r1);
}

/// Клиент LoL: подключиться, показать каждое изменение состояния; события игры идут через общий обработчик.
async fn lcu(core: &Arc<Core>, secs: u64) {
    use lolbuff_lib::sync::events;
    events::start(core, Vec::new());
    core.add_position_source(Arc::new(lolbuff_lib::lcu::LcuPositions(core.lcu.clone())));
    tokio::spawn(lolbuff_lib::lcu::run(core.clone()));
    let r0 = core.riot.request_count();
    let mut last = None;
    let start = std::time::Instant::now();
    while start.elapsed().as_secs() < secs {
        let st = core.lcu.status();
        if last.as_ref() != Some(&st) {
            let acc = st.account.as_ref().map(|a| {
                format!(
                    "{}#{} (уровень {}, иконка {}, {}{})",
                    a.game_name,
                    a.tag_line,
                    a.summoner_level,
                    a.profile_icon_id,
                    if a.own { "свой" } else { "не свой" },
                    if a.puuid.is_some() { ", найден в Riot API" } else { ", PUUID Riot API нет" }
                )
            });
            log::info!(
                "LCU: подключён={} фаза={} игрок={} игра={}",
                st.connected,
                st.phase.as_deref().unwrap_or("-"),
                acc.as_deref().unwrap_or("-"),
                st.game_id.as_deref().unwrap_or("-")
            );
            if let Some(p) = st.account.as_ref().and_then(|a| a.puuid.clone()) {
                if let Some(entries) = lolbuff_lib::lcu::ranked_for(core, &p).await {
                    for e in &entries {
                        log::info!("  ранг из клиента: {} {} {} {} LP, {}–{}", e.queue_type, e.tier, e.rank, e.league_points, e.wins, e.losses);
                    }
                    if entries.is_empty() {
                        log::info!("  ранга нет");
                    }
                }
                let sel = core.selected.read().unwrap().clone();
                log::info!("  выбран в приложении: {}", if sel.as_deref() == Some(p.as_str()) { "этот аккаунт" } else { "другой" });
                log::info!("  get_live_game без запроса к Riot: {:?}", core.lcu.tracked_game(&p));
            }
            last = Some(st);
        }
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
    log::info!("LCU: запросов к Riot API за {secs} с — {}", core.riot.request_count() - r0);
}
