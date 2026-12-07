//! SQLite (rusqlite, bundled), режим WAL. Одно соединение под мьютексом: запросы короткие,
//! а запись идёт из нескольких задач (синхронизация профиля, докачка сезона, команды UI).

mod repo;

use std::path::Path;
use std::sync::Mutex;

use rusqlite::Connection;

use crate::error::AppResult;

pub use repo::*;

const SCHEMA: &str = include_str!("schema.sql");
/// Версия схемы (PRAGMA user_version) — для будущих миграций.
const SCHEMA_VERSION: i64 = 2;

pub struct Db {
    conn: Mutex<Connection>,
}

impl Db {
    pub fn open(path: &Path) -> AppResult<Db> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let conn = Connection::open(path)?;
        Self::init(conn)
    }

    pub fn open_in_memory() -> AppResult<Db> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> AppResult<Db> {
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "busy_timeout", 5000)?;
        conn.execute_batch(SCHEMA)?;
        let v: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if v < SCHEMA_VERSION {
            migrate(&conn)?;
            conn.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        }
        Ok(Db { conn: Mutex::new(conn) })
    }

    pub(crate) fn with<R>(&self, f: impl FnOnce(&mut Connection) -> rusqlite::Result<R>) -> AppResult<R> {
        let mut c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        Ok(f(&mut c)?)
    }
}

/// Миграции после `schema.sql` (он только создаёт недостающие таблицы, колонки в старые не добавляет).
fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    // v2: когда чужой профиль последний раз открывали — по ней через 3 дня чистим его данные.
    let has: bool = conn.query_row("SELECT COUNT(*) FROM pragma_table_info('accounts') WHERE name = 'opened_at'", [], |r| r.get::<_, i64>(0))? > 0;
    if !has {
        conn.execute_batch("ALTER TABLE accounts ADD COLUMN opened_at INTEGER NOT NULL DEFAULT 0")?;
    }
    Ok(())
}
