import { useCallback } from 'react';
import { toForeignRef, useUi } from '../../app/store';
import { getAccount } from '../../lib/api';

/** Клик по нику: свой аккаунт — переключаемся на него, чужой — открываем как чужой профиль. */
export function useOpenProfile() {
  return useCallback(async (puuid: string) => {
    const ui = useUi.getState();
    const current = ui.viewingForeign && ui.foreign ? ui.foreign.puuid : ui.selectedPuuid;
    if (puuid === current) return;
    const account = await getAccount(puuid);
    if (account.isOwn) ui.selectOwn(puuid);
    else ui.openForeign(toForeignRef(account));
    document.getElementById('main-scroll')?.scrollTo({ top: 0 });
  }, []);
}
