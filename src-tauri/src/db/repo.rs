//! Запросы к базе. Вся статистика UI («20 игр», чемпионы сезона, роли, классы) считается отсюда без Riot API.

use rusqlite::{params, params_from_iter, OptionalExtension, Row};

use super::Db;
use crate::dto::*;
use crate::error::AppResult;
use crate::riot::dto::{LeagueEntry, Match, MatchParticipant};

/// Очереди, которые ведёт приложение: Соло/Дуо, Флекс, Драфт, Быстрая игра, Swiftplay.
pub const QUEUES: [i32; 5] = [420, 440, 400, 490, 480];

pub fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Фильтр ленты → очереди.
pub fn filter_queues(filter: &str) -> &'static [i32] {
    match filter {
        "solo" => &[420],
        "flex" => &[440],
        "normal" => &[400, 490, 480],
        _ => &QUEUES,
    }
}

/// Группа «Чемпионов сезона» → очереди.
pub fn group_queues(group: &str) -> &'static [i32] {
    match group {
        "solo" => &[420],
        "flex" => &[440],
        "normal" => &[400, 490, 480],
        _ => &[420, 440],
    }
}

/// Номер матча из id (`EUW1_7612345678` → 7612345678): растёт со временем, по нему сортируем id из разных очередей.
pub fn match_num(id: &str) -> u64 {
    id.rsplit('_').next().and_then(|n| n.parse().ok()).unwrap_or(0)
}

fn placeholders(n: usize) -> String {
    vec!["?"; n].join(",")
}

#[derive(Debug, Clone)]
pub struct AccountRow {
    pub puuid: String,
    pub game_name: String,
    pub tag: String,
    pub icon_id: i64,
    pub level: i64,
    pub is_own: bool,
    pub updated_at: i64,
    pub summoner_at: i64,
    pub added_at: i64,
    pub season_done_at: Option<i64>,
}

impl AccountRow {
    pub fn to_dto(&self) -> AccountDto {
        AccountDto {
            puuid: self.puuid.clone(),
            game_name: self.game_name.clone(),
            tag_line: self.tag.clone(),
            platform: "EUW1",
            profile_icon_id: self.icon_id,
            summoner_level: self.level,
            is_own: self.is_own,
            updated_at: self.updated_at,
        }
    }

    pub fn riot_id(&self) -> String {
        format!("{}#{}", self.game_name, self.tag)
    }
}

const ACCOUNT_COLS: &str = "puuid, game_name, tag, icon_id, level, is_own, updated_at, summoner_at, added_at, season_done_at";

fn account_row(r: &Row) -> rusqlite::Result<AccountRow> {
    Ok(AccountRow {
        puuid: r.get(0)?,
        game_name: r.get(1)?,
        tag: r.get(2)?,
        icon_id: r.get(3)?,
        level: r.get(4)?,
        is_own: r.get::<_, i64>(5)? != 0,
        updated_at: r.get(6)?,
        summoner_at: r.get(7)?,
        added_at: r.get(8)?,
        season_done_at: r.get(9)?,
    })
}

#[derive(Debug, Clone, PartialEq)]
pub struct Snapshot {
    pub queue: String,
    pub tier: String,
    pub division: Option<String>,
    pub lp: i32,
    pub wins: i32,
    pub losses: i32,
    pub ts: i64,
}

/// Строка участника для агрегатов сезона.
#[derive(Debug, Clone)]
pub struct StatRow {
    pub champ: i32,
    pub win: bool,
    pub k: i64,
    pub d: i64,
    pub a: i64,
    pub cs: i64,
    pub duration: i64,
    pub position: String,
    pub team_kills: i64,
    pub match_id: String,
    pub lp: Option<i32>,
}

const STATS_COLS: &str = "p.puuid, p.riot_name, p.riot_tag, p.champ, p.team, p.position, p.champ_level, p.spells, p.runes, \
     p.k, p.d, p.a, p.cs, p.gold, p.dmg_dealt, p.dmg_taken, p.items, p.role_bound_item, p.win";

fn stats_row(r: &Row) -> rusqlite::Result<ParticipantStatsDto> {
    let spells: Vec<i32> = serde_json::from_str(&r.get::<_, String>(7)?).unwrap_or_default();
    let runes: RunePageDto = serde_json::from_str(&r.get::<_, String>(8)?).unwrap_or_default();
    let items: Vec<i32> = serde_json::from_str(&r.get::<_, String>(16)?).unwrap_or_default();
    let it = |i: usize| items.get(i).copied().unwrap_or(0);
    Ok(ParticipantStatsDto {
        puuid: r.get(0)?,
        riot_id_game_name: r.get(1)?,
        riot_id_tagline: r.get(2)?,
        champion_id: r.get(3)?,
        team_id: r.get(4)?,
        position: r.get(5)?,
        champ_level: r.get(6)?,
        spells: [spells.first().copied().unwrap_or(0), spells.get(1).copied().unwrap_or(0)],
        keystone: runes.primary[0],
        primary_style: runes.primary_style,
        sub_style: runes.sub_style,
        runes,
        kills: r.get(9)?,
        deaths: r.get(10)?,
        assists: r.get(11)?,
        cs: r.get(12)?,
        gold: r.get(13)?,
        damage_dealt: r.get(14)?,
        damage_taken: r.get(15)?,
        items: [it(0), it(1), it(2), it(3), it(4), it(5)],
        trinket: it(6),
        role_bound_item: r.get(17)?,
        win: r.get::<_, i64>(18)? != 0,
    })
}

/// Позиция участника: teamPosition → individualPosition → по порядку в команде (Riot отдаёт top, jg, mid, adc, sup).
fn position_of(p: &MatchParticipant, index_in_team: usize) -> String {
    for cand in [&p.team_position, &p.individual_position] {
        if let Some(pos) = cand.as_deref() {
            if POSITIONS.contains(&pos) {
                return pos.to_string();
            }
        }
    }
    POSITIONS[index_in_team % 5].to_string()
}

