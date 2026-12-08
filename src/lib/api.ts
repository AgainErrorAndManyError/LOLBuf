// Слой доступа к данным. Внутри Tauri каждая функция — `invoke('<команда>', {...})` (src-tauri/src/commands.rs),
// подписки — `listen('<событие>', ...)`. В обычном браузере (превью макета) — моки из src/mocks.
// Сигнатуры и DTO одинаковые, поэтому компоненты не знают, откуда данные.
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import * as db from '../mocks/db';
import type { Slot } from '../features/live/liveState';
import * as mockSettings from '../mocks/settings';
import {
  liveFormsState,
  liveGameView,
  onLiveForm as mockOnLiveForm,
  onLiveFormsStatus as mockOnLiveFormsStatus,
  onLivePlayer as mockOnLivePlayer,
  restartLiveForms,
} from '../mocks/live';
import { CHAMPIONS, DDRAGON_VERSION, ITEMS, KEYSTONES, RUNE_STYLES, RUNES, SHARDS, SPELLS } from '../mocks/static';
import type {
  AccountDto,
  ApiSettingsDto,
  ApiStatusDto,
  AppInfoDto,
  AppSettingsDto,
  KeySaveDto,
  BackendStatusDto,
  ChampionQueueGroup,
  ChampionSeasonStatDto,
  LiveFormEvent,
  LiveFormsStateDto,
  LiveFormsStatus,
  LiveGameDto,
  LivePlayerEvent,
  LpPointDto,
  MatchDetailsDto,
  MatchPageDto,
  PlayStyleDto,
  ChampionMasteryDto,
  LcuStatusDto,
  ProfileDto,
  QueueFilter,
  RankDto,
  RankedQueue,
  RateLimitedEvent,
  RateStatusDto,
  RecentSummaryDto,
  StaticDataDto,
  SyncProgressDto,
} from './types';

/** Ошибка команды бэкенда. code совпадает с тем, что отдаёт Rust (src-tauri/src/error.rs). */
export class ApiError extends Error {
  code: 'KEY_EXPIRED' | 'NOT_FOUND' | 'RATE_LIMITED' | 'NETWORK' | 'INTERNAL';
  constructor(code: ApiError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

/** Приложение запущено в Tauri (иначе — превью в браузере на моках). */
export const IN_TAURI = isTauri();

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    if (e && typeof e === 'object' && 'code' in e) {
      const err = e as { code: ApiError['code']; message?: string };
      throw new ApiError(err.code, err.message ?? err.code);
    }
    throw new ApiError('INTERNAL', String(e));
  }
}

/** Подписка на событие бэкенда; в браузере — пустая. Возвращает функцию отписки. */
function subscribe<T>(event: string, cb: (payload: T) => void): () => void {
  if (!IN_TAURI) return () => {};
  let off: (() => void) | null = null;
  let dead = false;
  listen<T>(event, (e) => cb(e.payload)).then((u) => {
    if (dead) u();
    else off = u;
  });
  return () => {
    dead = true;
    off?.();
  };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Локальный кэш (SQLite) отвечает быстро, сетевые запросы — медленнее. */
const local = () => wait(60 + Math.random() * 90);
const network = () => wait(500 + Math.random() * 500);

function seedOrThrow(puuid: string) {
  const seed = db.seedOf(puuid);
  if (!seed) throw new ApiError('NOT_FOUND', 'Игрок не найден');
  return seed;
}

function guardKey() {
  if (db.flags.keyExpired) throw new ApiError('KEY_EXPIRED', 'Ключ Riot API истёк');
}

// ——— Справочник Data Dragon ———

export async function getStaticData(): Promise<StaticDataDto> {
  if (IN_TAURI) return call('get_static_data');
  const map = <T, R>(o: Record<number, T>, f: (v: T) => R) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)])) as Record<number, R>;
  return {
    version: DDRAGON_VERSION,
    champions: map(CHAMPIONS, ([id, name, tags]) => ({ id, name, tags })),
    items: ITEMS,
    spells: map(SPELLS, ([id, name]) => ({ id, name })),
    runeStyles: map(RUNE_STYLES, ([name, icon]) => ({ name, icon })),
    keystones: map(KEYSTONES, ([name, icon, style]) => ({ name, icon, style })),
    runes: map(RUNES, ([name, icon, style, row]) => ({ name, icon, style, row })),
    shards: map(SHARDS, ([name, icon]) => ({ name, icon })),
  };
}

