// Справочник Data Dragon в памяти + адреса иконок.
// В Tauri картинки идут через протокол `dd` бэкенда (src-tauri/src/ddragon.rs): первый показ скачивает файл
// в %APPDATA%\LolBuff\cache, дальше он отдаётся с диска. В браузере (превью макета) — напрямую с CDN.
import { getStaticData, IN_TAURI } from './api';
import type { Position, StaticDataDto, Tier } from './types';

let data: StaticDataDto | null = null;

export async function initStaticData(): Promise<void> {
  data = await getStaticData();
}

function d(): StaticDataDto {
  if (!data) throw new Error('Справочник ещё не загружен');
  return data;
}

// На Windows свой протокол Tauri доступен как http://<схема>.localhost/.
const DD = IN_TAURI ? 'http://dd.localhost/cdn' : 'https://ddragon.leagueoflegends.com/cdn';
const CDRAGON = 'https://raw.communitydragon.org';
/** Адрес CommunityDragon → через локальный кэш (в Tauri). */
const viaCache = (url: string) => (IN_TAURI && url.startsWith(CDRAGON) ? `http://dd.localhost/cdragon${url.slice(CDRAGON.length)}` : url);

export function champion(id: number) {
  return d().champions[id] ?? { id: 'Unknown', name: 'Неизвестно', tags: [] };
}

export const championName = (id: number) => champion(id).name;
export const championIcon = (id: number) => `${DD}/${d().version}/img/champion/${champion(id).id}.png`;

export const itemName = (id: number) => d().items[id] ?? `Предмет ${id}`;
export const itemIcon = (id: number) => `${DD}/${d().version}/img/item/${id}.png`;

export const spellName = (key: number) => d().spells[key]?.name ?? '';
export const spellIcon = (key: number) => `${DD}/${d().version}/img/spell/${d().spells[key]?.id ?? 'SummonerFlash'}.png`;

export const keystoneName = (id: number) => d().keystones[id]?.name ?? '';
export const keystoneIcon = (id: number) => `${DD}/img/${d().keystones[id]?.icon ?? ''}`;
export const runeStyleName = (id: number) => d().runeStyles[id]?.name ?? '';
export const runeStyleIcon = (id: number) => `${DD}/img/${d().runeStyles[id]?.icon ?? ''}`;

/** Любая руна страницы: ключевая или малая. */
export const runeName = (id: number) => d().keystones[id]?.name ?? d().runes[id]?.name ?? '';
export const runeIcon = (id: number) => `${DD}/img/${d().keystones[id]?.icon ?? d().runes[id]?.icon ?? ''}`;
export const shardName = (id: number) => d().shards[id]?.name ?? '';
export const shardIcon = (id: number) => viaCache(d().shards[id]?.icon ?? '');

export const profileIcon = (id: number) => `${DD}/${d().version}/img/profileicon/${id}.png`;

// Квадрат 500×500 из shared-components: та же эмблема, что ranked-emblem (2560×1440), но легче декодируется.
const CD_SHARED = `${CDRAGON}/latest/plugins/rcp-fe-lol-shared-components/global/default`;
export const rankEmblem = (tier: Tier) => viaCache(`${CD_SHARED}/${tier.toLowerCase()}.png`);

export const POSITION_RU: Record<Position, string> = {
  TOP: 'Верх',
  JUNGLE: 'Лес',
  MIDDLE: 'Мид',
  BOTTOM: 'Стрелок',
  UTILITY: 'Поддержка',
};

export const CLASS_RU: Record<string, string> = {
  Marksman: 'Стрелки',
  Assassin: 'Убийцы',
  Mage: 'Маги',
  Tank: 'Танки',
  Fighter: 'Бойцы',
  Support: 'Поддержка',
};
