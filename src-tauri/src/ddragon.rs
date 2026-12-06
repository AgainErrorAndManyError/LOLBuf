//! Data Dragon: последняя версия патча, справочники ru_RU (champion, item, summoner, runesReforged)
//! и иконки. Всё кэшируется в `%APPDATA%\LolBuff\cache`, UI получает картинки локально через протокол `dd`
//! (`http://dd.localhost/cdn/...` и `http://dd.localhost/cdragon/...`): первый показ качает файл, дальше — с диска.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tokio::sync::{OnceCell, Semaphore};

use crate::dto::*;
use crate::error::{AppError, AppResult};

const DDRAGON: &str = "https://ddragon.leagueoflegends.com";
const CDRAGON: &str = "https://raw.communitydragon.org";
const FILES: [&str; 4] = ["champion", "item", "summoner", "runesReforged"];

/// Осколки характеристик: в Data Dragon их нет. Имена — из perks.json CommunityDragon (ru_ru).
const SHARDS: [(i64, &str, &str); 7] = [
    (5001, "Масштабирование от здоровья", "statmodshealthplusicon"),
    (5005, "Скорость атаки", "statmodsattackspeedicon"),
    (5007, "Ускорение умений", "statmodscdrscalingicon"),
    (5008, "Адаптивная сила", "statmodsadaptiveforceicon"),
    (5010, "Скорость передвижения", "statmodsmovementspeedicon"),
    (5011, "Здоровье", "statmodshealthscalingicon"),
    (5013, "Стойкость и устойчивость к замедлению", "statmodstenacityicon"),
];

pub struct DDragon {
    http: reqwest::Client,
    cache_dir: PathBuf,
    data: OnceCell<Arc<StaticDataDto>>,
    downloads: Semaphore,
}

fn version_key(v: &str) -> Vec<u64> {
    v.split('.').map(|p| p.parse().unwrap_or(0)).collect()
}

async fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        tokio::fs::create_dir_all(dir).await?;
    }
    let tmp = path.with_extension(format!("tmp{}", std::process::id()));
    tokio::fs::write(&tmp, bytes).await?;
    match tokio::fs::rename(&tmp, path).await {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = tokio::fs::remove_file(&tmp).await;
            // Параллельная загрузка того же файла уже положила его на место.
            if path.exists() {
                Ok(())
            } else {
                Err(e)
            }
        }
    }
}