fn runes_of(p: &MatchParticipant) -> RunePageDto {
    let styles = &p.perks.styles;
    let primary = styles.iter().find(|s| s.description == "primaryStyle").or(styles.first());
    let sub = styles.iter().find(|s| s.description == "subStyle").or(styles.get(1));
    let sel = |s: Option<&crate::riot::dto::PerkStyle>, i: usize| s.and_then(|s| s.selections.get(i)).map_or(0, |x| x.perk);
    RunePageDto {
        primary_style: primary.map_or(0, |s| s.style),
        sub_style: sub.map_or(0, |s| s.style),
        primary: [sel(primary, 0), sel(primary, 1), sel(primary, 2), sel(primary, 3)],
        secondary: [sel(sub, 0), sel(sub, 1)],
        shards: [p.perks.stat_perks.offense, p.perks.stat_perks.flex, p.perks.stat_perks.defense],
    }
}

/// Итоги команд для раскрытой карточки.
pub fn team_summaries(m: &Match) -> Vec<TeamSummaryDto> {
    [100, 200]
        .iter()
        .map(|&team_id| {
            let ps: Vec<&MatchParticipant> = m.info.participants.iter().filter(|p| p.team_id == team_id).collect();
            let t = m.info.teams.iter().find(|t| t.team_id == team_id);
            let o = t.map(|t| t.objectives.clone()).unwrap_or_default();
            TeamSummaryDto {
                team_id,
                win: t.map_or_else(|| ps.first().is_some_and(|p| p.win), |t| t.win),
                kills: ps.iter().map(|p| p.kills).sum(),
                gold: ps.iter().map(|p| p.gold_earned).sum(),
                towers: o.tower.kills,
                dragons: o.dragon.kills,
                barons: o.baron.kills,
                heralds: o.rift_herald.kills,
                grubs: o.horde.kills,
                inhibitors: o.inhibitor.kills,
                bans: t.map(|t| t.bans.iter().map(|b| b.champion_id).filter(|&c| c > 0).collect()).unwrap_or_default(),
            }
        })
        .collect()
}

impl Db {
    // ——— Аккаунты ———

    pub fn account(&self, puuid: &str) -> AppResult<Option<AccountRow>> {
        self.with(|c| {
            c.query_row(&format!("SELECT {ACCOUNT_COLS} FROM accounts WHERE puuid = ?1"), [puuid], account_row).optional()
        })
    }

    pub fn account_by_riot_id(&self, game_name: &str, tag: &str) -> AppResult<Option<AccountRow>> {
        self.with(|c| {
            c.query_row(
                &format!("SELECT {ACCOUNT_COLS} FROM accounts WHERE lower(game_name) = lower(?1) AND lower(tag) = lower(?2)"),
                [game_name, tag],
                account_row,
            )
            .optional()
        })
    }

    pub fn own_accounts(&self) -> AppResult<Vec<AccountRow>> {
        self.with(|c| {
            let mut st = c.prepare(&format!("SELECT {ACCOUNT_COLS} FROM accounts WHERE is_own = 1 ORDER BY sort, rowid"))?;
            let rows = st.query_map([], account_row)?.collect();
            rows
        })
    }

    /// Создать аккаунт или обновить Riot ID (ники меняются).
    pub fn upsert_identity(&self, puuid: &str, game_name: &str, tag: &str) -> AppResult<()> {
        self.with(|c| {
            c.execute(
                "INSERT INTO accounts (puuid, game_name, tag) VALUES (?1, ?2, ?3)
                 ON CONFLICT(puuid) DO UPDATE SET game_name = excluded.game_name, tag = excluded.tag",
                params![puuid, game_name, tag],
            )
            .map(|_| ())
        })
    }

    pub fn update_summoner(&self, puuid: &str, icon_id: i64, level: i64, now: i64) -> AppResult<()> {
        self.with(|c| {
            c.execute("UPDATE accounts SET icon_id = ?2, level = ?3, summoner_at = ?4 WHERE puuid = ?1", params![puuid, icon_id, level, now])
                .map(|_| ())
        })
    }

    pub fn set_own(&self, puuid: &str, now: i64) -> AppResult<()> {
        self.with(|c| {
            c.execute(
                "UPDATE accounts SET is_own = 1,
                    added_at = CASE WHEN added_at = 0 THEN ?2 ELSE added_at END,
                    sort = (SELECT COALESCE(MAX(sort), 0) + 1 FROM accounts WHERE is_own = 1)
                 WHERE puuid = ?1 AND is_own = 0",
                params![puuid, now],
            )
            .map(|_| ())
        })
    }

    pub fn unset_own(&self, puuid: &str) -> AppResult<()> {
        self.with(|c| c.execute("UPDATE accounts SET is_own = 0 WHERE puuid = ?1", params![puuid]).map(|_| ()))
    }

    /// Профиль открыли в приложении (для чужих: от этого момента считается срок хранения).
    pub fn touch_opened(&self, puuid: &str, now: i64) -> AppResult<()> {
        self.with(|c| c.execute("UPDATE accounts SET opened_at = ?2 WHERE puuid = ?1", params![puuid, now]).map(|_| ()))
    }

