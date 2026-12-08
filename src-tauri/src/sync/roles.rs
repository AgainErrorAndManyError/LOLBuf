//! Роли игроков в лайв-игре. В Spectator-V5 позиций нет, поэтому они угадываются для обеих команд:
//!
//! 1. Позиция из внешнего источника ([`PositionSource`]) закрепляется как есть. Источник — клиент LoL
//!    (`crate::lcu::LcuPositions`, `assignedPosition` союзников в выборе чемпионов), пока он подключён.
//! 2. Кара — лес, без Кары в лес почти не ставим.
//! 3. Встроенная таблица основных ролей чемпионов (`data/champion_roles.txt`) и спеллы:
//!    Исцеление и Барьер — стрелок, Изнурение — поддержка, Телепорт — верхняя линия.
//! 4. История самого игрока: на каких позициях он играл в последних играх, которые есть в базе
//!    (свои матчи, полоски «последние 10 игр» лайв-игры) — и особенно на этом чемпионе ([`history_prior`]).
//! 5. Внутри команды — по одному игроку на роль: перебор всех 120 расстановок, берётся максимум суммы баллов.
//!
//! Роль без признаков (нет ни строки в таблице, ни подходящих спеллов) остаётся `None`. Исключение — четверо
//! остальных определены: тогда пятый получает оставшуюся роль.

use std::collections::HashMap;
use std::sync::OnceLock;

use crate::dto::POSITIONS;

pub const TOP: usize = 0;
pub const JUNGLE: usize = 1;
pub const MIDDLE: usize = 2;
pub const BOTTOM: usize = 3;
pub const UTILITY: usize = 4;

/// Кара (Summoner Smite).
pub const SMITE: i64 = 11;

/// Баллы за место роли в строке таблицы: основная, первая запасная и т. д.
const TABLE_SCORE: [i32; 4] = [10, 5, 3, 2];
/// Роль считается определённой, если за неё набрано хотя бы столько баллов.
const CONFIDENT: i32 = 5;

/// Участник лайв-игры для внешнего источника позиций. PUUID — как в Spectator-V5 (Riot API) или заглушка
/// `hidden-N` / `bot-N`; чемпион и команда нужны, потому что PUUID клиента LoL с PUUID Riot API не совпадают.
#[derive(Debug, Clone, Copy)]
pub struct PositionQuery<'a> {
    pub puuid: &'a str,
    pub team_id: i32,
    pub champion_id: i64,
}

/// Внешний источник позиций. Клиент LoL отдаёт `assignedPosition` союзников из выбора чемпионов.
/// Возвращает известные ему позиции участников игры: PUUID → `TOP | JUNGLE | MIDDLE | BOTTOM | UTILITY`.
pub trait PositionSource: Send + Sync + 'static {
    fn name(&self) -> &'static str;
    fn positions(&self, game_id: i64, players: &[PositionQuery]) -> HashMap<String, String>;
}

/// Готовые позиции из памяти: для тестов и как образец источника.
#[derive(Default)]
pub struct StaticPositions(pub HashMap<String, String>);

impl PositionSource for StaticPositions {
    fn name(&self) -> &'static str {
        "заданные позиции"
    }

    fn positions(&self, _game_id: i64, players: &[PositionQuery]) -> HashMap<String, String> {
        players.iter().filter_map(|p| self.0.get(p.puuid).map(|pos| (p.puuid.to_string(), pos.clone()))).collect()
    }
}

pub fn position_index(pos: &str) -> Option<usize> {
    POSITIONS.iter().position(|p| *p == pos)
}

/// Строка таблицы: ключ Data Dragon и роли по убыванию частоты.
struct ChampRoles {
    key: String,
    roles: Vec<usize>,
}

/// Таблица `champion_roles.txt`: id чемпиона → роли.
fn table() -> &'static HashMap<i64, ChampRoles> {
    static TABLE: OnceLock<HashMap<i64, ChampRoles>> = OnceLock::new();
    TABLE.get_or_init(|| parse_table(include_str!("../../data/champion_roles.txt")))
}

