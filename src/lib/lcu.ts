import type { LcuPhase } from './types';

/** Фаза клиента LoL по-русски — для индикатора и настроек. Пусто — главное меню или неинтересная фаза. */
export function lcuPhaseLabel(phase: LcuPhase | null | undefined): string {
  switch (phase) {
    case 'Lobby':
      return 'лобби';
    case 'Matchmaking':
    case 'CheckedIntoTournament':
      return 'поиск игры';
    case 'ReadyCheck':
      return 'игра найдена';
    case 'ChampSelect':
      return 'выбор чемпионов';
    case 'GameStart':
      return 'загрузка игры';
    case 'InProgress':
      return 'в игре';
    case 'Reconnect':
      return 'переподключение к игре';
    case 'WaitingForStats':
    case 'PreEndOfGame':
    case 'EndOfGame':
      return 'итоги игры';
    default:
      return '';
  }
}
