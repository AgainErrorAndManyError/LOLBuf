// Свои аккаунты, генератор правдоподобных Riot ID и реестр встреченных игроков.
import { fromAbsLp, toAbsLp } from '../lib/rank';
import type { LeagueEntryDto, PeakRankDto, Position, QueueId, RankDto } from '../lib/types';
import { champKey, POSITIONS, ROLE_POOLS } from './champions';
import { hashString, Rng } from './rng';

export interface PlayerSeed {
  puuid: string;
  gameName: string;
  tagLine: string;
  profileIconId: number;
  summonerLevel: number;
  roles: [Position, number][];
  pool: Partial<Record<Position, number[]>>;
  winRate: number;
  /** Множитель «качества игры»: влияет на K/D/A. */
  skill: number;
  solo: LeagueEntryDto | null;
  flex: LeagueEntryDto | null;
  peakSolo: PeakRankDto | null;
  peakFlex: PeakRankDto | null;
  queueWeights: [QueueId, number][];
  normalGames: number;
}

const DAY = 86_400_000;
const k = (s: string) => s.split(' ').map(champKey);

function entry(queue: LeagueEntryDto['queue'], rank: RankDto, wins: number, losses: number): LeagueEntryDto {
  return { queue, ...rank, wins, losses };
}

export const OWN_SEEDS: PlayerSeed[] = [
  {
    puuid: 'mock-puuid-aluna-11111',
    gameName: 'Aluna',
    tagLine: '11111',
    profileIconId: 6097,
    summonerLevel: 412,
    roles: [['BOTTOM', 72], ['UTILITY', 20], ['MIDDLE', 8]],
    pool: { BOTTOM: k('Aphelios MissFortune Samira Kaisa Jhin Zeri Ezreal'), UTILITY: k('Pyke Nautilus Thresh'), MIDDLE: k('Hwei Syndra') },
    winRate: 0.53,
    skill: 1.12,
    solo: entry('RANKED_SOLO_5x5', { tier: 'EMERALD', division: 'IV', lp: 47 }, 186, 171),
    flex: entry('RANKED_FLEX_SR', { tier: 'PLATINUM', division: 'II', lp: 12 }, 23, 19),
    peakSolo: { tier: 'EMERALD', division: 'III', lp: 72, reachedAt: Date.now() - 9 * DAY },
    peakFlex: { tier: 'PLATINUM', division: 'I', lp: 40, reachedAt: Date.now() - 31 * DAY },
    queueWeights: [[420, 58], [440, 17], [400, 12], [490, 9], [480, 4]],
    normalGames: 96,
  },
  {
    puuid: 'mock-puuid-aluna-light',
    gameName: 'Aluna',
    tagLine: 'light',
    profileIconId: 5884,
    summonerLevel: 187,
    roles: [['UTILITY', 60], ['MIDDLE', 30], ['BOTTOM', 10]],
    pool: { UTILITY: k('Lulu Nami Milio Karma Seraphine'), MIDDLE: k('Ahri Hwei Lux Orianna'), BOTTOM: k('Jhin Ashe') },
    winRate: 0.52,
    skill: 1.02,
    solo: entry('RANKED_SOLO_5x5', { tier: 'PLATINUM', division: 'I', lp: 88 }, 64, 58),
    flex: null,
    peakSolo: { tier: 'EMERALD', division: 'IV', lp: 14, reachedAt: Date.now() - 18 * DAY },
    peakFlex: null,
    queueWeights: [[420, 60], [400, 22], [490, 12], [480, 6]],
    normalGames: 54,
  },
  {
    puuid: 'mock-puuid-softgrass-11111',
    gameName: 'SoftGrass',
    tagLine: '11111',
    profileIconId: 4568,
    summonerLevel: 39,
    roles: [['JUNGLE', 62], ['TOP', 38]],
    pool: { JUNGLE: k('Vi Warwick Amumu Hecarim'), TOP: k('Garen Malphite Sett') },
    winRate: 0.47,
    skill: 0.94,
    solo: entry('RANKED_SOLO_5x5', { tier: 'SILVER', division: 'II', lp: 34 }, 21, 25),
    flex: null,
    peakSolo: { tier: 'SILVER', division: 'I', lp: 61, reachedAt: Date.now() - 6 * DAY },
    peakFlex: null,
    queueWeights: [[420, 45], [400, 30], [490, 20], [480, 5]],
    normalGames: 71,
  },
];

// ——— Riot ID для других игроков ———

const FIRST = ['Night', 'Frost', 'Silent', 'Ember', 'Lucky', 'Moon', 'Wolf', 'Kitsune', 'Pixel', 'Raven', 'Storm', 'Velvet', 'Sun', 'Toast', 'Mango', 'Iron', 'Blue', 'Hollow', 'Lazy', 'Neon', 'Salty', 'Quiet', 'Paper', 'Cosmic', 'Wild', 'Tiny', 'Saint', 'Rust', 'Echo', 'Amber'];
const SECOND = ['Blade', 'Fox', 'Walker', 'Hunter', 'Lotus', 'Rider', 'Sage', 'Byte', 'Panda', 'Otter', 'Spark', 'Shade', 'Bean', 'Fang', 'Owl', 'Knight', 'Comet', 'Tide', 'Moth', 'Crow'];
const SINGLE = ['Kaelthor', 'brumbr', 'nyxie', 'Zephyrr', 'Mireille', 'Torvik', 'jgdiff', 'pentakIll', 'Lunaflare', 'Soren', 'Grimwald', 'velka', 'Pablito', 'Hakon', 'Ilvy', 'Nerezza', 'Odalric', 'Fenwick', 'Dravic', 'Yuki', 'Marrow', 'Calder', 'Riftbound', 'Sablewyn', 'Kestrel', 'Thalor'];
const TAGS = ['EUW', 'EUW', 'EUW', 'EUW1', 'GG', 'UwU', 'mid', 'FR1', 'DE', 'PL1', 'ESP', '0001', '7777', 'luv', 'tilt', '2004', 'kek'];

