//! ±LP по снимкам league-v4 (только свои аккаунты, с момента добавления).
//!
//! Снимок пишется, когда ранг или счёт W/L изменились. Дельта матча записывается, только если между двумя
//! соседними снимками очереди ровно одна игра: счёт W/L вырос на 1, и в базе ровно один матч этой очереди,
//! закончившийся между снимками, с тем же результатом. Иначе (несколько игр, додж, матч ещё не скачан) —
//! дельты нет, карточка показывает только Победа/Поражение. Если матч докачается позже, следующий проход найдёт пару.
//!
//! Снимки «до» и «после» игры обрамляют ровно эту игру. С клиентом LoL они бесплатные и точные: выбор чемпионов
//! и обновление `/lol-ranked/v1/current-ranked-stats` после игры; без клиента — league-v4 по опросу spectator.

use crate::db::{Db, Snapshot};
use crate::dto::{LeagueEntryDto, LpPointDto, PeakRankDto};
use crate::error::AppResult;
use crate::riot::dto::LeagueEntry;

const TIERS: [&str; 10] = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"];
pub const RANKED: [(&str, i32); 2] = [("RANKED_SOLO_5x5", 420), ("RANKED_FLEX_SR", 440)];

/// Ранг → сквозная шкала LP (как toAbsLp в src/lib/rank.ts). Мастер и выше — одна лестница.
pub fn abs_lp(tier: &str, division: Option<&str>, lp: i32) -> Option<i32> {
    let t = TIERS.iter().position(|x| *x == tier)? as i32;
    if t >= 7 {
        return Some(2800 + lp);
    }
    let d = match division.unwrap_or("IV") {
        "I" => 3,
        "II" => 2,
        "III" => 1,
        _ => 0,
    };
    Some(t * 400 + d * 100 + lp)
}

fn snap_abs(s: &Snapshot) -> Option<i32> {
    abs_lp(&s.tier, s.division.as_deref(), s.lp)
}

/// Запас на расхождение часов ПК и серверов Riot при поиске матча между снимками.
const CLOCK_SLACK_MS: i64 = 2 * 60_000;

/// Снимок с меньшим числом игр, чем последний, моложе суток — устаревший ответ (см. [`record_snapshots`]).
const STALE_GUARD_MS: i64 = 24 * 3_600_000;

/// Записать снимки рангов (только изменившиеся). Возвращает число новых снимков.
pub fn record_snapshots(db: &Db, puuid: &str, entries: &[LeagueEntry], ts: i64) -> AppResult<usize> {
    let mut n = 0;
    for (queue, _) in RANKED {
        let Some(e) = entries.iter().find(|e| e.queue_type == queue) else { continue };
        let s = Snapshot {
            queue: queue.to_string(),
            tier: e.tier.clone(),
            division: crate::db::division_of(&e.tier, &e.rank),
            lp: e.league_points,
            wins: e.wins,
            losses: e.losses,
            ts,
        };
        let last = db.last_snapshot(puuid, queue)?;
        let same = last.as_ref().is_some_and(|l| l.tier == s.tier && l.division == s.division && l.lp == s.lp && l.wins == s.wins && l.losses == s.losses);
        // Источники обновляются не одновременно (клиент LoL — сразу после игры, league-v4 — бывает позже):
        // ответ, где игр меньше, чем в свежем снимке, устарел. Сброс сезона так не спутать — он реже раза в сутки.
        let stale = last.as_ref().is_some_and(|l| s.wins + s.losses < l.wins + l.losses && ts - l.ts < STALE_GUARD_MS);
        if stale {
            log::info!("снимок LP {queue} пропущен: данные старее последнего снимка");
        }
        if !same && !stale {
            db.insert_snapshot(puuid, &s)?;
            n += 1;
        }
    }
    Ok(n)
}

/// Пересчитать все ±LP игрока заново (после исправления правил сопоставления: старые дельты могли попасть
/// не на тот матч). Дельты выводятся только из снимков, поэтому пересчёт ничего не теряет.
pub fn rebuild(db: &Db, puuid: &str) -> AppResult<usize> {
    db.clear_match_lp(puuid)?;
    resolve(db, puuid)
}

