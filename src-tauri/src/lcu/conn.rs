//! Соединение с LCU API: HTTPS-запросы GET и WebSocket (WAMP 1.0) на `127.0.0.1:<порт>`.
//!
//! Сертификат клиента самоподписанный: его выпускает «LoL Game Engineering Certificate Authority» (Riot Games),
//! сам сертификат выписан на `127.0.0.1` и `localhost`. Доверие настроено только для этого соединения:
//! отдельный TLS-коннектор, в котором единственный корень — сертификат Riot ниже, системные корни выключены.
//! Проверка имени хоста и цепочки остаётся включённой; адрес всегда `127.0.0.1` и порт текущего клиента,
//! редиректы и прокси выключены. Остальные HTTPS-соединения приложения (Riot API, Data Dragon) этот коннектор
//! не используют, их проверка TLS не меняется.
//!
//! Только чтение: HTTP — только GET, по WebSocket уходит лишь подписка на события (WAMP «subscribe», код 5).

use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde::de::DeserializeOwned;
use serde_json::Value;
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{Connector, MaybeTlsStream, WebSocketStream};

use super::discover::Credentials;
use crate::error::{AppError, AppResult};

/// Корневой сертификат Riot для локальных API клиента и игры (публичный, тот же, что `riotgames.pem`
/// в документации Riot). SHA-256: CA8C9D32 5B4CDC46 4C6C94A5 85C85E91 EC23D40B A5BF3AE2 822B951A 4A504EA3,
/// действует до 2043-11-27.
const RIOT_ROOT_CA: &str = "-----BEGIN CERTIFICATE-----
MIIEIDCCAwgCCQDJC+QAdVx4UDANBgkqhkiG9w0BAQUFADCB0TELMAkGA1UEBhMCVVMxEzARBgNV
BAgTCkNhbGlmb3JuaWExFTATBgNVBAcTDFNhbnRhIE1vbmljYTETMBEGA1UEChMKUmlvdCBHYW1l
czEdMBsGA1UECxMUTG9MIEdhbWUgRW5naW5lZXJpbmcxMzAxBgNVBAMTKkxvTCBHYW1lIEVuZ2lu
ZWVyaW5nIENlcnRpZmljYXRlIEF1dGhvcml0eTEtMCsGCSqGSIb3DQEJARYeZ2FtZXRlY2hub2xv
Z2llc0ByaW90Z2FtZXMuY29tMB4XDTEzMTIwNDAwNDgzOVoXDTQzMTEyNzAwNDgzOVowgdExCzAJ
BgNVBAYTAlVTMRMwEQYDVQQIEwpDYWxpZm9ybmlhMRUwEwYDVQQHEwxTYW50YSBNb25pY2ExEzAR
BgNVBAoTClJpb3QgR2FtZXMxHTAbBgNVBAsTFExvTCBHYW1lIEVuZ2luZWVyaW5nMTMwMQYDVQQD
EypMb0wgR2FtZSBFbmdpbmVlcmluZyBDZXJ0aWZpY2F0ZSBBdXRob3JpdHkxLTArBgkqhkiG9w0B
CQEWHmdhbWV0ZWNobm9sb2dpZXNAcmlvdGdhbWVzLmNvbTCCASIwDQYJKoZIhvcNAQEBBQADggEP
ADCCAQoCggEBAKoJemF/6PNG3GRJGbjzImTdOo1OJRDI7noRwJgDqkaJFkwv0X8aPUGbZSUzUO23
cQcCgpYj21ygzKu5dtCN2EcQVVpNtyPuM2V4eEGr1woodzALtufL3Nlyh6g5jKKuDIfeUBHvJNyQ
f2h3Uha16lnrXmz9o9wsX/jf+jUAljBJqsMeACOpXfuZy+YKUCxSPOZaYTLCy+0GQfiT431pJHBQ
lrXAUwzOmaJPQ7M6mLfsnpHibSkxUfMfHROaYCZ/sbWKl3lrZA9DbwaKKfS1Iw0ucAeDudyuqb4J
ntGU/W0aboKA0c3YB02mxAM4oDnqseuKV/CX8SQAiaXnYotuNXMCAwEAATANBgkqhkiG9w0BAQUF
AAOCAQEAf3KPmddqEqqC8iLslcd0euC4F5+USp9YsrZ3WuOzHqVxTtX3hR1scdlDXNvrsebQZUqw
GdZGMS16ln3kWObw7BbhU89tDNCN7Lt/IjT4MGRYRE+TmRc5EeIXxHkQ78bQqbmAI3GsW+7kJsoO
q3DdeE+M+BUJrhWorsAQCgUyZO166SAtKXKLIcxa+ddC49NvMQPJyzm3V+2b1roPSvD2WV8gRYUn
Gmy/N0+u6ANq5EsbhZ548zZc+BI4upsWChTLyxt2RxR7+uGlS1+5EcGfKZ+g024k/J32XP4hdho7
WYAS2xMiV83CfLR/MNi8oSMaVQTdKD8cpgiWJk3LXWehWA==
-----END CERTIFICATE-----
";