fn parse_table(text: &str) -> HashMap<i64, ChampRoles> {
    let mut out = HashMap::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut it = line.split_whitespace();
        let (Some(id), Some(key), Some(roles)) = (it.next(), it.next(), it.next()) else { continue };
        let Ok(id) = id.parse::<i64>() else { continue };
        let roles: Vec<usize> = roles
            .chars()
            .filter_map(|c| match c {
                'T' => Some(TOP),
                'J' => Some(JUNGLE),
                'M' => Some(MIDDLE),
                'B' => Some(BOTTOM),
                'S' => Some(UTILITY),
                _ => None,
            })
            .collect();
        out.insert(id, ChampRoles { key: key.to_string(), roles });
    }
    out
}

/// Основные роли чемпиона из таблицы (пусто — чемпиона в таблице нет).
pub fn champion_roles(champion_id: i64) -> &'static [usize] {
    table().get(&champion_id).map(|c| c.roles.as_slice()).unwrap_or(&[])
}

/// Ключ чемпиона Data Dragon из таблицы (`Ahri`) — для логов.
pub fn champion_key(champion_id: i64) -> Option<&'static str> {
    table().get(&champion_id).map(|c| c.key.as_str())
}

/// Сколько баллов спелл даёт каждой роли [TOP, JUNGLE, MIDDLE, BOTTOM, UTILITY].
fn spell_score(spell: i64) -> [i32; 5] {
    match spell {
        11 => [0, 100, 0, 0, 0], // Кара
        7 => [0, 0, 1, 8, 2],    // Исцеление
        21 => [0, 0, 4, 4, 0],   // Барьер
        3 => [0, 0, 1, 2, 8],    // Изнурение
        14 => [2, 0, 3, 0, 3],   // Воспламенение
        12 => [8, 0, 2, 0, 0],   // Телепорт
        1 => [0, 0, 2, 4, 0],    // Очищение
        6 => [2, 1, 0, 2, 0],    // Призрак
        _ => [0; 5],
    }
}

/// Баллы за историю игрока: `games` — (чемпион, позиция) его последних игр. Доля игр на позиции даёт до 12 баллов,
/// доля игр на этом чемпионе на позиции (если на нём хотя бы 2 игры) — ещё до 12. Меньше 3 игр — истории нет.
pub fn history_prior(champion_id: i64, games: &[(i64, String)]) -> [i32; 5] {
    let mut out = [0i32; 5];
    let roles: Vec<(i64, usize)> = games.iter().filter_map(|(c, p)| position_index(p).map(|r| (*c, r))).collect();
    if roles.len() < 3 {
        return out;
    }
    let mut all = [0usize; 5];
    let mut champ = [0usize; 5];
    for &(c, r) in &roles {
        all[r] += 1;
        if c == champion_id {
            champ[r] += 1;
        }
    }
    let champ_n: usize = champ.iter().sum();
    for r in 0..5 {
        out[r] += (12 * all[r] / roles.len()) as i32;
        if champ_n >= 2 {
            out[r] += (12 * champ[r] / champ_n) as i32;
        }
    }
    out
}

/// Баллы игрока за каждую роль (без истории).
pub fn scores(champion_id: i64, spells: [i64; 2]) -> [i32; 5] {
    let mut s = [0i32; 5];
    for (rank, &role) in champion_roles(champion_id).iter().enumerate() {
        s[role] += TABLE_SCORE.get(rank).copied().unwrap_or(1);
    }
    for sp in spells {
        let add = spell_score(sp);
        for i in 0..5 {
            s[i] += add[i];
        }
    }
    if !spells.contains(&SMITE) {
        // В лесу без Кары не играют: такую расстановку выбираем, только если иначе никак.
        s[JUNGLE] -= 30;
    }
    s
}

/// Игрок одной команды для расстановки.
#[derive(Debug, Clone)]
pub struct RolePlayer {
    pub champion_id: i64,
    pub spells: [i64; 2],
    /// Позиция из внешнего источника — закреплена.
    pub fixed: Option<usize>,
    /// Баллы за историю игрока ([`history_prior`]).
    pub prior: [i32; 5],
}