// ——— Аккаунты ———

export async function listAccounts(): Promise<AccountDto[]> {
  if (IN_TAURI) return call('list_accounts');
  await local();
  return db.ownAccounts();
}

/** Поиск по Riot ID: account-v1 → summoner-v4. */
export async function lookupRiotId(gameName: string, tagLine: string): Promise<AccountDto | null> {
  if (IN_TAURI) return call('lookup_riot_id', { gameName: gameName.trim(), tagLine: tagLine.trim() });
  await network();
  guardKey();
  return db.lookup(gameName.trim(), tagLine.trim());
}

export async function addAccount(puuid: string): Promise<AccountDto> {
  if (IN_TAURI) return call('add_account', { puuid });
  await local();
  const a = db.addOwn(puuid);
  if (mockLcu.account?.puuid === puuid) setMockLcu({ ...mockLcu, account: { ...mockLcu.account, own: true } });
  return a;
}

/** Убрать из «Моих аккаунтов». Скачанные матчи остаются в базе, профиль открывается как чужой. */
export async function removeAccount(puuid: string): Promise<void> {
  if (IN_TAURI) return call('remove_account', { puuid });
  await local();
  db.removeOwn(puuid);
  if (mockLcu.account?.puuid === puuid) setMockLcu({ ...mockLcu, account: { ...mockLcu.account, own: false } });
}

export async function getAccount(puuid: string): Promise<AccountDto> {
  if (IN_TAURI) return call('get_account', { puuid });
  await local();
  return db.accountOf(seedOrThrow(puuid));
}

// ——— Профиль ———

export async function getProfile(puuid: string): Promise<ProfileDto> {
  if (IN_TAURI) return call('get_profile', { puuid });
  await local();
  return db.profileOf(seedOrThrow(puuid));
}

/** Кнопка «Обновить»: докачать новые матчи и ранги. */
export async function refreshProfile(puuid: string): Promise<AccountDto> {
  if (IN_TAURI) return call('refresh_profile', { puuid });
  await wait(1100 + Math.random() * 600);
  guardKey();
  db.touch(puuid);
  return db.accountOf(seedOrThrow(puuid));
}

export async function getLpHistory(puuid: string, queue: RankedQueue): Promise<LpPointDto[]> {
  if (IN_TAURI) return call('get_lp_history', { puuid, queue });
  await local();
  return db.lpPoints(seedOrThrow(puuid), queue);
}

export async function getPlayStyle(puuid: string): Promise<PlayStyleDto> {
  if (IN_TAURI) return call('get_play_style', { puuid });
  await local();
  return db.playStyle(seedOrThrow(puuid));
}

/** Мастерство чемпионов — для чужих профилей: один запрос к Riot, в базу не пишется. */
export async function getChampionMastery(puuid: string): Promise<ChampionMasteryDto[]> {
  if (IN_TAURI) return call('get_champion_mastery', { puuid });
  await network();
  guardKey();
  return db.championMastery(seedOrThrow(puuid));
}

export async function getSeasonChampions(puuid: string, group: ChampionQueueGroup): Promise<ChampionSeasonStatDto[]> {
  if (IN_TAURI) return call('get_season_champions', { puuid, group });
  await local();
  return db.seasonChampions(seedOrThrow(puuid), group);
}

// ——— Матчи ———

export async function getRecentSummary(puuid: string, filter: QueueFilter): Promise<RecentSummaryDto> {
  if (IN_TAURI) return call('get_recent_summary', { puuid, filter });
  await local();
  return db.recentSummary(seedOrThrow(puuid), filter);
}

