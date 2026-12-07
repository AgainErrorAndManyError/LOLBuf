// Мок-«бэкенд»: то, что на этапе 2 будет SQLite + Riot API + LCU.
import { fromAbsLp, toAbsLp } from '../lib/rank';
import type {
  ChampionMasteryDto,
  AccountDto,
  ChampionClass,
  ChampionQueueGroup,
  ChampionSeasonStatDto,
  LeagueEntryDto,
  LpPointDto,
  MatchDetailsDto,
  PeakRankDto,
  PlayStyleDto,
  Position,
  ProfileDto,
  QueueFilter,
  RankDto,
  RankedQueue,
  RecentGameDto,
  RecentSummaryDto,
} from '../lib/types';
import { mainRoleOf } from './champions';
import { historyFor, toSummary } from './generate';
import { identityByPuuid, identityByRiotId, OWN_SEEDS, seedFromIdentity, type Identity, type PlayerSeed } from './players';
import { hashString, Rng } from './rng';
import { CHAMPIONS } from './static';

const LS_ADDED = 'lolbuff.mock.addedAccounts';

function readAdded(): Identity[] {
  try {
    const raw = localStorage.getItem(LS_ADDED);
    return raw ? (JSON.parse(raw) as Identity[]) : [];
  } catch {
    return [];
  }
}

function writeAdded(list: Identity[]) {
  try {
    localStorage.setItem(LS_ADDED, JSON.stringify(list));
  } catch {
    /* хранилище недоступно — добавленный аккаунт проживёт до перезапуска */
  }
}

const added: Identity[] = readAdded();

// Удалённые из «Моих аккаунтов» встроенные аккаунты макета (данные матчей остаются, как в базе приложения).
const LS_REMOVED = 'lolbuff.mock.removedAccounts';
const removed = new Set<string>(readRemoved());

