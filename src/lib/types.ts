// DTO — форма данных, которую на этапе 2 будут отдавать команды Tauri (commands.rs).
// UI работает только с этими типами, поэтому замена моков на invoke() не трогает компоненты.

export type PlatformId = 'EUW1';
export type Position = 'TOP' | 'JUNGLE' | 'MIDDLE' | 'BOTTOM' | 'UTILITY';
export type TeamId = 100 | 200;

/** 420 — Соло/Дуо, 440 — Флекс, 400 — Выбор вслепую/драфт, 490 — Быстрая игра, 480 — Быстрая игра (Swiftplay) */
export type QueueId = 420 | 440 | 400 | 490 | 480;
export type QueueFilter = 'all' | 'solo' | 'flex' | 'normal';
export type RankedQueue = 'RANKED_SOLO_5x5' | 'RANKED_FLEX_SR';
/** Группа очередей для «Чемпионов сезона». */
export type ChampionQueueGroup = 'ranked' | 'solo' | 'flex' | 'normal';

export type Tier =
  | 'IRON'
  | 'BRONZE'
  | 'SILVER'
  | 'GOLD'
  | 'PLATINUM'
  | 'EMERALD'
  | 'DIAMOND'
  | 'MASTER'
  | 'GRANDMASTER'
  | 'CHALLENGER';
export type Division = 'I' | 'II' | 'III' | 'IV';

export type ChampionClass = 'Marksman' | 'Assassin' | 'Mage' | 'Tank' | 'Fighter' | 'Support';

export interface AccountDto {
  puuid: string;
  gameName: string;
  tagLine: string;
  platform: PlatformId;
  profileIconId: number;
  summonerLevel: number;
  isOwn: boolean;
  /** Когда данные профиля последний раз синхронизировались с Riot API, unix ms. */
  updatedAt: number;
}

export interface RankDto {
  tier: Tier;
  /** null для Мастера и выше. */
  division: Division | null;
  lp: number;
}

export interface LeagueEntryDto extends RankDto {
  queue: RankedQueue;
  wins: number;
  losses: number;
}

export interface PeakRankDto extends RankDto {
  reachedAt: number;
}

export interface ProfileDto {
  account: AccountDto;
  season: string;
  solo: LeagueEntryDto | null;
  flex: LeagueEntryDto | null;
  /** Пик сезона ведём сами по снимкам LP — есть только у своих аккаунтов. */
  peakSolo: PeakRankDto | null;
  peakFlex: PeakRankDto | null;
}

/** Champion-Mastery-V4: очки мастерства за всё время, без винрейта и KDA. */
export interface ChampionMasteryDto {
  championId: number;
  level: number;
  points: number;
  /** unix ms */
  lastPlayTime: number;
}

export interface LpPointDto extends RankDto {
  ts: number;
}

export interface PlayStyleDto {
  /** Число ранкед-игр сезона по ролям. */
  roles: Record<Position, number>;
  classes: { tag: ChampionClass; games: number }[];
}

export interface ChampionSeasonStatDto {
  championId: number;
  games: number;
  wins: number;
  avgKills: number;
  avgDeaths: number;
  avgAssists: number;
  avgCs: number;
  csPerMin: number;
}

/**
 * Полная страница рун. В Match-V5 это perks.styles[].selections + perks.statPerks,
 * в Spectator-V5 — perks.perkIds (9 id: 6 рун и 3 осколка), perkStyle и perkSubStyle.
 */
export interface RunePageDto {
  primaryStyle: number;
  subStyle: number;
  /** Ключевая и по одной руне из рядов 1–3 основной ветки. */
  primary: [number, number, number, number];
  /** Две руны дополнительной ветки из разных рядов. */
  secondary: [number, number];
  /** Осколки: атака, гибкий, защита. */
  shards: [number, number, number];
}

export interface ParticipantBaseDto {
  puuid: string;
  riotIdGameName: string;
  riotIdTagline: string;
  championId: number;
  teamId: TeamId;
  position: Position;
}

export interface ParticipantStatsDto extends ParticipantBaseDto {
  champLevel: number;
  spells: [number, number];
  keystone: number;
  primaryStyle: number;
  subStyle: number;
  runes: RunePageDto;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  gold: number;
  damageDealt: number;
  damageTaken: number;
  /** 6 слотов, 0 — пустой слот. */
  items: [number, number, number, number, number, number];
  trinket: number;
  /**
   * Слот задания роли (`roleBoundItem` в Match-V5, с сезона 2026). У стрелка после задания туда уходят ботинки;
   * у остальных ролей показывать нечего. 0 — пусто.
   */
  roleBoundItem: number;
  win: boolean;
}

export interface MatchSummaryDto {
  matchId: string;
  queueId: QueueId;
  startTs: number;
  durationSec: number;
  /** Статистика владельца профиля в этом матче. */
  me: ParticipantStatsDto;
  killParticipation: number;
  /** ±LP по снимкам до и после игры. null — снимков нет (старая игра, чужой аккаунт, обычная игра). */
  lpDelta: number | null;
  /** 10 пиков: сначала команда 100, затем 200, внутри — по ролям. */
  picks: ParticipantBaseDto[];
}

