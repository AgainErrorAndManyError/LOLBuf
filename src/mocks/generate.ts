// Генератор истории матчей. Один и тот же puuid всегда даёт одну и ту же историю.
import type {
  MatchDetailsDto,
  MatchSummaryDto,
  ParticipantBaseDto,
  ParticipantStatsDto,
  Position,
  QueueId,
  RankDto,
  TeamId,
  TeamSummaryDto,
} from '../lib/types';
import { POSITIONS, ROLE_POOLS, rollItems, splitRoleBound, rollRunes, rollSpells, rollTrinket } from './champions';
import { makeOther, type PlayerSeed } from './players';
import { Rng } from './rng';

const KILL_W: Record<Position, number> = { TOP: 0.2, JUNGLE: 0.21, MIDDLE: 0.25, BOTTOM: 0.28, UTILITY: 0.06 };
const DEATH_W: Record<Position, number> = { TOP: 0.21, JUNGLE: 0.19, MIDDLE: 0.2, BOTTOM: 0.2, UTILITY: 0.2 };
const CS_MIN: Record<Position, number> = { TOP: 7.1, JUNGLE: 6.2, MIDDLE: 7.6, BOTTOM: 8.1, UTILITY: 1.1 };
const DMG_MIN: Record<Position, number> = { TOP: 760, JUNGLE: 640, MIDDLE: 920, BOTTOM: 960, UTILITY: 380 };
const TAKEN_MIN: Record<Position, number> = { TOP: 1150, JUNGLE: 1250, MIDDLE: 720, BOTTOM: 640, UTILITY: 780 };

export interface History {
  matches: MatchDetailsDto[];
  /** matchId → ±LP (только свои аккаунты и только ранкед, для свежих игр). */
  lp: Map<string, number>;
}

const cache = new Map<string, History>();

export function historyFor(seed: PlayerSeed, isOwn: boolean): History {
  const key = `${seed.puuid}:${isOwn}`;
  let h = cache.get(key);
  if (!h) {
    h = generateHistory(seed, isOwn);
    cache.set(key, h);
  }
  return h;
}

/** Распределить n событий по весам. */
function spread(rng: Rng, n: number, weights: number[]): number[] {
  const out = weights.map(() => 0);
  const entries = weights.map((w, i) => [i, w] as const);
  for (let i = 0; i < n; i++) out[rng.weighted(entries)]++;
  return out;
}

function generateHistory(seed: PlayerSeed, isOwn: boolean): History {
  const rng = new Rng(`history:${seed.puuid}`);
  const matches: MatchDetailsDto[] = [];
  const lp = new Map<string, number>();
  const count = isOwn ? 44 : 38;
  const lpWindow = 26; // снимки LP есть только с момента «установки» приложения
  const anchor = seed.solo ?? seed.flex;

  let end = Date.now() - rng.int(38, 140) * 60_000;
  let sessionLeft = rng.int(2, 5);
  let streak = 0;
  let matchNo = 7_612_000_000 + rng.int(0, 900_000);

  for (let i = 0; i < count; i++) {
    const queueId = rng.weighted(seed.queueWeights.filter(([, w]) => w > 0));
    const durationSec = rng.int(17 * 60 + 10, 39 * 60 - 5);
    const startTs = end - durationSec * 1000;
    const role = rng.weighted(seed.roles);
    const pool = seed.pool[role] ?? ROLE_POOLS[role];
    const champ = rng.zipf(pool);
    const p = seed.winRate + (streak >= 2 ? 0.05 : streak <= -2 ? -0.05 : 0);
    const win = rng.chance(p);
    streak = win ? Math.max(1, streak + 1) : Math.min(-1, streak - 1);

    const matchId = `EUW1_${matchNo}`;
    matches.push(buildMatch(rng, { seed, matchId, queueId, startTs, durationSec, role, champ, win, anchor }));

    const ranked = queueId === 420 || queueId === 440;
    if (isOwn && ranked && i < lpWindow) {
      lp.set(matchId, win ? rng.int(17, 26) : -rng.int(13, 22));
    }

    sessionLeft--;
    const gap = sessionLeft <= 0 ? rng.range(7, 46) * 3_600_000 : rng.range(2, 22) * 60_000;
    if (sessionLeft <= 0) sessionLeft = rng.int(2, 6);
    end = startTs - gap;
    matchNo -= rng.int(40_000, 900_000);
  }
  return { matches, lp };
}

