import { keepPreviousData, QueryClient, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import * as api from '../lib/api';
import type { AccountDto, ChampionQueueGroup, LcuStatusDto, LiveFormsStateDto, LiveGameDto, LivePlayerEvent, QueueFilter, RankedQueue } from '../lib/types';
import { useUi } from './store';
import { customOrderFor, usePostGame } from '../features/live/liveState';

export const queryClient = new QueryClient({
  defaultOptions: {
    // Данные живут в локальной базе: повторно не запрашиваем, обновляем по событию или кнопке.
    queries: { staleTime: Infinity, refetchOnWindowFocus: false, retry: false },
  },
});

export const useAccounts = () => useQuery({ queryKey: ['accounts'], queryFn: api.listAccounts });

export const useProfile = (puuid: string | null) =>
  useQuery({ queryKey: ['profile', puuid], queryFn: () => api.getProfile(puuid!), enabled: !!puuid });

export const useLpHistory = (puuid: string, queue: RankedQueue) =>
  useQuery({ queryKey: ['lp', puuid, queue], queryFn: () => api.getLpHistory(puuid, queue) });

export const usePlayStyle = (puuid: string) =>
  useQuery({ queryKey: ['playstyle', puuid], queryFn: () => api.getPlayStyle(puuid) });

export const useChampionMastery = (puuid: string) =>
  useQuery({ queryKey: ['mastery', puuid], queryFn: () => api.getChampionMastery(puuid), staleTime: 30 * 60_000 });

export const useSeasonChampions = (puuid: string, group: ChampionQueueGroup) =>
  useQuery({ queryKey: ['season', puuid, group], queryFn: () => api.getSeasonChampions(puuid, group), placeholderData: (prev) => prev });

export const useRecentSummary = (puuid: string, filter: QueueFilter) =>
  useQuery({ queryKey: ['recent', puuid, filter], queryFn: () => api.getRecentSummary(puuid, filter), placeholderData: (prev) => prev });

export const MATCH_PAGE = 20;

/** Лента матчей страницами по 20: «Загрузить ещё» добавляет следующую. */
export const useMatches = (puuid: string, filter: QueueFilter) =>
  useInfiniteQuery({
    queryKey: ['matches', puuid, filter],
    queryFn: ({ pageParam }) => api.getMatches(puuid, filter, pageParam, MATCH_PAGE),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextOffset ?? undefined,
    placeholderData: keepPreviousData,
  });

export const useMatchDetails = (matchId: string) =>
  useQuery({ queryKey: ['match', matchId], queryFn: () => api.getMatchDetails(matchId) });

export const useRanks = (key: string, puuids: string[] | undefined) =>
  useQuery({ queryKey: ['ranks', key], queryFn: () => api.getRanks(puuids!), enabled: !!puuids });

/**
 * Текущая игра игрока (Spectator-V5, кэш бэкенда 60 с). `enabled: false` — не спрашивать Riot, только показать то,
 * что уже есть в кэше запросов: чужой профиль проверяется по кнопке (вкладка «Текущая игра»), а не при открытии.
 */
export const useLiveGame = (puuid: string | null, enabled = true) =>
  useQuery({ queryKey: ['live', puuid], queryFn: () => api.getLiveGame(puuid!), enabled: !!puuid && enabled });

/** Кнопка «Проверить»: спросить Riot сейчас, мимо 60-секундного кэша бэкенда, и положить ответ в запрос `['live', puuid]`. */
export function useLiveCheck(puuid: string) {
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    try {
      queryClient.setQueryData(['live', puuid], await api.getLiveGame(puuid, true));
    } catch {
      // Ошибку ключа или лимита покажет баннер; прежний ответ остаётся на экране.
    } finally {
      setChecking(false);
    }
  };
  return { check, checking };
}

/**
 * Полоски «последние 10 игр» в лайв-игре: снимок состояния + догрузка по событиям `live-form`.
 * Перезапрашивается только при смене игры или субъекта: ранги, пришедшие событием, меняют объект игры, но не загрузку.
 */
