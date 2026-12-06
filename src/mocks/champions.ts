// Пулы чемпионов по ролям, сборки, руны и спеллы для правдоподобных моков.
import type { Position, RunePageDto } from '../lib/types';
import type { Rng } from './rng';
import { CHAMPIONS, ITEMS, RUNE_SLOTS, SHARD_ROWS } from './static';

const keyById = new Map<string, number>();
for (const [key, [id]] of Object.entries(CHAMPIONS)) keyById.set(id, Number(key));

export function champKey(id: string): number {
  const key = keyById.get(id);
  if (key == null) throw new Error(`Нет чемпиона ${id} в справочнике`);
  return key;
}

const keys = (s: string) => s.split(' ').map(champKey);

export const ROLE_POOLS: Record<Position, number[]> = {
  TOP: keys('Garen Darius Sett Aatrox Fiora Camille Jax Malphite Ornn KSante Renekton Mordekaiser Riven Gwen Shen Volibear Urgot Gnar Ambessa'),
  JUNGLE: keys('LeeSin Viego Graves Kayn Khazix Vi JarvanIV Elise Nidalee Hecarim Diana Ekko Kindred Belveth Briar Sejuani Amumu Warwick XinZhao Nocturne'),
  MIDDLE: keys('Ahri Syndra Orianna Viktor Yasuo Yone Zed Akali Sylas Katarina Leblanc Hwei Veigar Lux Vex Galio Annie Aurora Fizz Talon Mel'),
  BOTTOM: keys('Jinx Kaisa Ezreal Caitlyn Jhin Ashe MissFortune Vayne Aphelios Samira Zeri Xayah Draven Lucian Smolder Sivir Twitch Varus Tristana Nilah Yunara'),
  UTILITY: keys('Thresh Nautilus Leona Lulu Nami Karma Rakan Pyke Blitzcrank Bard Milio Janna Soraka Senna Morgana Zyra Braum Alistar Rell Renata Seraphine'),
};

