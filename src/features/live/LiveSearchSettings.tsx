import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getLiveSearch, setLiveSearch } from '../../lib/api';
import { Segmented } from '../../components/misc';
import { SettingsGroup } from '../settings/ui';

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
    <SettingsGroup
      title="Автопоиск текущей игры"
      hint="Когда клиент League of Legends запущен, LolBuff узнаёт о начале игры от него — сразу и без запросов. Без клиента можно проверять через Riot API по расписанию."
    >
      {current !== undefined && (
        <Segmented
          label="Как часто проверять через Riot API"
          value={String(current)}
          options={OPTIONS.map((o) => ({ value: String(o.secs), label: o.label, disabled: save.isPending }))}
          onChange={(v) => Number(v) !== current && save.mutate(Number(v))}
        />
      )}
      <p className="mt-2.5 text-sm text-ink-3">
        {current === 0
          ? 'Игру находит только клиент LoL. Без него — кнопка «Обновить» на вкладке «Текущая игра».'
          : `Без клиента LoL проверяем через Riot API ${liveSearchLabel(current)}.`}
      </p>
      {save.isError && <p className="mt-1 text-xs text-loss">Не сохранилось. Попробуйте ещё раз.</p>}
    </SettingsGroup>
  );
}