export function useLiveForms(game: LiveGameDto | null | undefined, epoch: number): LiveFormsStateDto | null {
  const [state, setState] = useState<LiveFormsStateDto | null>(null);
  const gameRef = useRef(game);
  gameRef.current = game;
  const gameId = game?.gameId ?? null;
  const subject = game?.subjectPuuid ?? null;
  useEffect(() => {
    const g = gameRef.current;
    if (!g || !gameId) {
      setState(null);
      return;
    }
    let alive = true;
    setState(null);
    const offForm = api.onLiveForm((e) => {
      if (e.gameId !== gameId) return;
      setState((s) => {
        if (!s) return s;
        if (e.failed) return { ...s, failed: [...(s.failed ?? []).filter((p) => p !== e.puuid), e.puuid] };
        return { ...s, loaded: { ...s.loaded, [e.puuid]: e.games } };
      });
    });
    const offStatus = api.onLiveFormsStatus((e) => {
      if (e.gameId === gameId) setState((s) => (s ? { ...s, status: e.status } : s));
    });
    api.getLiveForms(g, customOrderFor(g)).then(
      (s) => {
        if (alive) setState((prev) => (prev ? { ...s, loaded: { ...s.loaded, ...prev.loaded } } : s));
      },
      () => {},
    );
    return () => {
      alive = false;
      offForm();
      offStatus();
    };
  }, [gameId, subject, epoch]);
  return state;
}

/** Ранг и уровень игрока догружены: поправить его во всех открытых лайв-играх (свой профиль и чужие). */
function patchLivePlayer(e: LivePlayerEvent) {
  queryClient.setQueriesData<LiveGameDto | null>({ queryKey: ['live'] }, (g) => {
    if (!g || g.gameId !== e.gameId) return g;
    return {
      ...g,
      participants: g.participants.map((p) =>
        p.puuid === e.puuid ? { ...p, rank: e.rank, summonerLevel: e.summonerLevel ?? p.summonerLevel, rankStatus: e.rankStatus ?? undefined } : p,
      ),
    };
  });
}

/** Ключи запросов, которые зависят от данных игрока в базе. */
const PLAYER_KEYS = ['profile', 'matches', 'recent', 'season', 'playstyle', 'lp'];

/**
 * События бэкенда (в браузере-макете приходят только `live-player`):
 * - `profile-updated` — перечитать запросы игрока (синк, докачка сезона, конец игры);
 * - `live-status` — свежий ответ spectator: перечитать «Текущую игру» (из кэша бэкенда, без запроса к Riot);
 * - `live-player` — ранг и уровень игрока лайв-игры догружены: поправить строку без перезапроса;
 * - `game-started` — игра выбранного своего аккаунта началась (клиент LoL — сразу на InProgress): открыть его
 *   вкладку «Текущая игра»;
 * - `game-ended` → `match-ready` — игра закончилась, вкладка ждёт результат; когда матч появился в Match-V5,
 *   переходим на «Статистику» и подсвечиваем его (см. [`onMatchReady`] ниже). Клиент LoL отключился посреди игры —
 *   не переходим, а пишем, что игра, возможно, продолжается;
 * - `account-rebound` — PUUID игрока сменился после смены ключа: заменить его в UI и перечитать всё;
 * - `api-status` ok после отказа ключа — перечитать лайв-игры: загрузка полосок, вставшая на паузу, продолжится;
 * - `lcu-status` — клиент LoL: свой аккаунт из клиента выбирается сам (один раз на вход в клиент), чужой —
 *   предлагается добавить (баннер).
 */
/**
 * После игры матч появился в Match-V5 и профиль уже обновлён (бэкенд прислал `match-ready` только после этого):
 * - вкладка «Текущая игра» этого аккаунта открыта и новой игры не идёт → переходим на «Статистику»;
 * - в любом случае новая игра подсвечивается первой в ленте.
 * Конец игры по клиенту LoL сам по себе не переключает: игрок мог выйти из клиента, чтобы перезайти, или у него
 * моргнула сеть. Переход — только когда Riot подтвердил матч.
 */
/** Очередь → фильтр ленты. */
const QUEUE_FILTER: Record<number, QueueFilter> = { 420: 'solo', 440: 'flex', 400: 'normal', 480: 'normal', 490: 'normal' };