/** Лента по 20 игр. Первая страница — из локальной базы, следующие могут потребовать запросов к Riot. */
export async function getMatches(puuid: string, filter: QueueFilter, offset = 0, count = 20): Promise<MatchPageDto> {
  if (IN_TAURI) return call('get_matches', { puuid, filter, offset, count });
  await (offset ? wait(400 + Math.random() * 400) : local());
  const all = db.matchesOf(seedOrThrow(puuid), filter);
  const end = Math.min(all.length, offset + count);
  return { items: all.slice(offset, end), total: all.length, totalKnown: true, nextOffset: end < all.length ? end : null };
}

export async function getMatchDetails(matchId: string): Promise<MatchDetailsDto> {
  if (IN_TAURI) return call('get_match_details', { matchId });
  // Полный матч (10 игроков) в локальной базе есть не всегда — часто тянется из Riot API.
  await wait(350 + Math.random() * 350);
  const m = db.findMatch(matchId);
  if (!m) throw new ApiError('NOT_FOUND', 'Матч не найден');
  return m;
}

/** Ранги игроков раскрытого матча: rank_cache (TTL 1 ч), недостающие — league-v4. */
export async function getRanks(puuids: string[]): Promise<Record<string, RankDto | null>> {
  if (IN_TAURI) return call('get_ranks', { puuids });
  await wait(250 + Math.random() * 350);
  return Object.fromEntries(puuids.map((p) => [p, db.rankOf(p)]));
}

// ——— Текущая игра ———

/** `force` — проверка по кнопке: бэкенд спрашивает Riot, даже если ответ моложе 60 с (но не чаще раза в 5 с). */
export async function getLiveGame(puuid: string, force = false): Promise<LiveGameDto | null> {
  if (IN_TAURI) return call('get_live_game', { puuid, force });
  // Spectator-V5 — запрос в сеть.
  await wait(300 + Math.random() * 300);
  const seed = seedOrThrow(puuid);
  return db.isLive(seed) ? liveGameView(seed) : null;
}

/** `loadOrder` — свой порядок загрузки для роли субъекта из настроек (ячейки `ally:UTILITY`…); нет — по умолчанию. */
export async function getLiveForms(game: LiveGameDto, loadOrder?: string[]): Promise<LiveFormsStateDto> {
  if (IN_TAURI) return call('get_live_forms', { game: { ...game, loadOrder: loadOrder ?? null } });
  await local();
  return liveFormsState(game, db.recentGames(seedOrThrow(game.subjectPuuid)), loadOrder as Slot[] | undefined);
}

const MOCK_SEARCH_KEY = 'lolbuff.mock.liveSearch';

/** Автопоиск текущей игры через Spectator API: интервал в секундах, 0 — выключен (только клиент LoL и кнопка). */
export async function getLiveSearch(): Promise<number> {
  if (IN_TAURI) return call('get_live_search');
  return Number(localStorage.getItem(MOCK_SEARCH_KEY) ?? 120);
}

export async function setLiveSearch(intervalSecs: number): Promise<number> {
  if (IN_TAURI) return call('set_live_search', { intervalSecs });
  await local();
  const v = intervalSecs === 0 ? 0 : Math.max(60, intervalSecs);
  localStorage.setItem(MOCK_SEARCH_KEY, String(v));
  return v;
}

/** Событие `live-form`. Возвращает функцию отписки. */
export function onLiveForm(cb: (e: LiveFormEvent) => void): () => void {
  if (IN_TAURI) return subscribe('live-form', cb);
  return mockOnLiveForm(cb);
}

/** Событие `live-player`: ранг и уровень игрока догружены. */
export function onLivePlayer(cb: (e: LivePlayerEvent) => void): () => void {
  if (IN_TAURI) return subscribe('live-player', cb);
  return mockOnLivePlayer(cb);
}

/** Событие `live-forms-status`: загрузка полосок закончилась, встала на паузу или отменена (игра закончилась). */
export function onLiveFormsStatus(cb: (e: { gameId: string; status: LiveFormsStatus }) => void): () => void {
  if (IN_TAURI) return subscribe('live-forms-status', cb);
  return mockOnLiveFormsStatus(cb);
}