/// Пройти пары снимков и записать ±LP там, где игра определяется однозначно. Возвращает число новых дельт.
pub fn resolve(db: &Db, puuid: &str) -> AppResult<usize> {
    let mut added = 0;
    for (queue, queue_id) in RANKED {
        let snaps = db.snapshots(puuid, queue)?;
        for pair in snaps.windows(2) {
            let (a, b) = (&pair[0], &pair[1]);
            let games = (b.wins + b.losses) - (a.wins + a.losses);
            if games != 1 {
                continue;
            }
            let (Some(abs_a), Some(abs_b)) = (snap_abs(a), snap_abs(b)) else { continue };
            let won = b.wins - a.wins == 1;
            // Клиент LoL присылает LP в ту же секунду, когда кончается матч (по логу — до секунды раньше его конца
            // по часам Riot). Поэтому окно сдвинуто на запас с обеих сторон: игра, после которой снят `a`,
            // в него не попадает, а игра, после которой снят `b`, — попадает. Между снимками игра идёт минимум
            // 15 минут, следующая за 2 минуты не закончится.
            let cands = db.games_ending_between(puuid, queue_id, a.ts + CLOCK_SLACK_MS, b.ts + CLOCK_SLACK_MS)?;
            let [(match_id, win)] = cands.as_slice() else { continue };
            if *win != won || db.has_match_lp(match_id, puuid)? {
                continue;
            }
            let delta = abs_b - abs_a;
            // Защита от явной ерунды (например, сброс рангов между снимками).
            if delta.abs() > 100 || (won && delta < 0) || (!won && delta > 0) {
                continue;
            }
            db.insert_match_lp(match_id, puuid, delta)?;
            added += 1;
        }
    }
    Ok(added)
}

/// История LP для графика: снимки очереди не старше `season_start`.
pub fn history(db: &Db, puuid: &str, queue: &str, season_start: i64) -> AppResult<Vec<LpPointDto>> {
    Ok(db
        .snapshots(puuid, queue)?
        .into_iter()
        .filter(|s| s.ts >= season_start && snap_abs(s).is_some())
        .map(|s| LpPointDto { tier: s.tier, division: s.division, lp: s.lp, ts: s.ts })
        .collect())
}