/** Страница ленты матчей: из локальной базы, недостающее бэкенд докачивает из Match-V5. */
export interface MatchPageDto {
  items: MatchSummaryDto[];
  /** Всего игр в этой очереди за сезон (точно — только если totalKnown). */
  total: number;
  /**
   * false — сезон ещё докачивается, и сколько игр всего, неизвестно: UI пишет «Показано N» без «из total».
   * Добавлено на этапе 2: у чужих профилей и до конца фоновой докачки точного числа нет.
   */
  totalKnown: boolean;
  /** Смещение следующей страницы; null — дальше игр нет. */
  nextOffset: number | null;
}

export interface TeamSummaryDto {
  teamId: TeamId;
  win: boolean;
  kills: number;
  gold: number;
  towers: number;
  dragons: number;
  barons: number;
  heralds: number;
  grubs: number;
  inhibitors: number;
  bans: number[];
}

export interface MatchDetailsDto {
  matchId: string;
  queueId: QueueId;
  startTs: number;
  durationSec: number;
  teams: [TeamSummaryDto, TeamSummaryDto];
  participants: ParticipantStatsDto[];
}

export interface RecentSummaryDto {
  games: number;
  wins: number;
  losses: number;
  avgKills: number;
  avgDeaths: number;
  avgAssists: number;
  killParticipation: number;
  /**
   * Сумма ±LP за последние `lpGames` игр подряд, где LP известен (ранговые после добавления аккаунта).
   * Только при фильтре Соло/Дуо или Флекс; иначе и когда таких игр нет — null.
   */
  lpNet: number | null;
  lpGames: number;
  topChampions: { championId: number; games: number; wins: number; kills: number; deaths: number; assists: number }[];
  roles: Record<Position, number>;
}

export interface LiveParticipantDto {
  /** `bot-N` — бот, `hidden-N` — игрок скрыл себя в спектаторе (нет PUUID, вместо ника — имя чемпиона). */
  puuid: string;
  riotIdGameName: string;
  riotIdTagline: string;
  championId: number;
  teamId: TeamId;
  /**
   * Эвристика бэкенда для обеих команд: Кара → лес, таблица основных ролей чемпионов, спеллы, по одному на роль.
   * Позиции из внешнего источника (этап 4: LCU, `assignedPosition` союзников) закрепляются поверх. null — не определилась.
   */
  position: Position | null;
  spells: [number, number];
  keystone: number;
  primaryStyle: number;
  subStyle: number;
  runes: RunePageDto;
  rank: LeagueEntryDto | null;
  /** Уровень аккаунта. В Spectator-V5 его нет — берётся из Summoner-V4 by-puuid (кэш сутки). null — неизвестен. */
  summonerLevel: number | null;
  /**
   * 'loading' — ранг (league-v4) и уровень ещё догружаются, придёт событие `live-player`; `rank` пока из старого кэша.
   * 'failed' — не загрузились. Поля нет — данные готовы.
   */
  rankStatus?: 'loading' | 'failed';
}

export interface LiveGameDto {
  gameId: string;
  queueId: QueueId;
  startTs: number;
  /** Чей это профиль — относительно него считаются «союзники» и порядок загрузки. */
  subjectPuuid: string;
  participants: LiveParticipantDto[];
  bans: { teamId: TeamId; championId: number }[];
}

export interface RecentGameDto {
  matchId: string;
  championId: number;
  win: boolean;
}

/** Событие `live-form`: бэкенд догрузил последние 10 игр одного игрока (свежие первыми). */
export interface LiveFormEvent {
  gameId: string;
  puuid: string;
  games: RecentGameDto[];
  /** Все матчи уже были в локальной базе — запросов к Match-V5 за ними не было. */
  fromCache: boolean;
  /** Историю игрока загрузить не удалось. */
  failed?: boolean;
}

/** running — грузится; paused — открыта другая игра или ключ не принят; done — всё загружено; cancelled — игра закончилась. */
export type LiveFormsStatus = 'running' | 'paused' | 'done' | 'cancelled';

export interface LiveFormsStateDto {
  gameId: string;
  /** Порядок загрузки, который выбрал бэкенд. */
  order: string[];
  loaded: Record<string, RecentGameDto[]>;
  /** Историю этих игроков загрузить не удалось. */
  failed?: string[];
  status?: LiveFormsStatus;
}

/** Событие `live-player`: догружены ранг и уровень одного игрока лайв-игры. */
export interface LivePlayerEvent {
  gameId: string;
  puuid: string;
  rank: LeagueEntryDto | null;
  summonerLevel: number | null;
  rankStatus: 'failed' | null;
}

/** Событие `rate-limited`: Riot ответил 429, запросы ждут Retry-After. */
export interface RateLimitedEvent {
  retryAfterSecs: number;
  /** application — лимит ключа, method — лимит метода API, service — перегрузка сервиса Riot. */
  scope: 'application' | 'method' | 'service';
}

