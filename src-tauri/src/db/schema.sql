-- LolBuff: локальная база. Всё, что можно посчитать без Riot API, считается отсюда.

CREATE TABLE IF NOT EXISTS accounts (
    puuid          TEXT PRIMARY KEY,
    game_name      TEXT NOT NULL,
    tag            TEXT NOT NULL,
    icon_id        INTEGER NOT NULL DEFAULT 0,
    level          INTEGER NOT NULL DEFAULT 0,
    is_own         INTEGER NOT NULL DEFAULT 0,
    sort           INTEGER NOT NULL DEFAULT 0,
    -- Последняя полная синхронизация профиля (ранги + новые матчи), unix ms. 0 — ещё не синхронизирован.
    updated_at     INTEGER NOT NULL DEFAULT 0,
    -- Когда summoner-v4 (иконка, уровень) последний раз обновлялся, unix ms.
    summoner_at    INTEGER NOT NULL DEFAULT 0,
    -- С какого момента аккаунт «свой»: с него ведём снимки LP.
    added_at       INTEGER NOT NULL DEFAULT 0,
    -- Фоновая докачка сезона завершена, unix ms. NULL — не завершена.
    season_done_at INTEGER
    -- opened_at INTEGER NOT NULL DEFAULT 0 — добавляется миграцией v2 (db/mod.rs): когда профиль последний раз открывали.
);
CREATE INDEX IF NOT EXISTS idx_accounts_riot_id ON accounts (lower(game_name), lower(tag));

CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS matches (
    match_id   TEXT PRIMARY KEY,
    queue      INTEGER NOT NULL,
    start_ts   INTEGER NOT NULL,
    end_ts     INTEGER NOT NULL,
    duration   INTEGER NOT NULL,
    patch      TEXT NOT NULL,
    -- Итоги команд (TeamSummaryDto[2]) — для раскрытой карточки без распаковки raw.
    teams_json TEXT NOT NULL,
    -- Полный ответ Match-V5, сжатый zstd: можно пересчитать что угодно, не запрашивая матч заново.
    raw_zstd   BLOB
);

CREATE TABLE IF NOT EXISTS participants (
    match_id        TEXT NOT NULL,
    puuid           TEXT NOT NULL,
    -- Дублируются из matches ради индекса (puuid, queue, start_ts).
    queue           INTEGER NOT NULL,
    start_ts        INTEGER NOT NULL,
    duration        INTEGER NOT NULL,
    slot            INTEGER NOT NULL,
    champ           INTEGER NOT NULL,
    team            INTEGER NOT NULL,
    position        TEXT NOT NULL,
    win             INTEGER NOT NULL,
    k               INTEGER NOT NULL,
    d               INTEGER NOT NULL,
    a               INTEGER NOT NULL,
    cs              INTEGER NOT NULL,
    gold            INTEGER NOT NULL,
    dmg_dealt       INTEGER NOT NULL,
    dmg_taken       INTEGER NOT NULL,
    champ_level     INTEGER NOT NULL,
    -- JSON: [item0..item5, item6 (тринкет)]
    items           TEXT NOT NULL,
    role_bound_item INTEGER NOT NULL DEFAULT 0,
    -- JSON: [summoner1, summoner2]
    spells          TEXT NOT NULL,
    -- JSON: RunePageDto
    runes           TEXT NOT NULL,
    riot_name       TEXT NOT NULL,
    riot_tag        TEXT NOT NULL,
    team_kills      INTEGER NOT NULL,
    PRIMARY KEY (match_id, puuid)
);
CREATE INDEX IF NOT EXISTS idx_participants_puuid ON participants (puuid, queue, start_ts);

CREATE TABLE IF NOT EXISTS rank_snapshots (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    puuid    TEXT NOT NULL,
    queue    TEXT NOT NULL,
    tier     TEXT NOT NULL,
    division TEXT,
    lp       INTEGER NOT NULL,
    wins     INTEGER NOT NULL,
    losses   INTEGER NOT NULL,
    ts       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rank_snapshots ON rank_snapshots (puuid, queue, ts);

CREATE TABLE IF NOT EXISTS match_lp (
    match_id TEXT NOT NULL,
    puuid    TEXT NOT NULL,
    delta    INTEGER NOT NULL,
    PRIMARY KEY (match_id, puuid)
);

-- PUUID шифруется отдельно для каждого проекта Riot: после смены ключа на ключ другого проекта
-- у игрока новый PUUID. Старый → новый, чтобы запросы UI со старым PUUID находили данные.
CREATE TABLE IF NOT EXISTS puuid_alias (
    old TEXT PRIMARY KEY,
    new TEXT NOT NULL
);

-- Последний ответ league-v4 по игроку. Строка с queue = '' — «ранга нет, проверено».
CREATE TABLE IF NOT EXISTS rank_cache (
    puuid      TEXT NOT NULL,
    queue      TEXT NOT NULL,
    tier       TEXT NOT NULL,
    division   TEXT,
    lp         INTEGER NOT NULL,
    wins       INTEGER NOT NULL,
    losses     INTEGER NOT NULL,
    fetched_at INTEGER NOT NULL,
    PRIMARY KEY (puuid, queue)
);
