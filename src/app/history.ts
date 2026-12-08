// Навигация по профилям: история «назад / вперёд» (боковые кнопки мыши, Alt+← / Alt+→) и память вкладки
// у каждого профиля. Чистые функции над частью стора — их гоняют тесты в Node (`npm test`), стор только вызывает.
import type { ForeignRef, Tab } from './store';

/** Шаг истории: чей профиль и какая вкладка. ref есть только у чужого профиля — им его и откроем заново. */
export interface NavEntry {
  puuid: string;
  tab: Tab;
  ref: ForeignRef | null;
}

export interface NavHistory {
  entries: NavEntry[];
  index: number;
}

/** Часть стора, которой касается навигация. */
export interface NavState {
  selectedPuuid: string | null;
  foreign: ForeignRef | null;
  viewingForeign: boolean;
  tab: Tab;
  /** Вкладка, на которой каждый профиль был открыт последний раз (на время работы приложения). */
  tabByPuuid: Record<string, Tab>;
  nav: NavHistory;
}

export const NAV_LIMIT = 100;
export const EMPTY_NAV: NavHistory = { entries: [], index: -1 };

const DEFAULT_TAB: Tab = 'stats';

/** Где мы сейчас. null — профиля на экране нет (приветствие). */
export function currentEntry(s: NavState): NavEntry | null {
  if (s.viewingForeign && s.foreign) return { puuid: s.foreign.puuid, tab: s.tab, ref: s.foreign };
  if (s.selectedPuuid) return { puuid: s.selectedPuuid, tab: s.tab, ref: null };
  return null;
}

const same = (a: NavEntry, b: NavEntry) => a.puuid === b.puuid && a.tab === b.tab && !a.ref === !b.ref;

/**
 * Записать переход from → to. Пустая история сначала запоминает, откуда ушли (стартовый профиль восстанавливается
 * из localStorage без перехода). Переход «туда же» не дублируется; новый переход после «назад» отрезает «вперёд».
 */
export function record(h: NavHistory, from: NavEntry | null, to: NavEntry): NavHistory {
  let entries = h.entries;
  let index = h.index;
  if (!entries.length && from) {
    entries = [from];
    index = 0;
  }
  const cur = entries[index];
  if (cur && same(cur, to)) {
    entries = entries.slice();
    entries[index] = to; // свежий ref (иконка, Riot ID)
    return { entries, index };
  }
  entries = [...entries.slice(0, index + 1), to];
  if (entries.length > NAV_LIMIT) entries = entries.slice(entries.length - NAV_LIMIT);
  return { entries, index: entries.length - 1 };
}

export const canGo = (h: NavHistory, delta: -1 | 1) => h.index + delta >= 0 && h.index + delta < h.entries.length;

/** Открыть свой аккаунт — на той вкладке, где он был последний раз. */
export function navSelectOwn<S extends NavState>(s: S, puuid: string): S {
  const tab = s.tabByPuuid[puuid] ?? DEFAULT_TAB;
  const nav = record(s.nav, currentEntry(s), { puuid, tab, ref: null });
  // Игрок стал своим (добавили в мои): прежние шаги с ним больше не открывают его как чужой.
  const entries = nav.entries.map((e) => (e.puuid === puuid && e.ref ? { ...e, ref: null } : e));
  return { ...s, selectedPuuid: puuid, viewingForeign: false, tab, nav: { entries, index: nav.index } };
}

/** Открыть чужой профиль (поиск, клик по нику, его вкладка в полосе) — на его последней вкладке. */
export function navOpenForeign<S extends NavState>(s: S, ref: ForeignRef): S {
  const tab = s.tabByPuuid[ref.puuid] ?? DEFAULT_TAB;
  const nav = record(s.nav, currentEntry(s), { puuid: ref.puuid, tab, ref });
  return { ...s, foreign: ref, viewingForeign: true, tab, nav };
}

/** Закрыть вкладку чужого профиля. Если он был на экране — вернуться к своему аккаунту на его вкладке. */
export function navCloseForeign<S extends NavState>(s: S): S {
  if (!s.viewingForeign || !s.selectedPuuid) return { ...s, foreign: null, viewingForeign: false };
  const tab = s.tabByPuuid[s.selectedPuuid] ?? DEFAULT_TAB;
  const nav = record(s.nav, currentEntry(s), { puuid: s.selectedPuuid, tab, ref: null });
  return { ...s, foreign: null, viewingForeign: false, tab, nav };
}

/** Переключить вкладку у открытого профиля: профиль её запоминает, переход попадает в историю. */
export function navSetTab<S extends NavState>(s: S, tab: Tab): S {
  const cur = currentEntry(s);
  if (!cur) return { ...s, tab };
  return {
    ...s,
    tab,
    tabByPuuid: { ...s.tabByPuuid, [cur.puuid]: tab },
    nav: record(s.nav, cur, { ...cur, tab }),
  };
}

/** Шаг назад (-1) или вперёд (1). Чужой профиль из истории открывается снова, даже если его вкладку закрыли. */
export function navGo<S extends NavState>(s: S, delta: -1 | 1): S {
  if (!canGo(s.nav, delta)) return s;
  const index = s.nav.index + delta;
  const e = s.nav.entries[index];
  const base = { ...s, tab: e.tab, tabByPuuid: { ...s.tabByPuuid, [e.puuid]: e.tab }, nav: { entries: s.nav.entries, index } };
  return e.ref ? { ...base, foreign: e.ref, viewingForeign: true } : { ...base, selectedPuuid: e.puuid, viewingForeign: false };
}

/** PUUID сменился (ключ Riot другого проекта): заменить в истории и в памяти вкладок. */
export function navRebind<S extends NavState>(s: S, from: string, to: string): S {
  const tabByPuuid = { ...s.tabByPuuid };
  if (from in tabByPuuid) {
    tabByPuuid[to] = tabByPuuid[from];
    delete tabByPuuid[from];
  }
  const entries = s.nav.entries.map((e) => (e.puuid === from ? { ...e, puuid: to, ref: e.ref && { ...e.ref, puuid: to } } : e));
  return { ...s, tabByPuuid, nav: { entries, index: s.nav.index } };
}
