import { useQueryClient } from '@tanstack/react-query';
import { useUi } from '../../app/store';
import { addAccount } from '../../lib/api';
import type { AccountDto } from '../../lib/types';

/** Сделать найденного игрока своим аккаунтом и открыть его. Уже свой — просто открыть. */
export function useAddOwnAccount() {
  const qc = useQueryClient();
  const selectOwn = useUi((s) => s.selectOwn);
  return async (a: AccountDto) => {
    if (!a.isOwn) {
      await addAccount(a.puuid);
      await qc.invalidateQueries({ queryKey: ['accounts'] });
      await qc.invalidateQueries({ queryKey: ['profile', a.puuid] });
      const st = useUi.getState();
      if (st.foreign?.puuid === a.puuid) st.closeForeign();
    }
    selectOwn(a.puuid);
  };
}