/// Пик сезона по снимкам не старше `season_start` (и текущему рангу).
pub fn peak(db: &Db, puuid: &str, queue: &str, current: Option<&LeagueEntryDto>, season_start: i64, now: i64) -> AppResult<Option<PeakRankDto>> {
    let mut best: Option<(i32, PeakRankDto)> = None;
    let mut consider = |abs: Option<i32>, p: PeakRankDto| {
        if let Some(abs) = abs {
            if best.as_ref().is_none_or(|(b, _)| abs > *b) {
                best = Some((abs, p));
            }
        }
    };
    for s in db.snapshots(puuid, queue)?.into_iter().filter(|s| s.ts >= season_start) {
        consider(snap_abs(&s), PeakRankDto { tier: s.tier.clone(), division: s.division.clone(), lp: s.lp, reached_at: s.ts });
    }
    if let Some(c) = current {
        consider(abs_lp(&c.tier, c.division.as_deref(), c.lp), PeakRankDto { tier: c.tier.clone(), division: c.division.clone(), lp: c.lp, reached_at: now });
    }
    Ok(best.map(|(_, p)| p))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;
    use crate::sync::testutil::fake_match;

    fn entry(tier: &str, rank: &str, lp: i32, wins: i32, losses: i32) -> LeagueEntry {
        LeagueEntry { queue_type: "RANKED_SOLO_5x5".into(), tier: tier.into(), rank: rank.into(), league_points: lp, wins, losses }
    }

    #[test]
    fn abs_scale_matches_frontend() {
        assert_eq!(abs_lp("IRON", Some("IV"), 0), Some(0));
        assert_eq!(abs_lp("GOLD", Some("III"), 18), Some(3 * 400 + 100 + 18));
        assert_eq!(abs_lp("MASTER", None, 50), Some(2850));
        assert_eq!(abs_lp("UNKNOWN", None, 0), None);
    }

    #[test]
    fn one_game_between_snapshots_gets_delta() {
        let db = Db::open_in_memory().unwrap();
        let me = "me";
        // До игры: Gold III 90 LP, 10–10.
        record_snapshots(&db, me, &[entry("GOLD", "III", 90, 10, 10)], 1_000_000).unwrap();
        // Игра закончилась в 1_500_000 и выиграна; после: Gold II 10 LP (повышение, +20).
        let m = fake_match("EUW1_100", 420, 1_200_000, 300, me, true);
        db.insert_match(&m, b"{}").unwrap();
        record_snapshots(&db, me, &[entry("GOLD", "II", 10, 11, 10)], 2_000_000).unwrap();
        assert_eq!(resolve(&db, me).unwrap(), 1);
        let page = db.match_page(me, &[420], 0, 0, 20).unwrap();
        assert_eq!(page[0].lp_delta, Some(20));
        // Повторный проход ничего не дублирует.
        assert_eq!(resolve(&db, me).unwrap(), 0);
    }

    #[test]
    fn snapshot_right_after_game_with_clock_skew() {
        // Клиент LoL прислал LP через 20 с после победы, но часы ПК отстают на минуту: снимок «после» по часам
        // раньше конца матча. Плюс gameEndTimestamp сервера на 3 минуты позже победы — на него не смотрим.
        let db = Db::open_in_memory().unwrap();
        let me = "me";
        record_snapshots(&db, me, &[entry("SILVER", "IV", 73, 5, 20)], 1_000_000).unwrap();
        let mut m = fake_match("EUW1_42", 420, 1_100_000, 1500, me, true); // победа в 2_600_000
        m.info.game_end_timestamp = Some(2_780_000);
        db.insert_match(&m, b"{}").unwrap();
        record_snapshots(&db, me, &[entry("SILVER", "IV", 92, 6, 20)], 2_560_000).unwrap();
        assert_eq!(resolve(&db, me).unwrap(), 1);
        assert_eq!(db.match_page(me, &[420], 0, 0, 1).unwrap()[0].lp_delta, Some(19));
    }

    #[test]
    fn back_to_back_games_from_client() {
        // Как в логе 2026-12-08: снимок из клиента — в ту же секунду, что конец матча (чуть раньше по часам Riot).
        let db = Db::open_in_memory().unwrap();
        let me = "me";
        record_snapshots(&db, me, &[entry("GOLD", "IV", 67, 266, 278)], 1_000_000).unwrap();
        db.insert_match(&fake_match("EUW1_1", 420, 2_000_000, 1382, me, true), b"{}").unwrap(); // конец 3_382_000
        record_snapshots(&db, me, &[entry("GOLD", "IV", 86, 267, 278)], 3_381_700).unwrap();
        db.insert_match(&fake_match("EUW1_2", 420, 5_000_000, 930, me, true), b"{}").unwrap(); // конец 5_930_000
        record_snapshots(&db, me, &[entry("GOLD", "III", 6, 268, 278)], 5_929_500).unwrap();
        assert_eq!(rebuild(&db, me).unwrap(), 2);
        let page = db.match_page(me, &[420], 0, 0, 20).unwrap();
        let lp = |id: &str| page.iter().find(|m| m.match_id == id).and_then(|m| m.lp_delta);
        assert_eq!(lp("EUW1_1"), Some(19));
        assert_eq!(lp("EUW1_2"), Some(20));
    }

    #[test]
    fn two_games_between_snapshots_get_nothing() {
        let db = Db::open_in_memory().unwrap();
        let me = "me";
        record_snapshots(&db, me, &[entry("GOLD", "III", 50, 10, 10)], 1_000_000).unwrap();
        db.insert_match(&fake_match("EUW1_1", 420, 1_100_000, 300, me, true), b"{}").unwrap();
        db.insert_match(&fake_match("EUW1_2", 420, 1_500_000, 300, me, false), b"{}").unwrap();
        record_snapshots(&db, me, &[entry("GOLD", "III", 52, 11, 11)], 2_000_000).unwrap();
        assert_eq!(resolve(&db, me).unwrap(), 0);
    }

    #[test]
    fn late_match_is_resolved_later() {
        let db = Db::open_in_memory().unwrap();
        let me = "me";
        record_snapshots(&db, me, &[entry("SILVER", "IV", 92, 5, 5)], 1_000_000).unwrap();
        // LP уже обновился, а матч в Match-V5 ещё не появился.
        record_snapshots(&db, me, &[entry("SILVER", "IV", 75, 5, 6)], 2_000_000).unwrap();
        assert_eq!(resolve(&db, me).unwrap(), 0);
        db.insert_match(&fake_match("EUW1_7", 420, 1_100_000, 600, me, false), b"{}").unwrap();
        assert_eq!(resolve(&db, me).unwrap(), 1);
        assert_eq!(db.match_page(me, &[420], 0, 0, 1).unwrap()[0].lp_delta, Some(-17));
    }

    #[test]
    fn stale_source_does_not_roll_back() {
        let db = Db::open_in_memory().unwrap();
        let me = "me";
        // Клиент LoL: до и после игры.
        record_snapshots(&db, me, &[entry("GOLD", "III", 18, 31, 29)], 1_000_000).unwrap();
        record_snapshots(&db, me, &[entry("GOLD", "III", 39, 32, 29)], 2_000_000).unwrap();
        // league-v4 ещё не обновился — тот же ответ, что до игры: не пишем.
        assert_eq!(record_snapshots(&db, me, &[entry("GOLD", "III", 18, 31, 29)], 2_100_000).unwrap(), 0);
        assert_eq!(db.snapshots(me, "RANKED_SOLO_5x5").unwrap().len(), 2);
        // Через сутки меньше игр — это уже сброс сезона, пишем.
        assert_eq!(record_snapshots(&db, me, &[entry("SILVER", "I", 0, 0, 0)], 2_000_000 + STALE_GUARD_MS).unwrap(), 1);
    }

    #[test]
    fn unchanged_snapshot_is_not_duplicated() {
        let db = Db::open_in_memory().unwrap();
        assert_eq!(record_snapshots(&db, "me", &[entry("GOLD", "III", 18, 1, 1)], 1).unwrap(), 1);
        assert_eq!(record_snapshots(&db, "me", &[entry("GOLD", "III", 18, 1, 1)], 2).unwrap(), 0);
        let p = peak(&db, "me", "RANKED_SOLO_5x5", None, 0, 3).unwrap().unwrap();
        assert_eq!((p.tier.as_str(), p.lp), ("GOLD", 18));
    }

    #[test]
    fn peak_and_history_ignore_previous_season() {
        let db = Db::open_in_memory().unwrap();
        record_snapshots(&db, "me", &[entry("PLATINUM", "I", 80, 60, 40)], 1_000).unwrap();
        // Новый сезон с 100_000: прошлая платина в пик не входит.
        assert!(peak(&db, "me", "RANKED_SOLO_5x5", None, 100_000, 200_000).unwrap().is_none());
        record_snapshots(&db, "me", &[entry("SILVER", "II", 10, 3, 2)], 100_000 + STALE_GUARD_MS).unwrap();
        let p = peak(&db, "me", "RANKED_SOLO_5x5", None, 100_000, 200_000 + STALE_GUARD_MS).unwrap().unwrap();
        assert_eq!((p.tier.as_str(), p.lp), ("SILVER", 10));
        let h = history(&db, "me", "RANKED_SOLO_5x5", 100_000).unwrap();
        assert_eq!(h.iter().map(|x| x.tier.as_str()).collect::<Vec<_>>(), ["SILVER"]);
    }
}