export type KeyStatus = 'ok' | 'expired';
/** missing — в .env нет ключа; unauthorized — 401; forbidden — 403 (истёк или недействителен). */
export type KeyProblem = 'missing' | 'unauthorized' | 'forbidden';

export interface ApiStatusDto {
  keyStatus: KeyStatus;
  reason?: KeyProblem | null;
}

// ——— Клиент LoL (LCU) ———

/** Фаза gameflow клиента LoL (`/lol-gameflow/v1/gameflow-phase`). None — главное меню. */
export type LcuPhase =
  | 'None'
  | 'Lobby'
  | 'Matchmaking'
  | 'CheckedIntoTournament'
  | 'ReadyCheck'
  | 'ChampSelect'
  | 'GameStart'
  | 'FailedToLaunch'
  | 'InProgress'
  | 'Reconnect'
  | 'WaitingForStats'
  | 'PreEndOfGame'
  | 'EndOfGame'
  | 'TerminatedInError'
  | (string & {});

/** Кто вошёл в клиент LoL. */
export interface LcuAccountDto {
  /** PUUID Riot API; null — игрока не нашли (нет ключа или сети). */
  puuid: string | null;
  gameName: string;
  tagLine: string;
  profileIconId: number;
  summonerLevel: number;
  /** Уже в «Моих аккаунтах». */
  own: boolean;
}

/** Состояние подключения к клиенту LoL (команда `get_lcu_status`, событие `lcu-status`). */
export interface LcuStatusDto {
  connected: boolean;
  phase: LcuPhase | null;
  account: LcuAccountDto | null;
  /** Идущая игра (`EUW1_<id>`), пока фаза InProgress / Reconnect. */
  gameId: string | null;
}

export interface StaticDataDto {
  version: string;
  champions: Record<number, { id: string; name: string; tags: string[] }>;
  items: Record<number, string>;
  spells: Record<number, { id: string; name: string }>;
  runeStyles: Record<number, { name: string; icon: string }>;
  keystones: Record<number, { name: string; icon: string; style: number }>;
  /** Малые руны (ряды 1–3 веток). */
  runes: Record<number, { name: string; icon: string; style: number; row: number }>;
  /** Осколки характеристик; icon — полный URL. */
  shards: Record<number, { name: string; icon: string }>;
}

/** Событие `sync-progress` и часть состояния бэкенда. */
export interface SyncProgressDto {
  puuid: string;
  phase: 'profile' | 'season';
  done: number;
  total: number;
  running: boolean;
}

/** Событие `rate-status`: окна лимита Riot API (свои у каждого хоста) и очередь запросов по приоритетам P0–P3. */
export interface RateStatusDto {
  windows: { host: 'europe' | 'euw1'; windowSecs: number; limit: number; used: number }[];
  queued: [number, number, number, number];
  sent: [number, number, number, number];
  total: number;
  blockedSecs: number;
}

export interface BackendStatusDto {
  rate: RateStatusDto;
  progress: SyncProgressDto[];
  backfillEnabled: boolean;
  backfillLimit: number | null;
  dataDir: string;
}

// ——— Настройки (полноэкранные): Riot API, приложение, «О программе» ———

/** Откуда ключ Riot API: настройки (Диспетчер учётных данных Windows), .env или ниоткуда. */
export type KeySource = 'settings' | 'env' | 'none';

export interface ApiSettingsDto {
  keySource: KeySource;
  /** Последние 4 символа ключа. Сам ключ из бэкенда не приходит. */
  keyHint: string | null;
  keyStatus: KeyStatus;
  keyReason: KeyProblem | null;
  /** Имя записи в Диспетчере учётных данных Windows. */
  credentialTarget: string;
  envPath: string | null;
  envKeyUsable: boolean;
  ratePerSecond: number;
  ratePer2min: number;
  ratesFromSettings: boolean;
  defaultRatePerSecond: number;
  defaultRatePer2min: number;
  maxRatePerSecond: number;
  maxRatePer2min: number;
}

/** Итог «Проверить и сохранить»: ключ проверяется одним запросом, не принят — ничего не меняется. */
export interface KeySaveDto {
  status: 'ok' | 'invalid' | 'unauthorized' | 'forbidden' | 'rate_limited' | 'network';
  /** Сколько своих аккаунтов перепривязано (ключ другого проекта Riot). */
  rebound: number;
  retryAfterSecs: number | null;
  message: string | null;
  settings: ApiSettingsDto;
}

export interface AppSettingsDto {
  closeToTray: boolean;
  autostart: boolean;
  startHidden: boolean;
  /** Про крестик уже спрашивали (при первом закрытии окна). */
  closeAsked: boolean;
  /** Про автозапуск с Windows уже спрашивали. */
  autostartAsked: boolean;
  autostartError?: string | null;
}

export interface AppInfoDto {
  version: string;
  tauriVersion: string;
  dataDir: string;
}