function onMatchReady({ puuid, matchId, queueId }: api.MatchReadyEvent) {
  const ui = useUi.getState();
  const post = usePostGame.getState();
  usePostGame.setState({ waiting: post.waiting?.puuid === puuid ? null : post.waiting, lost: post.lost?.puuid === puuid ? null : post.lost, highlight: matchId });
  for (const k of PLAYER_KEYS) queryClient.invalidateQueries({ queryKey: [k, puuid] });
  const live = queryClient.getQueryData<LiveGameDto | null>(['live', puuid]);
  const newGameRunning = !!live && live.gameId !== matchId;
  if (ui.selectedPuuid === puuid && !ui.viewingForeign && ui.tab === 'live' && !newGameRunning) {
    ui.setTab('stats');
    // Фильтр ленты, в который новая игра не попадёт (например, «Соло/Дуо» после флекса), — переключаем на её очередь.
    const fits = ui.queueFilter === 'all' || QUEUE_FILTER[queueId] === ui.queueFilter;
    if (!fits) ui.setQueueFilter(QUEUE_FILTER[queueId] ?? 'all');
    document.getElementById('main-scroll')?.scrollTo({ top: 0 });
  }
}

export function useBackendEvents() {
  useEffect(() => {
    // Последний аккаунт, выбранный по клиенту: ручной выбор пользователя после этого не перебиваем.
    let autoSelected: string | null = null;
    const applyLcu = (s: LcuStatusDto) => {
      const ui = useUi.getState();
      const prev = ui.lcu;
      ui.setLcu(s);
      // Клиент пропал, когда шла игра (вылет, перезапуск, сеть): игра, возможно, продолжается.
      if (prev?.connected && prev.gameId && prev.account?.puuid && !s.connected) {
        usePostGame.setState({ lost: { puuid: prev.account.puuid, gameId: prev.gameId } });
        queryClient.invalidateQueries({ queryKey: ['live', prev.account.puuid] });
      } else if (s.connected) {
        usePostGame.setState({ lost: null });
      }
      const a = s.connected ? s.account : null;
      if (!a?.own || !a.puuid) {
        if (!s.connected) autoSelected = null;
        return;
      }
      if (a.puuid === autoSelected) return;
      autoSelected = a.puuid;
      if (ui.selectedPuuid === a.puuid) return;
      // Открыт чужой профиль — не уводим с него, только меняем свой аккаунт под ним.
      if (ui.viewingForeign) useUi.setState({ selectedPuuid: a.puuid });
      else ui.selectOwn(a.puuid);
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
    };
    api.getLcuStatus().then(applyLcu, () => {});
    let keyStatus = useUi.getState().keyStatus;
    const offs = [
      api.onLcuStatus(applyLcu),
      api.onLivePlayer(patchLivePlayer),
      api.onApiStatus(({ keyStatus: next }) => {
        if (keyStatus === 'expired' && next === 'ok') {
          queryClient.invalidateQueries({ queryKey: ['live'] });
          // Загрузка полосок встала на паузу из-за ключа — открытая игра запросит её снова и она продолжится.
          useUi.getState().bumpLiveEpoch();
        }
        keyStatus = next;
      }),
      api.onProfileUpdated(({ puuid }) => {
        for (const k of PLAYER_KEYS) queryClient.invalidateQueries({ queryKey: [k, puuid] });
        queryClient.invalidateQueries({ queryKey: ['accounts'] });
      }),
      api.onLiveStatus(({ puuid }) => queryClient.invalidateQueries({ queryKey: ['live', puuid] })),
      api.onAccountRebound(({ from, to }) => {
        useUi.getState().rebindPuuid(from, to);
        queryClient.invalidateQueries();
      }),
      api.onGameEnded(({ puuid, gameId }) => {
        usePostGame.setState({ waiting: { puuid, gameId }, lost: null });
        queryClient.invalidateQueries({ queryKey: ['live', puuid] });
      }),
      api.onMatchReady(onMatchReady),
      api.onGameStarted(({ puuid }) => {
        usePostGame.setState({ waiting: null, lost: null });
        // Игра своего аккаунта началась (клиент LoL или опрос spectator) — показать её, даже если открыт чужой профиль
        // или выбран другой свой аккаунт: играют именно на этом.
        const ui = useUi.getState();
        const own = queryClient.getQueryData<AccountDto[]>(['accounts'])?.some((a) => a.puuid === puuid);
        if (ui.selectedPuuid !== puuid && !own) return;
        queryClient.invalidateQueries({ queryKey: ['live', puuid] });
        if (ui.selectedPuuid !== puuid) ui.selectOwn(puuid);
        else if (ui.viewingForeign) ui.closeForeign();
        ui.setTab('live');
        document.getElementById('main-scroll')?.scrollTo({ top: 0 });
      }),
    ];
    return () => offs.forEach((off) => off());
  }, []);
}
