//! Ошибки бэкенда. В UI уходят как `{ code, message }`: code совпадает с `ApiError['code']` в src/lib/api.ts.

use serde::ser::SerializeStruct;
use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("Ключ Riot API недействителен или истёк")]
    KeyExpired,
    #[error("Не найдено")]
    NotFound,
    #[error("Упёрлись в лимит запросов Riot API")]
    RateLimited,
    #[error("Нет связи с Riot API: {0}")]
    Network(String),
    #[error("{0}")]
    Internal(String),
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            AppError::KeyExpired => "KEY_EXPIRED",
            AppError::NotFound => "NOT_FOUND",
            AppError::RateLimited => "RATE_LIMITED",
            AppError::Network(_) => "NETWORK",
            AppError::Internal(_) => "INTERNAL",
        }
    }

    pub fn internal(msg: impl std::fmt::Display) -> Self {
        AppError::Internal(msg.to_string())
    }
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut st = s.serialize_struct("AppError", 2)?;
        st.serialize_field("code", self.code())?;
        st.serialize_field("message", &self.to_string())?;
        st.end()
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(e: rusqlite::Error) -> Self {
        AppError::Internal(format!("SQLite: {e}"))
    }
}

impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        AppError::Internal(format!("JSON: {e}"))
    }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::Internal(format!("Файл: {e}"))
    }
}

impl From<reqwest::Error> for AppError {
    fn from(e: reqwest::Error) -> Self {
        // Текст ошибки reqwest содержит URL, но не заголовки: ключ в него не попадает.
        AppError::Network(e.without_url().to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
