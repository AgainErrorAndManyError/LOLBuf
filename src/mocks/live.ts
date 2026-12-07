// Лайв-игра и имитация постепенной загрузки: ранги игроков (`live-player`) и «последние 10 игр» (`live-form`).
// Повторяет поведение бэкенда (src-tauri/src/sync/live.rs).
import type {
  LiveFormEvent,
  LiveFormsStateDto,
  LiveFormsStatus,
  LiveGameDto,
  LiveParticipantDto,
  LivePlayerEvent,
  Position,
  RecentGameDto,
  TeamId,
} from '../lib/types';
import { POSITIONS, ROLE_POOLS, rollRunes, rollSpells } from './champions';
import { makeOther, seedFromIdentity, identityByPuuid, type PlayerSeed } from './players';
import { Rng } from './rng';

const gameCache = new Map<string, LiveGameDto>();

/** Сколько последних игр в полоске (как FORM_GAMES в sync/live.rs). */
export const FORM_GAMES = 10;

export function buildLiveGame(seed: PlayerSeed): LiveGameDto {
  const cached = gameCache.get(seed.puuid);
  if (cached) return cached;
  const rng = new Rng(`live:${seed.puuid}`);
  const myTeam: TeamId = 100;
  const myRole = seed.roles[0][0];
  const anchor = seed.solo ?? seed.flex;
  const used = new Set<number>();
  const names = new Set<string>([seed.gameName.toLowerCase()]);
  const participants: LiveParticipantDto[] = [];

  for (const teamId of [100, 200] as TeamId[]) {
    for (const position of POSITIONS) {
      const mine = teamId === myTeam && position === myRole;
      let champ = mine ? rng.zipf(seed.pool[position] ?? ROLE_POOLS[position]) : rng.pick(ROLE_POOLS[position]);
      while (!mine && used.has(champ)) champ = rng.pick(ROLE_POOLS[position]);
      used.add(champ);
      let who = mine
        ? { puuid: seed.puuid, gameName: seed.gameName, tagLine: seed.tagLine, rank: anchor }
        : makeOther(rng, position, champ, anchor);
      while (!mine && names.has(who.gameName.toLowerCase())) who = makeOther(rng, position, champ, anchor);
      names.add(who.gameName.toLowerCase());
      const other = mine ? null : seedFromIdentity(identityByPuuid(who.puuid)!);
      participants.push({
        puuid: who.puuid,
        riotIdGameName: who.gameName,
        riotIdTagline: who.tagLine,
        championId: champ,
        teamId,
        position,
        spells: rollSpells(rng, position),
        ...rollRunes(rng, champ, position),
        rank: mine ? seed.solo : (other?.solo ?? null),
        // Изредка — свежий аккаунт: как раз то, что хочется заметить перед игрой.
        summonerLevel: mine ? seed.summonerLevel : rng.chance(0.12) ? rng.int(30, 60) : (other?.summonerLevel ?? 100),
      });
    }
  }

  const bans = rng
    .shuffle(Object.values(ROLE_POOLS).flat().filter((c) => !used.has(c)))
    .slice(0, 10)
    .map((championId, i) => ({ teamId: (i < 5 ? 100 : 200) as TeamId, championId }));

  const game: LiveGameDto = {
    gameId: `EUW1_${7_613_000_000 + rng.int(0, 900_000)}`,
    queueId: 420,
    startTs: Date.now() - rng.int(4 * 60, 9 * 60) * 1000,
    subjectPuuid: seed.puuid,
    participants,
    bans,
  };
  gameCache.set(seed.puuid, game);
  return game;
}

const enriched = new Set<string>();

/**
 * Как отдаёт игру бэкенд: при первом показе ранги и уровни чужих игроков ещё грузятся (`rankStatus: 'loading'`),
 * затем по одному приходят события `live-player`. Вызывать после «сетевой» задержки, когда UI сразу получит ответ.
 */
export function liveGameView(seed: PlayerSeed): LiveGameDto {
  const game = buildLiveGame(seed);
  if (enriched.has(game.gameId)) return game;
  enriched.add(game.gameId);
  const others = game.participants.filter((p) => p.puuid !== game.subjectPuuid);
  others.forEach((p, i) =>
    setTimeout(() => emitPlayer({ gameId: game.gameId, puuid: p.puuid, rank: p.rank, summonerLevel: p.summonerLevel, rankStatus: null }), 450 + i * 120),
  );
  return {
    ...game,
    participants: game.participants.map((p) => (p.puuid === game.subjectPuuid ? p : { ...p, rank: null, summonerLevel: null, rankStatus: 'loading' as const })),
  };
}