function makeRiotId(rng: Rng): { gameName: string; tagLine: string } {
  const style = rng.next();
  let gameName: string;
  if (style < 0.45) gameName = rng.pick(FIRST) + rng.pick(SECOND);
  else if (style < 0.75) gameName = rng.pick(SINGLE) + (rng.chance(0.4) ? rng.int(1, 99) : '');
  else if (style < 0.9) gameName = `${rng.pick(FIRST)} ${rng.pick(SECOND)}`;
  else gameName = rng.pick(SECOND).toLowerCase() + rng.int(100, 9999);
  const tagLine = rng.chance(0.25) ? String(rng.int(1000, 99999)) : rng.pick(TAGS);
  return { gameName: gameName.slice(0, 16), tagLine };
}

export function puuidFor(gameName: string, tagLine: string): string {
  const own = OWN_SEEDS.find((s) => sameRiotId(s.gameName, s.tagLine, gameName, tagLine));
  if (own) return own.puuid;
  return `mock-puuid-${hashString(`${gameName.toLowerCase()}#${tagLine.toLowerCase()}`).toString(36)}`;
}

function sameRiotId(a: string, at: string, b: string, bt: string): boolean {
  return a.toLowerCase() === b.toLowerCase() && at.toLowerCase() === bt.toLowerCase();
}

/** Игрок, которого мы встретили в матче или нашли поиском. */
export interface Identity {
  puuid: string;
  gameName: string;
  tagLine: string;
  rank: RankDto | null;
  role: Position;
  championId: number;
}

const registry = new Map<string, Identity>();

/** Новый случайный игрок около заданного ранга. */
export function makeOther(rng: Rng, role: Position, championId: number, anchor: RankDto | null): Identity {
  const { gameName, tagLine } = makeRiotId(rng);
  const puuid = puuidFor(gameName, tagLine);
  const existing = registry.get(puuid);
  if (existing) return existing;
  const base = anchor ? toAbsLp(anchor) : 1300;
  const rank = rng.chance(0.06) ? null : fromAbsLp(Math.min(2799, Math.max(0, rng.normal(base, 170))));
  const id: Identity = { puuid, gameName, tagLine, rank, role, championId };
  registry.set(puuid, id);
  return id;
}

export function identityByPuuid(puuid: string): Identity | undefined {
  return registry.get(puuid);
}

export function identityByRiotId(gameName: string, tagLine: string): Identity {
  const puuid = puuidFor(gameName, tagLine);
  const known = registry.get(puuid);
  if (known) return known;
  const rng = new Rng(`search:${puuid}`);
  const role = rng.pick(POSITIONS);
  const id: Identity = {
    puuid,
    gameName,
    tagLine,
    rank: rng.chance(0.1) ? null : fromAbsLp(rng.range(700, 2300)),
    role,
    championId: rng.pick(ROLE_POOLS[role]),
  };
  registry.set(puuid, id);
  return id;
}

const ICONS = [29, 23, 7, 588, 785, 907, 1386, 1588, 1628, 3478, 3505, 4025, 4644, 4834, 5212, 5367, 6304, 6600, 6800, 7000];

/** Полный «профиль» чужого игрока строим детерминированно из его puuid. */
export function seedFromIdentity(id: Identity): PlayerSeed {
  const rng = new Rng(`seed:${id.puuid}`);
  const second = rng.pick(POSITIONS.filter((p) => p !== id.role));
  const poolFor = (p: Position, first?: number) => {
    const rest = rng.shuffle(ROLE_POOLS[p].filter((c) => c !== first)).slice(0, 4);
    return first ? [first, ...rest] : rest;
  };
  const games = rng.int(40, 420);
  const winRate = rng.range(0.45, 0.56);
  const wins = Math.round(games * winRate);
  const hasFlex = rng.chance(0.4);
  const flexGames = rng.int(10, 70);
  return {
    puuid: id.puuid,
    gameName: id.gameName,
    tagLine: id.tagLine,
    profileIconId: rng.pick(ICONS),
    summonerLevel: rng.int(42, 560),
    roles: [[id.role, 66], [second, 34]],
    pool: { [id.role]: poolFor(id.role, id.championId), [second]: poolFor(second) },
    winRate,
    skill: rng.range(0.88, 1.1),
    solo: id.rank ? entry('RANKED_SOLO_5x5', id.rank, wins, games - wins) : null,
    flex:
      hasFlex && id.rank
        ? entry('RANKED_FLEX_SR', fromAbsLp(toAbsLp(id.rank) + rng.normal(0, 140)), Math.round(flexGames * winRate), flexGames - Math.round(flexGames * winRate))
        : null,
    peakSolo: null,
    peakFlex: null,
    queueWeights: [[420, 62], [440, hasFlex ? 14 : 0], [400, 12], [490, 9], [480, 3]],
    normalGames: rng.int(20, 160),
  };
}