impl DDragon {
    pub fn new(cache_dir: PathBuf) -> Self {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(30)).build().expect("reqwest client");
        DDragon { http, cache_dir, data: OnceCell::new(), downloads: Semaphore::new(8) }
    }

    pub fn cache_dir(&self) -> &Path {
        &self.cache_dir
    }

    /// Справочник (при первом вызове — загрузка: версия + 4 json, дальше из памяти).
    pub async fn static_data(&self) -> AppResult<Arc<StaticDataDto>> {
        self.data.get_or_try_init(|| self.load()).await.cloned()
    }

    pub fn loaded(&self) -> Option<Arc<StaticDataDto>> {
        self.data.get().cloned()
    }

    async fn load(&self) -> AppResult<Arc<StaticDataDto>> {
        let version = match self.latest_version().await {
            Ok(v) => v,
            Err(e) => {
                let cached = self.cached_versions().into_iter().next();
                log::warn!("Data Dragon: версия не получена ({e}), берём из кэша: {cached:?}");
                cached.ok_or(e)?
            }
        };
        let mut docs = BTreeMap::new();
        for f in FILES {
            docs.insert(f, self.data_json(&version, f).await?);
        }
        let data = build_static(&version, &docs);
        log::info!(
            "Data Dragon {version}: {} чемпионов, {} предметов, {} рун",
            data.champions.len(),
            data.items.len(),
            data.keystones.len() + data.runes.len()
        );
        Ok(Arc::new(data))
    }

    async fn latest_version(&self) -> AppResult<String> {
        let v: Vec<String> = self
            .http
            .get(format!("{DDRAGON}/api/versions.json"))
            .timeout(Duration::from_secs(8))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        v.into_iter().next().ok_or_else(|| AppError::internal("пустой versions.json"))
    }

    fn cached_versions(&self) -> Vec<String> {
        let mut out: Vec<String> = std::fs::read_dir(self.cache_dir.join("ddragon"))
            .map(|rd| rd.filter_map(|e| e.ok()).filter(|e| e.path().join("champion.json").is_file()).filter_map(|e| e.file_name().into_string().ok()).collect())
            .unwrap_or_default();
        out.sort_by_key(|v| std::cmp::Reverse(version_key(v)));
        out
    }

    async fn data_json(&self, version: &str, file: &str) -> AppResult<Value> {
        let path = self.cache_dir.join("ddragon").join(version).join(format!("{file}.json"));
        if let Ok(bytes) = tokio::fs::read(&path).await {
            if let Ok(v) = serde_json::from_slice(&bytes) {
                return Ok(v);
            }
        }
        let url = format!("{DDRAGON}/cdn/{version}/data/ru_RU/{file}.json");
        let bytes = self.http.get(&url).send().await?.error_for_status()?.bytes().await?;
        let v: Value = serde_json::from_slice(&bytes)?;
        write_atomic(&path, &bytes).await?;
        log::info!("Data Dragon: скачан {file}.json ({} КБ)", bytes.len() / 1024);
        Ok(v)
    }

    /// Обработчик протокола `dd`: путь запроса → файл из кэша (или скачать и положить в кэш).
    /// Возвращает (HTTP-статус, MIME, тело).
    pub async fn serve(&self, path: &str) -> (u16, &'static str, Vec<u8>) {
        let Some((remote, local)) = self.map_path(path) else {
            return (400, "text/plain", b"bad path".to_vec());
        };
        let mime = mime_of(&local);
        if let Ok(bytes) = tokio::fs::read(&local).await {
            return (200, mime, bytes);
        }
        let _permit = self.downloads.acquire().await;
        // Пока ждали очереди, файл мог скачать соседний запрос.
        if let Ok(bytes) = tokio::fs::read(&local).await {
            return (200, mime, bytes);
        }
        match self.download(&remote).await {
            Ok(bytes) => {
                if let Err(e) = write_atomic(&local, &bytes).await {
                    log::warn!("кэш иконок: не записан {}: {e}", local.display());
                }
                (200, mime, bytes)
            }
            Err(status) => (status, "text/plain", Vec::new()),
        }
    }

    async fn download(&self, url: &str) -> Result<Vec<u8>, u16> {
        let resp = self.http.get(url).send().await.map_err(|_| 502u16)?;
        let status = resp.status().as_u16();
        if status != 200 {
            return Err(if status == 404 { 404 } else { 502 });
        }
        resp.bytes().await.map(|b| b.to_vec()).map_err(|_| 502)
    }

    /// `/cdn/16.23.1/img/champion/Ahri.png` → (URL Data Dragon, файл в кэше). Только картинки, без `..`.
    fn map_path(&self, path: &str) -> Option<(String, PathBuf)> {
        let path = path.trim_start_matches('/');
        let path = path.split(['?', '#']).next()?;
        let decoded = percent_decode(path)?;
        let segs: Vec<&str> = decoded.split('/').collect();
        if segs.len() < 2 || segs.iter().any(|s| s.is_empty() || *s == "." || *s == ".." || !s.chars().all(|c| c.is_ascii_alphanumeric() || "._-'".contains(c))) {
            return None;
        }
        let ext = segs.last()?.rsplit('.').next()?.to_ascii_lowercase();
        if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "svg") {
            return None;
        }
        let rest = segs[1..].join("/");
        let remote = match segs[0] {
            "cdn" => format!("{DDRAGON}/cdn/{rest}"),
            "cdragon" => format!("{CDRAGON}/{rest}"),
            _ => return None,
        };
        let mut local = self.cache_dir.join("img").join(segs[0]);
        for s in &segs[1..] {
            local.push(s);
        }
        Some((remote, local))
    }
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn mime_of(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

fn s(v: &Value, k: &str) -> String {
    v.get(k).and_then(Value::as_str).unwrap_or_default().to_string()
}

pub fn build_static(version: &str, docs: &BTreeMap<&str, Value>) -> StaticDataDto {
    let empty = Value::Null;
    let data = |f: &str| docs.get(f).and_then(|d| d.get("data")).and_then(Value::as_object).cloned().unwrap_or_default();

    let mut champions = BTreeMap::new();
    for (_, c) in data("champion") {
        if let Ok(key) = s(&c, "key").parse::<i64>() {
            let tags = c.get("tags").and_then(Value::as_array).map(|a| a.iter().filter_map(|t| t.as_str().map(str::to_string)).collect()).unwrap_or_default();
            champions.insert(key, ChampionInfo { id: s(&c, "id"), name: s(&c, "name"), tags });
        }
    }

    let mut items = BTreeMap::new();
    for (id, it) in data("item") {
        if let Ok(id) = id.parse::<i64>() {
            items.insert(id, s(&it, "name"));
        }
    }

    let mut spells = BTreeMap::new();
    for (_, sp) in data("summoner") {
        if let Ok(key) = s(&sp, "key").parse::<i64>() {
            spells.insert(key, SpellInfo { id: s(&sp, "id"), name: s(&sp, "name") });
        }
    }

    let mut rune_styles = BTreeMap::new();
    let mut keystones = BTreeMap::new();
    let mut runes = BTreeMap::new();
    for style in docs.get("runesReforged").unwrap_or(&empty).as_array().cloned().unwrap_or_default() {
        let style_id = style.get("id").and_then(Value::as_i64).unwrap_or(0);
        rune_styles.insert(style_id, StyleInfo { name: s(&style, "name"), icon: s(&style, "icon") });
        for (row, slot) in style.get("slots").and_then(Value::as_array).cloned().unwrap_or_default().iter().enumerate() {
            for r in slot.get("runes").and_then(Value::as_array).cloned().unwrap_or_default() {
                let id = r.get("id").and_then(Value::as_i64).unwrap_or(0);
                if row == 0 {
                    keystones.insert(id, KeystoneInfo { name: s(&r, "name"), icon: s(&r, "icon"), style: style_id });
                } else {
                    runes.insert(id, RuneInfo { name: s(&r, "name"), icon: s(&r, "icon"), style: style_id, row: row as i64 });
                }
            }
        }
    }

    let shards = SHARDS
        .iter()
        .map(|&(id, name, file)| {
            let icon = format!("{CDRAGON}/latest/plugins/rcp-be-lol-game-data/global/default/v1/perk-images/statmods/{file}.png");
            (id, StyleInfo { name: name.to_string(), icon })
        })
        .collect();

    StaticDataDto { version: version.to_string(), champions, items, spells, rune_styles, keystones, runes, shards }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_only_safe_image_paths() {
        let dd = DDragon::new(PathBuf::from("C:/cache"));
        let (remote, local) = dd.map_path("/cdn/16.23.1/img/champion/Ahri.png").unwrap();
        assert_eq!(remote, "https://ddragon.leagueoflegends.com/cdn/16.23.1/img/champion/Ahri.png");
        assert!(local.ends_with("img/cdn/16.23.1/img/champion/Ahri.png"));
        assert!(dd.map_path("/cdragon/latest/plugins/rcp-fe-lol-shared-components/global/default/gold.png").is_some());
        assert!(dd.map_path("/cdn/../../secret.png").is_none());
        assert!(dd.map_path("/cdn/16.23.1/data/ru_RU/champion.json").is_none());
        assert!(dd.map_path("/other/x.png").is_none());
        assert!(dd.map_path("/cdn/%2e%2e/x.png").is_none());
    }

    #[test]
    fn builds_static_data() {
        let mut docs = BTreeMap::new();
        docs.insert("champion", serde_json::json!({"data": {"Ahri": {"key": "103", "id": "Ahri", "name": "Ари", "tags": ["Mage", "Assassin"]}}}));
        docs.insert("item", serde_json::json!({"data": {"1001": {"name": "Ботинки"}}}));
        docs.insert("summoner", serde_json::json!({"data": {"SummonerFlash": {"key": "4", "id": "SummonerFlash", "name": "Скачок"}}}));
        docs.insert(
            "runesReforged",
            serde_json::json!([{"id": 8100, "name": "Доминирование", "icon": "x.png", "slots": [
                {"runes": [{"id": 8112, "name": "Казнь", "icon": "e.png"}]},
                {"runes": [{"id": 8126, "name": "Грязный прием", "icon": "c.png"}]}
            ]}]),
        );
        let d = build_static("16.23.1", &docs);
        assert_eq!(d.champions[&103].id, "Ahri");
        assert_eq!(d.items[&1001], "Ботинки");
        assert_eq!(d.spells[&4].id, "SummonerFlash");
        assert_eq!(d.keystones[&8112].style, 8100);
        assert_eq!(d.runes[&8126].row, 1);
        assert_eq!(d.shards.len(), 7);
    }
}
