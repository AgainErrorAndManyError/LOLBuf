import { keepPreviousData, QueryClient, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import * as api from '../lib/api';
import type { ChampionQueueGroup, LiveFormsStateDto, LiveGameDto, QueueFilter, RankedQueue } from '../lib/types';
import { useUi } from './store';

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

export const useLiveGame = (puuid: string | null) =>
  useQuery({ queryKey: ['live', puuid], queryFn: () => api.getLiveGame(puuid!), enabled: !!puuid });

/** Состояние «последних 20 игр» в лайв-игре: снимок + догрузка по событиям. */
export function useLiveForms(game: LiveGameDto | null | undefined, epoch: number): LiveFormsStateDto | null {
  const [state, setState] = useState<LiveFormsStateDto | null>(null);
  useEffect(() => {
    if (!game) {
      setState(null);
      return;
    }
    let alive = true;
    setState(null);
    const off = api.onLiveForm((e) => {
      if (e.gameId !== game.gameId) return;
      setState((s) => (s ? { ...s, loaded: { ...s.loaded, [e.puuid]: e.games } } : s));
    });
    api.getLiveForms(game).then((s) => {
      if (alive) setState((prev) => (prev ? { ...s, loaded: { ...s.loaded, ...prev.loaded } } : s));
    });
    return () => {
      alive = false;
      off();
    };
  }, [game, epoch]);
  return state;
}

/** Ключи запросов, которые зависят от данных игрока в базе. */
const PLAYER_KEYS = ['profile', 'matches', 'recent', 'season', 'playstyle', 'lp'];

/**
 * События бэкенда (только в Tauri):
 * - `profile-updated` — перечитать запросы игрока (синк, докачка сезона, конец игры);
 * - `live-status` — свежий ответ spectator: перечитать «Текущую игру» (из кэша бэкенда, без запроса к Riot);
 * - `game-started` — игра выбранного своего аккаунта началась: открыть вкладку «Текущая игра»;
 * - `account-rebound` — PUUID игрока сменился после смены ключа: заменить его в UI и перечитать всё.
 */
export function useBackendEvents() {
  useEffect(() => {
    const offs = [
      api.onProfileUpdated(({ puuid }) => {
        for (const k of PLAYER_KEYS) queryClient.invalidateQueries({ queryKey: [k, puuid] });
        queryClient.invalidateQueries({ queryKey: ['accounts'] });
      }),
      api.onLiveStatus(({ puuid }) => queryClient.invalidateQueries({ queryKey: ['live', puuid] })),
      api.onAccountRebound(({ from, to }) => {
        useUi.getState().rebindPuuid(from, to);
        queryClient.invalidateQueries();
      }),
      api.onGameStarted(({ puuid }) => {
        const ui = useUi.getState();
        if (!ui.viewingForeign && ui.selectedPuuid === puuid) ui.setTab('live');
      }),
    ];
    return () => offs.forEach((off) => off());
  }, []);
}
