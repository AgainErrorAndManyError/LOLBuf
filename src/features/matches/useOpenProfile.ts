import { useCallback } from 'react';
import { toForeignRef, useUi } from '../../app/store';
import { getAccount, lookupRiotId } from '../../lib/api';
import type { AccountDto } from '../../lib/types';

/** Игрок из матча или лайв-игры. */
export interface PlayerRef {
  puuid: string;
  riotIdGameName: string;
  riotIdTagline: string;
}

/**
 * Клик по нику: свой аккаунт — переключаемся на него, чужой — открываем как чужой профиль.
 * Игрока ищем по Riot ID, а не по PUUID из матча: PUUID зависит от проекта ключа Riot, и в матчах,
 * скачанных со старым ключом, он устарел. PUUID — запасной путь, если Riot ID с тех пор сменился.
 */
export function useOpenProfile() {
  return useCallback(async (p: PlayerRef) => {
    const ui = useUi.getState();
    const current = ui.viewingForeign && ui.foreign ? ui.foreign.puuid : ui.selectedPuuid;
    if (p.puuid === current) return;
    let account: AccountDto | null = null;
    if (p.riotIdGameName && p.riotIdTagline) account = await lookupRiotId(p.riotIdGameName, p.riotIdTagline);
    account ??= await getAccount(p.puuid);
    if (account.puuid === current) return;
    if (account.isOwn) ui.selectOwn(account.puuid);
    else ui.openForeign(toForeignRef(account));
    document.getElementById('main-scroll')?.scrollTo({ top: 0 });
  }, []);
}