    /// Удалить чужие профили, которые не открывали, не искали и не обновляли с `cutoff`,
    /// и матчи, где не осталось ни своего аккаунта, ни ещё хранимого чужого. Свои данные не трогает.
    /// Возвращает (удалено профилей, удалено матчей).
    pub fn purge_foreign(&self, cutoff: i64) -> AppResult<(usize, usize)> {
        self.with(|c| {
            let tx = c.transaction()?;
            tx.execute(
                "CREATE TEMP TABLE keep_p AS SELECT puuid FROM accounts
                 WHERE is_own = 1 OR MAX(opened_at, updated_at, summoner_at, added_at) >= ?1",
                [cutoff],
            )?;
            let accounts = tx.execute("DELETE FROM accounts WHERE puuid NOT IN (SELECT puuid FROM keep_p)", [])?;
            tx.execute_batch(
                "CREATE TEMP TABLE drop_m AS SELECT match_id FROM matches m WHERE NOT EXISTS (
                     SELECT 1 FROM participants p JOIN keep_p k ON k.puuid = p.puuid WHERE p.match_id = m.match_id);
                 DELETE FROM participants WHERE match_id IN (SELECT match_id FROM drop_m);
                 DELETE FROM match_lp WHERE match_id IN (SELECT match_id FROM drop_m);",
            )?;
            let matches = tx.execute("DELETE FROM matches WHERE match_id IN (SELECT match_id FROM drop_m)", [])?;
            // Ранги участников чужих матчей и удалённых профилей: кэш всё равно живёт час.
            tx.execute("DELETE FROM rank_cache WHERE fetched_at < ?1 AND puuid NOT IN (SELECT puuid FROM keep_p)", [cutoff])?;
            tx.execute("DELETE FROM rank_snapshots WHERE puuid NOT IN (SELECT puuid FROM accounts)", [])?;
            tx.execute_batch("DROP TABLE keep_p; DROP TABLE drop_m;")?;
            tx.commit()?;
            Ok((accounts, matches))
        })
    }

    pub fn set_updated(&self, puuid: &str, now: i64) -> AppResult<()> {
        self.with(|c| c.execute("UPDATE accounts SET updated_at = ?2 WHERE puuid = ?1", params![puuid, now]).map(|_| ()))
    }

    pub fn set_season_done(&self, puuid: &str, at: Option<i64>) -> AppResult<()> {
        self.with(|c| c.execute("UPDATE accounts SET season_done_at = ?2 WHERE puuid = ?1", params![puuid, at]).map(|_| ()))
    }

    // ——— Смена PUUID (ключ другого проекта Riot) ———

    /// Актуальный PUUID: если этот уже перепривязан, вернуть новый.
    pub fn canonical(&self, puuid: &str) -> AppResult<String> {
        self.with(|c| {
            let new: Option<String> = c.query_row("SELECT new FROM puuid_alias WHERE old = ?1", [puuid], |r| r.get(0)).optional()?;
            Ok(new.unwrap_or_else(|| puuid.to_string()))
        })
    }

    /// Перенести все данные игрока со старого PUUID на новый одной транзакцией.
    /// Если под новым PUUID уже что-то есть (игрока нашли заново после смены ключа), строки старого
    /// дополняют их: свой/не свой, порядок вкладок и история LP берутся из старой записи.
    pub fn rebind_puuid(&self, old: &str, new: &str) -> AppResult<()> {
        if old == new {
            return Ok(());
        }
        self.with(|c| {
            let tx = c.transaction()?;
            let old_exists = tx.query_row("SELECT 1 FROM accounts WHERE puuid = ?1", [old], |_| Ok(())).optional()?.is_some();
            if old_exists {
                let new_own: bool = tx
                    .query_row("SELECT is_own FROM accounts WHERE puuid = ?1", [new], |r| r.get(0))
                    .optional()?
                    .unwrap_or(false);
                tx.execute("DELETE FROM accounts WHERE puuid = ?1", [new])?;
                tx.execute("UPDATE accounts SET puuid = ?2, is_own = MAX(is_own, ?3) WHERE puuid = ?1", params![old, new, new_own])?;
            }
            // Матч скачан один раз, поэтому (match_id, новый puuid) обычно свободен; OR IGNORE — на всякий случай.
            for table in ["participants", "match_lp", "rank_cache"] {
                tx.execute(&format!("UPDATE OR IGNORE {table} SET puuid = ?2 WHERE puuid = ?1"), params![old, new])?;
                tx.execute(&format!("DELETE FROM {table} WHERE puuid = ?1"), [old])?;
            }
            tx.execute("UPDATE rank_snapshots SET puuid = ?2 WHERE puuid = ?1", params![old, new])?;
            tx.execute("UPDATE settings SET value = ?2 WHERE key = 'selected_puuid' AND value = ?1", params![old, new])?;
            tx.execute("UPDATE puuid_alias SET new = ?2 WHERE new = ?1", params![old, new])?;
            tx.execute("DELETE FROM puuid_alias WHERE old = ?1", [new])?;
            tx.execute("INSERT OR REPLACE INTO puuid_alias (old, new) VALUES (?1, ?2)", params![old, new])?;
            tx.commit()
        })
    }

    // ——— Настройки ———

    pub fn setting(&self, key: &str) -> AppResult<Option<String>> {
        self.with(|c| c.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0)).optional())
    }

    pub fn set_setting(&self, key: &str, value: &str) -> AppResult<()> {
        self.with(|c| {
            c.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                [key, value],
            )
            .map(|_| ())
        })
    }

    // ——— Матчи: запись ———

    pub fn has_match(&self, match_id: &str) -> AppResult<bool> {
        self.with(|c| c.query_row("SELECT 1 FROM matches WHERE match_id = ?1", [match_id], |_| Ok(())).optional().map(|o| o.is_some()))
    }

    /// Каких матчей из списка нет в базе (порядок сохраняется).
    pub fn missing_matches(&self, ids: &[String]) -> AppResult<Vec<String>> {
        let mut out = Vec::new();
        for id in ids {
            if !self.has_match(id)? {
                out.push(id.clone());
            }
        }
        Ok(out)
    }

    pub fn insert_match(&self, m: &Match, raw: &[u8]) -> AppResult<()> {
        let info = &m.info;
        let start = if info.game_start_timestamp > 0 { info.game_start_timestamp } else { info.game_creation };
        let duration = info.game_duration;
        let end = info.game_end_timestamp.filter(|&e| e > 0).unwrap_or(start + duration * 1000);
        let patch = info.game_version.split('.').take(2).collect::<Vec<_>>().join(".");
        let teams = team_summaries(m);
        let teams_json = serde_json::to_string(&teams)?;
        let raw_zstd = zstd::encode_all(raw, 9)?;

        // Индекс внутри команды — для запасного определения позиции.
        let mut idx_in_team = std::collections::HashMap::<i32, usize>::new();
        let mut rows = Vec::new();
        for (slot, p) in info.participants.iter().enumerate() {
            let i = idx_in_team.entry(p.team_id).or_insert(0);
            let position = position_of(p, *i);
            *i += 1;
            let team_kills = teams.iter().find(|t| t.team_id == p.team_id).map_or(0, |t| t.kills);
            let name = p.riot_id_game_name.clone().filter(|s| !s.is_empty()).or_else(|| p.summoner_name.clone()).unwrap_or_default();
            let items = [p.item0, p.item1, p.item2, p.item3, p.item4, p.item5, p.item6];
            rows.push((slot, p, position, team_kills, name, items));
        }

        self.with(|c| {
            let tx = c.transaction()?;
            tx.execute(
                "INSERT OR REPLACE INTO matches (match_id, queue, start_ts, end_ts, duration, patch, teams_json, raw_zstd)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![m.metadata.match_id, info.queue_id, start, end, duration, patch, teams_json, raw_zstd],
            )?;
            {
                let mut st = tx.prepare(
                    "INSERT OR REPLACE INTO participants (match_id, puuid, queue, start_ts, duration, slot, champ, team, position, win,
                        k, d, a, cs, gold, dmg_dealt, dmg_taken, champ_level, items, role_bound_item, spells, runes, riot_name, riot_tag, team_kills)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25)",
                )?;
                for (slot, p, position, team_kills, name, items) in &rows {
                    let puuid = if p.puuid.is_empty() || p.puuid == "BOT" { format!("bot-{slot}") } else { p.puuid.clone() };
                    st.execute(params![
                        m.metadata.match_id,
                        puuid,
                        info.queue_id,
                        start,
                        duration,
                        *slot as i64,
                        p.champion_id,
                        p.team_id,
                        position,
                        p.win as i64,
                        p.kills,
                        p.deaths,
                        p.assists,
                        p.total_minions_killed + p.neutral_minions_killed,
                        p.gold_earned,
                        p.total_damage_dealt_to_champions,
                        p.total_damage_taken,
                        p.champ_level,
                        serde_json::to_string(items).unwrap_or_default(),
                        p.role_bound_item.unwrap_or(0),
                        serde_json::to_string(&[p.summoner1_id, p.summoner2_id]).unwrap_or_default(),
                        serde_json::to_string(&runes_of(p)).unwrap_or_default(),
                        name,
                        p.riot_id_tagline.clone().unwrap_or_default(),
                        team_kills,
                    ])?;
                }
            }
            tx.commit()
        })
    }

    // ——— Матчи: чтение ———

    /// Самый свежий матч игрока в отслеживаемых очередях (unix ms начала).
    pub fn newest_start_ts(&self, puuid: &str, since: i64) -> AppResult<Option<i64>> {
        let q = placeholders(QUEUES.len());
        self.with(|c| {
            let sql = format!("SELECT MAX(start_ts) FROM participants WHERE puuid = ? AND start_ts >= ? AND queue IN ({q})");
            c.query_row(&sql, params_from_iter(values(puuid, since, &QUEUES)), |r| r.get(0))
        })
    }

    pub fn oldest_start_ts(&self, puuid: &str, queues: &[i32], since: i64) -> AppResult<Option<i64>> {
        let q = placeholders(queues.len());
        self.with(|c| {
            let sql = format!("SELECT MIN(start_ts) FROM participants WHERE puuid = ? AND start_ts >= ? AND queue IN ({q})");
            c.query_row(&sql, params_from_iter(values(puuid, since, queues)), |r| r.get(0))
        })
    }

    pub fn count_matches(&self, puuid: &str, queues: &[i32], since: i64) -> AppResult<i64> {
        let q = placeholders(queues.len());
        self.with(|c| {
            let sql = format!("SELECT COUNT(*) FROM participants WHERE puuid = ? AND start_ts >= ? AND queue IN ({q})");
            c.query_row(&sql, params_from_iter(values(puuid, since, queues)), |r| r.get(0))
        })
    }

    /// Страница ленты: матчи игрока, новые сверху, с 10 пиками и ±LP.
    pub fn match_page(&self, puuid: &str, queues: &[i32], since: i64, offset: i64, count: i64) -> AppResult<Vec<MatchSummaryDto>> {
        let q = placeholders(queues.len());
        self.with(|c| {
            let sql = format!(
                "SELECT {STATS_COLS}, p.match_id, p.queue, p.start_ts, p.duration, p.team_kills, l.delta
                 FROM participants p LEFT JOIN match_lp l ON l.match_id = p.match_id AND l.puuid = p.puuid
                 WHERE p.puuid = ? AND p.start_ts >= ? AND p.queue IN ({q})
                 ORDER BY p.start_ts DESC LIMIT {count} OFFSET {offset}"
            );
            let mut st = c.prepare(&sql)?;
            let mine: Vec<(ParticipantStatsDto, String, i32, i64, i64, i64, Option<i32>)> = st
                .query_map(params_from_iter(values(puuid, since, queues)), |r| {
                    Ok((stats_row(r)?, r.get(19)?, r.get(20)?, r.get(21)?, r.get(22)?, r.get(23)?, r.get(24)?))
                })?
                .collect::<rusqlite::Result<_>>()?;
            let mut picks_st = c.prepare(
                "SELECT puuid, riot_name, riot_tag, champ, team, position FROM participants WHERE match_id = ?1 ORDER BY team, slot",
            )?;
            let mut out = Vec::with_capacity(mine.len());
            for (me, match_id, queue_id, start_ts, duration, team_kills, lp) in mine {
                let mut picks: Vec<ParticipantBaseDto> = picks_st
                    .query_map([&match_id], |r| {
                        Ok(ParticipantBaseDto {
                            puuid: r.get(0)?,
                            riot_id_game_name: r.get(1)?,
                            riot_id_tagline: r.get(2)?,
                            champion_id: r.get(3)?,
                            team_id: r.get(4)?,
                            position: r.get(5)?,
                        })
                    })?
                    .collect::<rusqlite::Result<_>>()?;
                sort_by_role(&mut picks, |p| (p.team_id, p.position.as_str()));
                let kp = if team_kills > 0 { (me.kills + me.assists) as f64 / team_kills as f64 } else { 0.0 };
                out.push(MatchSummaryDto {
                    match_id,
                    queue_id,
                    start_ts,
                    duration_sec: duration,
                    me,
                    kill_participation: kp.min(1.0),
                    lp_delta: lp,
                    picks,
                });
            }
            Ok(out)
        })
    }

    pub fn match_details(&self, match_id: &str) -> AppResult<Option<MatchDetailsDto>> {
        self.with(|c| {
            let head = c
                .query_row("SELECT queue, start_ts, duration, teams_json FROM matches WHERE match_id = ?1", [match_id], |r| {
                    Ok((r.get::<_, i32>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?))
                })
                .optional()?;
            let Some((queue_id, start_ts, duration, teams_json)) = head else { return Ok(None) };
            let mut st = c.prepare(&format!("SELECT {STATS_COLS} FROM participants p WHERE p.match_id = ?1 ORDER BY p.team, p.slot"))?;
            let mut participants: Vec<ParticipantStatsDto> = st.query_map([match_id], stats_row)?.collect::<rusqlite::Result<_>>()?;
            sort_by_role(&mut participants, |p| (p.team_id, p.position.as_str()));
            let teams: Vec<TeamSummaryDto> = serde_json::from_str(&teams_json).unwrap_or_default();
            Ok(Some(MatchDetailsDto { match_id: match_id.to_string(), queue_id, start_ts, duration_sec: duration, teams, participants }))
        })
    }

    /// Последние игры игрока (для полоски формы в лайв-игре).
    pub fn recent_games(&self, puuid: &str, n: i64) -> AppResult<Vec<RecentGameDto>> {
        let q = placeholders(QUEUES.len());
        self.with(|c| {
            let sql = format!("SELECT match_id, champ, win FROM participants WHERE puuid = ? AND start_ts >= ? AND queue IN ({q}) ORDER BY start_ts DESC LIMIT {n}");
            let mut st = c.prepare(&sql)?;
            let rows = st
                .query_map(params_from_iter(values(puuid, 0, &QUEUES)), |r| {
                    Ok(RecentGameDto { match_id: r.get(0)?, champion_id: r.get(1)?, win: r.get::<_, i64>(2)? != 0 })
                })?
                .collect();
            rows
        })
    }

    /// Последние `n` игр игрока в заданных очередях (своя полоска в лайв-игре).
    pub fn recent_games_in(&self, puuid: &str, queues: &[i32], n: i64) -> AppResult<Vec<RecentGameDto>> {
        let q = placeholders(queues.len());
        self.with(|c| {
            let sql = format!("SELECT match_id, champ, win FROM participants WHERE puuid = ? AND start_ts >= ? AND queue IN ({q}) ORDER BY start_ts DESC LIMIT {n}");
            let mut st = c.prepare(&sql)?;
            let rows = st
                .query_map(params_from_iter(values(puuid, 0, queues)), |r| {
                    Ok(RecentGameDto { match_id: r.get(0)?, champion_id: r.get(1)?, win: r.get::<_, i64>(2)? != 0 })
                })?
                .collect();
            rows
        })
    }

    /// Чемпион и позиция игрока в последних `n` играх Ущелья (очереди [`QUEUES`]) — для угадывания ролей в лайв-игре.
    pub fn recent_positions(&self, puuid: &str, n: i64) -> AppResult<Vec<(i64, String)>> {
        let q = placeholders(QUEUES.len());
        self.with(|c| {
            let sql = format!(
                "SELECT champ, position FROM participants WHERE puuid = ? AND start_ts >= ? AND queue IN ({q}) AND position <> '' ORDER BY start_ts DESC LIMIT {n}"
            );
            let mut st = c.prepare(&sql)?;
            let rows = st.query_map(params_from_iter(values(puuid, 0, &QUEUES)), |r| Ok((r.get(0)?, r.get(1)?)))?.collect();
            rows
        })
    }

    /// Чемпион и результат игрока в этих матчах, в том же порядке; матчей, которых нет в базе, — пропускает.
    pub fn games_by_ids(&self, puuid: &str, ids: &[String]) -> AppResult<Vec<RecentGameDto>> {
        self.with(|c| {
            let mut st = c.prepare("SELECT champ, win FROM participants WHERE match_id = ?1 AND puuid = ?2")?;
            let mut out = Vec::with_capacity(ids.len());
            for id in ids {
                if let Some((champ, win)) = st.query_row(params![id, puuid], |r| Ok((r.get::<_, i32>(0)?, r.get::<_, i64>(1)? != 0))).optional()? {
                    out.push(RecentGameDto { match_id: id.clone(), champion_id: champ, win });
                }
            }
            Ok(out)
        })
    }

    /// Строки участника для агрегатов (новые сверху). `limit` — None: все.
    pub fn stat_rows(&self, puuid: &str, queues: &[i32], since: i64, limit: Option<i64>) -> AppResult<Vec<StatRow>> {
        let q = placeholders(queues.len());
        let lim = limit.map(|n| format!(" LIMIT {n}")).unwrap_or_default();
        self.with(|c| {
            let sql = format!(
                "SELECT p.champ, p.win, p.k, p.d, p.a, p.cs, p.duration, p.position, p.team_kills, p.match_id, l.delta
                 FROM participants p LEFT JOIN match_lp l ON l.match_id = p.match_id AND l.puuid = p.puuid
                 WHERE p.puuid = ? AND p.start_ts >= ? AND p.queue IN ({q}) ORDER BY p.start_ts DESC{lim}"
            );
            let mut st = c.prepare(&sql)?;
            let rows = st
                .query_map(params_from_iter(values(puuid, since, queues)), |r| {
                    Ok(StatRow {
                        champ: r.get(0)?,
                        win: r.get::<_, i64>(1)? != 0,
                        k: r.get(2)?,
                        d: r.get(3)?,
                        a: r.get(4)?,
                        cs: r.get(5)?,
                        duration: r.get(6)?,
                        position: r.get(7)?,
                        team_kills: r.get(8)?,
                        match_id: r.get(9)?,
                        lp: r.get(10)?,
                    })
                })?
                .collect();
            rows
        })
    }

    /// Ник игрока в его самом свежем матче — бесплатное обновление Riot ID без account-v1.
    pub fn latest_riot_id(&self, puuid: &str) -> AppResult<Option<(String, String)>> {
        self.with(|c| {
            c.query_row(
                "SELECT riot_name, riot_tag FROM participants WHERE puuid = ?1 AND riot_name != '' AND riot_tag != '' ORDER BY start_ts DESC LIMIT 1",
                [puuid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
        })
    }

    // ——— Ранги ———

    pub fn save_league(&self, puuid: &str, entries: &[LeagueEntry], now: i64) -> AppResult<()> {
        self.with(|c| {
            let tx = c.transaction()?;
            tx.execute("DELETE FROM rank_cache WHERE puuid = ?1", [puuid])?;
            let mut any = false;
            for e in entries.iter().filter(|e| e.queue_type == "RANKED_SOLO_5x5" || e.queue_type == "RANKED_FLEX_SR") {
                any = true;
                tx.execute(
                    "INSERT INTO rank_cache (puuid, queue, tier, division, lp, wins, losses, fetched_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![puuid, e.queue_type, e.tier, division_of(&e.tier, &e.rank), e.league_points, e.wins, e.losses, now],
                )?;
            }
            if !any {
                tx.execute(
                    "INSERT INTO rank_cache (puuid, queue, tier, division, lp, wins, losses, fetched_at) VALUES (?1, '', '', NULL, 0, 0, 0, ?2)",
                    params![puuid, now],
                )?;
            }
            tx.commit()
        })
    }

    /// Ранги из кэша и когда они получены (None — ни разу не запрашивали).
    pub fn league(&self, puuid: &str) -> AppResult<(Vec<LeagueEntryDto>, Option<i64>)> {
        self.with(|c| {
            let mut st = c.prepare("SELECT queue, tier, division, lp, wins, losses, fetched_at FROM rank_cache WHERE puuid = ?1")?;
            let mut fetched = None;
            let mut out = Vec::new();
            let rows = st.query_map([puuid], |r| {
                Ok((
                    LeagueEntryDto { queue: r.get(0)?, tier: r.get(1)?, division: r.get(2)?, lp: r.get(3)?, wins: r.get(4)?, losses: r.get(5)? },
                    r.get::<_, i64>(6)?,
                ))
            })?;
            for row in rows {
                let (e, at) = row?;
                fetched = Some(fetched.map_or(at, |f: i64| f.max(at)));
                if !e.queue.is_empty() {
                    out.push(e);
                }
            }
            Ok((out, fetched))
        })
    }

    pub fn last_snapshot(&self, puuid: &str, queue: &str) -> AppResult<Option<Snapshot>> {
        self.with(|c| {
            c.query_row(
                "SELECT queue, tier, division, lp, wins, losses, ts FROM rank_snapshots WHERE puuid = ?1 AND queue = ?2 ORDER BY ts DESC, id DESC LIMIT 1",
                [puuid, queue],
                snapshot_row,
            )
            .optional()
        })
    }

    pub fn insert_snapshot(&self, puuid: &str, s: &Snapshot) -> AppResult<()> {
        self.with(|c| {
            c.execute(
                "INSERT INTO rank_snapshots (puuid, queue, tier, division, lp, wins, losses, ts) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![puuid, s.queue, s.tier, s.division, s.lp, s.wins, s.losses, s.ts],
            )
            .map(|_| ())
        })
    }

    pub fn snapshots(&self, puuid: &str, queue: &str) -> AppResult<Vec<Snapshot>> {
        self.with(|c| {
            let mut st = c.prepare("SELECT queue, tier, division, lp, wins, losses, ts FROM rank_snapshots WHERE puuid = ?1 AND queue = ?2 ORDER BY ts, id")?;
            let rows = st.query_map([puuid, queue], snapshot_row)?.collect();
            rows
        })
    }

    /// Последний снимок очереди не позже `ts` (например, снимок «до игры» для матча, начавшегося в `ts`).
    pub fn snapshot_at_or_before(&self, puuid: &str, queue: &str, ts: i64) -> AppResult<Option<Snapshot>> {
        self.with(|c| {
            c.query_row(
                "SELECT queue, tier, division, lp, wins, losses, ts FROM rank_snapshots WHERE puuid = ?1 AND queue = ?2 AND ts <= ?3
                 ORDER BY ts DESC, id DESC LIMIT 1",
                params![puuid, queue, ts],
                snapshot_row,
            )
            .optional()
        })
    }

    /// Начало и очередь матча (None — матча нет в базе).
    pub fn match_start(&self, match_id: &str) -> AppResult<Option<(i64, i32)>> {
        self.with(|c| c.query_row("SELECT start_ts, queue FROM matches WHERE match_id = ?1", [match_id], |r| Ok((r.get(0)?, r.get(1)?))).optional())
    }

    /// Игры очереди, закончившиеся в (from, to] — кандидаты на ±LP между двумя снимками.
    /// Конец — начало + длительность (момент победы), а не `gameEndTimestamp`: тот Riot ставит, когда сервер
    /// закрывает игру, а это бывает заметно позже — уже после того, как клиент LoL показал новые LP.
    pub fn games_ending_between(&self, puuid: &str, queue: i32, from: i64, to: i64) -> AppResult<Vec<(String, bool)>> {
        self.with(|c| {
            let mut st = c.prepare(
                "SELECT p.match_id, p.win FROM participants p JOIN matches m ON m.match_id = p.match_id
                 WHERE p.puuid = ?1 AND p.queue = ?2
                   AND m.start_ts + m.duration * 1000 > ?3 AND m.start_ts + m.duration * 1000 <= ?4",
            )?;
            let rows = st.query_map(params![puuid, queue, from, to], |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0)))?.collect();
            rows
        })
    }

    pub fn has_match_lp(&self, match_id: &str, puuid: &str) -> AppResult<bool> {
        self.with(|c| {
            c.query_row("SELECT 1 FROM match_lp WHERE match_id = ?1 AND puuid = ?2", [match_id, puuid], |_| Ok(())).optional().map(|o| o.is_some())
        })
    }

    /// Для определения сезона: самое раннее начало матча на каждой версии → (начало, первое число версии).
    pub fn season_version_rows(&self) -> AppResult<Vec<(i64, i64)>> {
        self.with(|c| {
            let mut st = c.prepare("SELECT patch, MIN(start_ts) FROM matches WHERE patch <> '' GROUP BY patch")?;
            let rows: Vec<(String, i64)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
            Ok(rows.into_iter().filter_map(|(p, ts)| Some((ts, crate::season_detect::major(&p)?))).collect())
        })
    }

    pub fn clear_match_lp(&self, puuid: &str) -> AppResult<()> {
        self.with(|c| c.execute("DELETE FROM match_lp WHERE puuid = ?1", [puuid]).map(|_| ()))
    }

    pub fn insert_match_lp(&self, match_id: &str, puuid: &str, delta: i32) -> AppResult<()> {
        self.with(|c| {
            c.execute("INSERT OR REPLACE INTO match_lp (match_id, puuid, delta) VALUES (?1, ?2, ?3)", params![match_id, puuid, delta]).map(|_| ())
        })
    }

    /// Сколько всего запросов в базе (для лога smoke-теста).
    pub fn stats(&self) -> AppResult<(i64, i64, i64)> {
        self.with(|c| {
            let m = c.query_row("SELECT COUNT(*) FROM matches", [], |r| r.get(0))?;
            let p = c.query_row("SELECT COUNT(*) FROM participants", [], |r| r.get(0))?;
            let s = c.query_row("SELECT COUNT(*) FROM rank_snapshots", [], |r| r.get(0))?;
            Ok((m, p, s))
        })
    }
}