interface BuildArgs {
  seed: PlayerSeed;
  matchId: string;
  queueId: QueueId;
  startTs: number;
  durationSec: number;
  role: Position;
  champ: number;
  win: boolean;
  anchor: RankDto | null;
}

function buildMatch(rng: Rng, a: BuildArgs): MatchDetailsDto {
  const dm = a.durationSec / 60;
  const myTeam: TeamId = rng.chance(0.5) ? 100 : 200;
  const used = new Set<number>([a.champ]);
  const names = new Set<string>([a.seed.gameName.toLowerCase()]);

  const winnerKills = Math.round(rng.range(19, 37) * (dm / 28));
  const loserKills = Math.round(winnerKills * rng.range(0.45, 0.86));

  type Slot = { teamId: TeamId; position: Position; base: ParticipantBaseDto };
  const slots: Slot[] = [];
  for (const teamId of [100, 200] as TeamId[]) {
    for (const position of POSITIONS) {
      if (teamId === myTeam && position === a.role) {
        slots.push({
          teamId,
          position,
          base: { puuid: a.seed.puuid, riotIdGameName: a.seed.gameName, riotIdTagline: a.seed.tagLine, championId: a.champ, teamId, position },
        });
        continue;
      }
      let champ = rng.pick(ROLE_POOLS[position]);
      while (used.has(champ)) champ = rng.pick(ROLE_POOLS[position]);
      used.add(champ);
      // Два «MoonSage» в одном матче выглядят как баг — имена внутри игры не повторяем.
      let who = makeOther(rng, position, champ, a.anchor);
      while (names.has(who.gameName.toLowerCase())) who = makeOther(rng, position, champ, a.anchor);
      names.add(who.gameName.toLowerCase());
      slots.push({ teamId, position, base: { puuid: who.puuid, riotIdGameName: who.gameName, riotIdTagline: who.tagLine, championId: champ, teamId, position } });
    }
  }

  const participants: ParticipantStatsDto[] = [];
  for (const teamId of [100, 200] as TeamId[]) {
    const won = (teamId === myTeam) === a.win;
    const team = slots.filter((s) => s.teamId === teamId);
    const teamKills = won ? winnerKills : loserKills;
    const enemyKills = won ? loserKills : winnerKills;
    const isMe = (s: Slot) => s.base.puuid === a.seed.puuid;
    const kills = spread(rng, teamKills, team.map((s) => KILL_W[s.position] * rng.range(0.55, 1.6) * (isMe(s) ? a.seed.skill : 1)));
    const deaths = spread(rng, enemyKills, team.map((s) => DEATH_W[s.position] * rng.range(0.6, 1.5) / (isMe(s) ? a.seed.skill : 1)));

    team.forEach((s, i) => {
      const pos = s.position;
      const k = kills[i];
      const d = deaths[i];
      const kp = pos === 'UTILITY' ? rng.range(0.55, 0.85) : pos === 'JUNGLE' ? rng.range(0.45, 0.72) : rng.range(0.3, 0.6);
      const assists = Math.max(0, Math.round((teamKills - k) * kp));
      const cs = Math.max(Math.round(dm * 0.3), Math.round(Math.max(0.2, CS_MIN[pos] + rng.normal(0, 0.8) + (won ? 0.3 : -0.2)) * dm));
      const gold = Math.round(dm * (pos === 'UTILITY' ? 210 : 160) + 500 + cs * 21 + k * 300 + assists * 130 + rng.normal(0, 350)); // ≈ goldEarned из Match-V5
      const tanky = ROLE_POOLS.TOP.includes(s.base.championId) && rng.chance(0.4);
      const damageDealt = Math.round(DMG_MIN[pos] * (0.75 + 0.06 * k + 0.015 * assists) * rng.range(0.8, 1.2) * dm);
      const damageTaken = Math.round(TAKEN_MIN[pos] * rng.range(0.8, 1.25) * (1 + 0.03 * d) * (tanky ? 1.4 : 1) * dm);
      const champLevel = Math.max(7, Math.min(18, Math.round(6 + dm * 0.36 + k * 0.08 + rng.range(-1, 1)) - (pos === 'UTILITY' ? 1 : 0)));
      participants.push({
        ...s.base,
        champLevel,
        spells: rollSpells(rng, pos),
        ...rollRunes(rng, s.base.championId, pos),
        kills: k,
        deaths: d,
        assists,
        cs,
        gold,
        damageDealt,
        damageTaken,
        ...splitRoleBound(rng, rollItems(rng, s.base.championId, pos, dm), s.base.championId, pos, dm),
        trinket: rollTrinket(rng, pos, dm),
        win: won,
      });
    });
  }

  const winTeam: TeamId = a.win ? myTeam : myTeam === 100 ? 200 : 100;
  const dragons = rng.int(2, Math.min(6, Math.round(dm / 6)));
  const dragonsW = Math.min(dragons, Math.max(1, Math.round(dragons * rng.range(0.55, 0.9))));
  const grubs = rng.int(0, 6);
  const grubsW = Math.round(grubs * rng.range(0.3, 1));
  const herald = rng.chance(0.85) ? (rng.chance(0.7) ? winTeam : 0) : -1;
  const baronsW = dm > 30 ? rng.int(1, 2) : dm > 24 ? rng.int(0, 1) : 0;
  const baronsL = dm > 27 && rng.chance(0.15) ? 1 : 0;
  const bans = rng.shuffle(Object.values(ROLE_POOLS).flat().filter((c) => !used.has(c))).slice(0, 10);

  const team = (teamId: TeamId, idx: number): TeamSummaryDto => {
    const won = teamId === winTeam;
    const ps = participants.filter((p) => p.teamId === teamId);
    return {
      teamId,
      win: won,
      kills: ps.reduce((s, p) => s + p.kills, 0),
      gold: ps.reduce((s, p) => s + p.gold, 0),
      towers: won ? rng.int(6, 11) : rng.int(0, 5),
      dragons: won ? dragonsW : dragons - dragonsW,
      barons: won ? baronsW : baronsL,
      heralds: herald === -1 ? 0 : won ? (herald === winTeam ? 1 : 0) : herald === winTeam ? 0 : 1,
      grubs: won ? grubsW : grubs - grubsW,
      inhibitors: won ? rng.int(dm > 22 ? 1 : 0, dm > 30 ? 3 : 2) : rng.chance(0.15) ? 1 : 0,
      bans: bans.slice(idx * 5, idx * 5 + 5),
    };
  };

  return {
    matchId: a.matchId,
    queueId: a.queueId,
    startTs: a.startTs,
    durationSec: a.durationSec,
    teams: [team(100, 0), team(200, 1)],
    participants,
  };
}

export function toSummary(m: MatchDetailsDto, puuid: string, lpDelta: number | null): MatchSummaryDto {
  const me = m.participants.find((p) => p.puuid === puuid)!;
  const teamKills = m.teams.find((t) => t.teamId === me.teamId)!.kills;
  return {
    matchId: m.matchId,
    queueId: m.queueId,
    startTs: m.startTs,
    durationSec: m.durationSec,
    me,
    killParticipation: teamKills ? (me.kills + me.assists) / teamKills : 0,
    lpDelta,
    picks: m.participants.map(({ puuid, riotIdGameName, riotIdTagline, championId, teamId, position }) => ({
      puuid,
      riotIdGameName,
      riotIdTagline,
      championId,
      teamId,
      position,
    })),
  };
}