/// Адрес LCU. Только петлевой интерфейс: имя `127.0.0.1` есть в сертификате клиента.
pub const HOST: &str = "127.0.0.1";

/// TLS-коннектор только для LCU: доверяет одному корню Riot, системные корни выключены.
pub fn tls_connector() -> AppResult<native_tls::TlsConnector> {
    let ca = native_tls::Certificate::from_pem(RIOT_ROOT_CA.as_bytes()).map_err(AppError::internal)?;
    native_tls::TlsConnector::builder()
        .add_root_certificate(ca)
        .disable_built_in_roots(true)
        .min_protocol_version(Some(native_tls::Protocol::Tlsv12))
        .build()
        .map_err(AppError::internal)
}

/// Значение заголовка `Authorization: Basic base64("riot:<пароль>")`.
fn basic_auth(token: &str) -> String {
    format!("Basic {}", base64(format!("riot:{token}").as_bytes()))
}

fn base64(data: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (b[0] as u32) << 16 | (b[1] as u32) << 8 | b[2] as u32;
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ABC[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// HTTP-клиент LCU (только GET). Один на всё время работы: порт и пароль подставляются в каждый запрос.
pub struct Http {
    client: reqwest::Client,
}

impl Http {
    pub fn new() -> AppResult<Http> {
        let client = reqwest::Client::builder()
            .use_preconfigured_tls(tls_connector()?)
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .map_err(AppError::internal)?;
        Ok(Http { client })
    }

    /// GET `path` (например `/lol-gameflow/v1/gameflow-phase`). 404 — `Ok(None)`: ресурса сейчас нет
    /// (выбор чемпионов не идёт, игрока ещё не загрузили).
    pub async fn get<T: DeserializeOwned>(&self, creds: &Credentials, path: &str) -> AppResult<Option<T>> {
        debug_assert!(path.starts_with('/'));
        let url = format!("https://{HOST}:{}{path}", creds.port);
        let resp = self.client.get(url).header(reqwest::header::AUTHORIZATION, basic_auth(&creds.token)).send().await?;
        let status = resp.status();
        if status == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !status.is_success() {
            return Err(AppError::Network(format!("LCU {path}: HTTP {}", status.as_u16())));
        }
        let body = resp.bytes().await?;
        Ok(Some(serde_json::from_slice(&body)?))
    }
}

pub type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// Открыть WebSocket LCU и подписаться на события (`OnJsonApiEvent_<путь через _>`).
pub async fn connect_ws(creds: &Credentials, events: &[&str]) -> AppResult<Socket> {
    let mut req = format!("wss://{HOST}:{}/", creds.port).into_client_request().map_err(AppError::internal)?;
    let auth = HeaderValue::from_str(&basic_auth(&creds.token)).map_err(AppError::internal)?;
    req.headers_mut().insert("Authorization", auth);
    let connector = Connector::NativeTls(tls_connector()?);
    let fut = tokio_tungstenite::connect_async_tls_with_config(req, None, false, Some(connector));
    let (mut ws, _resp) = tokio::time::timeout(Duration::from_secs(5), fut)
        .await
        .map_err(|_| AppError::Network("LCU WebSocket: нет ответа".into()))?
        .map_err(|e| AppError::Network(format!("LCU WebSocket: {e}")))?;
    for ev in events {
        let msg = serde_json::json!([5, ev]).to_string();
        ws.send(Message::Text(msg.into())).await.map_err(|e| AppError::Network(format!("LCU WebSocket: {e}")))?;
    }
    Ok(ws)
}

/// Событие LCU из WebSocket: `[8, "OnJsonApiEvent_…", { "uri", "eventType", "data" }]`.
#[derive(Debug, Clone, PartialEq)]
pub struct WsEvent {
    pub uri: String,
    /// Create | Update | Delete.
    pub event_type: String,
    pub data: Value,
}

/// Разобрать сообщение WAMP. Всё, что не событие (подтверждения, приветствие), — None.
pub fn parse_ws_message(text: &str) -> Option<WsEvent> {
    let v: Value = serde_json::from_str(text).ok()?;
    let arr = v.as_array()?;
    if arr.first()?.as_i64()? != 8 {
        return None;
    }
    let payload = arr.get(2)?;
    Some(WsEvent {
        uri: payload.get("uri")?.as_str()?.to_string(),
        event_type: payload.get("eventType").and_then(Value::as_str).unwrap_or("Update").to_string(),
        data: payload.get("data").cloned().unwrap_or(Value::Null),
    })
}

/// Следующее событие из сокета. None — сокет закрыт (клиент вышел или перезапускается).
/// `on_text` видит каждое текстовое сообщение как есть (запись образцов для тестов).
pub async fn next_event(ws: &mut Socket, on_text: &mut (dyn FnMut(&str) + Send)) -> Option<AppResult<WsEvent>> {
    loop {
        let msg = match ws.next().await? {
            Ok(m) => m,
            Err(e) => return Some(Err(AppError::Network(format!("LCU WebSocket: {e}")))),
        };
        match msg {
            Message::Text(t) => {
                on_text(t.as_str());
                if let Some(ev) = parse_ws_message(t.as_str()) {
                    return Some(Ok(ev));
                }
            }
            Message::Close(_) => return None,
            // Ping отвечает сама библиотека при следующем чтении/записи.
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_matches_reference() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"riot:FAKE-token_123"), "cmlvdDpGQUtFLXRva2VuXzEyMw==");
        assert_eq!(basic_auth("x"), "Basic cmlvdDp4");
    }

    #[test]
    fn root_ca_loads() {
        tls_connector().expect("TLS-коннектор с корнем Riot");
    }

    #[test]
    fn ws_event_parsing() {
        let ev = parse_ws_message(r#"[8,"OnJsonApiEvent_lol-gameflow_v1_gameflow-phase",{"data":"ChampSelect","eventType":"Update","uri":"/lol-gameflow/v1/gameflow-phase"}]"#).unwrap();
        assert_eq!(ev.uri, "/lol-gameflow/v1/gameflow-phase");
        assert_eq!(ev.event_type, "Update");
        assert_eq!(ev.data, Value::String("ChampSelect".into()));
        let del = parse_ws_message(r#"[8,"OnJsonApiEvent_lol-champ-select_v1_session",{"data":null,"eventType":"Delete","uri":"/lol-champ-select/v1/session"}]"#).unwrap();
        assert_eq!((del.event_type.as_str(), &del.data), ("Delete", &Value::Null));
        // Не события: приветствие WAMP, мусор, ответы на вызовы.
        assert_eq!(parse_ws_message(r#"[0,"session",1,"Riot"]"#), None);
        assert_eq!(parse_ws_message("not json"), None);
        assert_eq!(parse_ws_message(r#"[3,"id",{}]"#), None);
        assert_eq!(parse_ws_message(""), None);
    }
}