// ——— Ключ API ———

const statusListeners = new Set<(s: ApiStatusDto) => void>();
const rateListeners = new Set<(e: RateLimitedEvent) => void>();

/** Событие `rate-limited`: Riot ответил 429, запросы ждут Retry-After. */
export function onRateLimited(cb: (e: RateLimitedEvent) => void): () => void {
  if (IN_TAURI) return subscribe('rate-limited', cb);
  rateListeners.add(cb);
  return () => rateListeners.delete(cb);
}

export async function getApiStatus(): Promise<ApiStatusDto> {
  if (IN_TAURI) return call('get_api_status');
  return mockStatus();
}

const mockStatus = (): ApiStatusDto => ({ keyStatus: db.flags.keyExpired ? 'expired' : 'ok', reason: db.flags.keyExpired ? 'forbidden' : null });

/** Событие `api-status`: бэкенд получил 401/403 или ключ снова рабочий. */
export function onApiStatus(cb: (s: ApiStatusDto) => void): () => void {
  if (IN_TAURI) return subscribe('api-status', cb);
  statusListeners.add(cb);
  return () => statusListeners.delete(cb);
}

function emitStatus() {
  const s = mockStatus();
  for (const cb of statusListeners) cb(s);
}

/** «Перечитать»: бэкенд заново читает .env рядом с exe и проверяет ключ. */
export async function reloadEnv(): Promise<ApiStatusDto> {
  if (IN_TAURI) return call('reload_env');
  await wait(700);
  db.flags.keyExpired = false;
  emitStatus();
  return { keyStatus: 'ok' };
}

// ——— Клиент LoL (LCU) ———

const lcuListeners = new Set<(s: LcuStatusDto) => void>();
let mockLcu: LcuStatusDto = { connected: false, phase: null, account: null, gameId: null };

function setMockLcu(s: LcuStatusDto) {
  mockLcu = s;
  for (const cb of lcuListeners) cb(s);
}

/** Подключён ли клиент LoL, фаза игры и кто в него вошёл. В браузере — переключатели макета. */
export async function getLcuStatus(): Promise<LcuStatusDto> {
  if (IN_TAURI) return call('get_lcu_status');
  return mockLcu;
}

/** Событие `lcu-status`: клиент подключился или пропал, сменилась фаза или аккаунт. */
export function onLcuStatus(cb: (s: LcuStatusDto) => void): () => void {
  if (IN_TAURI) return subscribe('lcu-status', cb);
  lcuListeners.add(cb);
  return () => lcuListeners.delete(cb);
}

// ——— Только в Tauri: выбор аккаунта, события синхронизации ———

/** Выбранный свой аккаунт — бэкенд запоминает его (settings) и, пока клиента LoL нет, опрашивает по нему spectator. */
export async function selectAccount(puuid: string): Promise<void> {
  if (IN_TAURI) await call('select_account', { puuid });
}

/** Лимиты, очередь запросов и прогресс докачки (настройки → «Состояние»). null — превью в браузере. */
export async function getBackendStatus(): Promise<BackendStatusDto | null> {
  return IN_TAURI ? call('get_backend_status') : null;
}

/** Событие `profile-updated`: данные игрока в базе изменились (синк, докачка сезона, конец игры). */
export function onProfileUpdated(cb: (e: { puuid: string }) => void): () => void {
  return subscribe('profile-updated', cb);
}

/** Событие `sync-progress`. */
export function onSyncProgress(cb: (e: SyncProgressDto) => void): () => void {
  return subscribe('sync-progress', cb);
}

/** Событие `rate-status`: занятость окон лимита и очередь запросов. В браузере — имитация раз в секунду. */
export function onRateStatus(cb: (e: RateStatusDto) => void): () => void {
  if (IN_TAURI) return subscribe('rate-status', cb);
  return mockSettings.onRateStatus(cb);
}

/** Игра своего аккаунта началась: клиент LoL (фаза InProgress) или, без клиента, опрос spectator. */
export function onGameStarted(cb: (e: { puuid: string; gameId: string }) => void): () => void {
  return subscribe('game-started', cb);
}

