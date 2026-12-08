import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AccountDto, KeyStatus, LcuStatusDto, QueueFilter } from '../lib/types';
import { EMPTY_NAV, currentEntry, navCloseForeign, navGo, navOpenForeign, navRebind, navSelectOwn, navSetTab, type NavHistory } from './history';

export type Tab = 'stats' | 'live';

/** Разделы полноэкранных настроек (src/features/settings/registry.tsx). */
export type SettingsCategory = 'accounts' | 'riot' | 'live' | 'profile' | 'appearance' | 'app' | 'about' | 'mock';

/** Профиль, открытый не из своего списка (поиск или клик по нику). */
export interface ForeignRef {
  puuid: string;
  gameName: string;
  tagLine: string;
  profileIconId: number;
}

interface UiState {
  /** Выбранный свой аккаунт (localStorage; бэкенд хранит его же в settings.selected_puuid). Клиент LoL выбирает сам. */
  selectedPuuid: string | null;
  foreign: ForeignRef | null;
  viewingForeign: boolean;
  recentSearches: ForeignRef[];
  tab: Tab;
  /** Вкладка, на которой каждый профиль был открыт последний раз (см. history.ts). */
  tabByPuuid: Record<string, Tab>;
  /** История переходов «профиль + вкладка» для «назад / вперёд». */
  nav: NavHistory;
  queueFilter: QueueFilter;
  expanded: Record<string, true>;
  keyStatus: KeyStatus;
  /** Растёт, когда в макете перезапускают загрузку истории лайв-игры. */
  liveEpoch: number;
  /** Клиент LoL: подключение, фаза, аккаунт (событие `lcu-status`). */
  lcu: LcuStatusDto | null;
  /** Аккаунты из клиента, которые предлагали добавить и получили «Не сейчас». */
  dismissedLcu: string[];
  /** Настройки на весь экран: открыты ли и какой раздел. */
  settingsOpen: boolean;
  settingsCategory: SettingsCategory;

  selectOwn: (puuid: string) => void;
  /** Своих аккаунтов не осталось. */
  clearOwn: () => void;
  openForeign: (ref: ForeignRef) => void;
  closeForeign: () => void;
  setTab: (tab: Tab) => void;
  /** Назад (-1) или вперёд (1) по истории переходов: боковые кнопки мыши, Alt+← / Alt+→. */
  navigate: (delta: -1 | 1) => void;
  setQueueFilter: (f: QueueFilter) => void;
  toggleExpanded: (matchId: string) => void;
  setKeyStatus: (s: KeyStatus) => void;
  bumpLiveEpoch: () => void;
  /** PUUID игрока сменился (ключ Riot другого проекта): заменить старый на новый. */
  rebindPuuid: (from: string, to: string) => void;
  setLcu: (s: LcuStatusDto) => void;
  dismissLcu: (puuid: string) => void;
  /** Открыть настройки (на прошлом разделе или на указанном). */
  openSettings: (category?: SettingsCategory) => void;
  closeSettings: () => void;
}

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      selectedPuuid: null,
      foreign: null,
      viewingForeign: false,
      recentSearches: [],
      tab: 'stats',
      tabByPuuid: {},
      nav: EMPTY_NAV,
      // По умолчанию — Соло/Дуо: главное, ради чего открывают статистику.
      queueFilter: 'solo',
      expanded: {},
      keyStatus: 'ok',
      liveEpoch: 0,
      lcu: null,
      dismissedLcu: [],
      settingsOpen: false,
      settingsCategory: 'accounts',

      // Профиль открывается на той вкладке, где был последний раз; каждый переход пишется в историю (history.ts).
      selectOwn: (puuid) => set((s) => ({ ...navSelectOwn(s, puuid), expanded: {} })),
      clearOwn: () => set({ selectedPuuid: null, viewingForeign: false, tab: 'stats', tabByPuuid: {}, nav: EMPTY_NAV, expanded: {} }),
      openForeign: (ref) =>
        set((s) => ({
          ...navOpenForeign(s, ref),
          expanded: {},
          recentSearches: [ref, ...s.recentSearches.filter((r) => r.puuid !== ref.puuid)].slice(0, 5),
        })),
      closeForeign: () => set((s) => ({ ...navCloseForeign(s), expanded: {} })),
      setTab: (tab) => set((s) => navSetTab(s, tab)),
      navigate: (delta) =>
        set((s) => {
          const next = navGo(s, delta);
          if (next === s) return s;
          // Раскрытые матчи сбрасываем, только когда сменился профиль, а не вкладка.
          return currentEntry(next)?.puuid === currentEntry(s)?.puuid ? next : { ...next, expanded: {} };
        }),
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
          ...navRebind(s, from, to),
          selectedPuuid: s.selectedPuuid === from ? to : s.selectedPuuid,
          foreign: s.foreign?.puuid === from ? { ...s.foreign, puuid: to } : s.foreign,
          recentSearches: s.recentSearches.map((r) => (r.puuid === from ? { ...r, puuid: to } : r)),
        })),
      setLcu: (lcu) => set({ lcu }),
      dismissLcu: (puuid) => set((s) => ({ dismissedLcu: [...s.dismissedLcu.filter((p) => p !== puuid), puuid].slice(-20) })),
      openSettings: (category) => set((s) => ({ settingsOpen: true, settingsCategory: category ?? s.settingsCategory })),
      closeSettings: () => set({ settingsOpen: false }),
    }),
    {
      name: 'lolbuff.ui',
      partialize: (s) => ({ selectedPuuid: s.selectedPuuid, recentSearches: s.recentSearches, dismissedLcu: s.dismissedLcu }),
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

/** Клиент LoL подключён и в него вошёл этот игрок (PUUID Riot API). */
export function lcuTracks(lcu: LcuStatusDto | null, puuid: string | null): boolean {
  return !!lcu?.connected && !!puuid && lcu.account?.puuid === puuid;
}
