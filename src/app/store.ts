import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AccountDto, KeyStatus, QueueFilter } from '../lib/types';

export type Tab = 'stats' | 'live';

/** Профиль, открытый не из своего списка (поиск или клик по нику). */
export interface ForeignRef {
  puuid: string;
  gameName: string;
  tagLine: string;
  profileIconId: number;
}

interface UiState {
  /** Выбранный свой аккаунт. Пока в localStorage, на этапе 2 — settings.selected_puuid в SQLite. */
  selectedPuuid: string | null;
  foreign: ForeignRef | null;
  viewingForeign: boolean;
  recentSearches: ForeignRef[];
  tab: Tab;
  queueFilter: QueueFilter;
  expanded: Record<string, true>;
  keyStatus: KeyStatus;
  /** Растёт, когда в макете перезапускают загрузку истории лайв-игры. */
  liveEpoch: number;

  selectOwn: (puuid: string) => void;
  /** Своих аккаунтов не осталось. */
  clearOwn: () => void;
  openForeign: (ref: ForeignRef) => void;
  closeForeign: () => void;
  setTab: (tab: Tab) => void;
  setQueueFilter: (f: QueueFilter) => void;
  toggleExpanded: (matchId: string) => void;
  setKeyStatus: (s: KeyStatus) => void;
  bumpLiveEpoch: () => void;
  /** PUUID игрока сменился (ключ Riot другого проекта): заменить старый на новый. */
  rebindPuuid: (from: string, to: string) => void;
}

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      selectedPuuid: null,
      foreign: null,
      viewingForeign: false,
      recentSearches: [],
      tab: 'stats',
      // По умолчанию — Соло/Дуо: главное, ради чего открывают статистику.
      queueFilter: 'solo',
      expanded: {},
      keyStatus: 'ok',
      liveEpoch: 0,

      selectOwn: (puuid) => set({ selectedPuuid: puuid, viewingForeign: false, expanded: {} }),
      clearOwn: () => set({ selectedPuuid: null, viewingForeign: false, tab: 'stats', expanded: {} }),
      openForeign: (ref) =>
        set((s) => ({
          foreign: ref,
          viewingForeign: true,
          tab: 'stats',
          expanded: {},
          recentSearches: [ref, ...s.recentSearches.filter((r) => r.puuid !== ref.puuid)].slice(0, 5),
        })),
      closeForeign: () => set({ foreign: null, viewingForeign: false, expanded: {} }),
      setTab: (tab) => set({ tab }),
      setQueueFilter: (queueFilter) => set({ queueFilter }),
      toggleExpanded: (id) =>
        set((s) => {
          const expanded = { ...s.expanded };
          if (expanded[id]) delete expanded[id];
          else expanded[id] = true;
          return { expanded };
        }),
      setKeyStatus: (keyStatus) => set({ keyStatus }),
      bumpLiveEpoch: () => set((s) => ({ liveEpoch: s.liveEpoch + 1 })),
      rebindPuuid: (from, to) =>
        set((s) => ({
          selectedPuuid: s.selectedPuuid === from ? to : s.selectedPuuid,
          foreign: s.foreign?.puuid === from ? { ...s.foreign, puuid: to } : s.foreign,
          recentSearches: s.recentSearches.map((r) => (r.puuid === from ? { ...r, puuid: to } : r)),
        })),
    }),
    {
      name: 'lolbuff.ui',
      partialize: (s) => ({ selectedPuuid: s.selectedPuuid, recentSearches: s.recentSearches }),
    },
  ),
);

/** Чей профиль сейчас на экране. */
export function useSubjectPuuid(): string | null {
  return useUi((s) => (s.viewingForeign && s.foreign ? s.foreign.puuid : s.selectedPuuid));
}

export function toForeignRef(a: AccountDto): ForeignRef {
  return { puuid: a.puuid, gameName: a.gameName, tagLine: a.tagLine, profileIconId: a.profileIconId };
}
