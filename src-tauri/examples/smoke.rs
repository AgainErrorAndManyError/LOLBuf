//! Smoke-тест бэкенда с реальным ключом Riot API (без окна). Ключ не печатается.
//!
//! cargo run --example smoke -- profile "Aluna#11111"    поиск, «свой» аккаунт, синк профиля и последних 20 игр,
//!                                                        затем повторное чтение из кэша (должно быть 0 запросов)
//! cargo run --example smoke -- season "Aluna#11111" 30  докачка сезона (P3), не больше 30 матчей
//! cargo run --example smoke -- add "Aluna#light" ...    добавить свои аккаунты (без синка: его сделает приложение)
//! cargo run --example smoke -- rekey                     после смены ключа: проверка проекта, перепривязка
//!                                                        своих аккаунтов и синк выбранного
//! cargo run --example smoke -- status                    что лежит в базе (0 запросов)
//!
//! База — та же, что у приложения: %APPDATA%\LolBuff\lolbuff.db.

use std::sync::Arc;

use lolbuff_lib::db::now_ms;
use lolbuff_lib::emit::LogEmitter;
use lolbuff_lib::riot::Priority;
use lolbuff_lib::service;
use lolbuff_lib::state::Core;
use lolbuff_lib::sync::{profile, rebind, season};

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
