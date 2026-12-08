// Профиль игрока на сайтах статистики. Адреса для EUW (проверено по ссылкам из поиска, 2026-12):
//   op.gg            https://op.gg/lol/summoners/euw/Имя-Тег
//   leagueofgraphs   https://www.leagueofgraphs.com/summoner/euw/Имя-Тег
//   mobalytics       https://mobalytics.gg/lol/profile/euw/Имя-Тег/overview
// Имя кодируется целиком (пробел → %20), разделитель имени и тега — «-».
// Те же хосты разрешены плагину opener в src-tauri/capabilities/default.json — новый сайт добавлять в оба места.
// Модуль без зависимостей: тесты гоняются прямо в Node (`npm test`).

export type SiteId = 'opgg' | 'leagueofgraphs' | 'mobalytics';

export interface ProfileSite {
  id: SiteId;
  name: string;
  url: (region: string, slug: string) => string;
}

export const PROFILE_SITES: ProfileSite[] = [
  { id: 'opgg', name: 'op.gg', url: (r, s) => `https://op.gg/lol/summoners/${r}/${s}` },
  { id: 'leagueofgraphs', name: 'League of Graphs', url: (r, s) => `https://www.leagueofgraphs.com/summoner/${r}/${s}` },
  { id: 'mobalytics', name: 'Mobalytics', url: (r, s) => `https://mobalytics.gg/lol/profile/${r}/${s}/overview` },
];

/** Платформа Riot → регион в адресах сайтов. Приложение работает с EUW, остальное — на будущее. */
const REGION: Record<string, string> = { EUW1: 'euw', EUN1: 'eune', NA1: 'na', KR: 'kr', RU: 'ru', TR1: 'tr', BR1: 'br', JP1: 'jp' };

export function profileUrl(site: SiteId, gameName: string, tagLine: string, platform = 'EUW1'): string {
  const def = PROFILE_SITES.find((s) => s.id === site);
  if (!def) throw new Error(`Неизвестный сайт ${site}`);
  const region = REGION[platform] ?? 'euw';
  return def.url(region, `${encodeURIComponent(gameName.trim())}-${encodeURIComponent(tagLine.trim())}`);
}