/// Расстановка одной команды: индексы ролей (см. [`POSITIONS`]) или `None`, если роль не определилась.
pub fn assign_team(players: &[RolePlayer]) -> Vec<Option<usize>> {
    // Закреплённые позиции; если источник выдал двоим одну и ту же — верим первому.
    let mut fixed: Vec<Option<usize>> = Vec::with_capacity(players.len());
    let mut taken = [false; 5];
    for p in players {
        match p.fixed {
            Some(r) if r < 5 && !taken[r] => {
                taken[r] = true;
                fixed.push(Some(r));
            }
            _ => fixed.push(None),
        }
    }
    if players.len() != 5 {
        // Не классическая игра 5×5: только то, что дал внешний источник.
        return fixed;
    }
    let sc: Vec<[i32; 5]> = players
        .iter()
        .map(|p| {
            let mut s = scores(p.champion_id, p.spells);
            for r in 0..5 {
                s[r] += p.prior[r];
            }
            s
        })
        .collect();

    let mut perm = [0usize, 1, 2, 3, 4];
    let mut best: Option<([usize; 5], i32)> = None;
    loop {
        if fixed.iter().enumerate().all(|(i, f)| f.is_none_or(|r| perm[i] == r)) {
            let total: i32 = (0..5).map(|i| sc[i][perm[i]]).sum();
            if best.is_none_or(|(_, b)| total > b) {
                best = Some((perm, total));
            }
        }
        if !next_permutation(&mut perm) {
            break;
        }
    }
    let Some((perm, _)) = best else { return fixed };

    let known: Vec<bool> = (0..5).map(|i| fixed[i].is_some() || sc[i][perm[i]] >= CONFIDENT).collect();
    let n_known = known.iter().filter(|&&k| k).count();
    (0..5).map(|i| (known[i] || n_known >= 4).then_some(perm[i])).collect()
}

/// Следующая перестановка в лексикографическом порядке; false — перестановки кончились.
fn next_permutation(a: &mut [usize]) -> bool {
    let n = a.len();
    if n < 2 {
        return false;
    }
    let mut i = n - 1;
    while i > 0 && a[i - 1] >= a[i] {
        i -= 1;
    }
    if i == 0 {
        return false;
    }
    let mut j = n - 1;
    while a[j] <= a[i - 1] {
        j -= 1;
    }
    a.swap(i - 1, j);
    a[i..].reverse();
    true
}

/// Участник игры для [`assign_game`].
#[derive(Debug, Clone)]
pub struct GamePlayer {
    pub puuid: String,
    pub team_id: i32,
    pub champion_id: i64,
    pub spells: [i64; 2],
    /// Баллы за историю игрока ([`history_prior`]); нули — истории нет.
    pub prior: [i32; 5],
}

