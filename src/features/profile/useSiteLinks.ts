import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import leagueofgraphs from '../../assets/sites/leagueofgraphs.svg';
import mobalytics from '../../assets/sites/mobalytics.svg';
import opgg from '../../assets/sites/opgg.svg';
import type { SiteId } from '../../lib/profileSites';

/** Иконки сайтов — локальные файлы (src/assets/sites), без загрузки с самих сайтов. */
export const SITE_ICONS: Record<SiteId, string> = { opgg, leagueofgraphs, mobalytics };

/**
 * Какие сайты показывать кнопками в шапке профиля (localStorage). Храним скрытые, а не показанные:
 * новый сайт в списке появится сам.
 */
interface SiteLinksState {
  hidden: SiteId[];
  setShown: (id: SiteId, shown: boolean) => void;
}

export const useSiteLinks = create<SiteLinksState>()(
  persist(
    (set) => ({
      hidden: [],
      setShown: (id, shown) => set((s) => ({ hidden: shown ? s.hidden.filter((h) => h !== id) : [...s.hidden.filter((h) => h !== id), id] })),
    }),
    { name: 'lolbuff.siteLinks', partialize: (s) => ({ hidden: s.hidden }) },
  ),
);