const ROLE_ORDER: (Position | null)[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY', null];
const byRole = (a: LiveParticipantDto, b: LiveParticipantDto) => ROLE_ORDER.indexOf(a.position) - ROLE_ORDER.indexOf(b.position);

/**
 * Порядок загрузки истории игроков (как load_order в sync/live.rs):
 * - я ADC: мой саппорт → вражеский ADC → вражеский саппорт → остальные союзники → враги;
 * - другая роль: мой оппонент по линии → союзники → враги;
 * - роль неизвестна: союзники → враги.
 * Внутри «остальных» — сверху вниз по ролям. Свою историю не качаем: она уже в локальной базе.
 */
export function liveLoadOrder(game: LiveGameDto): string[] {
  const me = game.participants.find((p) => p.puuid === game.subjectPuuid);
  if (!me) return game.participants.map((p) => p.puuid);
  const allies = game.participants.filter((p) => p.teamId === me.teamId && p.puuid !== me.puuid).sort(byRole);
  const enemies = game.participants.filter((p) => p.teamId !== me.teamId).sort(byRole);
  const at = (list: LiveParticipantDto[], pos: Position) => list.find((p) => p.position === pos);
  let head: (LiveParticipantDto | undefined)[] = [];
  if (me.position === 'BOTTOM') head = [at(allies, 'UTILITY'), at(enemies, 'BOTTOM'), at(enemies, 'UTILITY')];
  else if (me.position) head = [at(enemies, me.position)];
  const first = head.filter((p): p is LiveParticipantDto => !!p);
  const rest = [...allies, ...enemies].filter((p) => !first.includes(p));
  return [...first, ...rest].map((p) => p.puuid);
}

function recentGamesFor(game: LiveGameDto, p: LiveParticipantDto, subjectRecent: RecentGameDto[]): RecentGameDto[] {
  if (p.puuid === game.subjectPuuid) return subjectRecent;
  const rng = new Rng(`form:${game.gameId}:${p.puuid}`);
  const pool = ROLE_POOLS[p.position ?? 'MIDDLE'];
  const wr = rng.range(0.3, 0.75);
  return Array.from({ length: FORM_GAMES }, (_, i) => ({
    matchId: `${p.puuid}-${i}`,
    championId: rng.chance(0.45) ? p.championId : rng.pick(pool),
    win: rng.chance(wr),
  }));
}

// ——— «События» загрузки ———

interface Run {
  state: LiveFormsStateDto;
  timer: ReturnType<typeof setTimeout> | null;
}

const runs = new Map<string, Run>();
const listeners = new Set<(e: LiveFormEvent) => void>();
const playerListeners = new Set<(e: LivePlayerEvent) => void>();
const statusListeners = new Set<(e: { gameId: string; status: LiveFormsStatus }) => void>();

export function onLiveForm(cb: (e: LiveFormEvent) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function onLivePlayer(cb: (e: LivePlayerEvent) => void): () => void {
  playerListeners.add(cb);
  return () => playerListeners.delete(cb);
}

export function onLiveFormsStatus(cb: (e: { gameId: string; status: LiveFormsStatus }) => void): () => void {
  statusListeners.add(cb);
  return () => statusListeners.delete(cb);
}

function emit(e: LiveFormEvent) {
  for (const cb of listeners) cb(e);
}

function emitPlayer(e: LivePlayerEvent) {
  for (const cb of playerListeners) cb(e);
}

export function liveFormsState(game: LiveGameDto, subjectRecent: RecentGameDto[]): LiveFormsStateDto {
  let run = runs.get(game.gameId);
  if (!run) {
    run = startRun(game, subjectRecent);
    runs.set(game.gameId, run);
  }
  return { ...run.state, loaded: { ...run.state.loaded }, failed: [] };
}

export function restartLiveForms(game: LiveGameDto, subjectRecent: RecentGameDto[]) {
  const old = runs.get(game.gameId);
  if (old?.timer) clearTimeout(old.timer);
  runs.set(game.gameId, startRun(game, subjectRecent));
}

function startRun(game: LiveGameDto, subjectRecent: RecentGameDto[]): Run {
  const order = liveLoadOrder(game);
  const me = game.participants.find((p) => p.puuid === game.subjectPuuid);
  const run: Run = { state: { gameId: game.gameId, order, loaded: {}, status: 'running' }, timer: null };
  // Своя история — из кэша, сразу.
  if (me) run.state.loaded[me.puuid] = subjectRecent.slice(0, FORM_GAMES);
  const rng = new Rng(`timing:${game.gameId}:${Date.now()}`);
  let i = 0;
  const step = () => {
    const puuid = order[i++];
    if (!puuid) {
      run.timer = null;
      run.state.status = 'done';
      for (const cb of statusListeners) cb({ gameId: game.gameId, status: 'done' });
      return;
    }
    const p = game.participants.find((x) => x.puuid === puuid)!;
    const games = recentGamesFor(game, p, subjectRecent);
    run.state.loaded[puuid] = games;
    emit({ gameId: game.gameId, puuid, games, fromCache: false });
    // В макете ускорено. С ключом 100 запросов / 2 мин один игрок (1 список + до 10 матчей) — около 13 с.
    run.timer = setTimeout(step, rng.int(650, 1250));
  };
  run.timer = setTimeout(step, 900);
  return run;
}