/** Игра своего аккаунта закончилась (клиент LoL — экран итогов; без клиента — игра пропала из spectator). */
export function onGameEnded(cb: (e: { puuid: string; gameId: string }) => void): () => void {
  if (IN_TAURI) return subscribe('game-ended', cb);
  gameEndedListeners.add(cb);
  return () => gameEndedListeners.delete(cb);
}

/** После игры матч появился в Match-V5 и профиль обновлён. */
export function onMatchReady(cb: (e: MatchReadyEvent) => void): () => void {
  if (IN_TAURI) return subscribe('match-ready', cb);
  matchReadyListeners.add(cb);
  return () => matchReadyListeners.delete(cb);
}

const gameEndedListeners = new Set<(e: { puuid: string; gameId: string }) => void>();
const matchReadyListeners = new Set<(e: MatchReadyEvent) => void>();

export interface MatchReadyEvent {
  puuid: string;
  matchId: string;
  queueId: number;
}

/** Свежий ответ spectator по игроку. */
export function onLiveStatus(cb: (e: { puuid: string; inGame: boolean }) => void): () => void {
  return subscribe('live-status', cb);
}

/**
 * Ключ Riot сменили на ключ другого проекта: PUUID игрока теперь другой (Riot шифрует их по проектам).
 * Бэкенд уже перенёс данные; UI заменяет старый PUUID на новый в выборе и открытых профилях.
 */
export function onAccountRebound(cb: (e: { from: string; to: string }) => void): () => void {
  return subscribe('account-rebound', cb);
}

// ——— Только для макета ———

export const mock = {
  requestClose() {
    for (const cb of closeListeners) cb();
  },
  setKeyExpired(v: boolean) {
    db.flags.keyExpired = v;
    emitStatus();
  },
  setLive(puuid: string, on: boolean) {
    db.setLive(puuid, on);
  },
  restartLiveForms(game: LiveGameDto) {
    restartLiveForms(game, db.recentGames(seedOrThrow(game.subjectPuuid)));
  },
  /**
   * Клиент LoL: не найден / подключён со своим аккаунтом / подключён с аккаунтом, которого нет в «Моих».
   * `phase` — фаза gameflow (по умолчанию главное меню).
   */
  setLcu(mode: 'off' | 'own' | 'new', phase: string = 'None') {
    if (mode === 'off') return setMockLcu({ connected: false, phase: null, account: null, gameId: null });
    const a = mode === 'own' ? db.ownAccounts()[0] : db.lookup('Kalinka', 'EUW');
    if (!a) return;
    const account = { puuid: a.puuid, gameName: a.gameName, tagLine: a.tagLine, profileIconId: a.profileIconId, summonerLevel: a.summonerLevel, own: db.isOwn(a.puuid) };
    setMockLcu({ connected: true, phase, account, gameId: phase === 'InProgress' ? 'EUW1_7412345678' : null });
  },
  /**
   * Конец игры: «game-ended», затем через `delayMs` — «match-ready» с самой свежей игрой в базе
   * (в макете новая игра не создаётся — подсвечивается последняя).
   */
  endGame(puuid: string, delayMs = 2500) {
    db.setLive(puuid, false);
    for (const cb of gameEndedListeners) cb({ puuid, gameId: 'EUW1_7412345678' });
    setTimeout(async () => {
      const page = await getMatches(puuid, 'all', 0, 1);
      const m = page.items[0];
      if (m) for (const cb of matchReadyListeners) cb({ puuid, matchId: m.matchId, queueId: m.queueId });
    }, delayMs);
  },
  /** Как будто Riot ответил 429 с Retry-After. */
  rateLimited(retryAfterSecs: number) {
    mockSettings.block(retryAfterSecs);
    for (const cb of rateListeners) cb({ retryAfterSecs, scope: 'application' });
  },
};

// ——— Настройки: ключ Riot API, лимиты, окно и автозапуск ———