fn values(puuid: &str, since: i64, queues: &[i32]) -> Vec<rusqlite::types::Value> {
    let mut v: Vec<rusqlite::types::Value> = vec![puuid.to_string().into(), since.into()];
    v.extend(queues.iter().map(|&q| (q as i64).into()));
    v
}

fn snapshot_row(r: &Row) -> rusqlite::Result<Snapshot> {
    Ok(Snapshot { queue: r.get(0)?, tier: r.get(1)?, division: r.get(2)?, lp: r.get(3)?, wins: r.get(4)?, losses: r.get(5)?, ts: r.get(6)? })
}

/// Деление для Мастера и выше не показываем (Riot отдаёт «I»).
pub fn division_of(tier: &str, rank: &str) -> Option<String> {
    match tier {
        "MASTER" | "GRANDMASTER" | "CHALLENGER" => None,
        _ if rank.is_empty() => None,
        _ => Some(rank.to_string()),
    }
}

/// Сначала команда 100, затем 200; внутри — Верх, Лес, Мид, Стрелок, Поддержка.
fn sort_by_role<T>(v: &mut [T], key: impl Fn(&T) -> (i32, &str)) {
    v.sort_by_key(|x| {
        let (team, pos) = key(x);
        (team, POSITIONS.iter().position(|p| *p == pos).unwrap_or(5))
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::testutil::fake_match;

    #[test]
    fn purges_stale_foreign_keeps_own() {
        let db = Db::open_in_memory().unwrap();
        let day = 86_400_000;
        let now = 10 * day;
        for (puuid, own, opened) in [("me", true, 0), ("fresh", false, now - day), ("stale", false, now - 5 * day)] {
            db.upsert_identity(puuid, puuid, "EUW").unwrap();
            db.set_updated(puuid, opened).unwrap();
            db.touch_opened(puuid, opened).unwrap();
            if own {
                db.set_own(puuid, 1).unwrap();
            }
        }
        db.insert_match(&fake_match("EUW1_1", 420, 1_000_000, 1500, "me", true), b"{}").unwrap();
        db.insert_match(&fake_match("EUW1_2", 420, 2_000_000, 1500, "fresh", true), b"{}").unwrap();
        db.insert_match(&fake_match("EUW1_3", 420, 3_000_000, 1500, "stale", true), b"{}").unwrap();
        db.insert_match_lp("EUW1_1", "me", 20).unwrap();

        assert_eq!(db.purge_foreign(now - 3 * day).unwrap(), (1, 1));
        assert!(db.account("me").unwrap().is_some());
        assert!(db.account("fresh").unwrap().is_some());
        assert!(db.account("stale").unwrap().is_none());
        assert!(db.has_match("EUW1_1").unwrap() && db.has_match("EUW1_2").unwrap());
        assert!(!db.has_match("EUW1_3").unwrap());
        assert!(db.match_details("EUW1_3").unwrap().is_none());
        assert!(db.has_match_lp("EUW1_1", "me").unwrap());
        // Повторный проход ничего не удаляет (временные таблицы убраны).
        assert_eq!(db.purge_foreign(now - 3 * day).unwrap(), (0, 0));
    }

    #[test]
    fn stores_and_reads_match() {
        let db = Db::open_in_memory().unwrap();
        db.insert_match(&fake_match("EUW1_42", 420, 1_000_000, 1500, "me", true), br#"{"raw":true}"#).unwrap();
        assert!(db.has_match("EUW1_42").unwrap());
        assert_eq!(db.missing_matches(&["EUW1_42".into(), "EUW1_43".into()]).unwrap(), vec!["EUW1_43".to_string()]);

        let d = db.match_details("EUW1_42").unwrap().unwrap();
        assert_eq!(d.participants.len(), 10);
        assert_eq!(d.teams.len(), 2);
        assert_eq!(d.teams[0].towers, 5);
        assert_eq!(d.teams[0].bans, vec![1]);
        let me = &d.participants[0];
        assert_eq!((me.puuid.as_str(), me.position.as_str(), me.cs, me.trinket, me.items[0]), ("me", "TOP", 160, 3340, 1001));
        assert_eq!(me.runes.primary, [8010, 9111, 9104, 8299]);
        assert_eq!(me.runes.shards, [5008, 5008, 5011]);

        let page = db.match_page("me", &QUEUES, 0, 0, 20).unwrap();
        assert_eq!(page.len(), 1);
        assert_eq!(page[0].picks.len(), 10);
        assert!((page[0].kill_participation - 0.5).abs() < 1e-9); // (2+3) / 10 убийств команды
        assert_eq!(db.count_matches("me", &[440], 0).unwrap(), 0);
        assert_eq!(db.newest_start_ts("me", 0).unwrap(), Some(1_000_000));
        assert_eq!(db.latest_riot_id("me").unwrap(), Some(("Name0".into(), "EUW".into())));
    }

    #[test]
    fn rebind_moves_puuid_everywhere() {
        let db = Db::open_in_memory().unwrap();
        db.insert_match(&fake_match("EUW1_1", 420, 1_000_000, 1500, "old", true), b"{}").unwrap();
        db.insert_match(&fake_match("EUW1_2", 420, 2_000_000, 1500, "old", false), b"{}").unwrap();
        db.upsert_identity("old", "Aluna", "11111").unwrap();
        db.set_own("old", 5).unwrap();
        db.set_setting("selected_puuid", "old").unwrap();
        let s = Snapshot { queue: "RANKED_SOLO_5x5".into(), tier: "GOLD".into(), division: Some("III".into()), lp: 18, wins: 1, losses: 1, ts: 3_000_000 };
        db.insert_snapshot("old", &s).unwrap();
        db.insert_match_lp("EUW1_1", "old", 20).unwrap();
        db.save_league("old", &[], 10).unwrap();
        // После смены ключа игрока уже нашли поиском: под новым PUUID есть «чужая» запись.
        db.upsert_identity("new", "Aluna", "11111").unwrap();
        // Цепочка: самый старый PUUID уже указывал на old.
        db.with(|c| c.execute("INSERT INTO puuid_alias (old, new) VALUES ('older', 'old')", [])).unwrap();

        db.rebind_puuid("old", "new").unwrap();

        assert!(db.account("old").unwrap().is_none());
        let a = db.account("new").unwrap().unwrap();
        assert!(a.is_own);
        assert_eq!(a.added_at, 5);
        assert_eq!(db.own_accounts().unwrap().len(), 1);
        assert_eq!(db.count_matches("new", &QUEUES, 0).unwrap(), 2);
        assert_eq!(db.count_matches("old", &QUEUES, 0).unwrap(), 0);
        assert_eq!(db.snapshots("new", "RANKED_SOLO_5x5").unwrap().len(), 1);
        assert!(db.has_match_lp("EUW1_1", "new").unwrap());
        assert!(!db.has_match_lp("EUW1_1", "old").unwrap());
        assert_eq!(db.league("new").unwrap().1, Some(10));
        assert_eq!(db.league("old").unwrap().1, None);
        assert_eq!(db.setting("selected_puuid").unwrap().as_deref(), Some("new"));
        assert_eq!(db.canonical("old").unwrap(), "new");
        assert_eq!(db.canonical("older").unwrap(), "new");
        assert_eq!(db.canonical("new").unwrap(), "new");
        // Повторная перепривязка безвредна.
        db.rebind_puuid("old", "new").unwrap();
        assert_eq!(db.count_matches("new", &QUEUES, 0).unwrap(), 2);
    }

    #[test]
    fn match_ids_sort_by_number() {
        let mut ids = vec!["EUW1_9".to_string(), "EUW1_100".into(), "EUW1_9".into(), "EUW1_10".into()];
        crate::sync::profile::sort_ids(&mut ids);
        assert_eq!(ids, vec!["EUW1_100", "EUW1_10", "EUW1_9"]);
    }
}
