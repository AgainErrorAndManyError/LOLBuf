import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getLiveSearch, setLiveSearch } from '../../lib/api';
import { cx } from '../../lib/cx';

/** Варианты интервала автопоиска: секунды, 0 — выключен. Чаще раза в минуту бэкенд не опрашивает. */
const OPTIONS: { secs: number; label: string }[] = [
  { secs: 0, label: 'Выкл.' },
  { secs: 60, label: '1 мин' },
  { secs: 120, label: '2 мин' },
  { secs: 300, label: '5 мин' },
];

/** Интервал автопоиска текущей игры через Spectator API (бэкенд хранит его в своей базе). */
export function useLiveSearch() {
  return useQuery({ queryKey: ['live-search'], queryFn: getLiveSearch });
}

/** Подпись для текстов: «раз в 2 мин» / null — выключено. */
export function liveSearchLabel(secs: number | undefined): string | null {
  if (secs === 0) return null;
  const s = secs ?? 120;
  return s % 60 === 0 ? `раз в ${s / 60} мин` : `раз в ${s} с`;
}

/**
 * Настройка «Автопоиск текущей игры»: как часто, пока клиент LoL не подключён, спрашивать Riot API,
 * не началась ли игра выбранного аккаунта. «Выкл.» — только клиент LoL и кнопка «Обновить».
 */
export function LiveSearchSettings() {
  const qc = useQueryClient();
  const { data: secs } = useLiveSearch();
  const save = useMutation({
    mutationFn: setLiveSearch,
    onSuccess: (v) => qc.setQueryData(['live-search'], v),
  });
  const current = save.isPending ? save.variables : secs;

  return (
    <section className="mt-4">
      <h3 className="text-sm font-medium text-ink-2">Автопоиск текущей игры</h3>
      <div role="radiogroup" aria-label="Как часто проверять через Riot API" className="mt-1.5 grid grid-cols-4 gap-1 rounded-[8px] bg-ground p-1">
        {OPTIONS.map((o) => {
          const on = current === o.secs;
          return (
            <button
              key={o.secs}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={save.isPending}
              onClick={() => !on && save.mutate(o.secs)}
              className={cx('h-7 rounded-[6px] text-sm transition-colors', on ? 'bg-raised font-medium text-ink shadow-sm' : 'text-ink-3 hover:text-ink-2')}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-ink-3">
        {current === 0
          ? 'Игру находит только клиент LoL. Без него — кнопка «Обновить» на вкладке «Текущая игра».'
          : `Без клиента LoL проверяем через Riot API ${liveSearchLabel(current)}. С клиентом — сразу и без запросов.`}
      </p>
      {save.isError && <p className="mt-1 text-xs text-loss">Не сохранилось. Попробуйте ещё раз.</p>}
    </section>
  );
}