export const POSITIONS: Position[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

/** Основная роль чемпиона — нужна для ролей врагов в лайв-игре и для «долей ролей». */
export function mainRoleOf(championId: number): Position | null {
  for (const p of POSITIONS) if (ROLE_POOLS[p].includes(championId)) return p;
  return null;
}

type Archetype = 'adc' | 'onhit' | 'mage' | 'apbruiser' | 'adassassin' | 'fighter' | 'tank' | 'enchanter' | 'tanksup' | 'apsup' | 'skirmisher';

const ONHIT = new Set(keys('Vayne Kaisa Varus Twitch Kindred'));
const SKIRMISH = new Set(keys('Yasuo Yone Nilah'));

function archetypeOf(championId: number, role: Position): Archetype {
  const tags = CHAMPIONS[championId]?.[2] ?? [];
  if (SKIRMISH.has(championId)) return 'skirmisher';
  if (ONHIT.has(championId)) return 'onhit';
  if (role === 'UTILITY') {
    if (tags.includes('Tank')) return 'tanksup';
    if (tags.includes('Assassin')) return 'adassassin';
    if (tags.includes('Mage') && !tags.includes('Support')) return 'apsup';
    return 'enchanter';
  }
  const main = tags[0];
  if (main === 'Marksman') return 'adc';
  if (main === 'Mage') return role === 'MIDDLE' || role === 'BOTTOM' ? 'mage' : 'apbruiser';
  if (main === 'Assassin') return tags.includes('Mage') ? 'apbruiser' : 'adassassin';
  if (main === 'Fighter') return tags.includes('Mage') ? 'apbruiser' : 'fighter';
  if (main === 'Tank') return 'tank';
  return 'fighter';
}

const BUILDS: Record<Archetype, { boots: number[]; first: number[]; rest: number[] }> = {
  adc: { boots: [3006], first: [6672, 3032, 3508, 6676], rest: [3031, 3036, 3046, 3072, 3085, 6675, 3094, 3033, 3026] },
  onhit: { boots: [3006], first: [3153, 6672, 3124], rest: [3091, 3302, 3085, 3046, 3115, 3026, 3036] },
  skirmisher: { boots: [3006, 3047], first: [3032, 6673, 3153], rest: [3031, 3046, 3026, 3139, 3072, 6333] },
  mage: { boots: [3020], first: [6655, 4646, 2503, 6653], rest: [4645, 3089, 3135, 3157, 3165, 3102, 3003] },
  apbruiser: { boots: [3020, 3111], first: [3152, 4633, 6653, 3100], rest: [3157, 3089, 4645, 3135, 3115, 8010, 3102] },
  adassassin: { boots: [3158, 3047, 3111], first: [3142, 6692, 6697], rest: [6694, 3814, 3179, 6676, 3071, 6333, 3036] },
  fighter: { boots: [3047, 3111], first: [3078, 6610, 3071, 6631], rest: [3053, 6333, 3161, 3748, 3181, 3074, 3065] },
  tank: { boots: [3047, 3111], first: [3068, 6662, 3084], rest: [6665, 3075, 3065, 3083, 3143, 4401, 2502, 3742] },
  enchanter: { boots: [3158, 3171], first: [6617, 2065, 6620], rest: [3107, 3222, 3504, 4005, 6616, 3011] },
  tanksup: { boots: [3047, 3111], first: [3190, 3050, 2504], rest: [3109, 3110, 6664, 3075, 3065, 3143] },
  apsup: { boots: [3020], first: [6653, 3116, 3165], rest: [4645, 3157, 3089, 3135, 6655] },
};

const SUPPORT_ITEMS = [3869, 3870, 3871, 3876, 3877];

export function rollItems(rng: Rng, championId: number, role: Position, durationMin: number): [number, number, number, number, number, number] {
  const b = BUILDS[archetypeOf(championId, role)];
  const done = Math.max(1, Math.min(5, Math.floor((durationMin - 4) / 6.2 + rng.range(-0.4, 0.6))));
  const out: number[] = [];
  if (role === 'UTILITY') out.push(rng.pick(SUPPORT_ITEMS));
  out.push(rng.pick(b.first));
  const rest = rng.shuffle([...b.rest]);
  while (out.length < done + (role === 'UTILITY' ? 1 : 0) && rest.length) out.push(rest.pop()!);
  if (durationMin > 9) out.splice(Math.min(2, out.length), 0, rng.pick(b.boots));
  const slots = out.filter((id) => id in ITEMS).slice(0, 6);
  // Иногда предмет стоит не по порядку — как в реальном инвентаре.
  if (rng.chance(0.3) && slots.length > 3) [slots[1], slots[3]] = [slots[3], slots[1]];
  while (slots.length < 6) slots.push(0);
  return slots as [number, number, number, number, number, number];
}

const BOOTS = new Set([3006, 3009, 3020, 3047, 3111, 3117, 3158, 3171]);

/**
 * Задание роли стрелка (сезон 2026): после выполнения ботинки переезжают в отдельный слот,
 * а освободившуюся ячейку к концу игры занимает ещё один предмет.
 */
export function splitRoleBound(
  rng: Rng,
  items: [number, number, number, number, number, number],
  championId: number,
  role: Position,
  durationMin: number,
): { items: [number, number, number, number, number, number]; roleBoundItem: number } {
  const boots = items.find((id) => BOOTS.has(id));
  if (role !== 'BOTTOM' || !boots || durationMin < 15 || rng.chance(0.12)) return { items, roleBoundItem: 0 };
  const rest = items.filter((id) => id && id !== boots);
  if (durationMin > 28) {
    const extra = rng.shuffle(BUILDS[archetypeOf(championId, role)].rest.filter((id) => id in ITEMS && !rest.includes(id)))[0];
    if (extra) rest.push(extra);
  }
  while (rest.length < 6) rest.push(0);
  return { items: rest.slice(0, 6) as [number, number, number, number, number, number], roleBoundItem: boots };
}

export function rollTrinket(rng: Rng, role: Position, durationMin: number): number {
  if (role === 'UTILITY' || role === 'JUNGLE') return 3364;
  if (role === 'BOTTOM' && durationMin > 24 && rng.chance(0.5)) return 3363;
  return rng.chance(0.15) ? 3364 : 3340;
}

const FLASH = 4,
  HEAL = 7,
  BARRIER = 21,
  CLEANSE = 1,
  IGNITE = 14,
  EXHAUST = 3,
  TELEPORT = 12,
  SMITE = 11,
  GHOST = 6;

export function rollSpells(rng: Rng, role: Position): [number, number] {
  const pairs: Record<Position, [[number, number], number][]> = {
    TOP: [[[FLASH, TELEPORT], 70], [[FLASH, IGNITE], 15], [[GHOST, TELEPORT], 15]],
    JUNGLE: [[[FLASH, SMITE], 90], [[GHOST, SMITE], 10]],
    MIDDLE: [[[FLASH, IGNITE], 50], [[FLASH, TELEPORT], 40], [[FLASH, GHOST], 10]],
    BOTTOM: [[[FLASH, HEAL], 75], [[FLASH, BARRIER], 15], [[FLASH, CLEANSE], 10]],
    UTILITY: [[[FLASH, IGNITE], 55], [[FLASH, EXHAUST], 40], [[FLASH, HEAL], 5]],
  };
  const pair = rng.weighted(pairs[role]);
  // Кто-то держит Скачок на D, кто-то на F.
  return rng.chance(0.3) ? [pair[1], pair[0]] : [pair[0], pair[1]];
}

const KEYSTONES: Record<Archetype, number[]> = {
  adc: [8008, 8021, 8005, 8369],
  onhit: [8008, 8005, 8010],
  skirmisher: [8008, 8010],
  mage: [8229, 8112, 8992, 8351, 8214],
  apbruiser: [8112, 8010, 8128, 8230],
  adassassin: [8112, 8128, 9923, 8369],
  fighter: [8010, 8437, 8230],
  tank: [8437, 8439],
  enchanter: [8214, 8465, 8351],
  tanksup: [8439, 8465],
  apsup: [8229, 8214, 8992],
};

const STYLE_OF: Record<number, number> = {
  8008: 8000, 8021: 8000, 8005: 8000, 8010: 8000,
  8369: 8300, 8351: 8300, 8360: 8300,
  8229: 8200, 8214: 8200, 8230: 8200, 8992: 8200,
  8112: 8100, 8128: 8100, 9923: 8100,
  8437: 8400, 8439: 8400, 8465: 8400,
};

export function rollRunes(rng: Rng, championId: number, role: Position): { keystone: number; primaryStyle: number; subStyle: number; runes: RunePageDto } {
  const keystone = rng.zipf(KEYSTONES[archetypeOf(championId, role)], 1.4);
  const primaryStyle = STYLE_OF[keystone];
  const subStyle = rng.pick([8000, 8100, 8200, 8300, 8400].filter((s) => s !== primaryStyle));
  // Основная ветка: по руне из каждого из рядов 1–3. Дополнительная: две руны из двух разных рядов.
  const main = RUNE_SLOTS[primaryStyle];
  const sub = RUNE_SLOTS[subStyle];
  const rows = rng.chance(0.5) ? [1, 2] : rng.chance(0.5) ? [1, 3] : [2, 3];
  const runes: RunePageDto = {
    primaryStyle,
    subStyle,
    primary: [keystone, rng.pick(main[1]), rng.pick(main[2]), rng.pick(main[3])],
    secondary: [rng.pick(sub[rows[0]]), rng.pick(sub[rows[1]])],
    shards: [rng.pick(SHARD_ROWS[0]), rng.pick(SHARD_ROWS[1]), rng.pick(SHARD_ROWS[2])],
  };
  return { keystone, primaryStyle, subStyle, runes };
}