/// Роли всех участников (в том же порядке). `classic` — карта Ущелья призывателей (5×5):
/// на других картах ролей нет, кроме тех, что дал внешний источник.
/// `hints` — позиции из внешних источников: PUUID → позиция.
pub fn assign_game(players: &[GamePlayer], classic: bool, hints: &HashMap<String, String>) -> Vec<Option<&'static str>> {
    let mut out: Vec<Option<&'static str>> = vec![None; players.len()];
    let mut teams: Vec<i32> = players.iter().map(|p| p.team_id).collect();
    teams.sort_unstable();
    teams.dedup();
    for team in teams {
        let idx: Vec<usize> = (0..players.len()).filter(|&i| players[i].team_id == team).collect();
        let team_players: Vec<RolePlayer> = idx
            .iter()
            .map(|&i| {
                let p = &players[i];
                RolePlayer { champion_id: p.champion_id, spells: p.spells, fixed: hints.get(&p.puuid).and_then(|h| position_index(h)), prior: p.prior }
            })
            .collect();
        let roles = if classic {
            assign_team(&team_players)
        } else {
            team_players.iter().map(|p| p.fixed).collect()
        };
        for (k, &i) in idx.iter().enumerate() {
            out[i] = roles.get(k).copied().flatten().map(|r| POSITIONS[r]);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    // id чемпионов из Data Dragon.
    const GAREN: i64 = 86;
    const LEE_SIN: i64 = 64;
    const AHRI: i64 = 103;
    const JINX: i64 = 222;
    const THRESH: i64 = 412;
    const SENNA: i64 = 235;
    const SERAPHINE: i64 = 147;
    const FLASH: i64 = 4;
    const HEAL: i64 = 7;
    const EXHAUST: i64 = 3;
    const IGNITE: i64 = 14;
    const TELEPORT: i64 = 12;
    const BARRIER: i64 = 21;

    fn p(champion_id: i64, spells: [i64; 2]) -> RolePlayer {
        RolePlayer { champion_id, spells, fixed: None, prior: [0; 5] }
    }

    fn names(r: &[Option<usize>]) -> Vec<Option<&'static str>> {
        r.iter().map(|x| x.map(|i| POSITIONS[i])).collect()
    }

    #[test]
    fn table_is_complete_and_parsed() {
        let t = table();
        assert!(t.len() >= 170, "в таблице {} чемпионов", t.len());
        assert_eq!(champion_roles(LEE_SIN), &[JUNGLE]);
        assert_eq!(champion_roles(SENNA), &[UTILITY, BOTTOM]);
        assert!(t.values().all(|c| !c.roles.is_empty() && c.roles.len() <= 4));
        assert_eq!(champion_key(AHRI), Some("Ahri"));
    }

    #[test]
    fn standard_team() {
        // Порядок участников перемешан: роли не зависят от порядка в ответе spectator.
        let team = [p(THRESH, [FLASH, EXHAUST]), p(AHRI, [FLASH, IGNITE]), p(LEE_SIN, [FLASH, SMITE]), p(JINX, [FLASH, HEAL]), p(GAREN, [FLASH, TELEPORT])];
        assert_eq!(names(&assign_team(&team)), vec![Some("UTILITY"), Some("MIDDLE"), Some("JUNGLE"), Some("BOTTOM"), Some("TOP")]);
    }

    #[test]
    fn smite_makes_jungler_even_off_role() {
        // Гарен с Карой — лесник, а Ли Син без Кары уходит на линию.
        let team = [p(GAREN, [FLASH, SMITE]), p(LEE_SIN, [FLASH, TELEPORT]), p(AHRI, [FLASH, IGNITE]), p(JINX, [FLASH, HEAL]), p(THRESH, [FLASH, EXHAUST])];
        let r = names(&assign_team(&team));
        assert_eq!(r[0], Some("JUNGLE"));
        assert_eq!(r[1], Some("TOP"));
    }

    #[test]
    fn spells_split_flexible_bot_lane() {
        // Сенна и Серафина обе бывают и стрелком, и поддержкой: решают Исцеление и Изнурение.
        let team = [p(SERAPHINE, [FLASH, HEAL]), p(SENNA, [FLASH, EXHAUST]), p(GAREN, [FLASH, TELEPORT]), p(LEE_SIN, [FLASH, SMITE]), p(AHRI, [FLASH, BARRIER])];
        let r = names(&assign_team(&team));
        assert_eq!(&r[..2], &[Some("BOTTOM"), Some("UTILITY")]);
    }

    #[test]
    fn unknown_champions_stay_unknown() {
        // Двое неизвестных (нет в таблице) с Флешем и Воспламенением: признаков нет — роли None.
        let team = [p(9001, [FLASH, IGNITE]), p(9002, [FLASH, IGNITE]), p(LEE_SIN, [FLASH, SMITE]), p(JINX, [FLASH, HEAL]), p(THRESH, [FLASH, EXHAUST])];
        let r = names(&assign_team(&team));
        assert_eq!(r, vec![None, None, Some("JUNGLE"), Some("BOTTOM"), Some("UTILITY")]);
    }

    #[test]
    fn player_history_splits_same_role_champions() {
        // Гангпланк и Ирелия — оба «верх, затем мид» по таблице, у обоих Телепорт и Флеш.
        const GANGPLANK: i64 = 41;
        const IRELIA: i64 = 39;
        let team = |gp_prior: [i32; 5], ir_prior: [i32; 5]| {
            vec![
                RolePlayer { champion_id: GANGPLANK, spells: [FLASH, TELEPORT], fixed: None, prior: gp_prior },
                RolePlayer { champion_id: IRELIA, spells: [FLASH, TELEPORT], fixed: None, prior: ir_prior },
                p(LEE_SIN, [FLASH, SMITE]),
                p(JINX, [FLASH, HEAL]),
                p(THRESH, [FLASH, EXHAUST]),
            ]
        };
        let mid = |n: usize| -> Vec<(i64, String)> { (0..n).map(|_| (GANGPLANK, "MIDDLE".to_string())).collect() };
        let top: Vec<(i64, String)> = (0..8).map(|_| (IRELIA, "TOP".to_string())).collect();
        let r = names(&assign_team(&team(history_prior(GANGPLANK, &mid(6)), history_prior(IRELIA, &top))));
        assert_eq!(&r[..2], &[Some("MIDDLE"), Some("TOP")]);
        // Мало игр — истории нет.
        assert_eq!(history_prior(GANGPLANK, &mid(2)), [0; 5]);
    }

    #[test]
    fn last_unknown_gets_role_by_elimination() {
        let team = [p(9001, [FLASH, IGNITE]), p(AHRI, [FLASH, IGNITE]), p(LEE_SIN, [FLASH, SMITE]), p(JINX, [FLASH, HEAL]), p(THRESH, [FLASH, EXHAUST])];
        assert_eq!(names(&assign_team(&team))[0], Some("TOP"));
    }

    #[test]
    fn fixed_positions_win_over_heuristic() {
        // Внешний источник говорит: Джинкс — на средней линии, Ари — стрелок.
        let mut team = vec![p(JINX, [FLASH, HEAL]), p(AHRI, [FLASH, IGNITE]), p(LEE_SIN, [FLASH, SMITE]), p(GAREN, [FLASH, TELEPORT]), p(THRESH, [FLASH, EXHAUST])];
        team[0].fixed = Some(MIDDLE);
        team[1].fixed = Some(BOTTOM);
        let r = names(&assign_team(&team));
        assert_eq!(r, vec![Some("MIDDLE"), Some("BOTTOM"), Some("JUNGLE"), Some("TOP"), Some("UTILITY")]);
    }

    #[test]
    fn assign_game_uses_hints_and_skips_non_classic_maps() {
        let mk = |puuid: &str, team_id, champion_id, spells| GamePlayer { puuid: puuid.into(), team_id, champion_id, spells, prior: [0; 5] };
        let players = vec![
            mk("a1", 100, GAREN, [FLASH, TELEPORT]),
            mk("a2", 100, LEE_SIN, [FLASH, SMITE]),
            mk("a3", 100, AHRI, [FLASH, IGNITE]),
            mk("a4", 100, JINX, [FLASH, HEAL]),
            mk("a5", 100, THRESH, [FLASH, EXHAUST]),
            mk("e1", 200, THRESH, [FLASH, EXHAUST]),
            mk("e2", 200, JINX, [FLASH, HEAL]),
            mk("e3", 200, AHRI, [FLASH, IGNITE]),
            mk("e4", 200, LEE_SIN, [FLASH, SMITE]),
            mk("e5", 200, GAREN, [FLASH, TELEPORT]),
        ];
        // Источник (клиент LoL) знает роли союзников: Ари и Гарен поменялись линиями.
        let src = StaticPositions(HashMap::from([("a1".to_string(), "MIDDLE".to_string()), ("a3".to_string(), "TOP".to_string())]));
        let query: Vec<PositionQuery> = players.iter().map(|p| PositionQuery { puuid: &p.puuid, team_id: p.team_id, champion_id: p.champion_id }).collect();
        let hints = src.positions(1, &query);
        let r = assign_game(&players, true, &hints);
        assert_eq!(&r[..5], &[Some("MIDDLE"), Some("JUNGLE"), Some("TOP"), Some("BOTTOM"), Some("UTILITY")]);
        assert_eq!(&r[5..], &[Some("UTILITY"), Some("BOTTOM"), Some("MIDDLE"), Some("JUNGLE"), Some("TOP")]);

        // ARAM и другие карты: ролей нет, кроме подсказок источника.
        let r = assign_game(&players, false, &hints);
        assert_eq!(r[0], Some("MIDDLE"));
        assert_eq!(r[2], Some("TOP"));
        assert!(r.iter().enumerate().all(|(i, x)| i == 0 || i == 2 || x.is_none()));
    }

    #[test]
    fn permutations_cover_all_120() {
        let mut a = [0usize, 1, 2, 3, 4];
        let mut n = 1;
        while next_permutation(&mut a) {
            n += 1;
        }
        assert_eq!(n, 120);
    }
}