/** Раздел «Riot API»: откуда ключ, его статус и лимиты. Сам ключ бэкенд не отдаёт — только последние 4 символа. */
export async function getApiSettings(): Promise<ApiSettingsDto> {
  if (IN_TAURI) return call('get_api_settings');
  return { ...mockSettings.apiSettings, keyStatus: db.flags.keyExpired ? 'expired' : 'ok', keyReason: db.flags.keyExpired ? 'forbidden' : null };
}

/** Проверить ключ одним запросом к Riot и, если он принят, сохранить в Диспетчере учётных данных Windows. */
export async function saveApiKey(key: string): Promise<KeySaveDto> {
  if (IN_TAURI) return call('save_api_key', { key });
  await network();
  const status = mockSettings.checkKey(key);
  if (status === 'ok') {
    Object.assign(mockSettings.apiSettings, { keySource: 'settings', keyHint: key.trim().slice(-4) });
    db.flags.keyExpired = false;
    emitStatus();
  }
  return { status, rebound: 0, retryAfterSecs: null, message: null, settings: await getApiSettings() };
}

/** Удалить ключ из настроек: дальше работает ключ из .env (если он есть). */
export async function forgetApiKey(): Promise<ApiSettingsDto> {
  if (IN_TAURI) return call('forget_api_key');
  await local();
  const env = mockSettings.apiSettings.envKeyUsable;
  Object.assign(mockSettings.apiSettings, { keySource: env ? 'env' : 'none', keyHint: env ? '7f3a' : null });
  return getApiSettings();
}

/** Лимиты запросов; null — вернуть значение из .env (или 20 / 100). */
export async function setRateLimits(perSecond: number | null, per2min: number | null): Promise<ApiSettingsDto> {
  if (IN_TAURI) return call('set_rate_limits', { perSecond, per2min });
  await local();
  const s = mockSettings.apiSettings;
  Object.assign(s, {
    ratePerSecond: perSecond ?? s.defaultRatePerSecond,
    ratePer2min: per2min ?? s.defaultRatePer2min,
    ratesFromSettings: perSecond != null || per2min != null,
  });
  return getApiSettings();
}

/** Раздел «Приложение»: крестик, автозапуск с Windows, «сразу в трей». */
export async function getAppSettings(): Promise<AppSettingsDto> {
  if (IN_TAURI) return call('get_app_settings');
  return { ...mockSettings.appSettings };
}

export async function setAppSettings(settings: AppSettingsDto): Promise<AppSettingsDto> {
  if (IN_TAURI) return call('set_app_settings', { settings });
  await local();
  Object.assign(mockSettings.appSettings, settings);
  return { ...mockSettings.appSettings };
}

const closeListeners = new Set<() => void>();

/** Крестик окна нажат впервые: бэкенд не закрылся и ждёт ответа (`closeMain`). В макете — кнопка в «Макете». */
export function onCloseRequested(cb: () => void): () => void {
  if (IN_TAURI) return subscribe('close-requested', cb);
  closeListeners.add(cb);
  return () => closeListeners.delete(cb);
}

/** Ответ на вопрос о крестике: закрыть или спрятать окно по сохранённому выбору; proceed: false — не закрывать. */
export async function closeMain(proceed: boolean): Promise<void> {
  if (IN_TAURI) await call('close_main', { proceed });
}

/** Открыть папку данных в Проводнике. */
export async function openDataDir(): Promise<void> {
  if (IN_TAURI) await call('open_data_dir');
}

/** Версия и папка данных — для «О программе». */
export async function getAppInfo(): Promise<AppInfoDto> {
  if (IN_TAURI) return call('get_app_info');
  return { version: '0.1.0', tauriVersion: '2.13.0', dataDir: 'C:\\Users\\Player\\AppData\\Roaming\\LolBuff' };
}

/** Состояние лимитов прямо сейчас (дальше — событие `rate-status`). */
export async function getRateStatus(): Promise<RateStatusDto> {
  if (IN_TAURI) return (await call<BackendStatusDto>('get_backend_status')).rate;
  return mockSettings.rateStatus();
}
