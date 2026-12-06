//! Смена ключа Riot API на ключ другого проекта (например, тестовый → Personal API Key).
//!
//! Riot шифрует PUUID отдельно для каждого проекта: с новым ключом у тех же игроков другие PUUID,
//! а старые Riot отвергает (400 «Exception decrypting» или 404). Match ID глобальные и не меняются.
//! Поэтому:
//! - при запуске и по «Перечитать» сверяем один свой аккаунт с account-v1 by-riot-id (1 запрос);
//!   если PUUID другой — перепривязываем все свои аккаунты по Riot ID;
//! - если запрос по PUUID любого игрока не удался, один раз перепривязываем его по Riot ID и повторяем;
//! - старый PUUID остаётся псевдонимом нового (`puuid_alias`), так что UI со старым PUUID тоже работает.
//!
//! Чужие игроки из старых матчей перепривязываются лениво — когда их профиль открывают.

use std::sync::Arc;

use crate::error::{AppError, AppResult};
use crate::riot::Priority;
use crate::state::Core;

/// Сколько своих аккаунтов пробуем для проверки (у первого мог смениться Riot ID).
const CHECK_TRIES: usize = 3;

/// Перепривязать игрока по Riot ID (account-v1, 1 запрос). `Some(new)` — PUUID сменился, данные перенесены.
/// `None` — Riot ID не найден или PUUID тот же (игрока действительно нет).
pub async fn relink(core: &Arc<Core>, puuid: &str, prio: Priority) -> AppResult<Option<String>> {
    let (name, tag) = match core.db.account(puuid)? {
        Some(a) => (a.game_name, a.tag),
        None => match core.db.latest_riot_id(puuid)? {
            Some(id) => id,
            None => return Ok(None),
        },
    };
    if name.is_empty() || tag.is_empty() {
        return Ok(None);
    }
    let Some(acc) = core.riot.account_by_riot_id(prio, &name, &tag).await? else {
        log::warn!("{name}#{tag}: не найден по Riot ID — перепривязать нельзя (ник сменился?)");
        return Ok(None);
    };
    if acc.puuid == puuid {
        return Ok(None);
    }
    log::info!("{name}#{tag}: PUUID сменился (ключ другого проекта Riot) — перепривязан");
    core.rebind(puuid, &acc.puuid)?;
    Ok(Some(acc.puuid))
}

/// Проверить, что ключ из того же проекта, что и PUUID в базе. Возвращает число перепривязанных своих аккаунтов.
/// Обычно 1 запрос; без своих аккаунтов — 0.
pub async fn check_key_project(core: &Arc<Core>, prio: Priority) -> AppResult<usize> {
    let mut own = core.db.own_accounts()?;
    let selected = core.selected_own();
    own.sort_by_key(|a| Some(&a.puuid) != selected.as_ref());
    for a in own.iter().take(CHECK_TRIES) {
        let Some(acc) = core.riot.account_by_riot_id(prio, &a.game_name, &a.tag).await? else {
            continue;
        };
        if acc.puuid == a.puuid {
            return Ok(0);
        }
        log::warn!("ключ Riot API из другого проекта: PUUID своих аккаунтов сменились — перепривязываю {} акк.", own.len());
        core.rebind(&a.puuid, &acc.puuid)?;
        let mut n = 1;
        for b in own.iter().filter(|b| b.puuid != a.puuid) {
            match relink(core, &b.puuid, prio).await {
                Ok(Some(_)) => n += 1,
                Ok(None) => {}
                Err(AppError::KeyExpired) => return Err(AppError::KeyExpired),
                Err(e) => log::warn!("перепривязка {}: {e}", b.riot_id()),
            }
        }
        return Ok(n);
    }
    Ok(0)
}
