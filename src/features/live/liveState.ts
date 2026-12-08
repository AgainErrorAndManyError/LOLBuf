import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { LiveGameDto, LiveParticipantDto, Position } from '../../lib/types';

// ——— Порядок загрузки истории игроков ———

/** Ячейка порядка: чья команда и роль. */
export type Side = 'ally' | 'enemy';
export type Slot = `${Side}:${Position}`;

export const POSITIONS: Position[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

/** Порядок по умолчанию для роли «своего» игрока. Тот же список — `default_order` в src-tauri/src/sync/live.rs. */
export const DEFAULT_ORDERS: Record<Position, Slot[]> = {
  BOTTOM: ['ally:UTILITY', 'enemy:BOTTOM', 'enemy:UTILITY', 'ally:JUNGLE', 'enemy:JUNGLE', 'ally:MIDDLE', 'enemy:MIDDLE', 'ally:TOP', 'enemy:TOP'],
  UTILITY: ['ally:BOTTOM', 'enemy:BOTTOM', 'enemy:UTILITY', 'ally:JUNGLE', 'enemy:JUNGLE', 'ally:MIDDLE', 'enemy:MIDDLE', 'ally:TOP', 'enemy:TOP'],
  MIDDLE: ['enemy:MIDDLE', 'ally:JUNGLE', 'enemy:JUNGLE', 'ally:UTILITY', 'enemy:UTILITY', 'ally:BOTTOM', 'enemy:BOTTOM', 'ally:TOP', 'enemy:TOP'],
  JUNGLE: ['enemy:JUNGLE', 'ally:MIDDLE', 'enemy:MIDDLE', 'ally:UTILITY', 'enemy:UTILITY', 'ally:BOTTOM', 'enemy:BOTTOM', 'ally:TOP', 'enemy:TOP'],
  TOP: ['enemy:TOP', 'ally:JUNGLE', 'enemy:JUNGLE', 'ally:MIDDLE', 'enemy:MIDDLE', 'ally:UTILITY', 'enemy:UTILITY', 'ally:BOTTOM', 'enemy:BOTTOM'],
};

interface LiveSettings {
  /** Свои порядки по ролям; нет записи — порядок по умолчанию. */
  loadOrders: Partial<Record<Position, Slot[]>>;
  setOrder: (pos: Position, order: Slot[]) => void;
  resetOrder: (pos: Position) => void;
}

/** Настройки «Текущей игры», которые живут только в интерфейсе (localStorage). */
export const useLiveSettings = create<LiveSettings>()(
  persist(
    (set) => ({
      loadOrders: {},
      setOrder: (pos, order) => set((s) => ({ loadOrders: { ...s.loadOrders, [pos]: order } })),
      resetOrder: (pos) =>
        set((s) => {
          const next = { ...s.loadOrders };
          delete next[pos];
          return { loadOrders: next };
        }),
    }),
    { name: 'lolbuff.live' },
  ),
);

/** Порядок для роли: свой из настроек или по умолчанию. */
export function orderFor(pos: Position, custom: Partial<Record<Position, Slot[]>> = useLiveSettings.getState().loadOrders): Slot[] {
  const c = custom[pos];
  return c && c.length === DEFAULT_ORDERS[pos].length ? c : DEFAULT_ORDERS[pos];
}

/** Свой порядок для роли субъекта этой игры — бэкенду (None — пусть берёт свой по умолчанию). */
export function customOrderFor(game: LiveGameDto): Slot[] | undefined {
  const me = game.participants.find((p) => p.puuid === game.subjectPuuid);
  if (!me?.position) return undefined;
  return useLiveSettings.getState().loadOrders[me.position];
}

const BY_ROLE = (a: LiveParticipantDto, b: LiveParticipantDto) => rank(a.position) - rank(b.position);
const rank = (p: Position | null) => (p ? POSITIONS.indexOf(p) : 5);

/**
 * Порядок загрузки полосок — как `load_order` в src-tauri/src/sync/live.rs (для макета).
 * Роль субъекта известна — по ячейкам; без роли и не попавшие в список — в конце: союзники, затем враги.
 */
export function liveLoadOrder(game: LiveGameDto, custom?: Slot[]): string[] {
  const real = game.participants.filter((p) => !p.puuid.startsWith('bot-') && !p.puuid.startsWith('hidden-'));
  const me = game.participants.find((p) => p.puuid === game.subjectPuuid);
  if (!me) return [...real].sort((a, b) => a.teamId - b.teamId).map((p) => p.puuid);
  const allies = real.filter((p) => p.teamId === me.teamId && p.puuid !== me.puuid).sort(BY_ROLE);
  const enemies = real.filter((p) => p.teamId !== me.teamId).sort(BY_ROLE);
  const out: string[] = [];
  if (me.position) {
    for (const slot of custom ?? orderFor(me.position)) {
      const [side, pos] = slot.split(':') as [Side, Position];
      const p = (side === 'ally' ? allies : enemies).find((x) => x.position === pos);
      if (p && !out.includes(p.puuid)) out.push(p.puuid);
    }
  }
  for (const p of [...allies, ...enemies]) if (!out.includes(p.puuid)) out.push(p.puuid);
  return out;
}

// ——— После игры ———

interface PostGame {
  /** Игра закончилась, ждём матч в Match-V5 (`game-ended` → `match-ready`). */
  waiting: { puuid: string; gameId: string } | null;
  /** Клиент LoL отключился посреди игры: игра, возможно, продолжается. */
  lost: { puuid: string; gameId: string } | null;
  /** Новая игра, которую показываем первой в ленте после перехода на «Статистику». */
  highlight: string | null;
}

export const usePostGame = create<PostGame>()(() => ({ waiting: null, lost: null, highlight: null }));