function readRemoved(): string[] {
  try {
    const raw = localStorage.getItem(LS_REMOVED);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function writeRemoved() {
  try {
    localStorage.setItem(LS_REMOVED, JSON.stringify([...removed]));
  } catch {
    /* хранилище недоступно — удаление проживёт до перезапуска */
  }
}
const seedCache = new Map<string, PlayerSeed>();
const updatedAt = new Map<string, number>([
  ['mock-puuid-aluna-11111', Date.now() - 3 * 60_000],
  ['mock-puuid-aluna-light', Date.now() - 130 * 60_000],
  ['mock-puuid-softgrass-11111', Date.now() - 22 * 3_600_000],
]);
const liveOn = new Set<string>(['mock-puuid-aluna-11111']);
const liveOff = new Set<string>();
let keyExpired = false;

export const flags = {
  get keyExpired() {
    return keyExpired;
  },
  set keyExpired(v: boolean) {
    keyExpired = v;
  },
};

export function isOwn(puuid: string): boolean {
  return (OWN_SEEDS.some((s) => s.puuid === puuid) && !removed.has(puuid)) || added.some((a) => a.puuid === puuid);
}

export function seedOf(puuid: string): PlayerSeed | null {
  const own = OWN_SEEDS.find((s) => s.puuid === puuid);
  if (own) return own;
  let seed = seedCache.get(puuid);
  if (seed) return seed;
  const id = identityByPuuid(puuid) ?? added.find((a) => a.puuid === puuid);
  if (!id) return null;
  seed = seedFromIdentity(id);
  seedCache.set(puuid, seed);
  return seed;
}

export function accountOf(seed: PlayerSeed): AccountDto {
  if (!updatedAt.has(seed.puuid)) {
    const rng = new Rng(`updated:${seed.puuid}`);
    updatedAt.set(seed.puuid, Date.now() - rng.int(20, 60 * 24 * 5) * 60_000);
  }
  return {
    puuid: seed.puuid,
    gameName: seed.gameName,
    tagLine: seed.tagLine,
    platform: 'EUW1',
    profileIconId: seed.profileIconId,
    summonerLevel: seed.summonerLevel,
    isOwn: isOwn(seed.puuid),
    updatedAt: updatedAt.get(seed.puuid)!,
  };
}

export function ownAccounts(): AccountDto[] {
  const seeds = [...OWN_SEEDS.filter((s) => !removed.has(s.puuid)), ...added.map((a) => seedOf(a.puuid)!)];
  return seeds.map(accountOf);
}

export function lookup(gameName: string, tagLine: string): AccountDto {
  const own = OWN_SEEDS.find((s) => s.gameName.toLowerCase() === gameName.toLowerCase() && s.tagLine.toLowerCase() === tagLine.toLowerCase());
  if (own) return accountOf(own);
  const id = identityByRiotId(gameName, tagLine);
  return accountOf(seedOf(id.puuid)!);
}

export function addOwn(puuid: string): AccountDto {
  if (!isOwn(puuid) && removed.delete(puuid)) {
    writeRemoved();
  } else if (!isOwn(puuid)) {
    const id = identityByPuuid(puuid);
    if (!id) throw new Error('Игрок не найден');
    added.push(id);
    writeAdded(added);
    touch(puuid); // при добавлении профиль скачивается заново
  }
  return accountOf(seedOf(puuid)!);
}

/** Убрать из своих: аккаунт становится обычным чужим профилем, скачанные матчи остаются. */
export function removeOwn(puuid: string): void {
  const i = added.findIndex((a) => a.puuid === puuid);
  if (i >= 0) {
    added.splice(i, 1);
    writeAdded(added);
  } else if (OWN_SEEDS.some((s) => s.puuid === puuid)) {
    removed.add(puuid);
    writeRemoved();
  }
}

export function touch(puuid: string): void {
  updatedAt.set(puuid, Date.now());
}

/** Аккаунты, которые приложение «отслеживает с установки». У добавленных позже снимков LP за прошлые игры нет. */
function trackedSinceInstall(puuid: string): boolean {
  return OWN_SEEDS.some((s) => s.puuid === puuid);
}

function history(seed: PlayerSeed) {
  return historyFor(seed, trackedSinceInstall(seed.puuid));
}

// ——— Профиль, LP ———

function lpPoints(seed: PlayerSeed, queue: RankedQueue): LpPointDto[] {
  const entry = queue === 'RANKED_SOLO_5x5' ? seed.solo : seed.flex;
  if (!entry || !trackedSinceInstall(seed.puuid)) return [];
  const queueId = queue === 'RANKED_SOLO_5x5' ? 420 : 440;
  const h = history(seed);
  const games = h.matches.filter((m) => m.queueId === queueId);
  const rng = new Rng(`lp:${seed.puuid}:${queue}`);
  let abs = toAbsLp(entry);
  const points: LpPointDto[] = [];
  for (const m of games) {
    points.push({ ts: m.startTs + m.durationSec * 1000, ...fromAbsLp(abs) });
    const me = m.participants.find((p) => p.puuid === seed.puuid)!;
    const delta = h.lp.get(m.matchId) ?? (me.win ? rng.int(16, 24) : -rng.int(14, 21));
    abs -= delta;
  }
  return points.reverse();
}

function peakFrom(points: LpPointDto[], fallback: PeakRankDto | null): PeakRankDto | null {
  if (!points.length) return fallback;
  const best = points.reduce((a, b) => (toAbsLp(b) > toAbsLp(a) ? b : a));
  if (fallback && toAbsLp(fallback) > toAbsLp(best)) return fallback;
  return { tier: best.tier, division: best.division, lp: best.lp, reachedAt: best.ts };
}

export function profileOf(seed: PlayerSeed): ProfileDto {
  const own = isOwn(seed.puuid);
  return {
    account: accountOf(seed),
    season: '2026',
    solo: seed.solo,
    flex: seed.flex,
    peakSolo: own && seed.solo ? peakFrom(lpPoints(seed, 'RANKED_SOLO_5x5'), seed.peakSolo) : null,
    peakFlex: own && seed.flex ? peakFrom(lpPoints(seed, 'RANKED_FLEX_SR'), seed.peakFlex) : null,
  };
}

export { lpPoints };

// ——— Сезон ———

const KDA_BASE: Record<Position, [number, number, number]> = {
  TOP: [5.2, 5.1, 5.4],
  JUNGLE: [5.8, 5.2, 7.6],
  MIDDLE: [6.6, 5.0, 6.2],
  BOTTOM: [7.4, 5.3, 6.1],
  UTILITY: [1.9, 5.6, 12.4],
};
const CS_BASE: Record<Position, number> = { TOP: 7.0, JUNGLE: 6.1, MIDDLE: 7.5, BOTTOM: 8.0, UTILITY: 1.1 };

function roleOfChamp(seed: PlayerSeed, championId: number): Position {
  for (const [role] of seed.roles) if (seed.pool[role]?.includes(championId)) return role;
  return mainRoleOf(championId) ?? 'MIDDLE';
}

function seasonFor(seed: PlayerSeed, group: 'solo' | 'flex' | 'normal'): ChampionSeasonStatDto[] {
  const entry: LeagueEntryDto | null = group === 'solo' ? seed.solo : group === 'flex' ? seed.flex : null;
  const total = group === 'normal' ? seed.normalGames : entry ? entry.wins + entry.losses : 0;
  if (!total) return [];
  const wr = entry ? entry.wins / (entry.wins + entry.losses) : seed.winRate;
  const rng = new Rng(`season:${seed.puuid}:${group}`);
  const weights: [number, number][] = [];
  for (const [role, rw] of seed.roles) {
    (seed.pool[role] ?? []).forEach((c, i) => weights.push([c, rw / Math.pow(i + 1, 1.15) * rng.range(0.7, 1.3)]));
  }
  const sum = weights.reduce((s, [, w]) => s + w, 0);
  const counts = weights.map(([c, w]) => [c, Math.floor((total * w) / sum)] as [number, number]);
  let left = total - counts.reduce((s, [, n]) => s + n, 0);
  counts.sort((a, b) => b[1] - a[1]);
  for (let i = 0; left > 0; i = (i + 1) % counts.length, left--) counts[i][1]++;

  return counts
    .filter(([, n]) => n > 0)
    .map(([championId, games]) => {
      const role = roleOfChamp(seed, championId);
      const [k, d, a] = KDA_BASE[role];
      const champWr = Math.min(0.8, Math.max(0.25, rng.normal(wr, games > 30 ? 0.04 : 0.1)));
      const csPerMin = Math.max(0.6, CS_BASE[role] + rng.normal(0, 0.5));
      return {
        championId,
        games,
        wins: Math.round(games * champWr),
        avgKills: +(k * seed.skill * rng.range(0.8, 1.25)).toFixed(1),
        avgDeaths: +((d / seed.skill) * rng.range(0.85, 1.15)).toFixed(1),
        avgAssists: +(a * rng.range(0.8, 1.2)).toFixed(1),
        avgCs: Math.round(csPerMin * rng.range(27, 31)),
        csPerMin: +csPerMin.toFixed(1),
      };
    });
}

export function seasonChampions(seed: PlayerSeed, group: ChampionQueueGroup): ChampionSeasonStatDto[] {
  if (group !== 'ranked') return seasonFor(seed, group);
  const merged = new Map<number, ChampionSeasonStatDto>();
  for (const s of [...seasonFor(seed, 'solo'), ...seasonFor(seed, 'flex')]) {
    const m = merged.get(s.championId);
    if (!m) {
      merged.set(s.championId, { ...s });
      continue;
    }
    const g = m.games + s.games;
    const avg = (x: number, y: number) => +((x * m.games + y * s.games) / g).toFixed(1);
    merged.set(s.championId, {
      championId: s.championId,
      games: g,
      wins: m.wins + s.wins,
      avgKills: avg(m.avgKills, s.avgKills),
      avgDeaths: avg(m.avgDeaths, s.avgDeaths),
      avgAssists: avg(m.avgAssists, s.avgAssists),
      avgCs: Math.round(avg(m.avgCs, s.avgCs)),
      csPerMin: avg(m.csPerMin, s.csPerMin),
    });
  }
  return [...merged.values()].sort((a, b) => b.games - a.games);
}

/** Мастерство: основные чемпионы сезона плюс «старые» с прошлых сезонов, очки — за все годы. */
export function championMastery(seed: PlayerSeed): ChampionMasteryDto[] {
  const rng = new Rng(`mastery:${seed.puuid}`);
  const now = Date.now();
  const day = 86_400_000;
  const out = new Map<number, ChampionMasteryDto>();
  for (const c of seasonChampions(seed, 'ranked')) {
    const points = Math.round(c.games * rng.range(900, 1400) + rng.int(5_000, 160_000));
    out.set(c.championId, { championId: c.championId, points, level: 0, lastPlayTime: now - rng.int(1, 20) * day });
  }
  const pool = Object.keys(CHAMPIONS).map(Number);
  for (let i = 0; i < 14; i++) {
    const id = pool[rng.int(0, pool.length - 1)];
    if (out.has(id)) continue;
    out.set(id, { championId: id, points: rng.int(2_000, 90_000), level: 0, lastPlayTime: now - rng.int(30, 700) * day });
  }
  // Уровень: 1–5 по порогам, дальше +1 за каждые ~11 000 очков (так растёт с 2024 года).
  const levelOf = (p: number) => (p < 1800 ? 1 : p < 6000 ? 2 : p < 12600 ? 3 : p < 21600 ? 4 : p < 50000 ? 5 + Math.floor((p - 21600) / 9400) : 8 + Math.floor((p - 50000) / 11000));
  return [...out.values()].map((m) => ({ ...m, level: levelOf(m.points) })).sort((a, b) => b.points - a.points);
}

const CLASSES: ChampionClass[] = ['Marksman', 'Assassin', 'Mage', 'Tank', 'Fighter', 'Support'];

export function playStyle(seed: PlayerSeed): PlayStyleDto {
  const roles: Record<Position, number> = { TOP: 0, JUNGLE: 0, MIDDLE: 0, BOTTOM: 0, UTILITY: 0 };
  const classes = new Map<ChampionClass, number>();
  for (const s of seasonChampions(seed, 'ranked')) {
    roles[roleOfChamp(seed, s.championId)] += s.games;
    const tag = (CHAMPIONS[s.championId]?.[2][0] ?? 'Fighter') as ChampionClass;
    if (CLASSES.includes(tag)) classes.set(tag, (classes.get(tag) ?? 0) + s.games);
  }
  return {
    roles,
    classes: [...classes.entries()].map(([tag, games]) => ({ tag, games })).sort((a, b) => b.games - a.games),
  };
}

// ——— Матчи ———

const FILTER_QUEUES: Record<QueueFilter, number[]> = {
  all: [420, 440, 400, 490, 480],
  solo: [420],
  flex: [440],
  normal: [400, 490, 480],
};

function filtered(seed: PlayerSeed, filter: QueueFilter): MatchDetailsDto[] {
  return history(seed).matches.filter((m) => FILTER_QUEUES[filter].includes(m.queueId));
}

export function matchesOf(seed: PlayerSeed, filter: QueueFilter) {
  const h = history(seed);
  return filtered(seed, filter).map((m) => toSummary(m, seed.puuid, h.lp.get(m.matchId) ?? null));
}

export function findMatch(matchId: string): MatchDetailsDto | null {
  for (const seed of [...OWN_SEEDS, ...seedCache.values()]) {
    const m = history(seed).matches.find((x) => x.matchId === matchId);
    if (m) return m;
  }
  return null;
}

export function recentSummary(seed: PlayerSeed, filter: QueueFilter): RecentSummaryDto {
  const h = history(seed);
  const games = filtered(seed, filter).slice(0, 20);
  // Итог LP — только для одной ранговой очереди (сложить Соло и Флекс нельзя) и только по сплошной серии
  // последних игр с известным LP: LP за игру Riot не отдаёт, считаем по снимкам ранга с момента добавления аккаунта.
  let lpNet = 0,
    lpGames = 0;
  if (filter === 'solo' || filter === 'flex') {
    for (const m of games) {
      const lp = h.lp.get(m.matchId);
      if (lp == null) break;
      lpNet += lp;
      lpGames++;
    }
  }
  const roles: Record<Position, number> = { TOP: 0, JUNGLE: 0, MIDDLE: 0, BOTTOM: 0, UTILITY: 0 };
  const champs = new Map<number, { championId: number; games: number; wins: number; kills: number; deaths: number; assists: number }>();
  let k = 0,
    d = 0,
    a = 0,
    wins = 0,
    kpSum = 0;
  for (const m of games) {
    const s = toSummary(m, seed.puuid, null);
    const me = s.me;
    k += me.kills;
    d += me.deaths;
    a += me.assists;
    kpSum += s.killParticipation;
    if (me.win) wins++;
    roles[me.position]++;
    const c = champs.get(me.championId) ?? { championId: me.championId, games: 0, wins: 0, kills: 0, deaths: 0, assists: 0 };
    c.games++;
    c.wins += me.win ? 1 : 0;
    c.kills += me.kills;
    c.deaths += me.deaths;
    c.assists += me.assists;
    champs.set(me.championId, c);
  }
  const n = games.length || 1;
  return {
    games: games.length,
    wins,
    losses: games.length - wins,
    avgKills: k / n,
    avgDeaths: d / n,
    avgAssists: a / n,
    killParticipation: kpSum / n,
    lpNet: lpGames ? lpNet : null,
    lpGames,
    topChampions: [...champs.values()].sort((x, y) => y.games - x.games || y.wins - x.wins).slice(0, 3),
    roles,
  };
}

export function rankOf(puuid: string): RankDto | null {
  const own = OWN_SEEDS.find((s) => s.puuid === puuid);
  if (own) return own.solo;
  return identityByPuuid(puuid)?.rank ?? added.find((a) => a.puuid === puuid)?.rank ?? null;
}

// ——— Лайв ———

export function isLive(seed: PlayerSeed): boolean {
  if (liveOn.has(seed.puuid)) return true;
  if (OWN_SEEDS.some((s) => s.puuid === seed.puuid) || liveOff.has(seed.puuid)) return false;
  return hashString(`live:${seed.puuid}`) % 10 < 3;
}

export function setLive(puuid: string, on: boolean) {
  if (on) {
    liveOn.add(puuid);
    liveOff.delete(puuid);
  } else {
    liveOn.delete(puuid);
    liveOff.add(puuid);
  }
}

export function recentGames(seed: PlayerSeed): RecentGameDto[] {
  return history(seed)
    .matches.slice(0, 20)
    .map((m) => {
      const me = m.participants.find((p) => p.puuid === seed.puuid)!;
      return { matchId: m.matchId, championId: me.championId, win: me.win };
    });
}
